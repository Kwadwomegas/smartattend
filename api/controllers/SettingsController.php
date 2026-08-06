<?php
// ============================================================
// SmartAttend — Settings Controller
// ============================================================

class SettingsController {

    // GET /api/settings
    public static function get(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $org = Database::fetchOne(
            'SELECT id, uuid, name, slug, email, phone, address, logo, plan, timezone,
                    country, max_employees, is_active, trial_ends_at, settings, created_at
             FROM organizations WHERE id = ?',
            [$orgId]
        );
        if (!$org) Response::notFound('Organization not found');

        // Decode settings JSON
        if ($org['settings']) {
            $org['settings'] = json_decode($org['settings'], true) ?? [];
        } else {
            $org['settings'] = [];
        }

        Response::success($org);
    }

    // PUT /api/settings
    public static function update(): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $updateData = [];

        // Allow updating basic org info
        $allowed = ['name', 'phone', 'address', 'timezone', 'country'];
        foreach ($allowed as $field) {
            if (isset($body[$field])) {
                $updateData[$field] = $body[$field];
            }
        }

        // Merge settings JSON
        if (isset($body['settings']) && is_array($body['settings'])) {
            $current = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
            $existing = $current['settings'] ? json_decode($current['settings'], true) ?? [] : [];
            $merged = array_merge($existing, $body['settings']);
            $updateData['settings'] = json_encode($merged);
        }

        if (!empty($updateData)) {
            Database::update('organizations', $updateData, 'id = ?', [$orgId]);
        }

        // Audit
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'settings.update',
            'model'           => 'organizations',
            'model_id'        => $orgId,
            'new_values'      => json_encode($updateData),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);

        Response::success(null, 'Settings updated successfully');
    }

    // GET /api/audit-logs
    public static function auditLogs(): void {
        AuthMiddleware::requireAdmin();
        $orgId  = AuthMiddleware::orgId();
        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? 20), 100);
        $offset = ($page - 1) * $limit;
        $action = $_GET['action'] ?? null;
        $userId = $_GET['user_id'] ?? null;
        $from   = $_GET['from'] ?? date('Y-m-01');
        $to     = $_GET['to']   ?? date('Y-m-d');

        $where  = ['al.organization_id = ?', 'DATE(al.created_at) BETWEEN ? AND ?'];
        $params = [$orgId, $from, $to];

        if ($action) { $where[] = 'al.action LIKE ?'; $params[] = "%$action%"; }
        if ($userId) { $where[] = 'al.user_id = ?';   $params[] = $userId; }

        $whereSQL = implode(' AND ', $where);

        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM audit_logs al WHERE $whereSQL", $params
        )['cnt'];

        $rows = Database::fetchAll(
            "SELECT al.*, u.email AS user_email, u.role AS user_role
             FROM audit_logs al
             LEFT JOIN users u ON u.id = al.user_id
             WHERE $whereSQL
             ORDER BY al.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }
}
