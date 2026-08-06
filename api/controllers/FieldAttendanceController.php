<?php
// ============================================================
// SmartAttend — Field Attendance Request Controller
// Temporary field-assignment permission for non-field workers.
// An approved request lets the employee clock in/out remotely
// (outside their geofence) on the approved date, up to its end_time.
// ============================================================

class FieldAttendanceController {

    // GET /api/field-attendance
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $role   = AuthMiddleware::role();
        $page   = max(1, (int)($_GET['page']  ?? 1));
        $limit  = min((int)($_GET['limit'] ?? DEFAULT_PER_PAGE), MAX_PER_PAGE);
        $offset = ($page - 1) * $limit;
        $status = $_GET['status'] ?? null;
        $scope  = $_GET['scope']  ?? null;   // 'active' | 'completed' | null

        $where  = ['far.organization_id = ?'];
        $params = [$orgId];

        // Employees see only their own
        if ($role === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if ($self) { $where[] = 'far.employee_id = ?'; $params[] = $self['id']; }
        }

        if ($status) { $where[] = 'far.status = ?'; $params[] = $status; }

        // Active = approved & date is today; Completed = approved & date in the past
        if ($scope === 'active') {
            $where[] = "far.status = 'approved' AND far.request_date = CURDATE()";
        } elseif ($scope === 'completed') {
            $where[] = "far.status = 'approved' AND far.request_date < CURDATE()";
        }

        $whereSQL = implode(' AND ', $where);
        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM field_attendance_requests far WHERE $whereSQL", $params
        )['cnt'];

        $rows = Database::fetchAll(
            "SELECT far.*,
                    e.first_name, e.last_name, e.staff_id, e.photo,
                    d.name AS dept_name,
                    ru.email AS reviewed_by_email,
                    al.id AS attendance_id,
                    al.check_in, al.check_out,
                    al.check_in_lat, al.check_in_lng, al.check_in_address,
                    al.check_out_lat, al.check_out_lng, al.check_out_address,
                    al.status AS attendance_status
             FROM field_attendance_requests far
             JOIN employees e ON e.id = far.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN users ru ON ru.id = far.reviewed_by
             LEFT JOIN attendance_logs al
                    ON al.field_request_id = far.id
             WHERE $whereSQL
             ORDER BY far.request_date DESC, far.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // GET /api/field-attendance/stats
    // Counts for the "Field Attendance Requests" dashboard section.
    public static function stats(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();

        $row = Database::fetchOne(
            "SELECT
                SUM(CASE WHEN status = 'pending'        THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN status = 'info_requested' THEN 1 ELSE 0 END) AS info_requested,
                SUM(CASE WHEN status = 'approved'       THEN 1 ELSE 0 END) AS approved,
                SUM(CASE WHEN status = 'rejected'       THEN 1 ELSE 0 END) AS rejected,
                SUM(CASE WHEN status = 'approved' AND request_date = CURDATE() THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN status = 'approved' AND request_date <  CURDATE() THEN 1 ELSE 0 END) AS completed
             FROM field_attendance_requests
             WHERE organization_id = ?",
            [$orgId]
        );

        // Normalise NULLs (no rows) to 0
        foreach (['pending','info_requested','approved','rejected','active','completed'] as $k) {
            $row[$k] = (int)($row[$k] ?? 0);
        }

        Response::success($row);
    }

    // POST /api/field-attendance
    public static function store(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        // Employees submit for themselves — resolve employee_id from JWT so it
        // cannot be spoofed. HR/managers may submit on behalf of an employee.
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self) Response::notFound('Employee profile not found. Contact HR.');
            $body['employee_id'] = $self['id'];
        }

        $v = Validator::make($body, [
            'employee_id'       => 'required|numeric',
            'request_date'      => 'required|date',
            'start_time'        => 'required',
            'end_time'          => 'required',
            'reason'            => 'required|min:10',
            'expected_location' => 'required|min:3',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $empId = (int)$body['employee_id'];

        // Verify employee belongs to org (for HR-on-behalf submissions)
        $emp = Database::fetchOne(
            'SELECT id, supervisor_id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        // ── Validate date & time window ──────────────────────────────────────
        $today  = date('Y-m-d');
        if ($body['request_date'] < $today) {
            Response::error('Field assignment date cannot be in the past', 400);
        }
        $start = self::normalizeTime($body['start_time']);
        $end   = self::normalizeTime($body['end_time']);
        if ($start === null || $end === null) {
            Response::error('Invalid start or end time', 400);
        }
        if ($end <= $start) {
            Response::error('End time must be after start time', 400);
        }

        // Block duplicate pending/approved request for the same date
        $dup = Database::fetchOne(
            "SELECT id FROM field_attendance_requests
             WHERE employee_id = ? AND request_date = ?
               AND status IN ('pending','info_requested','approved')",
            [$empId, $body['request_date']]
        );
        if ($dup) {
            Response::error('You already have an active field-attendance request for this date', 409);
        }

        $supervisorId = $emp['supervisor_id'] ?? null;

        $id = Database::insert('field_attendance_requests', [
            'uuid'              => Database::uuid(),
            'organization_id'   => $orgId,
            'employee_id'       => $empId,
            'supervisor_id'     => $supervisorId,
            'request_date'      => $body['request_date'],
            'start_time'        => $start,
            'end_time'          => $end,
            'reason'            => $body['reason'],
            'expected_location' => substr(trim($body['expected_location']), 0, 500),
            'notes'             => !empty($body['notes']) ? substr(trim($body['notes']), 0, 1000) : null,
            'status'            => 'pending',
        ]);

        // Notify HR + Admins immediately
        self::notifyReviewers(
            $orgId,
            'field_attendance_request',
            'Field Attendance Request',
            "A field-attendance request for {$body['request_date']} is awaiting your review",
            ['field_request_id' => $id]
        );

        // Audit
        self::audit($orgId, 'field_attendance.submit', $id, [
            'employee_id'  => $empId,
            'request_date' => $body['request_date'],
            'start_time'   => $start,
            'end_time'     => $end,
        ]);

        Response::success(['field_request_id' => $id], 'Field attendance request submitted', 201);
    }

    // PATCH /api/field-attendance/{id}/review
    // HR/Admin: approve | reject | info_requested
    public static function review(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, ['status' => 'required|in:approved,rejected,info_requested']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // "Request more info" must carry a note explaining what's needed
        if ($body['status'] === 'info_requested' && empty(trim($body['note'] ?? ''))) {
            Response::error('Please add a note describing the information you need', 400);
        }

        $req = Database::fetchOne(
            'SELECT * FROM field_attendance_requests WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$req) Response::notFound('Field attendance request not found');
        if (!in_array($req['status'], ['pending', 'info_requested'], true)) {
            Response::error('This request has already been reviewed', 400);
        }

        // Atomic claim: only review if still in a reviewable state.
        $claimed = Database::update('field_attendance_requests', [
            'status'      => $body['status'],
            'reviewed_by' => AuthMiddleware::userId(),
            'reviewed_at' => date('Y-m-d H:i:s'),
            'review_note' => $body['note'] ?? null,
        ], "id = ? AND organization_id = ? AND status IN ('pending','info_requested')", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This request has already been reviewed', 409);
        }

        // Notify the employee of the decision
        $empUser = Database::fetchOne(
            'SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?',
            [$req['employee_id']]
        );
        if ($empUser) {
            $verbMap = [
                'approved'       => 'approved — you may now clock in/out from the field on ' . $req['request_date'],
                'rejected'       => 'rejected',
                'info_requested' => 'returned with a request for more information',
            ];
            self::notify(
                $orgId, $empUser['id'], 'field_attendance_update',
                'Field Attendance Request ' . ucfirst(str_replace('_', ' ', $body['status'])),
                "Your field-attendance request for {$req['request_date']} was {$verbMap[$body['status']]}.",
                ['field_request_id' => $id]
            );
        }

        // Audit
        self::audit($orgId, 'field_attendance.review', $id, [
            'status' => $body['status'],
            'note'   => $body['note'] ?? null,
        ]);

        Response::success(null, 'Field attendance request ' . str_replace('_', ' ', $body['status']));
    }

    // PATCH /api/field-attendance/{id}/respond
    // Employee responds to an "info_requested" status → back to pending queue.
    public static function respond(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $req = Database::fetchOne(
            'SELECT far.*, e.user_id FROM field_attendance_requests far
             JOIN employees e ON e.id = far.employee_id
             WHERE far.id = ? AND far.organization_id = ?',
            [$id, $orgId]
        );
        if (!$req) Response::notFound('Field attendance request not found');

        // Only the owning employee (or HR+) may respond
        if (AuthMiddleware::role() === 'employee' && (int)$req['user_id'] !== AuthMiddleware::userId()) {
            Response::forbidden('You can only update your own requests');
        }
        if ($req['status'] !== 'info_requested') {
            Response::error('This request is not awaiting additional information', 400);
        }
        $note = trim($body['notes'] ?? '');
        if ($note === '') Response::error('Please provide the requested information', 400);

        // Append the response to existing notes and re-queue for review.
        // Atomic claim guards against a concurrent review/cancel.
        $merged = trim(($req['notes'] ? $req['notes'] . "\n\n" : '') . '[Response] ' . substr($note, 0, 1000));
        $claimed = Database::update('field_attendance_requests', [
            'notes'  => substr($merged, 0, 2000),
            'status' => 'pending',
        ], "id = ? AND organization_id = ? AND status = 'info_requested'", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This request is no longer awaiting additional information', 409);
        }

        self::notifyReviewers(
            $orgId,
            'field_attendance_request',
            'Field Attendance Request Updated',
            "An employee provided additional information for their field-attendance request ({$req['request_date']})",
            ['field_request_id' => $id]
        );

        self::audit($orgId, 'field_attendance.respond', $id, ['notes' => $note]);

        Response::success(null, 'Information submitted — request returned to the review queue');
    }

    // PATCH /api/field-attendance/{id}/cancel
    public static function cancel(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $role  = AuthMiddleware::role();

        $req = Database::fetchOne(
            'SELECT far.*, e.user_id FROM field_attendance_requests far
             JOIN employees e ON e.id = far.employee_id
             WHERE far.id = ? AND far.organization_id = ?',
            [$id, $orgId]
        );
        if (!$req) Response::notFound('Field attendance request not found');

        if ($role === 'employee' && (int)$req['user_id'] !== AuthMiddleware::userId()) {
            Response::forbidden('You can only cancel your own requests');
        }
        // Once approved (or rejected) the request is final and cannot be cancelled.
        if (!in_array($req['status'], ['pending', 'info_requested'], true)) {
            Response::error('This request has already been ' . str_replace('_', ' ', $req['status']) . ' and can no longer be cancelled.', 400);
        }

        // Atomic claim: only cancel if still in a cancellable state.
        $claimed = Database::update('field_attendance_requests', [
            'status'      => 'cancelled',
            'reviewed_by' => AuthMiddleware::userId(),
            'reviewed_at' => date('Y-m-d H:i:s'),
            'review_note' => 'Cancelled by ' . $role,
        ], "id = ? AND organization_id = ? AND status IN ('pending','info_requested')", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This request can no longer be cancelled — it was just actioned.', 409);
        }

        self::audit($orgId, 'field_attendance.cancel', $id, []);
        Response::success(null, 'Field attendance request cancelled');
    }

    /* ================================================================
       PRIVATE HELPERS
    ================================================================ */

    /** Normalise "HH:MM" or "HH:MM:SS" to "HH:MM:SS"; null if invalid. */
    private static function normalizeTime(string $t): ?string {
        $t = trim($t);
        if (preg_match('/^([01]\d|2[0-3]):([0-5]\d)(:([0-5]\d))?$/', $t, $m)) {
            return sprintf('%s:%s:%s', $m[1], $m[2], $m[4] ?? '00');
        }
        return null;
    }

    /** Notify all HR managers + org admins in the organisation. */
    private static function notifyReviewers(int $orgId, string $type, string $title, string $msg, array $data = []): void {
        $reviewers = Database::fetchAll(
            "SELECT id FROM users
             WHERE organization_id = ? AND role IN ('hr_manager','org_admin') AND is_active = 1",
            [$orgId]
        );
        foreach ($reviewers as $r) {
            self::notify($orgId, (int)$r['id'], $type, $title, $msg, $data);
        }
    }

    private static function notify(int $orgId, int $userId, string $type, string $title, string $msg, array $data = []): void {
        Database::insert('notifications', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'user_id'         => $userId,
            'type'            => $type,
            'title'           => $title,
            'message'         => $msg,
            'data'            => $data ? json_encode($data) : null,
        ]);
    }

    private static function audit(int $orgId, string $action, int $modelId, array $values): void {
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => $action,
            'model'           => 'field_attendance_requests',
            'model_id'        => $modelId,
            'new_values'      => json_encode($values),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);
    }
}
