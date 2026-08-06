<?php
// ============================================================
// SmartAttend — Notification Controller
// ============================================================

class NotificationController {

    // GET /api/notifications
    public static function index(): void {
        AuthMiddleware::requireAny();
        $userId = AuthMiddleware::userId();
        $orgId  = AuthMiddleware::orgId();
        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? 20), 100);
        $offset = ($page - 1) * $limit;
        $unreadOnly = isset($_GET['unread']) && $_GET['unread'] === '1';

        $where  = ['user_id = ?', 'organization_id = ?'];
        $params = [$userId, $orgId];

        if ($unreadOnly) {
            $where[] = 'is_read = 0';
        }

        $whereSQL = implode(' AND ', $where);

        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM notifications WHERE $whereSQL", $params
        )['cnt'];

        // FIX #10: bind LIMIT/OFFSET as parameters instead of interpolating
        // them directly into the SQL string (consistent with all other paginated queries).
        $rows = Database::fetchAll(
            "SELECT id, uuid, type, title, message, data, is_read, read_at, created_at
             FROM notifications WHERE $whereSQL
             ORDER BY created_at DESC LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        $unreadCount = (int)Database::fetchOne(
            'SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND organization_id = ? AND is_read = 0',
            [$userId, $orgId]
        )['cnt'];

        Response::paginated($rows, $total, $page, $limit, ['unread_count' => $unreadCount]);
    }

    // PATCH /api/notifications/{id}/read
    public static function markRead(int $id): void {
        AuthMiddleware::requireAny();
        $userId = AuthMiddleware::userId();

        $notif = Database::fetchOne(
            'SELECT id FROM notifications WHERE id = ? AND user_id = ?', [$id, $userId]);
        if (!$notif) Response::notFound('Notification not found');

        Database::update('notifications', [
            'is_read' => 1,
            'read_at' => date('Y-m-d H:i:s'),
        ], 'id = ?', [$id]);

        Response::success(null, 'Notification marked as read');
    }

    // POST /api/notifications/read-all
    public static function markAllRead(): void {
        AuthMiddleware::requireAny();
        $userId = AuthMiddleware::userId();
        $orgId  = AuthMiddleware::orgId();

        Database::query(
            'UPDATE notifications SET is_read = 1, read_at = NOW()
             WHERE user_id = ? AND organization_id = ? AND is_read = 0',
            [$userId, $orgId]
        );

        Response::success(null, 'All notifications marked as read');
    }
}
