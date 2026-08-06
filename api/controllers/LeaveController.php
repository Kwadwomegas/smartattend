<?php
// ============================================================
// SmartAttend — Leave Controller
// ============================================================

class LeaveController {

    // GET /api/leaves
    public static function index(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $role   = AuthMiddleware::role();
        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? DEFAULT_PER_PAGE), MAX_PER_PAGE);
        $offset = ($page - 1) * $limit;
        $status = $_GET['status'] ?? null;

        $where  = ['lr.organization_id = ?'];
        $params = [$orgId];

        // Employees see only their own
        if ($role === 'employee') {
            $self = Database::fetchOne('SELECT id FROM employees WHERE user_id = ?', [AuthMiddleware::userId()]);
            if ($self) { $where[] = 'lr.employee_id = ?'; $params[] = $self['id']; }
        }

        // Supervisor queue: show only subordinates' pending_supervisor requests
        if (!empty($_GET['supervisor_queue']) && in_array($role, ['supervisor','hr_manager','org_admin','super_admin'], true)) {
            $selfEmp = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if ($selfEmp) {
                $where[] = 'e.supervisor_id = ?';
                $params[] = $selfEmp['id'];
                $where[] = "lr.status = 'pending_supervisor'";
            }
        }

        if ($status) { $where[] = 'lr.status = ?'; $params[] = $status; }

        $whereSQL = implode(' AND ', $where);
        $total = (int)Database::fetchOne("SELECT COUNT(*) AS cnt FROM leave_requests lr WHERE $whereSQL", $params)['cnt'];

        $rows = Database::fetchAll(
            "SELECT lr.*, e.first_name, e.last_name, e.staff_id, e.photo,
                    d.name AS dept_name,
                    CONCAT(ru.email) AS reviewed_by_email
             FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN users ru ON ru.id = lr.reviewed_by
             WHERE $whereSQL
             ORDER BY lr.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // POST /api/leaves
    public static function store(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();

        // Support both JSON and multipart/form-data (for file uploads)
        $ct   = $_SERVER['CONTENT_TYPE'] ?? '';
        $body = (stripos($ct, 'multipart/form-data') !== false)
            ? $_POST
            : (json_decode(file_get_contents('php://input'), true) ?? []);

        // Employees submit their own leave — resolve employee_id from JWT so they
        // cannot spoof another employee's ID. HR/managers explicitly pick an employee.
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self) Response::notFound('Employee profile not found. Contact HR.');
            $body['employee_id'] = $self['id'];
        }

        // end_date is the authoritative input. num_days is accepted for backward
        // compatibility but is always recomputed server-side from the date range
        // so weekends and holidays can never be charged against the balance.
        $hasEnd = !empty($body['end_date']);
        $v = Validator::make($body, [
            'employee_id' => 'required|numeric',
            'leave_type'  => 'required|in:annual,sick,casual,maternity,paternity,emergency,unpaid,other',
            'start_date'  => 'required|date',
            'reason'      => 'required|min:10',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());
        if (!$hasEnd && empty($body['num_days'])) {
            Response::error('Provide an end date for the leave', 422);
        }

        $empId = (int)$body['employee_id'];

        // For HR/supervisors submitting on behalf of another employee, verify
        // that employee belongs to the same organisation and is active.
        if (AuthMiddleware::role() !== 'employee') {
            $empExists = Database::fetchOne(
                'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
                [$empId, $orgId]
            );
            if (!$empExists) Response::notFound('Employee not found');
        }

        $start = new DateTime($body['start_date']);

        // ── Load org holidays for working-day calculation ──────────────────────
        // Cover the whole window: an explicit end date, else a generous projection.
        $numDaysHint = max(1, (int)($body['num_days'] ?? 1));
        if ($hasEnd) {
            $endInput = new DateTime($body['end_date']);
            if ($endInput < $start) Response::error('End date cannot be before the start date', 400);
            if ((int)$endInput->diff($start)->days > 366) {
                Response::error('Leave period cannot exceed 366 days.', 400);
            }
            $windowEnd = clone $endInput;
        } else {
            $windowEnd = (clone $start)->modify('+' . ($numDaysHint * 4 + 60) . ' days');
        }

        $holidayRows = Database::fetchAll(
            'SELECT date, is_recurring FROM holidays
             WHERE organization_id = ?
               AND (
                     (is_recurring = 0 AND date BETWEEN ? AND ?)
                  OR  is_recurring = 1
               )',
            [$orgId, $body['start_date'], $windowEnd->format('Y-m-d')]
        );

        $holidayDates = [];   // exact YYYY-MM-DD  →  true
        $recurringMD  = [];   // MM-DD (any year)  →  true

        foreach ($holidayRows as $h) {
            if ($h['is_recurring']) {
                $recurringMD[substr($h['date'], 5)] = true;   // 'MM-DD'
            } else {
                $holidayDates[$h['date']] = true;
            }
        }

        // Helper: is a given DateTime a working day?
        $isWorkingDay = static function (DateTime $d) use ($holidayDates, $recurringMD): bool {
            $dow = (int)$d->format('w');           // 0 = Sun, 6 = Sat
            if ($dow === 0 || $dow === 6) return false;
            if (isset($holidayDates[$d->format('Y-m-d')])) return false;
            if (isset($recurringMD[$d->format('m-d')])) return false;
            return true;
        };

        // Validate that the start date itself is a working day
        if (!$isWorkingDay($start)) {
            $startDow = (int)$start->format('w');
            if ($startDow === 0 || $startDow === 6) {
                Response::error('Start date falls on a weekend. Please choose a working day.', 400);
            }
            Response::error('Start date falls on a public holiday. Please choose a working day.', 400);
        }

        if ($hasEnd) {
            // Count only the working days within [start, end] (weekends/holidays excluded)
            $end  = clone $endInput;
            $days = 0;
            for ($d = clone $start; $d <= $end; $d->modify('+1 day')) {
                if ($isWorkingDay($d)) $days++;
            }
            if ($days < 1) {
                Response::error('The selected range contains no working days (weekends/holidays only).', 400);
            }
        } else {
            // Legacy path: walk forward num_days working days to find the end date
            $numDays = $numDaysHint;
            $current = clone $start;
            $counted = 0;
            $end     = clone $start;
            $maxIter = $numDays * 4 + 60;

            while ($maxIter-- > 0) {
                if ($isWorkingDay($current)) {
                    $counted++;
                    if ($counted === $numDays) { $end = clone $current; break; }
                }
                $current->modify('+1 day');
            }
            if ($counted < $numDays) {
                error_log("[SmartAttend] Working-day walker exhausted for employee {$empId}: requested {$numDays} days from {$body['start_date']}");
                Response::serverError('Could not calculate end date — too many consecutive non-working days in the requested range.');
            }
            $days = $numDays;
        }

        // Check leave balance (auto-provisions the current year's row if missing)
        $balance = self::_ensureBalance($orgId, $empId, date('Y'));

        // Check leave balance for all tracked types
        if ($balance) {
            $checks = [
                'annual'    => ['annual_total',    'annual_used',    'Annual'],
                'sick'      => ['sick_total',      'sick_used',      'Sick'],
                'casual'    => ['casual_total',    'casual_used',    'Casual'],
                'emergency' => ['emergency_total', 'emergency_used', 'Emergency'],
            ];
            $type = $body['leave_type'];
            if (isset($checks[$type])) {
                [$totalCol, $usedCol, $label] = $checks[$type];
                $remaining = ($balance[$totalCol] ?? 0) - ($balance[$usedCol] ?? 0);
                if ($days > $remaining) {
                    Response::error("Insufficient {$label} leave balance. Remaining: {$remaining} day(s)", 400);
                }
            }
            // unpaid, maternity, paternity, other — no balance cap (accepted without limit)
        }

        // ── Multi-level approval: find supervisor ──────────────────
        $empFull = Database::fetchOne(
            'SELECT supervisor_id FROM employees WHERE id = ?', [$empId]
        );
        $supervisorId = $empFull['supervisor_id'] ?? null;

        // If supervisor exists → status = pending_supervisor, else → pending (HR queue)
        $initialStatus = $supervisorId ? 'pending_supervisor' : 'pending';

        // Handle optional file attachment
        $attachmentPath = null;
        if (!empty($_FILES['attachment']) && $_FILES['attachment']['error'] === UPLOAD_ERR_OK) {
            // Map each accepted MIME to a safe extension. The saved extension is
            // derived from the validated content type, never the user filename,
            // so a polyglot named ".php" can't land an executable extension.
            $mimeExt = [
                'application/pdf'  => 'pdf',
                'image/jpeg'       => 'jpg',
                'image/png'        => 'png',
                'application/msword' => 'doc',
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
            ];
            $finfo = finfo_open(FILEINFO_MIME_TYPE);
            $mime  = finfo_file($finfo, $_FILES['attachment']['tmp_name']);
            finfo_close($finfo);
            if (!isset($mimeExt[$mime])) {
                Response::error('Invalid file type. Allowed: PDF, JPG, PNG, DOC, DOCX', 422);
            }
            if ($_FILES['attachment']['size'] > 5 * 1024 * 1024) {
                Response::error('File too large. Maximum 5 MB', 422);
            }
            $ext  = $mimeExt[$mime];
            $name = "leave_{$empId}_" . time() . '_' . bin2hex(random_bytes(4)) . '.' . $ext;
            $dest = __DIR__ . '/../../uploads/leave_attachments/' . $name;
            if (!move_uploaded_file($_FILES['attachment']['tmp_name'], $dest)) {
                Response::serverError('Failed to save attachment');
            }
            $attachmentPath = 'uploads/leave_attachments/' . $name;
        }

        $id = Database::insert('leave_requests', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'employee_id'     => $empId,
            'supervisor_id'   => $supervisorId,
            'leave_type'      => $body['leave_type'],
            'start_date'      => $body['start_date'],
            'end_date'        => $end->format('Y-m-d'),
            'days'            => $days,
            'reason'          => $body['reason'],
            'attachment'      => $attachmentPath,
            'status'          => $initialStatus,
        ]);

        // Notify supervisor or HR
        if ($supervisorId) {
            $supUser = Database::fetchOne(
                'SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?',
                [$supervisorId]
            );
            if ($supUser) {
                Database::insert('notifications', [
                    'uuid'            => Database::uuid(),
                    'organization_id' => $orgId,
                    'user_id'         => $supUser['id'],
                    'type'            => 'leave_supervisor_review',
                    'title'           => 'Leave Request Awaiting Your Review',
                    'message'         => "An employee has requested leave from {$body['start_date']} to {$end->format('Y-m-d')}",
                    'data'            => json_encode(['leave_id' => $id]),
                ]);
            }
        }

        Response::success(['leave_id' => $id], 'Leave request submitted successfully', 201);
    }

    // PATCH /api/leaves/{id}/review
    public static function review(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, ['status' => 'required|in:approved,rejected']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $leave = Database::fetchOne(
            'SELECT * FROM leave_requests WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$leave) Response::notFound('Leave request not found');
        if ($leave['status'] !== 'pending') Response::error('Leave request already reviewed', 400);

        // Prevent self-approval: HR cannot approve their own leave
        $selfEmp = Database::fetchOne(
            'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
            [AuthMiddleware::userId(), $orgId]
        );
        if ($selfEmp && (int)$selfEmp['id'] === (int)$leave['employee_id']) {
            Response::error('You cannot review your own leave request. Ask another HR manager or admin.', 403);
        }

        // Atomic + transactional: the conditional UPDATE claims the request only if
        // it is still pending (prevents two reviewers both approving → double balance
        // deduction), and the transaction keeps the status change, balance deduction,
        // and on_leave inserts all-or-nothing.
        Database::beginTransaction();
        try {
            $claimed = Database::update('leave_requests', [
                'status'      => $body['status'],
                'reviewed_by' => AuthMiddleware::userId(),
                'reviewed_at' => date('Y-m-d H:i:s'),
                'review_note' => $body['note'] ?? null,
            ], "id = ? AND organization_id = ? AND status = 'pending'", [$id, $orgId]);

            if ($claimed === 0) {
                Database::rollback();
                Response::error('Leave request already reviewed', 409);
            }

            if ($body['status'] === 'approved') {
                // 1) Deduct leave balance for ALL tracked leave types.
                //    Ensure the current year's balance row exists first so the
                //    deduction is never silently lost after a year rollover.
                $balCol = self::_balanceColumn($leave['leave_type']);
                if ($balCol) {
                    self::_ensureBalance($orgId, (int)$leave['employee_id'], date('Y'));
                    Database::query(
                        "UPDATE leave_balances SET {$balCol} = {$balCol} + ? WHERE employee_id = ? AND year = ?",
                        [$leave['days'], $leave['employee_id'], date('Y')]
                    );
                }

                // 2) Mark attendance as on_leave for ALL leave types (not just annual).
                //    Skips weekends, org holidays, and dates that already have a record
                //    (e.g. employee clocked in before leave started).
                self::_insertOnLeaveAttendance($orgId, $leave);
            }

            Database::commit();
        } catch (\Throwable $e) {
            Database::rollback();
            throw $e;
        }

        Response::success(null, 'Leave request ' . $body['status']);
    }

    // PATCH /api/leaves/{id}/cancel
    public static function cancel(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();

        $leave = Database::fetchOne(
            'SELECT lr.*, e.user_id FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             WHERE lr.id = ? AND lr.organization_id = ?',
            [$id, $orgId]
        );
        if (!$leave) Response::notFound('Leave request not found');

        // Employees can only cancel their own; supervisors+ can cancel any
        $role = AuthMiddleware::role();
        if ($role === 'employee') {
            if ((int)$leave['user_id'] !== AuthMiddleware::userId()) {
                Response::forbidden('You can only cancel your own leave requests');
            }
        }

        // Only requests still awaiting a decision may be cancelled. Once a leave is
        // approved (or rejected) it is final and cannot be cancelled — the balance
        // deduction and on_leave records stand.
        if (!in_array($leave['status'], ['pending', 'pending_supervisor', 'returned'], true)) {
            Response::error('This leave has already been ' . $leave['status'] . ' and can no longer be cancelled.', 400);
        }

        // Atomic claim: only cancel if the status is still one of the cancellable
        // states, so a concurrent approval/cancel can't race this write.
        $claimed = Database::update('leave_requests', [
            'status'      => 'cancelled',
            'reviewed_by' => AuthMiddleware::userId(),
            'reviewed_at' => date('Y-m-d H:i:s'),
            'review_note' => 'Cancelled by ' . $role,
        ], "id = ? AND organization_id = ? AND status IN ('pending','pending_supervisor','returned')", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This leave can no longer be cancelled — it was just actioned.', 409);
        }

        Response::success(null, 'Leave request cancelled');
    }

    // GET /api/leaves/team-queue
    // Returns whether the current user supervises anyone + their team's
    // pending_supervisor requests. Works for employee-role supervisors (HoDs)
    // who use the employee portal rather than the admin dashboard.
    public static function teamQueue(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();

        $self = Database::fetchOne(
            'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
            [AuthMiddleware::userId(), $orgId]
        );
        if (!$self) { Response::success(['is_supervisor' => false, 'pending' => []]); return; }

        $subCount = (int)Database::fetchOne(
            'SELECT COUNT(*) AS c FROM employees WHERE supervisor_id = ? AND is_active = 1',
            [$self['id']]
        )['c'];

        $pending = Database::fetchAll(
            "SELECT lr.id, lr.leave_type, lr.start_date, lr.end_date, lr.days, lr.reason,
                    lr.status, lr.created_at, lr.attachment,
                    e.first_name, e.last_name, e.staff_id, e.photo, d.name AS dept_name
             FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE lr.organization_id = ? AND e.supervisor_id = ? AND lr.status = 'pending_supervisor'
             ORDER BY lr.created_at DESC",
            [$orgId, $self['id']]
        );

        Response::success([
            'is_supervisor' => $subCount > 0,
            'pending'       => $pending,
            'pending_count' => count($pending),
        ]);
    }

    // PATCH /api/leaves/{id}/supervisor-review
    public static function supervisorReview(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $role  = AuthMiddleware::role();

        // Supervisors, HR, admin — or an employee-role HoD who is the assigned
        // supervisor (verified below) — can act at the supervisor level.
        if (!in_array($role, ['employee','supervisor','hr_manager','org_admin','super_admin'], true)) {
            Response::forbidden('Supervisor or HR role required');
        }

        $body = json_decode(file_get_contents('php://input'), true) ?? [];
        $v = Validator::make($body, ['status' => 'required|in:approved,rejected,returned']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        if (in_array($body['status'], ['rejected', 'returned'], true)) {
            if (empty(trim($body['note'] ?? ''))) {
                Response::error('A comment is required when rejecting or returning a leave request', 422);
            }
        }

        $leave = Database::fetchOne(
            'SELECT lr.*, e.supervisor_id FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             WHERE lr.id = ? AND lr.organization_id = ?',
            [$id, $orgId]
        );
        if (!$leave) Response::notFound('Leave request not found');
        if ($leave['status'] !== 'pending_supervisor') {
            Response::error('Leave request is not awaiting supervisor review', 400);
        }

        // Verify a supervisor / employee-HoD is actually the assigned supervisor.
        // HR and admins may review any request in their org.
        if (in_array($role, ['employee', 'supervisor'], true)) {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self || (int)$leave['supervisor_id'] !== (int)$self['id']) {
                Response::forbidden('You are not the assigned supervisor for this employee');
            }
        }

        $statusMap = [
            'approved' => 'pending',
            'rejected' => 'rejected',
            'returned' => 'returned',
        ];

        // Atomic claim: only transition if still awaiting supervisor review, so two
        // reviewers (or a double-click) can't both act on the same request.
        $now = date('Y-m-d H:i:s');
        $claimed = Database::update('leave_requests', [
            'supervisor_reviewed_by' => AuthMiddleware::userId(),
            'supervisor_reviewed_at' => $now,
            'supervisor_note'        => $body['note'] ?? null,
            'status'                 => $statusMap[$body['status']],
        ], "id = ? AND organization_id = ? AND status = 'pending_supervisor'", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('Leave request is no longer awaiting supervisor review', 409);
        }

        // If supervisor approved → notify HR
        if ($body['status'] === 'approved') {
            $hrUsers = Database::fetchAll(
                "SELECT u.id FROM users u WHERE u.organization_id = ? AND u.role IN ('hr_manager','org_admin') AND u.is_active = 1",
                [$orgId]
            );
            foreach ($hrUsers as $hr) {
                Database::insert('notifications', [
                    'uuid'            => Database::uuid(),
                    'organization_id' => $orgId,
                    'user_id'         => $hr['id'],
                    'type'            => 'leave_request',
                    'title'           => 'Leave Request Awaiting HR Approval',
                    'message'         => "A leave request (supervisor pre-approved) is pending your final review",
                    'data'            => json_encode(['leave_id' => $id]),
                ]);
            }
        }

        // Notify employee of supervisor decision
        $empUser = Database::fetchOne(
            'SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?',
            [$leave['employee_id']]
        );
        if ($empUser) {
            $verbMap = [
                'approved' => 'approved by supervisor (pending HR)',
                'rejected' => 'rejected by supervisor',
                'returned' => 'returned for correction by supervisor',
            ];
            $verb = $verbMap[$body['status']];
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => $empUser['id'],
                'type'            => 'leave_update',
                'title'           => 'Leave Request Update',
                'message'         => "Your leave request has been $verb",
                'data'            => json_encode(['leave_id' => $id]),
            ]);
        }

        Response::success(null, 'Supervisor review recorded');
    }

    // GET /api/leaves/calendar
    // Returns approved+pending leaves formatted as calendar events
    // ?month=5&year=2026&dept_id=
    public static function calendar(): void {
        AuthMiddleware::requireAny();
        $orgId    = AuthMiddleware::orgId();
        $role     = AuthMiddleware::role();
        $year     = (int)($_GET['year']  ?? date('Y'));
        $month    = (int)($_GET['month'] ?? date('n'));
        $deptId   = $_GET['dept_id'] ?? null;

        $monthStart = sprintf('%04d-%02d-01', $year, $month);
        $monthEnd   = date('Y-m-t', strtotime($monthStart));

        $where  = [
            'lr.organization_id = ?',
            'lr.status IN (\'approved\',\'pending\',\'pending_supervisor\')',
            'lr.start_date <= ? AND lr.end_date >= ?',
        ];
        $params = [$orgId, $monthEnd, $monthStart];

        // Employees see only their own leaves in calendar
        if ($role === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if ($self) { $where[] = 'lr.employee_id = ?'; $params[] = $self['id']; }
        } elseif ($deptId) {
            $where[] = 'e.department_id = ?';
            $params[] = $deptId;
        }

        $whereSQL = implode(' AND ', $where);

        $rows = Database::fetchAll(
            "SELECT
               lr.id, lr.uuid, lr.leave_type, lr.start_date, lr.end_date, lr.days,
               lr.status, lr.reason,
               e.id AS employee_id, e.first_name, e.last_name, e.photo,
               d.name AS dept_name
             FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE $whereSQL
             ORDER BY lr.start_date ASC",
            $params
        );

        // Also include public holidays for the month
        $holidays = Database::fetchAll(
            "SELECT name, date FROM holidays
             WHERE organization_id = ?
               AND (
                 (is_recurring = 0 AND date BETWEEN ? AND ?)
                 OR is_recurring = 1
               )
             ORDER BY date ASC",
            [$orgId, $monthStart, $monthEnd]
        );

        Response::success([
            'leaves'   => $rows,
            'holidays' => $holidays,
            'month'    => $month,
            'year'     => $year,
        ]);
    }

    // GET /api/leaves/balances
    // Org-wide leave balances for every active staff member (HR/admin/supervisor).
    public static function balances(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();
        $year  = date('Y');

        $rows = Database::fetchAll(
            "SELECT e.id AS employee_id, e.first_name, e.last_name, e.staff_id, e.photo,
                    e.department_id,
                    d.name AS dept_name,
                    COALESCE(lb.annual_total, 21)    AS annual_total,
                    COALESCE(lb.annual_used, 0)      AS annual_used,
                    COALESCE(lb.sick_total, 10)      AS sick_total,
                    COALESCE(lb.sick_used, 0)        AS sick_used,
                    COALESCE(lb.casual_total, 7)     AS casual_total,
                    COALESCE(lb.casual_used, 0)      AS casual_used,
                    COALESCE(lb.emergency_total, 5)  AS emergency_total,
                    COALESCE(lb.emergency_used, 0)   AS emergency_used,
                    COALESCE(lb.unpaid_used, 0)      AS unpaid_used,
                    COALESCE(rc.pending_cnt, 0)      AS pending_cnt,
                    COALESCE(rc.approved_cnt, 0)     AS approved_cnt,
                    COALESCE(rc.rejected_cnt, 0)     AS rejected_cnt
             FROM employees e
             LEFT JOIN leave_balances lb ON lb.employee_id = e.id AND lb.year = ?
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN (
                SELECT employee_id,
                       SUM(status IN ('pending','pending_supervisor','returned')) AS pending_cnt,
                       SUM(status = 'approved') AS approved_cnt,
                       SUM(status = 'rejected') AS rejected_cnt
                FROM leave_requests
                WHERE organization_id = ? AND YEAR(start_date) = ?
                GROUP BY employee_id
             ) rc ON rc.employee_id = e.id
             WHERE e.organization_id = ? AND e.is_active = 1
             ORDER BY e.first_name, e.last_name",
            [$year, $orgId, $year, $orgId]
        );

        Response::success(['year' => (int)$year, 'balances' => $rows]);
    }

    /** Write an audit-log entry for entitlement-management actions. */
    private static function audit(int $orgId, string $action, int $modelId, array $values): void {
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => $action,
            'model'           => 'leave_balances',
            'model_id'        => $modelId,
            'new_values'      => json_encode($values),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);
    }

    /** Capped leave types → [total_col, used_col] for entitlement management. */
    private static function _cappedCols(): array {
        return [
            'annual'    => ['annual_total',    'annual_used'],
            'sick'      => ['sick_total',      'sick_used'],
            'casual'    => ['casual_total',    'casual_used'],
            'emergency' => ['emergency_total', 'emergency_used'],
        ];
    }

    // PATCH /api/leaves/entitlements/{empId}
    // HR/admin set an employee's capped entitlements for the current year.
    public static function setEntitlement(int $empId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $year  = date('Y');
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        $current = self::_ensureBalance($orgId, $empId, $year);
        $cols    = self::_cappedCols();
        $updates = [];

        foreach ($cols as $type => [$totalCol, $usedCol]) {
            if (!array_key_exists($totalCol, $body)) continue;
            $val = (int)$body[$totalCol];
            if ($val < 0 || $val > 255) {
                Response::error(ucfirst($type) . ' entitlement must be between 0 and 255 days', 422);
            }
            $used = (int)($current[$usedCol] ?? 0);
            if ($val < $used) {
                Response::error(
                    "Cannot set {$type} entitlement to {$val} — the employee has already used {$used} day(s). "
                    . "Reset their used days first if you need to lower it below that.",
                    422
                );
            }
            $updates[$totalCol] = $val;
        }

        if (!$updates) Response::error('No entitlement values provided', 422);

        Database::update('leave_balances', $updates,
            'employee_id = ? AND organization_id = ? AND year = ?', [$empId, $orgId, $year]);

        self::audit($orgId, 'leave.entitlement.set', $empId, $updates);
        Response::success(null, 'Leave entitlement updated');
    }

    // POST /api/leaves/entitlements/reset/{empId}
    // Reset a single employee's USED days to 0 for the current year (keeps totals).
    public static function resetEmployee(int $empId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $year  = date('Y');

        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        self::_ensureBalance($orgId, $empId, $year);
        Database::update('leave_balances', [
            'annual_used' => 0, 'sick_used' => 0, 'casual_used' => 0,
            'emergency_used' => 0, 'unpaid_used' => 0,
        ], 'employee_id = ? AND organization_id = ? AND year = ?', [$empId, $orgId, $year]);

        self::audit($orgId, 'leave.entitlement.reset_employee', $empId, ['year' => $year]);
        Response::success(null, 'Leave usage reset for this employee');
    }

    // POST /api/leaves/entitlements/bulk
    // Apply a capped-type entitlement to all active employees in a department or role.
    public static function bulkEntitlement(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $year  = date('Y');
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $type  = $body['leave_type'] ?? '';
        $total = (int)($body['total'] ?? -1);
        $cols  = self::_cappedCols();
        if (!isset($cols[$type]))        Response::error('Invalid leave type. Use annual, sick, casual or emergency.', 422);
        if ($total < 0 || $total > 255)  Response::error('Days must be between 0 and 255', 422);

        $deptId = !empty($body['department_id']) ? (int)$body['department_id'] : null;
        $role   = $body['role'] ?? null;

        $where  = ['e.organization_id = ?', 'e.is_active = 1'];
        $params = [$orgId];
        if ($deptId) { $where[] = 'e.department_id = ?'; $params[] = $deptId; }
        if ($role)   { $where[] = 'u.role = ?';          $params[] = $role; }

        $employees = Database::fetchAll(
            'SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id WHERE ' . implode(' AND ', $where),
            $params
        );

        [$totalCol, $usedCol] = $cols[$type];
        $applied = 0; $skipped = 0;
        foreach ($employees as $emp) {
            $eid = (int)$emp['id'];
            $bal = self::_ensureBalance($orgId, $eid, $year);
            // Don't drop an entitlement below what's already used.
            if ($total < (int)($bal[$usedCol] ?? 0)) { $skipped++; continue; }
            Database::update('leave_balances', [$totalCol => $total],
                'employee_id = ? AND organization_id = ? AND year = ?', [$eid, $orgId, $year]);
            $applied++;
        }

        self::audit($orgId, 'leave.entitlement.bulk', 0,
            ['leave_type' => $type, 'total' => $total, 'dept' => $deptId, 'role' => $role, 'applied' => $applied]);
        Response::success(['applied' => $applied, 'skipped' => $skipped],
            "Applied to {$applied} employee(s)" . ($skipped ? ", skipped {$skipped} (would fall below used days)" : ''));
    }

    // POST /api/leaves/entitlements/reset
    // Manual annual reset: zero used days for every active employee for the year
    // (no carry-forward). Ensures each employee has a balance row.
    public static function resetYear(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        // The annual reset is only allowed at the start of the leave year
        // (January–February). Outside that window it is disabled.
        $month = (int)date('n');
        if ($month < 1 || $month > 2) {
            Response::error('The annual leave reset is only available in January and February — the start of the leave year.', 403);
        }

        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $year  = (isset($body['year']) && preg_match('/^\d{4}$/', (string)$body['year'])) ? (string)$body['year'] : date('Y');

        $employees = Database::fetchAll(
            'SELECT id FROM employees WHERE organization_id = ? AND is_active = 1', [$orgId]);

        $count = 0;
        foreach ($employees as $emp) {
            $eid = (int)$emp['id'];
            self::_ensureBalance($orgId, $eid, $year);
            Database::update('leave_balances', [
                'annual_used' => 0, 'sick_used' => 0, 'casual_used' => 0,
                'emergency_used' => 0, 'unpaid_used' => 0,
            ], 'employee_id = ? AND organization_id = ? AND year = ?', [$eid, $orgId, $year]);
            $count++;
        }

        self::audit($orgId, 'leave.entitlement.reset_year', 0, ['year' => $year, 'employees' => $count]);
        Response::success(['employees' => $count, 'year' => (int)$year],
            "Leave balances reset for {$count} employee(s) for {$year}");
    }

    // GET /api/leaves/dashboard
    // Org-wide leave aggregates for HR/admin.
    public static function dashboard(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();
        $year  = date('Y');

        $agg = Database::fetchOne(
            "SELECT
                COUNT(*) AS total_staff,
                SUM(COALESCE(lb.annual_total,21) + COALESCE(lb.sick_total,10)
                    + COALESCE(lb.casual_total,7) + COALESCE(lb.emergency_total,5)) AS total_allocated,
                SUM(COALESCE(lb.annual_used,0) + COALESCE(lb.sick_used,0)
                    + COALESCE(lb.casual_used,0) + COALESCE(lb.emergency_used,0)) AS total_used,
                SUM(GREATEST(0, COALESCE(lb.annual_total,21) - COALESCE(lb.annual_used,0))) AS annual_remaining,
                SUM(CASE WHEN (COALESCE(lb.annual_total,21) - COALESCE(lb.annual_used,0)) <= 5 THEN 1 ELSE 0 END) AS low_balance
             FROM employees e
             LEFT JOIN leave_balances lb ON lb.employee_id = e.id AND lb.year = ?
             WHERE e.organization_id = ? AND e.is_active = 1",
            [$year, $orgId]
        ) ?: [];

        $onLeaveToday = (int)Database::fetchOne(
            "SELECT COUNT(DISTINCT employee_id) AS cnt FROM attendance_logs
             WHERE organization_id = ? AND date = ? AND status = 'on_leave'",
            [$orgId, date('Y-m-d')]
        )['cnt'];

        $totalAllocated = (int)($agg['total_allocated'] ?? 0);
        $totalUsed      = (int)($agg['total_used'] ?? 0);

        Response::success([
            'year'             => (int)$year,
            'total_staff'      => (int)($agg['total_staff'] ?? 0),
            'total_allocated'  => $totalAllocated,
            'total_used'       => $totalUsed,
            'total_remaining'  => max(0, $totalAllocated - $totalUsed),
            'on_leave_today'   => $onLeaveToday,
            'low_balance'      => (int)($agg['low_balance'] ?? 0),
        ]);
    }

    // GET /api/leaves/balance/{employee_id}
    public static function balance(int $empId): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();

        // Employees can only view their own balance; supervisors+ can view any
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self || (int)$self['id'] !== $empId) Response::forbidden('You can only view your own leave balance');
        }

        // Auto-provision the current year's row so balances always display.
        $balance = self::_ensureBalance($orgId, $empId, date('Y'));
        if (!$balance) Response::notFound('Leave balance not found');

        // Per-status request counts for the year (employee dashboard view).
        $counts = Database::fetchOne(
            "SELECT
                SUM(status IN ('pending','pending_supervisor','returned')) AS pending_cnt,
                SUM(status = 'approved') AS approved_cnt,
                SUM(status = 'rejected') AS rejected_cnt
             FROM leave_requests
             WHERE employee_id = ? AND organization_id = ? AND YEAR(start_date) = ?",
            [$empId, $orgId, date('Y')]
        ) ?: [];

        Response::success([
            'year'               => (int)date('Y'),
            'annual_total'       => $balance['annual_total'],
            'annual_used'        => $balance['annual_used'],
            'annual_remaining'   => $balance['annual_total'] - $balance['annual_used'],
            'sick_total'         => $balance['sick_total'],
            'sick_used'          => $balance['sick_used'],
            'sick_remaining'     => $balance['sick_total'] - $balance['sick_used'],
            'casual_total'       => $balance['casual_total'] ?? 7,
            'casual_used'        => $balance['casual_used'] ?? 0,
            'casual_remaining'   => ($balance['casual_total'] ?? 7) - ($balance['casual_used'] ?? 0),
            'emergency_total'    => $balance['emergency_total'] ?? 5,
            'emergency_used'     => $balance['emergency_used'] ?? 0,
            'emergency_remaining'=> ($balance['emergency_total'] ?? 5) - ($balance['emergency_used'] ?? 0),
            'unpaid_used'        => $balance['unpaid_used'] ?? 0,
            'pending_count'      => (int)($counts['pending_cnt'] ?? 0),
            'approved_count'     => (int)($counts['approved_cnt'] ?? 0),
            'rejected_count'     => (int)($counts['rejected_cnt'] ?? 0),
        ]);
    }

    // PATCH /api/leaves/{id}/resubmit
    public static function resubmit(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();

        $leave = Database::fetchOne(
            'SELECT lr.*, e.user_id, e.supervisor_id FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             WHERE lr.id = ? AND lr.organization_id = ?',
            [$id, $orgId]
        );
        if (!$leave) Response::notFound('Leave request not found');
        if ($leave['status'] !== 'returned') {
            Response::error('Only returned leave requests can be resubmitted', 400);
        }

        $role = AuthMiddleware::role();
        if ($role === 'employee' && (int)$leave['user_id'] !== AuthMiddleware::userId()) {
            Response::forbidden('You can only resubmit your own leave requests');
        }

        $body = json_decode(file_get_contents('php://input'), true) ?? [];
        $reason = trim($body['reason'] ?? '');
        if (strlen($reason) < 10) {
            Response::error('Reason must be at least 10 characters', 422);
        }

        $updates = [
            'reason'                 => $reason,
            'status'                 => $leave['supervisor_id'] ? 'pending_supervisor' : 'pending',
            'supervisor_reviewed_by' => null,
            'supervisor_reviewed_at' => null,
            'supervisor_note'        => null,
        ];

        $newStart = (!empty($body['start_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $body['start_date']))
            ? $body['start_date'] : $leave['start_date'];
        $newEnd = (!empty($body['end_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $body['end_date']))
            ? $body['end_date'] : null;

        if ($newEnd) {
            if ($newEnd < $newStart) Response::error('End date cannot be before the start date', 400);
            if ((int)(new \DateTime($newStart))->diff(new \DateTime($newEnd))->days > 366) {
                Response::error('Leave period cannot exceed 366 days.', 400);
            }
            // Recompute working days server-side so weekends/holidays are never charged
            $days = self::_workingDaysBetween($orgId, $newStart, $newEnd);
            if ($days < 1) Response::error('The selected range contains no working days (weekends/holidays only).', 400);
            $updates['start_date'] = $newStart;
            $updates['end_date']   = $newEnd;
            $updates['days']       = $days;
        } else {
            if (!empty($body['start_date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $body['start_date'])) {
                $updates['start_date'] = $body['start_date'];
            }
            if (!empty($body['num_days']) && (int)$body['num_days'] >= 1) {
                $updates['days'] = (int)$body['num_days'];
            }
        }

        // Atomic claim: only resubmit if still returned, so a concurrent cancel
        // (or double resubmit) can't push an already-moved request back into review.
        $claimed = Database::update('leave_requests', $updates,
            "id = ? AND organization_id = ? AND status = 'returned'", [$id, $orgId]);

        if ($claimed === 0) {
            Response::error('This leave can no longer be resubmitted — its status changed.', 409);
        }

        // Notify supervisor
        if ($leave['supervisor_id']) {
            $supUser = Database::fetchOne(
                'SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?',
                [$leave['supervisor_id']]
            );
            if ($supUser) {
                Database::insert('notifications', [
                    'uuid'            => Database::uuid(),
                    'organization_id' => $orgId,
                    'user_id'         => $supUser['id'],
                    'type'            => 'leave_supervisor_review',
                    'title'           => 'Leave Request Resubmitted',
                    'message'         => 'A previously returned leave request has been revised and resubmitted for your review',
                    'data'            => json_encode(['leave_id' => $id]),
                ]);
            }
        }

        Response::success(null, 'Leave request resubmitted for review');
    }

    /* ================================================================
       PRIVATE HELPERS
    ================================================================ */

    /**
     * Count working days (weekends + org holidays excluded) in the inclusive
     * range [$startStr, $endStr]. Used so a leave never charges weekends/holidays.
     */
    private static function _workingDaysBetween(int $orgId, string $startStr, string $endStr): int {
        $holidayRows = Database::fetchAll(
            'SELECT date, is_recurring FROM holidays
             WHERE organization_id = ?
               AND ((is_recurring = 0 AND date BETWEEN ? AND ?) OR is_recurring = 1)',
            [$orgId, $startStr, $endStr]
        );
        $holidayDates = [];
        $recurringMD  = [];
        foreach ($holidayRows as $h) {
            if ($h['is_recurring']) $recurringMD[substr($h['date'], 5)] = true;
            else                    $holidayDates[$h['date']] = true;
        }
        $count = 0;
        $start = new \DateTime($startStr);
        $end   = new \DateTime($endStr);
        for ($d = clone $start; $d <= $end; $d->modify('+1 day')) {
            $dow = (int)$d->format('w');
            if ($dow === 0 || $dow === 6) continue;
            if (isset($holidayDates[$d->format('Y-m-d')])) continue;
            if (isset($recurringMD[$d->format('m-d')])) continue;
            $count++;
        }
        return $count;
    }

    /**
     * Return the employee's leave_balances row for $year, creating it on first
     * use if missing. Entitlements carry forward from the most recent prior year,
     * else fall back to org-configured defaults. This makes balance enforcement
     * survive the Jan-1 year rollover without a separate provisioning job.
     */
    private static function _ensureBalance(int $orgId, int $empId, string $year): ?array {
        $bal = Database::fetchOne(
            'SELECT * FROM leave_balances WHERE employee_id = ? AND year = ?', [$empId, $year]);
        if ($bal) return $bal;

        // Prefer entitlements from the employee's most recent prior balance row.
        $prev = Database::fetchOne(
            'SELECT annual_total, sick_total, casual_total, emergency_total FROM leave_balances
             WHERE employee_id = ? ORDER BY year DESC LIMIT 1', [$empId]);

        $orgSettings = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
        $cfg = $orgSettings && $orgSettings['settings'] ? (json_decode($orgSettings['settings'], true) ?? []) : [];

        try {
            Database::insert('leave_balances', [
                'employee_id'     => $empId,
                'organization_id' => $orgId,
                'year'            => $year,
                'annual_total'    => (int)($prev['annual_total']    ?? $cfg['default_annual_leave']    ?? 21),
                'sick_total'      => (int)($prev['sick_total']      ?? $cfg['default_sick_leave']      ?? 10),
                'casual_total'    => (int)($prev['casual_total']    ?? $cfg['default_casual_leave']    ?? 7),
                'emergency_total' => (int)($prev['emergency_total'] ?? $cfg['default_emergency_leave'] ?? 5),
            ]);
        } catch (\PDOException $e) {
            // A concurrent request may have created it first — ignore the dup and re-read.
            if ($e->getCode() !== '23000') throw $e;
        }
        return Database::fetchOne(
            'SELECT * FROM leave_balances WHERE employee_id = ? AND year = ?', [$empId, $year]);
    }

    /**
     * Map a leave_type to its corresponding _used column in leave_balances.
     * Returns null for types that don't have a capped balance (maternity, paternity, other).
     */
    private static function _balanceColumn(string $leaveType): ?string {
        return [
            'annual'    => 'annual_used',
            'sick'      => 'sick_used',
            'casual'    => 'casual_used',
            'emergency' => 'emergency_used',
            'unpaid'    => 'unpaid_used',
        ][$leaveType] ?? null;
    }

    /**
     * Insert on_leave attendance records for every working day in a leave period.
     * Skips weekends, org holidays, and dates that already have a record.
     */
    private static function _insertOnLeaveAttendance(int $orgId, array $leave): void {
        // Load holidays within the leave period
        $holidayRows = Database::fetchAll(
            'SELECT date, is_recurring FROM holidays
             WHERE organization_id = ?
               AND ((is_recurring = 0 AND date BETWEEN ? AND ?) OR is_recurring = 1)',
            [$orgId, $leave['start_date'], $leave['end_date']]
        );
        $holidayDates = [];
        $recurringMD  = [];
        foreach ($holidayRows as $h) {
            if ($h['is_recurring']) $recurringMD[substr($h['date'], 5)] = true;
            else                   $holidayDates[$h['date']] = true;
        }

        // Fetch existing attendance dates in one query
        $existingRows = Database::fetchAll(
            'SELECT date FROM attendance_logs WHERE employee_id = ? AND date BETWEEN ? AND ?',
            [$leave['employee_id'], $leave['start_date'], $leave['end_date']]
        );
        $existingDates = array_flip(array_column($existingRows, 'date'));

        // Collect working days that need on_leave records
        $toInsert = [];
        $start = new \DateTime($leave['start_date']);
        $end   = new \DateTime($leave['end_date']);
        for ($d = clone $start; $d <= $end; $d->modify('+1 day')) {
            $dow     = (int)$d->format('w');
            $dateStr = $d->format('Y-m-d');
            $md      = $d->format('m-d');

            if ($dow === 0 || $dow === 6)         continue;  // weekend
            if (isset($holidayDates[$dateStr]))    continue;  // fixed holiday
            if (isset($recurringMD[$md]))          continue;  // recurring holiday
            if (isset($existingDates[$dateStr]))   continue;  // already has a record

            $toInsert[] = $dateStr;
        }

        if (empty($toInsert)) return;

        // Use PHP-generated UUIDs for consistency with the rest of the codebase
        $placeholders = implode(',', array_fill(0, count($toInsert), '(?,?,?,?,?)'));
        $params = [];
        foreach ($toInsert as $dateStr) {
            array_push($params, Database::uuid(), $orgId, $leave['employee_id'], $dateStr, 'on_leave');
        }
        Database::query(
            "INSERT IGNORE INTO attendance_logs (uuid, organization_id, employee_id, date, status) VALUES $placeholders",
            $params
        );
    }
}
