<?php
// ============================================================
// SmartAttend — Employee Controller
// ============================================================

class EmployeeController {

    // GET /api/employees
    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? DEFAULT_PER_PAGE), MAX_PER_PAGE);
        $offset = ($page - 1) * $limit;
        $search = $_GET['search']    ?? null;
        $dept   = $_GET['dept_id']   ?? null;
        $branch = $_GET['branch_id'] ?? null;
        $active = $_GET['is_active'] ?? null;

        $where  = ['e.organization_id = ?'];
        $params = [$orgId];

        if ($search) {
            $where[] = "(e.first_name LIKE ? OR e.last_name LIKE ? OR e.staff_id LIKE ? OR e.phone LIKE ?)";
            $params  = array_merge($params, ["%$search%", "%$search%", "%$search%", "%$search%"]);
        }
        if ($dept)   { $where[] = 'e.department_id = ?'; $params[] = $dept; }
        if ($branch) { $where[] = 'e.branch_id = ?';     $params[] = $branch; }
        if ($active !== null) { $where[] = 'e.is_active = ?'; $params[] = (int)$active; }

        $whereSQL = implode(' AND ', $where);

        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM employees e WHERE $whereSQL", $params)['cnt'];

        $rows = Database::fetchAll(
            "SELECT e.id, e.uuid, e.staff_id, e.first_name, e.last_name, e.phone, e.position,
                    e.photo, e.face_registered, e.employment_type, e.is_active, e.date_hired,
                    e.can_remote, e.is_field_worker, e.supervisor_id, e.branch_id,
                    u.email,
                    d.name AS dept_name,
                    b.name AS branch_name,
                    s.name AS shift_name,
                    CONCAT(sup.first_name, ' ', sup.last_name) AS supervisor_name
             FROM employees e
             JOIN users u ON u.id = e.user_id
             LEFT JOIN departments d   ON d.id  = e.department_id
             LEFT JOIN branches b      ON b.id  = e.branch_id
             LEFT JOIN shifts s        ON s.id  = e.shift_id
             LEFT JOIN employees sup   ON sup.id = e.supervisor_id
             WHERE $whereSQL
             ORDER BY e.first_name ASC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // GET /api/employees/supervisors
    // Returns all active employees who can be assigned as a supervisor.
    // Any employee is eligible — HoDs often hold the 'employee' role but act as
    // supervisors for their teams. The list is sorted so supervisor/hr/admin roles
    // appear first, then plain employees, all alphabetically within each group.
    public static function supervisors(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        // Optional name/position search so large-org pickers stay fast
        $search     = trim($_GET['search'] ?? '');
        $params     = [$orgId];
        $whereExtra = '';
        if ($search !== '') {
            $like        = "%$search%";
            $whereExtra  = "AND (e.first_name LIKE ? OR e.last_name LIKE ? OR e.position LIKE ?)";
            $params[]    = $like;
            $params[]    = $like;
            $params[]    = $like;
        }

        $rows = Database::fetchAll(
            "SELECT e.id, e.first_name, e.last_name, e.position, u.role
             FROM employees e
             JOIN users u ON u.id = e.user_id
             WHERE e.organization_id = ? AND e.is_active = 1 $whereExtra
             ORDER BY
               FIELD(u.role, 'org_admin','hr_manager','supervisor','employee') ASC,
               e.first_name ASC,
               e.last_name  ASC
             LIMIT 500",
            $params
        );

        Response::success($rows);
    }

    // GET /api/employees/{id}
    public static function show(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $emp = Database::fetchOne(
            "SELECT e.*, u.email, u.role, u.two_fa_enabled,
                    d.name  AS dept_name,
                    b.name  AS branch_name,
                    s.name  AS shift_name, s.start_time, s.end_time,
                    CONCAT(sup.first_name, ' ', sup.last_name) AS supervisor_name
             FROM employees e
             JOIN users u ON u.id = e.user_id
             LEFT JOIN departments d  ON d.id  = e.department_id
             LEFT JOIN branches b     ON b.id  = e.branch_id
             LEFT JOIN shifts s       ON s.id  = e.shift_id
             LEFT JOIN employees sup  ON sup.id = e.supervisor_id
             WHERE e.id = ? AND e.organization_id = ?",
            [$id, $orgId]
        );

        if (!$emp) Response::notFound('Employee not found');

        // Attendance summary for current month
        $stats = Database::fetchOne(
            "SELECT
                COUNT(*) AS total_days,
                SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
                SUM(CASE WHEN status = 'late'    THEN 1 ELSE 0 END) AS late,
                SUM(CASE WHEN status = 'absent'  THEN 1 ELSE 0 END) AS absent,
                SUM(work_hours) AS total_hours,
                SUM(overtime_hours) AS total_overtime
             FROM attendance_logs
             WHERE employee_id = ? AND date BETWEEN ? AND ?",
            [$id, date('Y-m-01'), date('Y-m-d')]
        );

        Response::success(['employee' => $emp, 'stats' => $stats]);
    }

    // POST /api/employees
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'first_name'  => 'required|max:80',
            'last_name'   => 'required|max:80',
            'email'       => 'required|email',
            'staff_id'    => 'required|max:50',
            'department_id'=> 'numeric',
            'branch_id'   => 'numeric',
            'shift_id'    => 'numeric',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // Check unique email globally — a duplicate in another org would cause a DB unique-index
        // error anyway; checking here returns a clean 409 instead of an opaque PDO exception.
        $exists = Database::fetchOne('SELECT id FROM users WHERE email = ?', [$body['email']]);
        if ($exists) Response::error('Email already registered', 409);

        // Check unique staff_id
        $dupStaff = Database::fetchOne(
            'SELECT id FROM employees WHERE staff_id = ? AND organization_id = ?',
            [$body['staff_id'], $orgId]
        );
        if ($dupStaff) Response::error('Staff ID already exists', 409);

        Database::beginTransaction();
        try {
            // Always generate a random temporary password — never accept one from the client.
            // The employee receives it by email and must change it on first login.
            $plainPassword = Password::generateTemp();
            $userId        = Database::insert('users', [
                'uuid'                => Database::uuid(),
                'organization_id'     => $orgId,
                'email'               => $body['email'],
                'password'            => password_hash($plainPassword, PASSWORD_BCRYPT, ['cost' => 12]),
                // Whitelist: HR cannot escalate a new account beyond hr_manager.
                // org_admin / super_admin can only be set by higher-privilege flows.
                'role'                => in_array($body['role'] ?? '', ['employee','supervisor','hr_manager'], true)
                                          ? $body['role'] : 'employee',
                'is_active'           => 1,
                'is_verified'         => 1,
                'must_reset_password' => 1,
            ]);

            // Photo
            $photoPath = null;
            if (!empty($body['photo'])) {
                $photoPath = Upload::savePhoto($body['photo'], "emp_{$userId}");
            }

            $empId = Database::insert('employees', [
                'uuid'            => Database::uuid(),
                'user_id'         => $userId,
                'organization_id' => $orgId,
                'branch_id'       => $body['branch_id']     ?? null,
                'department_id'   => $body['department_id'] ?? null,
                'shift_id'        => $body['shift_id']       ?? null,
                'supervisor_id'   => !empty($body['supervisor_id']) ? (int)$body['supervisor_id'] : null,
                'staff_id'        => $body['staff_id'],
                'first_name'      => $body['first_name'],
                'last_name'       => $body['last_name'],
                'phone'           => $body['phone'] ?? null,
                'position'        => $body['position'] ?? null,
                'photo'           => $photoPath,
                'gender'          => $body['gender'] ?? null,
                'date_of_birth'   => $body['date_of_birth'] ?? null,
                'date_hired'      => $body['date_hired'] ?? date('Y-m-d'),
                'employment_type' => $body['employment_type'] ?? 'full_time',
                'can_remote'      => (int)($body['can_remote'] ?? 0),
                'is_field_worker' => (int)($body['is_field_worker'] ?? 0),
                'is_active'       => 1,
            ]);

            // Leave entitlements: per-employee values from the registration form if
            // provided, else org settings, else hard defaults. Clamped to 0–255.
            $orgSettings = Database::fetchOne(
                'SELECT settings FROM organizations WHERE id = ?', [$orgId]);
            $orgCfg      = $orgSettings && $orgSettings['settings']
                ? (json_decode($orgSettings['settings'], true) ?? []) : [];
            $entitlement = function ($bodyKey, $cfgKey, $default) use ($body, $orgCfg) {
                $v = array_key_exists($bodyKey, $body) && $body[$bodyKey] !== ''
                    ? (int)$body[$bodyKey]
                    : (int)($orgCfg[$cfgKey] ?? $default);
                return max(0, min(255, $v));
            };
            Database::insert('leave_balances', [
                'employee_id'    => $empId,
                'organization_id'=> $orgId,
                'year'           => date('Y'),
                'annual_total'   => $entitlement('annual_leave',    'default_annual_leave',    21),
                'sick_total'     => $entitlement('sick_leave',      'default_sick_leave',      10),
                'casual_total'   => $entitlement('casual_leave',    'default_casual_leave',    7),
                'emergency_total'=> $entitlement('emergency_leave', 'default_emergency_leave', 5),
            ]);

            Database::commit();

            // Send welcome email with credentials (non-blocking — failure never aborts the request)
            $orgName = Database::fetchOne(
                'SELECT name FROM organizations WHERE id = ?', [$orgId])['name'] ?? APP_NAME;
            $sent = Mailer::sendWelcome(
                $body['email'],
                trim($body['first_name'] . ' ' . $body['last_name']),
                $plainPassword,
                $orgName
            );

            // FIX #6: never log plain-text passwords. Log only that the email failed
            // so an admin knows to trigger a manual password reset instead.
            if (!$sent) {
                error_log(sprintf(
                    '[SmartAttend] Welcome email not sent for %s (user_id=%d). ' .
                    'Use the HR portal "Resend Welcome Email" action to deliver credentials.',
                    $body['email'], $userId
                ));
            }

            Response::success([
                'employee_id'  => $empId,
                'user_id'      => $userId,
                'email_sent'   => $sent,
            ], 'Employee created successfully', 201);

        } catch (\Throwable $e) {
            Database::rollback();
            Response::serverError('Failed to create employee: ' . (APP_DEBUG ? $e->getMessage() : 'Server error'));
        }
    }

    // PUT /api/employees/{id}
    public static function update(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $emp = Database::fetchOne(
            'SELECT * FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        // Build update data — only include fields that were actually sent.
        // Use array_key_exists to distinguish "not sent" from "sent as null/empty".
        // Nullable FK fields (branch_id, department_id, shift_id) can be cleared
        // by sending null or empty string.
        $updateData = [];

        // Required-ish string fields — only update if sent and non-empty
        foreach (['first_name', 'last_name', 'employment_type'] as $f) {
            if (isset($body[$f]) && $body[$f] !== '') $updateData[$f] = $body[$f];
        }

        // Optional string fields — sent means update (even empty = clear)
        foreach (['phone', 'position', 'gender', 'date_of_birth', 'notes'] as $f) {
            if (array_key_exists($f, $body)) {
                $updateData[$f] = ($body[$f] !== '' && $body[$f] !== null) ? $body[$f] : null;
            }
        }

        // Nullable FK fields — send null/0/empty to clear
        foreach (['branch_id', 'department_id', 'shift_id'] as $f) {
            if (array_key_exists($f, $body)) {
                $updateData[$f] = !empty($body[$f]) ? (int)$body[$f] : null;
            }
        }

        // Boolean fields
        if (isset($body['can_remote']))      $updateData['can_remote']      = (int)$body['can_remote'];
        if (isset($body['is_field_worker'])) $updateData['is_field_worker'] = (int)$body['is_field_worker'];

        // supervisor_id is handled separately so an explicit null/'' clears the assignment
        // rather than being silently dropped by array_filter above.
        // Cross-org guard: the new supervisor must belong to the same organisation.
        if (array_key_exists('supervisor_id', $body)) {
            $supId = $body['supervisor_id'] ? (int)$body['supervisor_id'] : null;
            if ($supId !== null) {
                if ($supId === $id) Response::error('Employee cannot be their own supervisor', 400);
                $supExists = Database::fetchOne(
                    'SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
                    [$supId, $orgId]
                );
                if (!$supExists) Response::error('Supervisor not found in this organisation', 400);
            }
            $updateData['supervisor_id'] = $supId;
        }

        // Date hired — update when sent and non-empty (never blanked).
        if (isset($body['date_hired']) && $body['date_hired'] !== '') {
            $updateData['date_hired'] = $body['date_hired'];
        }

        // Staff ID — unique per organisation.
        if (isset($body['staff_id']) && $body['staff_id'] !== '' && $body['staff_id'] !== $emp['staff_id']) {
            $dupStaff = Database::fetchOne(
                'SELECT id FROM employees WHERE staff_id = ? AND organization_id = ? AND id <> ?',
                [$body['staff_id'], $orgId, $id]
            );
            if ($dupStaff) Response::error('Staff ID already exists', 409);
            $updateData['staff_id'] = $body['staff_id'];
        }

        if (!empty($body['photo'])) {
            $updateData['photo'] = Upload::savePhoto($body['photo'], "emp_{$id}");
        }

        // ── Account fields live on the linked users row (email + role) ──
        $userUpdates = [];
        if (isset($body['email']) && $body['email'] !== '') {
            if (!filter_var($body['email'], FILTER_VALIDATE_EMAIL)) {
                Response::error('Please enter a valid email address', 422);
            }
            $dupEmail = Database::fetchOne(
                'SELECT id FROM users WHERE email = ? AND id <> ?', [$body['email'], $emp['user_id']]);
            if ($dupEmail) Response::error('Email already registered to another account', 409);
            $userUpdates['email'] = $body['email'];
        }
        // HR may set employee / supervisor / hr_manager — never escalate to admin here.
        if (isset($body['role']) && in_array($body['role'], ['employee', 'supervisor', 'hr_manager'], true)) {
            $userUpdates['role'] = $body['role'];
        }

        if (!empty($updateData)) {
            Database::update('employees', $updateData, 'id = ?', [$id]);
        }
        if (!empty($userUpdates)) {
            Database::update('users', $userUpdates, 'id = ?', [$emp['user_id']]);
        }

        Response::success(null, 'Employee updated successfully');
    }

    // PATCH /api/employees/{id}/toggle
    public static function toggleActive(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $emp   = Database::fetchOne('SELECT is_active FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $newStatus = $emp['is_active'] ? 0 : 1;
        Database::update('employees', ['is_active' => $newStatus], 'id = ?', [$id]);
        Database::update('users', ['is_active' => $newStatus], 'id = (SELECT user_id FROM employees WHERE id = ?)', [$id]);
        Response::success(['is_active' => (bool)$newStatus], $newStatus ? 'Employee activated' : 'Employee deactivated');
    }

    // POST /api/employees/{id}/resend-credentials
    // Generates a fresh temp password, updates the account, and attempts to
    // re-send the welcome email. The plain password is returned ONCE in the
    // response so HR can relay it if the email delivery fails again.
    public static function resendCredentials(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        // Fetch employee + linked user in one query
        $emp = Database::fetchOne(
            "SELECT e.first_name, e.last_name, u.id AS user_id, u.email, u.is_active
             FROM employees e
             JOIN users u ON u.id = e.user_id
             WHERE e.id = ? AND e.organization_id = ? AND e.is_active = 1",
            [$id, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found or is inactive');

        $plainPassword = Password::generateTemp();

        Database::update('users', [
            'password'            => password_hash($plainPassword, PASSWORD_BCRYPT, ['cost' => 12]),
            'must_reset_password' => 1,
        ], 'id = ?', [$emp['user_id']]);

        // Audit — credential resets are security-relevant; always log them.
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'employee.resend_credentials',
            'model'           => 'user',
            'model_id'        => $emp['user_id'],
            'new_values'      => json_encode(['email' => $emp['email'], 'employee_id' => $id]),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);

        $orgName  = Database::fetchOne('SELECT name FROM organizations WHERE id = ?', [$orgId])['name'] ?? APP_NAME;
        $fullName = trim($emp['first_name'] . ' ' . $emp['last_name']);
        $sent     = Mailer::sendWelcome($emp['email'], $fullName, $plainPassword, $orgName);

        if (!$sent) {
            error_log(sprintf(
                '[SmartAttend] Resend credentials: welcome email not sent to %s (user_id=%d).',
                $emp['email'], $emp['user_id']
            ));
        }

        Response::success([
            'email'         => $emp['email'],
            'temp_password' => $plainPassword,   // shown once in the UI; not stored
            'email_sent'    => $sent,
        ], 'Credentials reset successfully');
    }

    // PATCH /api/employees/{id}/supervisor
    public static function assignSupervisor(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $supervisorId = $body['supervisor_id'] ?? null;

        if ($supervisorId !== null) {
            $supervisorId = (int)$supervisorId;

            if ($supervisorId === $id) {
                Response::error('Employee cannot be their own supervisor', 400);
            }

            // Any active employee in the same org is eligible — HoDs often carry
            // the plain 'employee' role but act as supervisors for their teams.
            $sup = Database::fetchOne(
                'SELECT e.id, u.id AS user_id, u.role
                 FROM employees e JOIN users u ON u.id = e.user_id
                 WHERE e.id = ? AND e.organization_id = ? AND e.is_active = 1',
                [$supervisorId, $orgId]
            );
            if (!$sup) Response::error('Supervisor not found in this organisation', 400);

            // If the designated supervisor is still on the base employee role,
            // promote them to supervisor so they gain dashboard & attendance-view access.
            if ($sup['role'] === 'employee') {
                Database::update('users', ['role' => 'supervisor'], 'id = ?', [$sup['user_id']]);
            }
        }

        Database::update('employees', ['supervisor_id' => $supervisorId], 'id = ?', [$id]);

        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => $supervisorId ? 'employee.assign_supervisor' : 'employee.remove_supervisor',
            'model'           => 'employee',
            'model_id'        => $id,
            'new_values'      => json_encode(['supervisor_id' => $supervisorId]),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);

        $message = $supervisorId
            ? 'Supervisor assigned successfully'
            : 'Supervisor removed';
        Response::success(['supervisor_id' => $supervisorId], $message);
    }

    // GET /api/employees/{id}/schedule
    public static function schedule(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $rows = Database::fetchAll(
            'SELECT es.*, s.name AS shift_name, s.start_time, s.end_time
             FROM employee_shifts es
             JOIN shifts s ON s.id = es.shift_id
             WHERE es.employee_id = ?
             ORDER BY es.effective_from DESC',
            [$id]
        );

        Response::success($rows);
    }

    // POST /api/employees/{id}/schedule
    public static function addSchedule(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $v = Validator::make($body, [
            'shift_id'       => 'required|numeric',
            'day_of_week'    => 'required|numeric',
            'effective_from' => 'required|date',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $dayOfWeek = (int)$body['day_of_week'];
        if ($dayOfWeek < 0 || $dayOfWeek > 6) Response::error('day_of_week must be 0-6 (0=Sun)', 400);

        // Verify shift belongs to org
        $shift = Database::fetchOne(
            'SELECT id FROM shifts WHERE id = ? AND organization_id = ?',
            [(int)$body['shift_id'], $orgId]
        );
        if (!$shift) Response::error('Shift not found', 404);

        $schedId = Database::insert('employee_shifts', [
            'employee_id'    => $id,
            'shift_id'       => (int)$body['shift_id'],
            'day_of_week'    => $dayOfWeek,
            'effective_from' => $body['effective_from'],
            'effective_to'   => $body['effective_to'] ?? null,
        ]);

        Response::success(['schedule_id' => $schedId], 'Schedule added successfully', 201);
    }

    // POST /api/employees/{id}/transfer
    public static function transfer(int $id): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $caller = AuthMiddleware::$user;
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];

        $v = Validator::make($body, [
            'branch_id'      => 'required|numeric',
            'effective_date' => 'required|date',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $emp = Database::fetchOne(
            'SELECT e.id, e.branch_id, e.first_name, e.last_name
             FROM employees e WHERE e.id = ? AND e.organization_id = ?',
            [$id, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        $newBranchId = (int)$body['branch_id'];

        $branch = Database::fetchOne(
            'SELECT id, name FROM branches WHERE id = ? AND organization_id = ?',
            [$newBranchId, $orgId]
        );
        if (!$branch) Response::error('Branch not found in your organisation', 404);

        if ((int)($emp['branch_id'] ?? 0) === $newBranchId) {
            Response::error('Employee is already assigned to this branch', 400);
        }

        Database::beginTransaction();
        try {
            Database::insert('employee_transfers', [
                'employee_id'     => $id,
                'organization_id' => $orgId,
                'from_branch_id'  => $emp['branch_id'] ?: null,
                'to_branch_id'    => $newBranchId,
                'effective_date'  => $body['effective_date'],
                'reason'          => trim($body['reason'] ?? '') ?: null,
                'transferred_by'  => $caller['id'],
            ]);

            Database::update('employees', ['branch_id' => $newBranchId], 'id = ?', [$id]);
            Database::commit();

            Response::success(
                ['branch_id' => $newBranchId, 'branch_name' => $branch['name']],
                trim($emp['first_name'] . ' ' . $emp['last_name']) .
                    ' transferred to ' . $branch['name'] . ' successfully'
            );
        } catch (\Throwable $e) {
            Database::rollback();
            Response::serverError('Transfer failed: ' . (APP_DEBUG ? $e->getMessage() : 'Server error'));
        }
    }

    // GET /api/employees/{id}/transfers
    public static function transferHistory(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $emp = Database::fetchOne(
            'SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $rows = Database::fetchAll(
            "SELECT t.id, t.effective_date, t.reason, t.created_at,
                    fb.name AS from_branch,
                    tb.name AS to_branch,
                    CONCAT(COALESCE(e2.first_name,''), ' ', COALESCE(e2.last_name,'')) AS done_by_name,
                    u.email AS done_by_email
             FROM employee_transfers t
             LEFT JOIN branches  fb ON fb.id = t.from_branch_id
             LEFT JOIN branches  tb ON tb.id = t.to_branch_id
             JOIN  users    u  ON u.id  = t.transferred_by
             LEFT JOIN employees e2 ON e2.user_id = t.transferred_by
             WHERE t.employee_id = ? AND t.organization_id = ?
             ORDER BY t.created_at DESC",
            [$id, $orgId]
        );

        Response::success($rows);
    }

    // DELETE /api/employees/{id}/schedule/{scheduleId}
    public static function removeSchedule(int $id, int $scheduleId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();

        $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $sched = Database::fetchOne(
            'SELECT id FROM employee_shifts WHERE id = ? AND employee_id = ?', [$scheduleId, $id]);
        if (!$sched) Response::notFound('Schedule entry not found');

        Database::query('DELETE FROM employee_shifts WHERE id = ?', [$scheduleId]);
        Response::success(null, 'Schedule entry removed');
    }

    // POST /api/employees/bulk-import
    public static function bulkImport(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $employees = $body['employees'] ?? [];

        if (empty($employees) || !is_array($employees)) {
            Response::error('employees array is required', 400);
        }

        // FIX #15: cap batch size to prevent memory exhaustion on huge payloads.
        $maxBatch = 500;
        if (count($employees) > $maxBatch) {
            Response::error("Bulk import is limited to {$maxBatch} employees per request. " .
                "Split your file into batches and re-upload.", 400);
        }

        $orgName = Database::fetchOne(
            'SELECT name FROM organizations WHERE id = ?', [$orgId])['name'] ?? APP_NAME;

        $created = 0; $failed = []; $i = 0;

        foreach ($employees as $row) {
            $i++;
            if (empty($row['email']) || empty($row['first_name']) || empty($row['staff_id'])) {
                $failed[] = ['row' => $i, 'reason' => 'Missing required fields'];
                continue;
            }
            try {
                // Global uniqueness — users.email has a UNIQUE constraint across ALL orgs
                $exists = Database::fetchOne('SELECT id FROM users WHERE email = ?', [$row['email']]);
                if ($exists) { $failed[] = ['row' => $i, 'reason' => 'Email already exists']; continue; }

                $plainPassword = Password::generateTemp();
                $userId = Database::insert('users', [
                    'uuid'                => Database::uuid(),
                    'organization_id'     => $orgId,
                    'email'               => $row['email'],
                    'password'            => password_hash($plainPassword, PASSWORD_BCRYPT, ['cost' => 12]),
                    'role'                => 'employee',
                    'is_active'           => 1,
                    'is_verified'         => 1,
                    'must_reset_password' => 1,
                ]);

                $empName = trim(($row['first_name'] ?? '') . ' ' . ($row['last_name'] ?? ''));
                Database::insert('employees', [
                    'uuid'            => Database::uuid(),
                    'user_id'         => $userId,
                    'organization_id' => $orgId,
                    'staff_id'        => $row['staff_id'],
                    'first_name'      => $row['first_name'],
                    'last_name'       => $row['last_name'] ?? '',
                    'phone'           => $row['phone'] ?? null,
                    'position'        => $row['position'] ?? null,
                    'department_id'   => $row['department_id'] ?? null,
                    'branch_id'       => $row['branch_id'] ?? null,
                    'date_hired'      => $row['date_hired'] ?? date('Y-m-d'),
                    'is_active'       => 1,
                ]);

                // FIX #6: never log plain-text passwords — log the failure only.
                $sent = Mailer::sendWelcome($row['email'], $empName, $plainPassword, $orgName);
                if (!$sent) {
                    error_log(sprintf(
                        '[SmartAttend] Bulk import: welcome email not sent for %s (user_id=%d). ' .
                        'Use the HR portal "Resend Welcome Email" action to deliver credentials.',
                        $row['email'], $userId
                    ));
                }

                $created++;
            } catch (\Throwable $e) {
                $failed[] = ['row' => $i, 'reason' => APP_DEBUG ? $e->getMessage() : 'Error'];
            }
        }

        Response::success(['created' => $created, 'failed' => $failed],
            "$created employee(s) imported successfully");
    }

    // POST /employees/{id}/face  — register photo + 128-D descriptor
    // Fix #1: requireHR() — only HR managers and admins may register a face
    public static function registerFace(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        if (empty($body['face_data']))       Response::error('face_data is required', 400);
        if (empty($body['face_descriptor'])) Response::error('face_descriptor is required', 400);

        // Fix #5: validate descriptor is exactly 128 finite floats
        $descriptor = $body['face_descriptor'];
        if (!is_array($descriptor) || count($descriptor) !== 128) {
            Response::error('face_descriptor must be an array of exactly 128 numbers', 422);
        }
        foreach ($descriptor as $v) {
            if (!is_numeric($v) || !is_finite((float)$v)) {
                Response::error('face_descriptor must contain only finite numeric values', 422);
            }
        }

        $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        // Buddy-punching / duplicate-enrollment guard: reject if this face is
        // already registered to a DIFFERENT active employee in the org, unless
        // HR explicitly confirms with force=true (e.g. a rare false-positive).
        if (empty($body['force'])) {
            $dup = FaceMatcher::findDuplicate($orgId, array_map('floatval', $descriptor), $id);
            if ($dup) {
                Response::json([
                    'success'    => false,
                    'message'    => "This face appears to already be registered to {$dup['name']} " .
                                    '(similarity ' . round($dup['similarity'] * 100) . '%). ' .
                                    'If this is a mistake, resubmit with force=true to override.',
                    'code'       => 'FACE_ALREADY_REGISTERED',
                    'duplicate'  => $dup,
                ], 409);
            }
        }

        // Fix #6: save photo to filesystem (keeps DB lean, avoids TEXT size limits).
        // If savePhoto fails (disk full etc.) we still save the descriptor — biometric matching
        // is what matters; the reference photo is non-critical.
        $photoPath = Upload::savePhoto($body['face_data'], 'face_' . $id);
        if ($photoPath === null) {
            // Fallback: validate base64 is not absurdly large before storing inline
            if (strlen($body['face_data']) > 2 * 1024 * 1024) {
                Response::error('face_data exceeds maximum allowed size', 413);
            }
        }

        $descriptorJson = json_encode(array_map('floatval', $descriptor));

        Database::update('employees', [
            'face_data'       => $photoPath ?? $body['face_data'],
            'face_descriptor' => $descriptorJson,
            'face_registered' => 1,
        ], 'id = ?', [$id]);

        Response::success(null, 'Face registered successfully');
    }

    // GET /employees/{id}/face-descriptor  — returns stored 128-D descriptor for clock-in
    // Fix #2: employees may only fetch their OWN descriptor; HR+ may fetch any
    public static function getFaceDescriptor(int $id): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $caller = AuthMiddleware::$user;
        $role   = $caller['role'] ?? '';

        // Non-privileged users can only fetch their own descriptor
        $hrRoles = ['super_admin', 'org_admin', 'hr_manager', 'supervisor'];
        if (!in_array($role, $hrRoles, true)) {
            // Resolve caller's employee record
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [$caller['id'], $orgId]
            );
            if (!$self || (int)$self['id'] !== $id) {
                Response::error('Forbidden — you may only access your own face data', 403);
            }
        }

        $emp = Database::fetchOne(
            'SELECT id, face_registered, face_descriptor FROM employees WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        if (!$emp['face_registered'] || empty($emp['face_descriptor'])) {
            Response::error('No face registered for this employee', 404);
        }

        $descriptor = json_decode($emp['face_descriptor'], true);
        if (!is_array($descriptor)) {
            Response::error('Stored face descriptor is corrupt — please re-register', 500);
        }

        Response::success(['descriptor' => $descriptor]);
    }
}
