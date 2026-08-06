<?php
class ShiftController {

    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $rows = Database::fetchAll(
            'SELECT s.*, COUNT(e.id) AS assigned_count
             FROM shifts s
             LEFT JOIN employees e ON e.shift_id = s.id AND e.is_active = 1
             WHERE s.organization_id = ? AND s.is_active = 1
             GROUP BY s.id ORDER BY s.start_time',
            [$orgId]
        );
        Response::success($rows);
    }

    public static function store(): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $v = Validator::make($body, [
            'name'       => 'required|max:100',
            'start_time' => 'required',
            'end_time'   => 'required',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $id = Database::insert('shifts', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'name'            => $body['name'],
            'start_time'      => $body['start_time'],
            'end_time'        => $body['end_time'],
            'grace_period'    => $body['grace_period']    ?? 15,
            'early_departure' => $body['early_departure']  ?? 30,
            'is_overnight'    => (int)($body['is_overnight'] ?? 0),
            'is_active'       => 1,
        ]);
        Response::success(['id' => $id], 'Shift created', 201);
    }

    public static function update(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $shift = Database::fetchOne('SELECT id FROM shifts WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$shift) Response::notFound('Shift not found');
        Database::update('shifts', array_filter([
            'name'            => $body['name']            ?? null,
            'start_time'      => $body['start_time']      ?? null,
            'end_time'        => $body['end_time']        ?? null,
            'grace_period'    => $body['grace_period']    ?? null,
            'early_departure' => $body['early_departure'] ?? null,
            'is_overnight'    => isset($body['is_overnight']) ? (int)$body['is_overnight'] : null,
        ], fn($v) => $v !== null), 'id = ?', [$id]);
        Response::success(null, 'Shift updated');
    }

    public static function destroy(int $id): void {
        AuthMiddleware::requireAdmin();
        $orgId = AuthMiddleware::orgId();
        Database::query('UPDATE shifts SET is_active = 0 WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        Response::success(null, 'Shift deactivated');
    }
}
