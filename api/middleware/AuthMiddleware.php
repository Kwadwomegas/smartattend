<?php
// ============================================================
// SmartAttend — Auth Middleware (JWT Bearer)
// ============================================================

class AuthMiddleware {

    public static array $user = [];

    /**
     * Validates the Bearer token and populates $user.
     * Calls Response::unauthorized() and exits on failure.
     */
    public static function handle(array $allowedRoles = []): void {
        // Apache (especially CGI/FastCGI) often strips HTTP_AUTHORIZATION.
        // Check every known source in priority order.
        $authHeader = '';

        if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
            $authHeader = $_SERVER['HTTP_AUTHORIZATION'];
        } elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
            // Set by the RewriteRule E= flag in .htaccess
            $authHeader = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
        } elseif (function_exists('apache_request_headers')) {
            $apacheHeaders = apache_request_headers();
            // Header names are case-insensitive; check both casings
            $authHeader = $apacheHeaders['Authorization']
                       ?? $apacheHeaders['authorization']
                       ?? '';
        } elseif (!empty($_SERVER['HTTP_X_AUTHORIZATION'])) {
            // Fallback custom header sent by the JS client
            $authHeader = $_SERVER['HTTP_X_AUTHORIZATION'];
        }

        // FIX #3: accept _token query param only on download/export endpoints.
        // Tokens in URLs appear in server access logs and browser history, so we
        // restrict this fallback to the specific paths that stream files directly.
        if (empty($authHeader) && !empty($_GET['_token'])) {
            $reqPath = ltrim($_GET['_path'] ?? '', '/');
            $downloadPaths = [
                'reports/export',
                'documents/',   // prefix match handled below
                'payslips/',    // prefix match — payslips/{id}/download
            ];
            $isDownload = false;
            foreach ($downloadPaths as $dp) {
                if (str_starts_with($reqPath, $dp)) { $isDownload = true; break; }
            }
            if ($isDownload) {
                $authHeader = 'Bearer ' . $_GET['_token'];
            }
        }

        if (strpos($authHeader, 'Bearer ') !== 0) {
            Response::unauthorized('Missing or invalid Authorization header');
        }

        $token   = substr($authHeader, 7);
        $payload = JWT::decode($token);

        if (!$payload) {
            Response::unauthorized('Token is invalid or expired');
        }

        // Load user from DB on every request (ensures account still active).
        // must_reset_password must be in this SELECT — the password-reset gate
        // below reads it and the check is silently bypassed if it's missing.
        $user = Database::fetchOne(
            'SELECT id, uuid, organization_id, email, role, is_active, must_reset_password, last_activity_at
             FROM users WHERE id = ? AND is_active = 1',
            [$payload['uid']]
        );

        if (!$user) {
            Response::unauthorized('Account not found or deactivated');
        }

        // ── Session idle-timeout ────────────────────────────────────────────
        // Enforced HERE, server-side, independently of any client-side JS —
        // a stolen/replayed bearer token stops working after this long with no
        // genuine user activity, not just when the JWT's own expiry lapses.
        // last_activity_at is stamped at login and refreshed ONLY by
        // POST /auth/heartbeat (sent by the client while it observes real
        // mouse/keyboard/touch/scroll activity) — never by ordinary background
        // API traffic, so passive polling can't keep an abandoned session alive.
        if (!empty($user['last_activity_at'])) {
            $idleFor = time() - strtotime($user['last_activity_at']);
            if ($idleFor > SESSION_IDLE_TIMEOUT) {
                Database::query(
                    'UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0',
                    [$user['id']]
                );
                Response::json([
                    'success' => false,
                    'message' => 'Your session has expired due to inactivity. Please log in again.',
                    'code'    => 'SESSION_IDLE_TIMEOUT',
                ], 401);
            }
        }
        // ─────────────────────────────────────────────────────────────────────

        // Role check
        if (!empty($allowedRoles) && !in_array($user['role'], $allowedRoles, true)) {
            Response::forbidden('You do not have permission to access this resource');
        }

        // ── Forced password-reset gate ────────────────────────────────────────
        // Block every endpoint until the user changes their temporary password.
        // Only these three paths are reachable while must_reset_password = 1:
        //   POST /auth/change-password  — the action that clears the flag
        //   POST /auth/logout           — so they can sign out if they want
        //   GET  /auth/me               — used by some boot checks
        if (!empty($user['must_reset_password'])) {
            $path   = ltrim($_GET['_path'] ?? '', '/');
            $exempt = ['auth/change-password', 'auth/logout', 'auth/me', 'auth/heartbeat'];
            if (!in_array($path, $exempt, true)) {
                Response::json([
                    'success' => false,
                    'message' => 'You must set a new password before accessing this feature.',
                    'code'    => 'PASSWORD_RESET_REQUIRED',
                ], 403);
            }
        }
        // ─────────────────────────────────────────────────────────────────────

        self::$user = $user;
    }

    /** Shorthand role guards */
    public static function requireAdmin(): void {
        self::handle(['super_admin', 'org_admin']);
    }

    public static function requireHR(): void {
        self::handle(['super_admin', 'org_admin', 'hr_manager']);
    }

    public static function requireSupervisor(): void {
        self::handle(['super_admin', 'org_admin', 'hr_manager', 'supervisor']);
    }

    public static function requireAny(): void {
        self::handle();
    }

    public static function orgId(): int {
        return (int)(self::$user['organization_id'] ?? 0);
    }

    public static function userId(): int {
        return (int)(self::$user['id'] ?? 0);
    }

    public static function role(): string {
        return self::$user['role'] ?? '';
    }
}
