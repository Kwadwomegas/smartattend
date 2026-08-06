<?php
// ============================================================
// SmartAttend — Scheduled Report Controller
// ============================================================

class ScheduledReportController {

    private const VALID_TYPES = ['daily','late','absentee','overtime','leave'];

    // GET /api/scheduled-reports
    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $rows  = Database::fetchAll(
            'SELECT sr.*, CONCAT(e.first_name," ",e.last_name) AS created_by_name
             FROM scheduled_reports sr
             LEFT JOIN employees e ON e.user_id = sr.created_by
             WHERE sr.organization_id = ?
             ORDER BY sr.created_at DESC',
            [$orgId]
        );
        Response::success(['reports' => $rows, 'valid_types' => self::VALID_TYPES]);
    }

    // POST /api/scheduled-reports
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'name'        => 'required|max:100',
            'report_type' => 'required',
            'frequency'   => 'required|in:daily,weekly,monthly',
            'send_time'   => 'required',
            'recipients'  => 'required',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        if (!in_array($body['report_type'], self::VALID_TYPES, true)) {
            Response::error('Invalid report type', 422);
        }

        $recipients = is_array($body['recipients'])
            ? array_filter($body['recipients'], fn($e) => filter_var($e, FILTER_VALIDATE_EMAIL))
            : [];
        if (empty($recipients)) Response::error('At least one valid email recipient is required', 422);

        $id = Database::insert('scheduled_reports', [
            'organization_id' => $orgId,
            'name'            => trim($body['name']),
            'report_type'     => $body['report_type'],
            'frequency'       => $body['frequency'],
            'day_of_week'     => $body['day_of_week']    ?? null,
            'day_of_month'    => $body['day_of_month']   ?? null,
            'send_time'       => $body['send_time'],
            'recipients'      => json_encode(array_values($recipients)),
            'is_active'       => 1,
            'created_by'      => $userId,
        ]);

        Response::success(['id' => $id], 'Scheduled report created', 201);
    }

    // PUT /api/scheduled-reports/{id}
    public static function update(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $sr = Database::fetchOne(
            'SELECT id FROM scheduled_reports WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$sr) Response::notFound('Scheduled report not found');

        $data = [];
        foreach (['name','report_type','frequency','day_of_week','day_of_month','send_time','is_active'] as $f) {
            if (array_key_exists($f, $body)) $data[$f] = $body[$f];
        }
        if (!empty($body['recipients']) && is_array($body['recipients'])) {
            $data['recipients'] = json_encode(array_values(
                array_filter($body['recipients'], fn($e) => filter_var($e, FILTER_VALIDATE_EMAIL))
            ));
        }
        if (!empty($data)) Database::update('scheduled_reports', $data, 'id = ?', [$id]);
        Response::success(null, 'Scheduled report updated');
    }

    // DELETE /api/scheduled-reports/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $sr = Database::fetchOne(
            'SELECT id FROM scheduled_reports WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$sr) Response::notFound('Scheduled report not found');
        Database::query('DELETE FROM scheduled_reports WHERE id = ?', [$id]);
        Response::success(null, 'Scheduled report deleted');
    }
}
