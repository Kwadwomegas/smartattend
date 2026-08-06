<?php
// ============================================================
// SmartAttend — Super Admin Controller
// Manages the platform at the organisation level.
// All endpoints require the super_admin role.
// ============================================================

class SuperAdminController {

    private static function requireSuperAdmin(): void {
        AuthMiddleware::handle(['super_admin']);
    }

    // GET /api/super-admin/stats
    // Platform-wide counts shown on the overview dashboard.
    public static function stats(): void {
        self::requireSuperAdmin();

        $totals = Database::fetchOne(
            "SELECT
               COUNT(DISTINCT o.id)                             AS total_orgs,
               SUM(o.is_active = 1)                            AS active_orgs,
               SUM(o.is_active = 0)                            AS suspended_orgs,
               COUNT(DISTINCT e.id)                            AS total_employees
             FROM organizations o
             LEFT JOIN employees e ON e.organization_id = o.id AND e.is_active = 1"
        );

        $newThisMonth = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM organizations
             WHERE YEAR(created_at) = YEAR(CURDATE()) AND MONTH(created_at) = MONTH(CURDATE())"
        )['cnt'];

        // Top 5 largest orgs by active employee count
        $topOrgs = Database::fetchAll(
            "SELECT o.name, o.plan, COUNT(e.id) AS emp_count
             FROM organizations o
             LEFT JOIN employees e ON e.organization_id = o.id AND e.is_active = 1
             WHERE o.id != ?
             GROUP BY o.id
             ORDER BY emp_count DESC
             LIMIT 5",
            [AuthMiddleware::orgId()]
        );

        Response::success([
            'total_orgs'     => (int)$totals['total_orgs'],
            'active_orgs'    => (int)$totals['active_orgs'],
            'suspended_orgs' => (int)$totals['suspended_orgs'],
            'total_employees'=> (int)$totals['total_employees'],
            'new_this_month' => $newThisMonth,
            'top_orgs'       => $topOrgs,
        ]);
    }

    // GET /api/super-admin/organizations
    // Paginated list of all organisations with key metrics.
    public static function organizations(): void {
        self::requireSuperAdmin();

        $page   = max(1, (int)($_GET['page']   ?? 1));
        $limit  = min((int)($_GET['limit']  ?? 20), 100);
        $offset = ($page - 1) * $limit;
        $search = $_GET['search'] ?? null;
        $status = $_GET['status'] ?? null; // active | suspended

        $where  = ['1 = 1'];
        $params = [];

        if ($search) {
            $where[] = "(o.name LIKE ? OR o.email LIKE ? OR o.slug LIKE ?)";
            $params  = array_merge($params, ["%$search%", "%$search%", "%$search%"]);
        }
        if ($status === 'active')    { $where[] = 'o.is_active = 1'; }
        if ($status === 'suspended') { $where[] = 'o.is_active = 0'; }

        $whereSQL = implode(' AND ', $where);

        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM organizations o WHERE $whereSQL", $params
        )['cnt'];

        $rows = Database::fetchAll(
            "SELECT
               o.id, o.uuid, o.name, o.slug, o.email, o.phone,
               o.plan, o.timezone, o.country, o.max_employees,
               o.is_active, o.trial_ends_at, o.created_at,
               COUNT(DISTINCT e.id)                   AS employee_count,
               COUNT(DISTINCT u.id)                   AS user_count,
               MAX(CASE WHEN u.role = 'org_admin' THEN u.email END) AS admin_email
             FROM organizations o
             LEFT JOIN employees e ON e.organization_id = o.id AND e.is_active = 1
             LEFT JOIN users    u ON u.organization_id = o.id  AND u.is_active  = 1
             WHERE $whereSQL
             GROUP BY o.id
             ORDER BY o.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // POST /api/super-admin/organizations
    // Creates a new organisation and its first org_admin user.
    public static function createOrg(): void {
        self::requireSuperAdmin();
        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'name'        => 'required|max:150',
            'email'       => 'required|email',
            'admin_email' => 'required|email',
            'first_name'  => 'required|max:80',
            'last_name'   => 'required|max:80',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // Admin email must be globally unique across all users
        $adminEmail = trim($body['admin_email']);
        $exists = Database::fetchOne('SELECT id FROM users WHERE email = ?', [$adminEmail]);
        if ($exists) Response::error('An account with this email already exists', 409);

        // Build a URL-safe slug
        $base = strtolower(trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($body['name'])), '-'));
        $slug = $base . '-' . substr(bin2hex(random_bytes(3)), 0, 5);

        // Ensure uniqueness (extremely rare collision, but handle it)
        while (Database::fetchOne('SELECT id FROM organizations WHERE slug = ?', [$slug])) {
            $slug = $base . '-' . substr(bin2hex(random_bytes(3)), 0, 5);
        }

        Database::beginTransaction();
        try {
            $orgId = Database::insert('organizations', [
                'uuid'          => Database::uuid(),
                'name'          => trim($body['name']),
                'slug'          => $slug,
                'email'         => $body['email'],
                'phone'         => $body['phone']         ?? null,
                'country'       => $body['country']       ?? 'Nigeria',
                'timezone'      => $body['timezone']      ?? 'Africa/Lagos',
                'plan'          => in_array($body['plan'] ?? '', ['basic','school','enterprise','government'], true)
                                    ? $body['plan'] : 'basic',
                'max_employees' => max(1, (int)($body['max_employees'] ?? 50)),
                'is_active'     => 1,
            ]);

            // Generate a secure temporary password — the admin must change it on first login
            $plainPassword = Password::generateTemp();

            $userId = Database::insert('users', [
                'uuid'                => Database::uuid(),
                'organization_id'     => $orgId,
                'email'               => $adminEmail,
                'password'            => password_hash($plainPassword, PASSWORD_BCRYPT, ['cost' => 12]),
                'role'                => 'org_admin',
                'is_active'           => 1,
                'is_verified'         => 1,
                'must_reset_password' => 1,
            ]);

            Database::commit();

        } catch (\Throwable $e) {
            Database::rollback();
            error_log('[SmartAttend] SuperAdmin::createOrg failed: ' . $e->getMessage());
            Response::serverError(APP_DEBUG ? $e->getMessage() : 'Failed to create organisation');
        }

        // Audit log — outside transaction so it always writes even if email fails
        Database::insert('audit_logs', [
            'organization_id' => AuthMiddleware::orgId(),
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'super_admin.create_org',
            'model'           => 'organization',
            'model_id'        => $orgId,
            'new_values'      => json_encode([
                'org_name'    => trim($body['name']),
                'admin_email' => $adminEmail,
                'plan'        => in_array($body['plan'] ?? '', ['basic','school','enterprise','government'], true)
                                  ? $body['plan'] : 'basic',
            ]),
        ]);

        // Send welcome email with credentials (outside the transaction — failure is non-fatal)
        $adminName = trim(($body['first_name'] ?? '') . ' ' . ($body['last_name'] ?? ''));
        $sent      = Mailer::sendWelcome($adminEmail, $adminName, $plainPassword, trim($body['name']));
        if (!$sent) {
            error_log(sprintf(
                '[SmartAttend] SuperAdmin created org "%s" — welcome email not sent to %s (user_id=%d).',
                $body['name'], $adminEmail, $userId
            ));
        }

        Response::success([
            'org_id'        => $orgId,
            'user_id'       => $userId,
            'admin_email'   => $adminEmail,
            'temp_password' => $plainPassword,  // returned ONCE so super admin can relay it if email fails
            'email_sent'    => $sent,
        ], "Organisation \"" . trim($body['name']) . "\" created successfully", 201);
    }

    // PUT /api/super-admin/organizations/{id}
    // Update org metadata: name, plan, max_employees, status, etc.
    public static function updateOrg(int $id): void {
        self::requireSuperAdmin();
        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $org = Database::fetchOne('SELECT id, name FROM organizations WHERE id = ?', [$id]);
        if (!$org) Response::notFound('Organisation not found');

        $update = [];
        $allowed = ['name', 'email', 'phone', 'country', 'timezone', 'address', 'max_employees'];
        foreach ($allowed as $f) {
            if (array_key_exists($f, $body)) $update[$f] = $body[$f];
        }
        // Plan validated separately
        if (isset($body['plan']) && in_array($body['plan'], ['basic','school','enterprise','government'], true)) {
            $update['plan'] = $body['plan'];
        }
        if (isset($body['max_employees'])) {
            $update['max_employees'] = max(1, (int)$body['max_employees']);
        }

        if (!empty($update)) {
            Database::update('organizations', $update, 'id = ?', [$id]);

            Database::insert('audit_logs', [
                'organization_id' => AuthMiddleware::orgId(),
                'user_id'         => AuthMiddleware::userId(),
                'action'          => 'super_admin.update_org',
                'model'           => 'organization',
                'model_id'        => $id,
                'new_values'      => json_encode(['updated_fields' => array_keys($update), 'org_name' => $org['name']]),
            ]);
        }

        Response::success(null, 'Organisation updated');
    }

    // PATCH /api/super-admin/organizations/{id}/toggle
    // Activate or suspend an organisation (and implicitly blocks all its users from logging in).
    public static function toggleOrg(int $id): void {
        self::requireSuperAdmin();

        $org = Database::fetchOne('SELECT id, name, is_active FROM organizations WHERE id = ?', [$id]);
        if (!$org) Response::notFound('Organisation not found');

        // Prevent suspending the super_admin's own home organisation
        if ((int)$id === AuthMiddleware::orgId()) {
            Response::error('You cannot suspend your own organisation', 400);
        }

        $newStatus = $org['is_active'] ? 0 : 1;
        Database::update('organizations', ['is_active' => $newStatus], 'id = ?', [$id]);

        $verb = $newStatus ? 'activated' : 'suspended';

        Database::insert('audit_logs', [
            'organization_id' => AuthMiddleware::orgId(),
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'super_admin.' . $verb . '_org',
            'model'           => 'organization',
            'model_id'        => $id,
            'new_values'      => json_encode(['org_name' => $org['name'], 'is_active' => $newStatus]),
        ]);

        Response::success(
            ['is_active' => (bool)$newStatus],
            "Organisation \"{$org['name']}\" {$verb}"
        );
    }

    // GET /api/super-admin/organizations/{id}
    // Full detail view of one organisation including recent activity.
    public static function showOrg(int $id): void {
        self::requireSuperAdmin();

        $org = Database::fetchOne(
            "SELECT o.*,
                    COUNT(DISTINCT e.id) AS employee_count,
                    COUNT(DISTINCT u.id) AS user_count
             FROM organizations o
             LEFT JOIN employees e ON e.organization_id = o.id AND e.is_active = 1
             LEFT JOIN users    u ON u.organization_id = o.id AND u.is_active  = 1
             WHERE o.id = ?
             GROUP BY o.id",
            [$id]
        );
        if (!$org) Response::notFound('Organisation not found');

        if ($org['settings']) {
            $org['settings'] = json_decode($org['settings'], true) ?? [];
        }

        // Admins for this org
        $admins = Database::fetchAll(
            "SELECT id, email, role, is_active, last_login_at
             FROM users WHERE organization_id = ? AND role IN ('org_admin','hr_manager')
             ORDER BY role, email",
            [$id]
        );

        Response::success(['org' => $org, 'admins' => $admins]);
    }

    // POST /api/super-admin/organizations/{id}/reset-credentials
    // Generate (or regenerate) credentials for an organisation's admin account.
    // • If the org already has an org_admin: resets their password.
    // • If no org_admin exists yet: creates one — requires admin_email in the body.
    public static function resetCredentials(int $id): void {
        self::requireSuperAdmin();
        $body = json_decode(file_get_contents('php://input'), true) ?? [];

        $org = Database::fetchOne('SELECT id, name FROM organizations WHERE id = ?', [$id]);
        if (!$org) Response::notFound('Organisation not found');

        // Look for the existing org_admin user
        $existingAdmin = Database::fetchOne(
            "SELECT id, email FROM users WHERE organization_id = ? AND role = 'org_admin' AND is_active = 1 LIMIT 1",
            [$id]
        );

        $plainPassword = Password::generateTemp();
        $adminEmail    = null;
        $userId        = null;
        $action        = '';

        if ($existingAdmin) {
            // ── Reset existing admin's password ──────────────────────────────
            $adminEmail = $existingAdmin['email'];
            $userId     = (int)$existingAdmin['id'];
            $action     = 'reset';

            Database::update('users', [
                'password'            => password_hash($plainPassword, PASSWORD_BCRYPT, ['cost' => 12]),
                'must_reset_password' => 1,
                'password_reset_token'   => null,
                'password_reset_expires' => null,
            ], 'id = ?', [$userId]);

        } else {
            // ── Create a brand-new org_admin ─────────────────────────────────
            $v = Validator::make($body, ['admin_email' => 'required|email']);
            if ($v->fails()) {
                Response::error(
                    'No admin account exists for this organisation. Provide admin_email to create one.',
                    422, $v->errors()
                );
            }

            $adminEmail = trim($body['admin_email']);

            // Must be globally unique
            if (Database::fetchOne('SELECT id FROM users WHERE email = ?', [$adminEmail])) {
                Response::error('An account with this email already exists', 409);
            }

            $userId = Database::insert('users', [
                'uuid'                => Database::uuid(),
                'organization_id'     => $id,
                'email'               => $adminEmail,
                'password'            => password_hash($plainPassword, PASSWORD_BCRYPT, ['cost' => 12]),
                'role'                => 'org_admin',
                'is_active'           => 1,
                'is_verified'         => 1,
                'must_reset_password' => 1,
            ]);
            $action = 'create';
        }

        // Audit
        Database::insert('audit_logs', [
            'organization_id' => AuthMiddleware::orgId(),
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'super_admin.' . $action . '_credentials',
            'model'           => 'user',
            'model_id'        => $userId,
            'new_values'      => json_encode(['org_name' => $org['name'], 'admin_email' => $adminEmail]),
        ]);

        // Send welcome/reset email (non-fatal)
        $adminName = trim($body['first_name'] ?? '') . ' ' . trim($body['last_name'] ?? '');
        $adminName = trim($adminName) ?: 'Admin';
        $sent = Mailer::sendWelcome($adminEmail, $adminName, $plainPassword, $org['name']);
        if (!$sent) {
            error_log(sprintf(
                '[SmartAttend] SuperAdmin credentials %s for org "%s" — email not sent to %s.',
                $action, $org['name'], $adminEmail
            ));
        }

        Response::success([
            'admin_email'   => $adminEmail,
            'temp_password' => $plainPassword,   // shown once, never stored again
            'email_sent'    => $sent,
            'action'        => $action,           // 'create' | 'reset'
        ], $action === 'create'
            ? "Admin account created for \"{$org['name']}\""
            : "Password reset for {$adminEmail}"
        );
    }

}
