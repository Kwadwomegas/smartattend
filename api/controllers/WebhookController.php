<?php
// ============================================================
// SmartAttend — Webhook Configuration Controller
// ============================================================

class WebhookController {

    private const VALID_EVENTS = [
        'attendance.check_in', 'attendance.check_out',
        'leave.submitted', 'leave.approved', 'leave.rejected',
        'employee.created', 'employee.updated',
        'correction.approved', 'announcement.created',
    ];

    // GET /api/webhooks
    public static function index(): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $rows  = Database::fetchAll(
            'SELECT * FROM webhook_configs WHERE organization_id = ? ORDER BY created_at DESC',
            [$orgId]
        );
        // Mask secret
        foreach ($rows as &$r) {
            $r['secret'] = substr($r['secret'], 0, 6) . str_repeat('*', 26);
        }
        Response::success(['webhooks' => $rows, 'available_events' => self::VALID_EVENTS]);
    }

    // POST /api/webhooks
    public static function store(): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'name'   => 'required|max:100',
            'url'    => 'required',
            'events' => 'required',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        if (!filter_var($body['url'], FILTER_VALIDATE_URL)) {
            Response::error('Invalid URL', 422);
        }

        $events = is_array($body['events']) ? array_values(array_intersect($body['events'], self::VALID_EVENTS)) : [];
        if (empty($events)) Response::error('Select at least one valid event', 422);

        $secret = bin2hex(random_bytes(20));
        $id = Database::insert('webhook_configs', [
            'organization_id' => $orgId,
            'name'            => trim($body['name']),
            'url'             => trim($body['url']),
            'secret'          => $secret,
            'events'          => json_encode($events),
            'is_active'       => 1,
        ]);

        Response::success(['id' => $id, 'secret' => $secret], 'Webhook created', 201);
    }

    // PUT /api/webhooks/{id}
    public static function update(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $wh = Database::fetchOne(
            'SELECT id FROM webhook_configs WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$wh) Response::notFound('Webhook not found');

        $data = [];
        if (isset($body['name']))      $data['name']      = trim($body['name']);
        if (isset($body['url']))       $data['url']       = trim($body['url']);
        if (isset($body['is_active'])) $data['is_active'] = (int)$body['is_active'];
        if (isset($body['events']) && is_array($body['events'])) {
            $data['events'] = json_encode(array_values(array_intersect($body['events'], self::VALID_EVENTS)));
        }

        if (!empty($data)) Database::update('webhook_configs', $data, 'id = ?', [$id]);
        Response::success(null, 'Webhook updated');
    }

    // DELETE /api/webhooks/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $wh = Database::fetchOne(
            'SELECT id FROM webhook_configs WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$wh) Response::notFound('Webhook not found');
        Database::query('DELETE FROM webhook_configs WHERE id = ?', [$id]);
        Response::success(null, 'Webhook deleted');
    }

    // POST /api/webhooks/{id}/test
    public static function test(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $wh = Database::fetchOne(
            'SELECT * FROM webhook_configs WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$wh) Response::notFound('Webhook not found');

        $payload = [
            'event'     => 'webhook.test',
            'timestamp' => date('c'),
            'data'      => ['message' => 'SmartAttend webhook test ping'],
        ];
        $result = WebhookDispatcher::sendOne($wh, $payload);
        Response::success(['status' => $result['status'], 'body' => substr($result['body'] ?? '', 0, 500)],
            $result['ok'] ? 'Test delivered' : 'Test failed');
    }
}
