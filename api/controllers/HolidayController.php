<?php
// ============================================================
// SmartAttend — Holiday Controller
// ============================================================

class HolidayController {

    // GET /api/holidays
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $year  = $_GET['year'] ?? date('Y');

        // Always include recurring holidays (they apply every year regardless of stored year)
        $rows = Database::fetchAll(
            'SELECT * FROM holidays
             WHERE organization_id = ? AND (YEAR(date) = ? OR is_recurring = 1)
             ORDER BY date ASC',
            [$orgId, $year]
        );

        // NOTE: do NOT HTTP-cache this list. A long cache made freshly-added
        // holidays invisible until the cache expired (the POST succeeds, but the
        // re-fetch returned the stale cached list). The payload is tiny anyway.
        Response::success($rows);
    }

    // POST /api/holidays
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'name' => 'required|max:120',
            'date' => 'required|date',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // Check for duplicate date
        $existing = Database::fetchOne(
            'SELECT id FROM holidays WHERE organization_id = ? AND date = ?',
            [$orgId, $body['date']]
        );
        if ($existing) Response::error('A holiday already exists on this date', 409);

        $id = Database::insert('holidays', [
            'organization_id' => $orgId,
            'name'            => $body['name'],
            'date'            => $body['date'],
            'is_recurring'    => (int)($body['is_recurring'] ?? 0),
        ]);

        Response::success(['holiday_id' => $id], 'Holiday added successfully', 201);
    }

    // PUT /api/holidays/{id}
    public static function update(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $holiday = Database::fetchOne(
            'SELECT id FROM holidays WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$holiday) Response::notFound('Holiday not found');

        $updateData = array_filter([
            'name'         => $body['name']         ?? null,
            'date'         => $body['date']         ?? null,
            'is_recurring' => isset($body['is_recurring']) ? (int)$body['is_recurring'] : null,
        ], fn($v) => $v !== null);

        if (!empty($updateData)) {
            Database::update('holidays', $updateData, 'id = ?', [$id]);
        }

        Response::success(null, 'Holiday updated successfully');
    }

    // DELETE /api/holidays/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $holiday = Database::fetchOne(
            'SELECT id FROM holidays WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$holiday) Response::notFound('Holiday not found');

        Database::query('DELETE FROM holidays WHERE id = ?', [$id]);
        Response::success(null, 'Holiday deleted successfully');
    }
}
