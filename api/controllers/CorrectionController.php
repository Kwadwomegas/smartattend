<?php
// ============================================================
// SmartAttend — Attendance Correction Request Controller
// ============================================================

class CorrectionController {

    // GET /api/corrections
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $role   = AuthMiddleware::role();
        $page   = max(1, (int)($_GET['page']   ?? 1));
        $limit  = min((int)($_GET['limit'] ?? DEFAULT_PER_PAGE), MAX_PER_PAGE);
        $offset = ($page - 1) * $limit;
        $status = $_GET['status'] ?? null;

        $where  = ['ac.organization_id = ?'];
        $params = [$orgId];

        // Employees see only their own
        if ($role === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if ($self) { $where[] = 'ac.employee_id = ?'; $params[] = $self['id']; }
        }

        if ($status) { $where[] = 'ac.status = ?'; $params[] = $status; }

        $whereSQL = implode(' AND ', $where);
        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM attendance_corrections ac WHERE $whereSQL", $params
        )['cnt'];

        $rows = Database::fetchAll(
            "SELECT ac.*,
                    e.first_name, e.last_name, e.staff_id, e.photo,
                    d.name AS dept_name,
                    ru.email AS reviewed_by_email,
                    al.check_in AS current_check_in,
                    al.check_out AS current_check_out,
                    al.status AS current_status
             FROM attendance_corrections ac
             JOIN employees e ON e.id = ac.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN users ru ON ru.id = ac.reviewed_by
             LEFT JOIN attendance_logs al ON al.id = ac.attendance_id
             WHERE $whereSQL
             ORDER BY ac.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // POST /api/corrections
    public static function store(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        // Employees can only submit for themselves
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self) Response::notFound('Employee profile not found');
            $body['employee_id'] = $self['id'];
        }

        $v = Validator::make($body, [
            'employee_id'      => 'required|numeric',
            'correction_date'  => 'required|date',
            'reason'           => 'required|min:10',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // FIX #17: correction_date must be in the past (or today) and within the
        // last 365 days. Future-date corrections make no sense, and very old ones
        // should be handled via a payroll amendment, not this tool.
        $corrTs  = strtotime($body['correction_date']);
        $today   = strtotime(date('Y-m-d'));
        $minDate = strtotime('-365 days');
        if ($corrTs === false || $corrTs > $today) {
            Response::error('Correction date cannot be in the future', 400);
        }
        if ($corrTs < $minDate) {
            Response::error('Correction date cannot be more than 365 days in the past. Contact payroll for older amendments.', 400);
        }

        $empId = (int)$body['employee_id'];

        // Verify employee belongs to org
        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        // Check for duplicate pending correction for the same date
        $dup = Database::fetchOne(
            'SELECT id FROM attendance_corrections WHERE employee_id = ? AND correction_date = ? AND status = ?',
            [$empId, $body['correction_date'], 'pending']
        );
        if ($dup) Response::error('A pending correction request already exists for this date', 409);

        // Fetch existing attendance log for reference
        $existing = Database::fetchOne(
            'SELECT id, check_in, check_out, status FROM attendance_logs WHERE employee_id = ? AND date = ?',
            [$empId, $body['correction_date']]
        );

        // Block only if the day is FULLY recorded already (both check-in and
        // check-out present) — a clock-in with no clock-out is exactly the
        // "missing clock-out" case this endpoint exists to fix, not a duplicate.
        if ($existing && !empty($existing['check_in']) && !empty($existing['check_out']) && $existing['status'] !== 'absent') {
            $checkInTime = date('H:i', strtotime($existing['check_in']));
            Response::error(
                "You already have a clock-in recorded for {$body['correction_date']} at {$checkInTime}. " .
                "Corrections are only for missing or unrecorded attendance. " .
                "If the time is wrong, please contact HR directly.",
                409
            );
        }

        $id = Database::insert('attendance_corrections', [
            'uuid'                  => Database::uuid(),
            'organization_id'       => $orgId,
            'employee_id'           => $empId,
            'attendance_id'         => $existing ? $existing['id'] : null,
            'correction_date'       => $body['correction_date'],
            'requested_check_in'    => !empty($body['requested_check_in'])  ? $body['requested_check_in']  : null,
            'requested_check_out'   => !empty($body['requested_check_out']) ? $body['requested_check_out'] : null,
            'reason'                => $body['reason'],
            'status'                => 'pending',
        ]);

        // Notify HR via notifications table
        $hrUsers = Database::fetchAll(
            "SELECT u.id FROM users u WHERE u.organization_id = ? AND u.role IN ('hr_manager','org_admin') AND u.is_active = 1",
            [$orgId]
        );
        foreach ($hrUsers as $hr) {
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => $hr['id'],
                'type'            => 'correction_request',
                'title'           => 'Attendance Correction Request',
                'message'         => "Employee #{$empId} submitted a correction for {$body['correction_date']}",
                'data'            => json_encode(['correction_id' => $id]),
            ]);
        }

        Response::success(['correction_id' => $id], 'Correction request submitted', 201);
    }

    // PATCH /api/corrections/{id}/review
    public static function review(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, ['status' => 'required|in:approved,rejected']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $corr = Database::fetchOne(
            'SELECT * FROM attendance_corrections WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$corr) Response::notFound('Correction request not found');
        if ($corr['status'] !== 'pending') Response::error('Request already reviewed', 400);

        // Atomic claim + transaction: only review if still pending (blocks two
        // reviewers both applying), and keep the status change and the
        // attendance_logs mutation all-or-nothing.
        Database::beginTransaction();
        try {
            $claimed = Database::update('attendance_corrections', [
                'status'      => $body['status'],
                'reviewed_by' => AuthMiddleware::userId(),
                'reviewed_at' => date('Y-m-d H:i:s'),
                'review_note' => $body['note'] ?? null,
            ], "id = ? AND organization_id = ? AND status = 'pending'", [$id, $orgId]);

            if ($claimed === 0) {
                Database::rollback();
                Response::error('Request already reviewed', 409);
            }

            // Apply correction to attendance_logs on approval
            if ($body['status'] === 'approved') {
                $attId    = $corr['attendance_id'];
                $checkIn  = $corr['requested_check_in']  ?: null;
                $checkOut = $corr['requested_check_out'] ?: null;

                if ($attId) {
                    // Update existing record. A correction may only supply ONE of
                    // check_in/check_out (e.g. a missing-clock-out correction where
                    // check_in was already on the record) — fall back to whatever's
                    // already there so work_hours is still computed correctly.
                    $current = Database::fetchOne(
                        'SELECT check_in, check_out FROM attendance_logs WHERE id = ?', [$attId]
                    );
                    $effectiveIn  = $checkIn  ?: ($current['check_in']  ?? null);
                    $effectiveOut = $checkOut ?: ($current['check_out'] ?? null);
                    $workHours = ($effectiveIn && $effectiveOut)
                        ? round((strtotime($effectiveOut) - strtotime($effectiveIn)) / 3600, 2)
                        : null;

                    $update = ['status' => 'present', 'verified_by' => AuthMiddleware::userId()];
                    if ($checkIn)  $update['check_in']  = $checkIn;
                    if ($checkOut) $update['check_out'] = $checkOut;
                    if ($workHours !== null) $update['work_hours'] = $workHours;
                    Database::update('attendance_logs', $update, 'id = ?', [$attId]);
                } else {
                    // Calculate work hours if both provided (brand-new record)
                    $workHours = null;
                    if ($checkIn && $checkOut) {
                        $workHours = round((strtotime($checkOut) - strtotime($checkIn)) / 3600, 2);
                    }
                    // Create new attendance record
                    Database::insert('attendance_logs', [
                        'uuid'            => Database::uuid(),
                        'organization_id' => $orgId,
                        'employee_id'     => $corr['employee_id'],
                        'date'            => $corr['correction_date'],
                        'check_in'        => $checkIn,
                        'check_out'       => $checkOut,
                        'work_hours'      => $workHours,
                        'status'          => 'present',
                        'verified_by'     => AuthMiddleware::userId(),
                    ]);
                }
            }

            Database::commit();
        } catch (\Throwable $e) {
            Database::rollback();
            throw $e;
        }

        // Notify the employee
        $empUser = Database::fetchOne(
            'SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?',
            [$corr['employee_id']]
        );
        if ($empUser) {
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => $empUser['id'],
                'type'            => 'correction_reviewed',
                'title'           => 'Correction Request ' . ucfirst($body['status']),
                'message'         => "Your attendance correction for {$corr['correction_date']} has been {$body['status']}",
                'data'            => json_encode(['correction_id' => $id]),
            ]);
        }

        Response::success(null, 'Correction request ' . $body['status']);
    }
}
