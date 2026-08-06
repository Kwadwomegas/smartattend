<?php
// ============================================================
// SmartAttend — Auth Controller
// ============================================================

class AuthController {

    /**
     * DB-backed per-IP rate limit shared by any endpoint that's a target for
     * abuse (credential stuffing, reset-email spam, enumeration). Aborts the
     * request with 429 once the window's attempt cap is exceeded; otherwise
     * increments/creates the counter and returns normally.
     */
    private static function checkRateLimit(string $action, int $maxTries, int $window, string $errorMessage): void {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';

        $rl = Database::fetchOne(
            'SELECT id, attempts, reset_at FROM rate_limits WHERE ip_address = ? AND action = ?',
            [$ip, $action]
        );

        $now = date('Y-m-d H:i:s');
        if ($rl && $rl['reset_at'] > $now) {
            // Window still active
            if ((int)$rl['attempts'] >= $maxTries) {
                $wait = max(1, (int)ceil((strtotime($rl['reset_at']) - time()) / 60));
                Response::error("{$errorMessage} Please try again in {$wait} minute(s).", 429);
            }
            Database::update('rate_limits', ['attempts' => (int)$rl['attempts'] + 1], 'id = ?', [$rl['id']]);
        } elseif ($rl) {
            // Window expired — reset
            Database::update('rate_limits', [
                'attempts' => 1,
                'reset_at' => date('Y-m-d H:i:s', time() + $window),
            ], 'id = ?', [$rl['id']]);
        } else {
            // First attempt from this IP
            Database::insert('rate_limits', [
                'ip_address' => $ip,
                'action'     => $action,
                'attempts'   => 1,
                'reset_at'   => date('Y-m-d H:i:s', time() + $window),
            ]);
        }
    }

    // POST /api/auth/login
    public static function login(): void {
        // Max 10 attempts per IP per 15 minutes.
        self::checkRateLimit('login', 10, 900, 'Too many login attempts.');
        $ip = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1'; // used below to clear the counter on success

        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'email'    => 'required|email',
            'password' => 'required',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // Multi-tenant: if org_slug is provided, scope to that org.
        // Otherwise, fall back to first active match (single-org deployments).
        if (!empty($body['org_slug'])) {
            $user = Database::fetchOne(
                'SELECT u.*, o.name AS org_name, o.slug AS org_slug, o.is_active AS org_active, o.timezone
                 FROM users u
                 JOIN organizations o ON o.id = u.organization_id
                 WHERE u.email = ? AND o.slug = ?
                 LIMIT 1',
                [$body['email'], $body['org_slug']]
            );
        } else {
            $user = Database::fetchOne(
                'SELECT u.*, o.name AS org_name, o.slug AS org_slug, o.is_active AS org_active, o.timezone
                 FROM users u
                 JOIN organizations o ON o.id = u.organization_id
                 WHERE u.email = ? AND u.is_active = 1 AND o.is_active = 1
                 ORDER BY u.last_login_at DESC
                 LIMIT 1',
                [$body['email']]
            );
        }

        if (!$user || !password_verify($body['password'], $user['password'])) {
            Response::error('Invalid email or password', 401);
        }

        if (!$user['is_active']) Response::error('Your account has been deactivated', 403);
        if (!$user['org_active']) Response::error('Your organization account is suspended', 403);

        // Load employee profile if exists
        $employee = Database::fetchOne(
            'SELECT id, uuid, first_name, last_name, staff_id, photo, department_id, branch_id, shift_id
             FROM employees WHERE user_id = ? LIMIT 1',
            [$user['id']]
        );

        // Tokens
        $accessToken  = JWT::generateAccessToken($user);
        $refreshToken = JWT::generateRefreshToken();

        // Store refresh token
        Database::insert('refresh_tokens', [
            'user_id'    => $user['id'],
            'token'      => hash('sha256', $refreshToken),
            'device'     => $_SERVER['HTTP_USER_AGENT'] ?? null,
            'ip_address' => $_SERVER['REMOTE_ADDR'] ?? null,
            'expires_at' => date('Y-m-d H:i:s', time() + JWT_REFRESH_EXPIRY),
        ]);

        // Update last login. last_activity_at is stamped fresh here too, so a
        // just-issued session is never immediately treated as idle before the
        // client's first heartbeat lands.
        Database::update('users', [
            'last_login_at'    => date('Y-m-d H:i:s'),
            'last_login_ip'    => $_SERVER['REMOTE_ADDR'] ?? null,
            'last_activity_at' => date('Y-m-d H:i:s'),
        ], 'id = ?', [$user['id']]);

        // Reset rate-limit counter on successful login
        Database::fetchAll(
            'DELETE FROM rate_limits WHERE ip_address = ? AND action = ?',
            [$ip, 'login']
        );

        // Audit
        self::audit($user['id'], $user['organization_id'], 'user.login');

        Response::success([
            'access_token'  => $accessToken,
            'refresh_token' => $refreshToken,
            'expires_in'    => JWT_EXPIRY,
            'token_type'    => 'Bearer',
            'user' => [
                'id'                  => $user['id'],
                'uuid'                => $user['uuid'],
                'email'               => $user['email'],
                'role'                => $user['role'],
                'org_id'              => $user['organization_id'],
                'org_name'            => $user['org_name'],
                'org_slug'            => $user['org_slug'],
                'timezone'            => $user['timezone'],
                'must_reset_password' => (bool)($user['must_reset_password'] ?? false),
                'employee'            => $employee,
            ],
        ], 'Login successful');
    }

    // POST /api/auth/refresh
    public static function refresh(): void {
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $token = $body['refresh_token'] ?? '';

        if (!$token) Response::error('Refresh token required', 400);

        $hashed = hash('sha256', $token);
        $row    = Database::fetchOne(
            'SELECT rt.*, u.id AS uid, u.organization_id, u.role, u.uuid AS user_uuid, u.is_active,
                    u.last_activity_at
             FROM refresh_tokens rt
             JOIN users u ON u.id = rt.user_id
             WHERE rt.token = ? AND rt.revoked = 0 AND rt.expires_at > NOW()',
            [$hashed]
        );

        if (!$row) Response::error('Invalid or expired refresh token', 401);
        if (!$row['is_active']) Response::error('Account deactivated', 403);

        // Silent access-token renewal must NOT be able to keep an idle session
        // alive forever — refuse to rotate (and revoke every outstanding
        // refresh token for this user) once the same idle window used
        // everywhere else has elapsed since the last genuine heartbeat.
        if (!empty($row['last_activity_at'])) {
            $idleFor = time() - strtotime($row['last_activity_at']);
            if ($idleFor > SESSION_IDLE_TIMEOUT) {
                Database::query(
                    'UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0',
                    [$row['uid']]
                );
                Response::json([
                    'success' => false,
                    'message' => 'Your session has expired due to inactivity. Please log in again.',
                    'code'    => 'SESSION_IDLE_TIMEOUT',
                ], 401);
            }
        }

        // Rotate token (revoke old, issue new)
        Database::update('refresh_tokens', ['revoked' => 1], 'id = ?', [$row['id']]);

        $newRefresh = JWT::generateRefreshToken();
        Database::insert('refresh_tokens', [
            'user_id'    => $row['uid'],
            'token'      => hash('sha256', $newRefresh),
            'device'     => $_SERVER['HTTP_USER_AGENT'] ?? null,
            'ip_address' => $_SERVER['REMOTE_ADDR'] ?? null,
            'expires_at' => date('Y-m-d H:i:s', time() + JWT_REFRESH_EXPIRY),
        ]);

        $user = ['id' => $row['uid'], 'uuid' => $row['user_uuid'],
                 'organization_id' => $row['organization_id'], 'role' => $row['role']];

        Response::success([
            'access_token'  => JWT::generateAccessToken($user),
            'refresh_token' => $newRefresh,
            'expires_in'    => JWT_EXPIRY,
        ]);
    }

    // POST /api/auth/logout
    public static function logout(): void {
        AuthMiddleware::requireAny();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $token = $body['refresh_token'] ?? '';

        if ($token) {
            Database::update('refresh_tokens', ['revoked' => 1],
                'token = ? AND user_id = ?', [hash('sha256', $token), AuthMiddleware::userId()]);
        }

        self::audit(AuthMiddleware::userId(), AuthMiddleware::orgId(), 'user.logout');
        Response::success(null, 'Logged out successfully');
    }

    // POST /api/auth/heartbeat
    // Sent by the client's idle-timeout tracker ONLY while it has observed
    // genuine mouse/keyboard/touch/scroll activity within the current idle
    // window — never on a fixed timer and never by ordinary background API
    // calls. This is what AuthMiddleware::handle() and refresh() measure
    // against to enforce SESSION_IDLE_TIMEOUT server-side.
    public static function heartbeat(): void {
        AuthMiddleware::requireAny();
        Database::update('users',
            ['last_activity_at' => date('Y-m-d H:i:s')],
            'id = ?', [AuthMiddleware::userId()]
        );
        Response::success(null, 'ok');
    }

    // GET /api/auth/me
    public static function me(): void {
        AuthMiddleware::requireAny();
        $uid = AuthMiddleware::userId();

        $user = Database::fetchOne(
            'SELECT u.id, u.uuid, u.email, u.role, u.two_fa_enabled, u.last_login_at,
                    o.id AS org_id, o.name AS org_name, o.slug, o.logo, o.plan, o.timezone
             FROM users u JOIN organizations o ON o.id = u.organization_id
             WHERE u.id = ?',
            [$uid]
        );

        $employee = Database::fetchOne(
            'SELECT e.*, d.name AS dept_name, b.name AS branch_name, s.name AS shift_name,
                    s.start_time, s.end_time
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             LEFT JOIN shifts s ON s.id = e.shift_id
             WHERE e.user_id = ? LIMIT 1',
            [$uid]
        );

        Response::success(['user' => $user, 'employee' => $employee]);
    }

    // POST /api/auth/change-password
    public static function changePassword(): void {
        AuthMiddleware::requireAny();
        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'current_password' => 'required',
            'new_password'     => 'required|min:8',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $user = Database::fetchOne('SELECT password FROM users WHERE id = ?', [AuthMiddleware::userId()]);
        if (!password_verify($body['current_password'], $user['password'])) {
            Response::error('Current password is incorrect', 400);
        }

        Database::update('users', [
            'password'            => password_hash($body['new_password'], PASSWORD_BCRYPT, ['cost' => 12]),
            'must_reset_password' => 0,   // clear forced-reset flag on successful change
        ], 'id = ?', [AuthMiddleware::userId()]);

        Response::success(null, 'Password changed successfully');
    }

    // POST /api/auth/forgot-password
    public static function forgotPassword(): void {
        // Max 5 requests per IP per 15 minutes — without this, the endpoint is
        // an open mail-spam and email-enumeration-timing vector (unlimited
        // reset emails to any address, unlimited free requests to probe which
        // addresses exist based on response timing).
        self::checkRateLimit('forgot_password', 5, 900, 'Too many password reset requests.');

        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, ['email' => 'required|email']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // Always return success to avoid email enumeration
        $user = Database::fetchOne(
            'SELECT u.id, u.email, u.organization_id, o.name AS org_name
             FROM users u JOIN organizations o ON o.id = u.organization_id
             WHERE u.email = ? AND u.is_active = 1
             LIMIT 1',
            [$body['email']]
        );

        if ($user) {
            // Generate a secure token and expiry (1 hour)
            $token     = bin2hex(random_bytes(32));
            $expiresAt = date('Y-m-d H:i:s', time() + 3600);

            Database::update('users', [
                'password_reset_token'   => hash('sha256', $token),
                'password_reset_expires' => $expiresAt,
            ], 'id = ?', [$user['id']]);

            // Build reset link
            $resetLink = APP_URL . '/reset-password.html?token=' . $token . '&email=' . urlencode($user['email']);

            // Send email (best-effort — don't fail the request if mail fails)
            try {
                if (MAIL_HOST && MAIL_USERNAME) {
                    $mailer = new Mailer();
                    $mailer->send(
                        $user['email'],
                        'Password Reset — ' . APP_NAME,
                        "<h2>Password Reset Request</h2>
                         <p>Hello,</p>
                         <p>We received a request to reset your password for your " . APP_NAME . " account.</p>
                         <p><a href=\"{$resetLink}\" style=\"display:inline-block;padding:10px 24px;background:#4F46E5;color:#fff;text-decoration:none;border-radius:6px;\">Reset Password</a></p>
                         <p>This link expires in 1 hour. If you didn't request this, you can safely ignore this email.</p>
                         <p>— " . APP_NAME . "</p>"
                    );
                }
            } catch (\Throwable $e) {
                error_log('[SmartAttend] Failed to send password reset email: ' . $e->getMessage());
            }

            self::audit($user['id'], $user['organization_id'], 'user.forgot_password');
        }

        // Generic response to prevent email enumeration
        Response::success(null, 'If an account with that email exists, a password reset link has been sent.');
    }

    // POST /api/auth/reset-password
    public static function resetPassword(): void {
        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'token'        => 'required',
            'email'        => 'required|email',
            'new_password' => 'required|min:8',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $hashedToken = hash('sha256', $body['token']);

        $user = Database::fetchOne(
            'SELECT id, organization_id FROM users
             WHERE email = ? AND password_reset_token = ? AND password_reset_expires > NOW() AND is_active = 1',
            [$body['email'], $hashedToken]
        );

        if (!$user) {
            Response::error('Invalid or expired reset token', 400);
        }

        // Update password and clear reset token
        Database::update('users', [
            'password'               => password_hash($body['new_password'], PASSWORD_BCRYPT, ['cost' => 12]),
            'password_reset_token'   => null,
            'password_reset_expires' => null,
            'must_reset_password'    => 0,
        ], 'id = ?', [$user['id']]);

        // Revoke all existing refresh tokens for security
        Database::fetchAll(
            'UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?',
            [$user['id']]
        );

        self::audit($user['id'], $user['organization_id'], 'user.reset_password');
        Response::success(null, 'Password has been reset successfully. Please log in with your new password.');
    }

    private static function audit(int $userId, int $orgId, string $action): void {
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => $userId,
            'action'          => $action,
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);
    }
}
