<?php
// ============================================================
// SmartAttend — Announcement Controller
// ============================================================

class AnnouncementController {

    // GET /api/announcements
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();
        $role   = AuthMiddleware::role();

        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? 20), 100);
        $offset = ($page - 1) * $limit;

        // Employees only see active, non-expired announcements targeted to their role
        // HR/admins see all (including inactive) for management
        $isManager = in_array($role, ['super_admin','org_admin','hr_manager'], true);

        if ($isManager && !empty($_GET['manage'])) {
            // Management view — all announcements
            $total = (int)Database::fetchOne(
                "SELECT COUNT(*) AS cnt FROM announcements WHERE organization_id = ?",
                [$orgId]
            )['cnt'];
            $rows = Database::fetchAll(
                "SELECT a.*, u.email AS poster_email,
                        CONCAT(e.first_name,' ',e.last_name) AS poster_name
                 FROM announcements a
                 JOIN users u ON u.id = a.posted_by
                 LEFT JOIN employees e ON e.user_id = a.posted_by
                 WHERE a.organization_id = ?
                 ORDER BY a.created_at DESC
                 LIMIT ? OFFSET ?",
                [$orgId, $limit, $offset]
            );
        } else {
            // Employee/read view — active, in-date, role-targeted
            $total = (int)Database::fetchOne(
                "SELECT COUNT(*) AS cnt FROM announcements
                 WHERE organization_id = ? AND is_active = 1
                   AND (expires_at IS NULL OR expires_at >= CURDATE())
                   AND (target_roles IS NULL OR JSON_CONTAINS(target_roles, JSON_QUOTE(?)))",
                [$orgId, $role]
            )['cnt'];
            $rows = Database::fetchAll(
                "SELECT a.*,
                        CONCAT(e.first_name,' ',e.last_name) AS poster_name,
                        (SELECT COUNT(*) FROM announcement_reads ar
                         WHERE ar.announcement_id = a.id AND ar.user_id = ?) AS is_read
                 FROM announcements a
                 LEFT JOIN employees e ON e.user_id = a.posted_by
                 WHERE a.organization_id = ? AND a.is_active = 1
                   AND (a.expires_at IS NULL OR a.expires_at >= CURDATE())
                   AND (a.target_roles IS NULL OR JSON_CONTAINS(a.target_roles, JSON_QUOTE(?)))
                 ORDER BY a.priority DESC, a.created_at DESC
                 LIMIT ? OFFSET ?",
                [$userId, $orgId, $role, $limit, $offset]
            );
        }

        Response::success([
            'announcements' => $rows,
            'total'         => $total,
            'page'          => $page,
            'limit'         => $limit,
        ]);
    }

    // POST /api/announcements
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'title'    => 'required|max:200',
            'body'     => 'required',
            'priority' => 'in:normal,high,urgent',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $roles = null;
        if (!empty($body['target_roles']) && is_array($body['target_roles'])) {
            $roles = json_encode(array_values($body['target_roles']));
        }

        $title    = trim($body['title']);
        $bodyText = trim($body['body']);
        $priority = $body['priority'] ?? 'normal';

        $id = Database::insert('announcements', [
            'organization_id' => $orgId,
            'title'           => $title,
            'body'            => $bodyText,
            'priority'        => $priority,
            'target_roles'    => $roles,
            'posted_by'       => $userId,
            'expires_at'      => $body['expires_at'] ?? null,
            'is_active'       => 1,
        ]);

        // Fire webhook
        WebhookDispatcher::fire($orgId, 'announcement.created', [
            'id' => $id, 'title' => $title, 'priority' => $priority,
        ]);

        // Notify every targeted user — in-app notification + email
        self::notifyTargets($orgId, $id, $title, $bodyText, $priority, $body['target_roles'] ?? null);

        Response::success(['id' => $id], 'Announcement posted', 201);
    }

    /**
     * Insert an in-app notification and send an email to every user targeted
     * by an announcement (all active org users, or just the selected roles).
     * Best-effort: a failed email never blocks the announcement from posting.
     */
    private static function notifyTargets(
        int $orgId, int $announcementId, string $title, string $bodyText,
        string $priority, ?array $targetRoles
    ): void {
        $where  = ['u.organization_id = ?', 'u.is_active = 1'];
        $params = [$orgId];
        if (!empty($targetRoles)) {
            $placeholders = implode(',', array_fill(0, count($targetRoles), '?'));
            $where[] = "u.role IN ($placeholders)";
            $params  = array_merge($params, array_values($targetRoles));
        }
        $whereSQL = implode(' AND ', $where);

        $users = Database::fetchAll(
            "SELECT u.id, u.email, e.first_name, o.name AS org_name
             FROM users u
             LEFT JOIN employees e ON e.user_id = u.id
             JOIN organizations o ON o.id = u.organization_id
             WHERE $whereSQL",
            $params
        );

        foreach ($users as $u) {
            try {
                Database::insert('notifications', [
                    'uuid'            => Database::uuid(),
                    'organization_id' => $orgId,
                    'user_id'         => (int)$u['id'],
                    'type'            => 'announcement',
                    'title'           => $title,
                    'message'         => mb_strimwidth($bodyText, 0, 200, '…'),
                    'data'            => json_encode(['announcement_id' => $announcementId]),
                ]);
            } catch (\Throwable $e) {
                error_log("[Announcement] notification insert failed for user {$u['id']}: " . $e->getMessage());
            }

            try {
                Mailer::sendAnnouncement(
                    $u['email'],
                    $u['first_name'] ?: $u['email'],
                    $title,
                    $bodyText,
                    $u['org_name'],
                    $priority
                );
            } catch (\Throwable $e) {
                error_log("[Announcement] email failed for {$u['email']}: " . $e->getMessage());
            }
        }
    }

    // PUT /api/announcements/{id}
    public static function update(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $ann = Database::fetchOne(
            'SELECT id FROM announcements WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$ann) Response::notFound('Announcement not found');

        $data = [];
        foreach (['title','body','priority','expires_at','is_active'] as $f) {
            if (array_key_exists($f, $body)) $data[$f] = $body[$f];
        }
        if (!empty($body['target_roles']) && is_array($body['target_roles'])) {
            $data['target_roles'] = json_encode(array_values($body['target_roles']));
        } elseif (array_key_exists('target_roles', $body) && $body['target_roles'] === null) {
            $data['target_roles'] = null;
        }

        if (!empty($data)) Database::update('announcements', $data, 'id = ?', [$id]);
        Response::success(null, 'Announcement updated');
    }

    // DELETE /api/announcements/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $ann = Database::fetchOne(
            'SELECT id FROM announcements WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$ann) Response::notFound('Announcement not found');

        Database::query('DELETE FROM announcement_reads WHERE announcement_id = ?', [$id]);
        Database::query('DELETE FROM announcements WHERE id = ?', [$id]);
        Response::success(null, 'Announcement deleted');
    }

    // POST /api/announcements/{id}/read
    public static function markRead(int $id): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();

        $ann = Database::fetchOne(
            'SELECT id FROM announcements WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$ann) Response::notFound();

        // INSERT IGNORE so double-read is a no-op
        Database::query(
            'INSERT IGNORE INTO announcement_reads (announcement_id, user_id) VALUES (?,?)',
            [$id, $userId]
        );
        Response::success(null, 'Marked as read');
    }
}
