<?php
// ============================================================
// SmartAttend — Report Controller
// ============================================================

class ReportController {

    // GET /api/reports/daily?date=2026-05-26
    public static function daily(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $date   = $_GET['date']   ?? date('Y-m-d');

        // Validate date format to avoid silent MySQL surprises
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            Response::error('Invalid date format. Use YYYY-MM-DD.', 400);
        }

        $branch = $_GET['branch_id'] ?? null;
        $dept   = $_GET['dept_id']   ?? null;

        $where  = ['e.organization_id = ?', 'e.is_active = 1'];
        $params = [$orgId];
        if ($branch) { $where[] = 'e.branch_id = ?'; $params[] = $branch; }
        if ($dept)   { $where[] = 'e.department_id = ?'; $params[] = $dept; }

        self::applyFieldWorkerFilter($where, $_GET['field_worker'] ?? null);
        $whereSQL = implode(' AND ', $where);

        $rows = Database::fetchAll(
            "SELECT e.staff_id, e.first_name, e.last_name, e.position,
                    e.is_field_worker,
                    d.name AS department, b.name AS branch,
                    al.check_in, al.check_out, al.status, al.is_late, al.is_early_departure,
                    al.work_hours, al.overtime_hours, al.is_remote, al.is_geofence_valid,
                    al.face_confidence,
                    al.check_in_address, al.check_out_address,
                    al.check_in_accuracy, al.check_out_accuracy,
                    al.location_flagged,
                    al.presence_checks_total, al.presence_checks_passed,
                    al.presence_flagged, al.presence_flag_reason
             FROM employees e
             LEFT JOIN attendance_logs al ON al.employee_id = e.id AND al.date = ?
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE $whereSQL
             ORDER BY e.first_name ASC",
            array_merge([$date], $params)
        );

        // Derive a presence-integrity status per row so the report can group
        // passers vs incomplete/failed:
        //   passed   → had checks and none were flagged
        //   flagged  → a check failed / was missed / left the zone
        //   no_checks→ clocked in but no checks have resolved yet
        //   ''       → did not clock in (n/a)
        foreach ($rows as &$r) {
            if (empty($r['check_in'])) {
                $r['presence_status'] = '';
            } elseif (!empty($r['presence_flagged'])) {
                $r['presence_status'] = 'flagged';
            } elseif ((int)$r['presence_checks_total'] > 0) {
                $r['presence_status'] = 'passed';
            } else {
                $r['presence_status'] = 'no_checks';
            }
        }
        unset($r);

        $summary = [
            'date'    => $date,
            'total'   => count($rows),
            'present' => count(array_filter($rows, fn($r) => in_array($r['status'], ['present','late']))),
            'absent'  => count(array_filter($rows, fn($r) => empty($r['status']) || $r['status'] === 'absent')),
            'late'    => count(array_filter($rows, fn($r) => $r['status'] === 'late')),
            'on_leave'=> count(array_filter($rows, fn($r) => $r['status'] === 'on_leave')),
            'presence_passed'  => count(array_filter($rows, fn($r) => $r['presence_status'] === 'passed')),
            'presence_flagged' => count(array_filter($rows, fn($r) => $r['presence_status'] === 'flagged')),
        ];

        Response::success(['summary' => $summary, 'records' => $rows]);
    }

    // GET /api/reports/monthly?year=2026&month=05
    public static function monthly(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $year  = $_GET['year']  ?? date('Y');
        $month = str_pad($_GET['month'] ?? date('m'), 2, '0', STR_PAD_LEFT);
        $from  = "$year-$month-01";
        $to    = date('Y-m-t', strtotime($from));
        $dept  = $_GET['dept_id'] ?? null;
        $branch= $_GET['branch_id'] ?? null;

        $where  = ['e.organization_id = ?', 'e.is_active = 1'];
        $params = [$orgId];
        if ($dept)   { $where[] = 'e.department_id = ?'; $params[] = $dept; }
        if ($branch) { $where[] = 'e.branch_id = ?';     $params[] = $branch; }
        self::applyFieldWorkerFilter($where, $_GET['field_worker'] ?? null);
        $whereSQL = implode(' AND ', $where);

        $employees = Database::fetchAll(
            "SELECT e.id, e.staff_id, e.first_name, e.last_name, e.position,
                    d.name AS department, b.name AS branch
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE $whereSQL ORDER BY e.first_name",
            $params
        );

        // Filter logs to only the matching employees (avoids loading the entire org's data)
        $empIds = array_column($employees, 'id');
        if (empty($empIds)) {
            Response::success(['period' => "$year-$month", 'from' => $from, 'to' => $to, 'records' => []]);
            return;
        }
        $empPlaceholders = implode(',', array_fill(0, count($empIds), '?'));
        $logs = Database::fetchAll(
            "SELECT employee_id, date, status, work_hours, overtime_hours, is_late
             FROM attendance_logs
             WHERE organization_id = ? AND date BETWEEN ? AND ?
               AND employee_id IN ($empPlaceholders)",
            array_merge([$orgId, $from, $to], $empIds)
        );

        // Index logs by employee
        $logMap = [];
        foreach ($logs as $log) {
            $logMap[$log['employee_id']][$log['date']] = $log;
        }

        $report = [];
        foreach ($employees as $emp) {
            $empLogs = $logMap[$emp['id']] ?? [];
            $present = 0; $absent = 0; $late = 0; $leave = 0;
            $totalHours = 0; $overtime = 0;

            foreach ($empLogs as $log) {
                if (in_array($log['status'], ['present','late'])) $present++;
                elseif ($log['status'] === 'absent') $absent++;
                elseif ($log['status'] === 'on_leave') $leave++;
                if ($log['is_late']) $late++;
                $totalHours += (float)$log['work_hours'];
                $overtime   += (float)$log['overtime_hours'];
            }

            $report[] = [
                'staff_id'   => $emp['staff_id'],
                'name'       => $emp['first_name'] . ' ' . $emp['last_name'],
                'department' => $emp['department'],
                'branch'     => $emp['branch'],
                'present'    => $present,
                'absent'     => $absent,
                'late'       => $late,
                'on_leave'   => $leave,
                'work_hours' => round($totalHours, 2),
                'overtime'   => round($overtime, 2),
            ];
        }

        Response::success([
            'period'  => "$year-$month",
            'from'    => $from,
            'to'      => $to,
            'records' => $report,
        ]);
    }

    // GET /api/reports/employee?employee_id=&from=&to=&status=
    // Individual staff report (#3): correct date-range stats (#2) + performance
    // score (#10) + a detailed daily history with locations & device.
    public static function employee(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $role  = AuthMiddleware::role();

        $empId = (int)($_GET['employee_id'] ?? 0);
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');
        $statusFilter = $_GET['status'] ?? null;

        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) {
            Response::error('Invalid date range. Use YYYY-MM-DD.', 400);
        }

        // Employees may only pull their own report; supervisors+ any in their org.
        if ($role === 'employee') {
            $self = Database::fetchOne('SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]);
            if (!$self) Response::notFound('Employee profile not found');
            $empId = (int)$self['id'];
        } elseif (!$empId) {
            Response::error('employee_id is required', 400);
        }

        $emp = Database::fetchOne(
            "SELECT e.id, e.staff_id, e.first_name, e.last_name, e.position, e.photo,
                    d.name AS department, b.name AS branch,
                    s.name AS shift_name, s.start_time, s.end_time
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             LEFT JOIN shifts s ON s.id = e.shift_id
             WHERE e.id = ? AND e.organization_id = ?",
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        $stats = StatsService::employeeStats($orgId, $empId, $from, $to);

        // Detailed daily records (with full location + device data).
        $where  = ['al.employee_id = ?', 'al.organization_id = ?', 'al.date BETWEEN ? AND ?'];
        $params = [$empId, $orgId, $from, $to];
        if ($statusFilter) { $where[] = 'al.status = ?'; $params[] = $statusFilter; }
        $records = Database::fetchAll(
            "SELECT al.date, al.check_in, al.check_out, al.work_hours, al.overtime_hours,
                    al.status, al.is_late, al.is_early_departure, al.is_remote,
                    al.check_in_lat, al.check_in_lng, al.check_in_address,
                    al.check_out_lat, al.check_out_lng, al.check_out_address,
                    al.check_in_device, al.check_out_device, al.location_flagged,
                    al.face_confidence, al.notes
             FROM attendance_logs al
             WHERE " . implode(' AND ', $where) . "
             ORDER BY al.date DESC",
            $params
        );

        Response::success([
            'employee' => [
                'id'         => (int)$emp['id'],
                'staff_id'   => $emp['staff_id'],
                'name'       => trim($emp['first_name'] . ' ' . $emp['last_name']),
                'department' => $emp['department'],
                'position'   => $emp['position'],
                'branch'     => $emp['branch'],
                'shift'      => $emp['shift_name'],
                'photo'      => $emp['photo'],
            ],
            'stats'   => $stats,
            'records' => $records,
        ]);
    }

    // GET /api/reports/late?from=&to=
    public static function lateReport(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');

        $rows = Database::fetchAll(
            "SELECT al.employee_id, al.date, al.check_in, e.staff_id, e.first_name, e.last_name,
                    d.name AS department, b.name AS branch,
                    s.start_time AS shift_start,
                    GREATEST(0, TIMESTAMPDIFF(
                        MINUTE,
                        TIMESTAMP(al.date, COALESCE(s.start_time, '09:00:00')),
                        al.check_in
                    )) AS minutes_late
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             LEFT JOIN shifts s ON s.id = al.shift_id
             WHERE al.organization_id = ? AND al.is_late = 1 AND al.date BETWEEN ? AND ?
             ORDER BY al.date DESC, al.check_in DESC",
            [$orgId, $from, $to]
        );

        // Per-employee rankings: occurrence count + accumulated late minutes (#5).
        $rank = []; $totalMinutes = 0;
        foreach ($rows as $r) {
            $mins = (int)($r['minutes_late'] ?? 0);
            $totalMinutes += $mins;
            $id = $r['employee_id'];
            if (!isset($rank[$id])) {
                $rank[$id] = [
                    'staff_id'      => $r['staff_id'],
                    'name'          => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department'    => $r['department'],
                    'late_count'    => 0,
                    'total_minutes' => 0,
                ];
            }
            $rank[$id]['late_count']++;
            $rank[$id]['total_minutes'] += $mins;
        }
        $rankings = array_values($rank);
        usort($rankings, fn($a, $b) => $b['total_minutes'] <=> $a['total_minutes']);

        Response::success([
            'records'       => $rows,
            'total'         => count($rows),
            'total_minutes' => $totalMinutes,
            'rankings'      => $rankings,
        ]);
    }

    // GET /api/reports/absentee?from=&to=
    public static function absenteeReport(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');

        $rows = Database::fetchAll(
            "SELECT al.employee_id, al.date, e.staff_id, e.first_name, e.last_name,
                    d.name AS department, b.name AS branch
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE al.organization_id = ? AND al.status = 'absent' AND al.date BETWEEN ? AND ?
             ORDER BY al.date DESC",
            [$orgId, $from, $to]
        );

        // Per-employee rankings: total absences + longest consecutive run (#6).
        $byEmp = [];
        foreach ($rows as $r) {
            $byEmp[$r['employee_id']]['meta'] = [
                'staff_id'   => $r['staff_id'],
                'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                'department' => $r['department'],
            ];
            $byEmp[$r['employee_id']]['dates'][] = $r['date'];
        }
        $rankings = [];
        foreach ($byEmp as $info) {
            $dates = $info['dates'];
            sort($dates);                       // ascending for consecutive detection
            $maxRun = $cur = 0; $prev = null;
            foreach ($dates as $d) {
                if ($prev !== null && (strtotime($d) - strtotime($prev)) === 86400) {
                    $cur++;
                } else {
                    $cur = 1;
                }
                $maxRun = max($maxRun, $cur);
                $prev = $d;
            }
            $rankings[] = array_merge($info['meta'], [
                'absences'        => count($dates),
                'max_consecutive' => $maxRun,
            ]);
        }
        usort($rankings, fn($a, $b) => $b['absences'] <=> $a['absences']);

        Response::success([
            'records'  => $rows,
            'total'    => count($rows),
            'rankings' => $rankings,
        ]);
    }

    // GET /api/reports/overtime?from=&to=
    public static function overtimeReport(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');

        $rows = Database::fetchAll(
            "SELECT e.staff_id, e.first_name, e.last_name,
                    d.name AS department,
                    SUM(al.overtime_hours) AS total_overtime,
                    COUNT(*) AS days_with_overtime
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE al.organization_id = ? AND al.overtime_hours > 0 AND al.date BETWEEN ? AND ?
             GROUP BY al.employee_id, e.staff_id, e.first_name, e.last_name, d.name
             ORDER BY total_overtime DESC",
            [$orgId, $from, $to]
        );

        Response::success(['records' => $rows, 'total' => count($rows)]);
    }

    // GET /api/reports/leave?from=&to=&employee_id=&dept_id=&leave_type=
    // Leave report: each request with the employee's allocation/used/remaining for
    // that leave type, plus request status and dates.
    public static function leave(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-01-01');
        $to    = $_GET['to']   ?? date('Y-m-d');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) {
            Response::error('Invalid date range. Use YYYY-MM-DD.', 400);
        }
        $rows = self::buildLeaveReportData($orgId, $from, $to,
            $_GET['leave_type'] ?? null, (int)($_GET['employee_id'] ?? 0), $_GET['dept_id'] ?? null);
        Response::success(['from' => $from, 'to' => $to, 'records' => $rows, 'total' => count($rows)]);
    }

    /** Builds leave-report rows (shared by JSON endpoint and export). */
    private static function buildLeaveReportData(int $orgId, string $from, string $to, ?string $leaveType, int $empId, ?string $dept): array {
        // Capped type → balance columns; uncapped types report '—' for allocation.
        $capped = [
            'annual'    => ['annual_total', 'annual_used'],
            'sick'      => ['sick_total', 'sick_used'],
            'casual'    => ['casual_total', 'casual_used'],
            'emergency' => ['emergency_total', 'emergency_used'],
        ];

        $where  = ['lr.organization_id = ?', 'lr.start_date BETWEEN ? AND ?'];
        $params = [$orgId, $from, $to];
        if ($leaveType) { $where[] = 'lr.leave_type = ?';   $params[] = $leaveType; }
        if ($empId)     { $where[] = 'lr.employee_id = ?';   $params[] = $empId; }
        if ($dept)      { $where[] = 'e.department_id = ?';  $params[] = $dept; }

        $rows = Database::fetchAll(
            "SELECT lr.id, lr.leave_type, lr.days, lr.status, lr.start_date, lr.end_date,
                    lr.created_at, lr.reviewed_at,
                    e.first_name, e.last_name, e.staff_id, d.name AS dept_name,
                    lb.annual_total, lb.annual_used, lb.sick_total, lb.sick_used,
                    lb.casual_total, lb.casual_used, lb.emergency_total, lb.emergency_used
             FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN leave_balances lb ON lb.employee_id = lr.employee_id AND lb.year = YEAR(lr.start_date)
             WHERE " . implode(' AND ', $where) . "
             ORDER BY lr.created_at DESC",
            $params
        );

        $out = [];
        foreach ($rows as $r) {
            $type = $r['leave_type'];
            $alloc = $used = $remaining = '—';
            if (isset($capped[$type])) {
                [$tc, $uc] = $capped[$type];
                $alloc     = (int)($r[$tc] ?? 0);
                $used      = (int)($r[$uc] ?? 0);
                $remaining = max(0, $alloc - $used);
            }
            $out[] = [
                'employee'      => trim($r['first_name'] . ' ' . $r['last_name']),
                'staff_id'      => $r['staff_id'],
                'department'    => $r['dept_name'] ?? '',
                'leave_type'    => $type,
                'days'          => (int)$r['days'],
                'allocation'    => $alloc,
                'used'          => $used,
                'remaining'     => $remaining,
                'status'        => $r['status'],
                'date_requested'=> $r['created_at'] ? date('Y-m-d', strtotime($r['created_at'])) : '',
                'date_approved' => $r['reviewed_at'] ? date('Y-m-d', strtotime($r['reviewed_at'])) : '',
            ];
        }
        return $out;
    }

    // GET /api/reports/exceptions?from=&to=&type=&employee_id=&dept_id=
    // Unified attendance-exception report covering 5 categories.
    public static function exceptions(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');
        $type  = $_GET['type'] ?? null;   // missing_checkout|late|early_departure|unapproved_correction|unapproved_early_checkout
        $empId = (int)($_GET['employee_id'] ?? 0);
        $dept  = $_GET['dept_id'] ?? null;

        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) {
            Response::error('Invalid date range. Use YYYY-MM-DD.', 400);
        }
        $fromTs = strtotime($from);
        $toTs   = strtotime($to);
        if ($fromTs === false || $toTs === false || $toTs < $fromTs) {
            Response::error('Invalid date range', 400);
        }
        if (($toTs - $fromTs) > 366 * 86400) {
            Response::error('Date range cannot exceed 366 days. Narrow the range.', 400);
        }

        // Always build the full (unfiltered) set once, then derive the summary
        // and the filtered records from it — avoids a second 5-query pass.
        $all = self::buildExceptionData($orgId, $from, $to, null, $empId, $dept);
        $summary = [
            'missing_checkout'         => 0,
            'late'                     => 0,
            'early_departure'          => 0,
            'unapproved_correction'    => 0,
            'unapproved_early_checkout'=> 0,
            'presence_flag'            => 0,
        ];
        foreach ($all as $r) {
            if (isset($summary[$r['type']])) $summary[$r['type']]++;
        }

        $records = $type
            ? array_values(array_filter($all, fn($r) => $r['type'] === $type))
            : $all;

        Response::success([
            'from'     => $from,
            'to'       => $to,
            'summary'  => $summary,
            'records'  => $records,
            'total'    => count($records),
        ]);
    }

    /**
     * Collects attendance-exception rows of one or all categories into a single
     * unified list sorted by date DESC. Each row has identical keys.
     */
    private static function buildExceptionData(int $orgId, string $from, string $to, ?string $type, int $empId = 0, ?string $dept = null): array {
        $out = [];

        $empFilter  = $empId ? ' AND al.employee_id = ?' : '';
        $deptFilter = $dept  ? ' AND e.department_id = ?' : '';

        $extra = [];
        if ($empId) $extra[] = $empId;
        if ($dept)  $extra[] = $dept;

        // 1) Missing Clock-Out (status = incomplete)
        if (!$type || $type === 'missing_checkout') {
            $rows = Database::fetchAll(
                "SELECT al.date, al.check_in, al.check_out, e.staff_id, e.first_name, e.last_name,
                        d.name AS department
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id = ? AND al.status = 'incomplete' AND al.date BETWEEN ? AND ?{$empFilter}{$deptFilter}
                 ORDER BY al.date DESC",
                array_merge([$orgId, $from, $to], $extra)
            );
            foreach ($rows as $r) {
                $out[] = [
                    'type'       => 'missing_checkout',
                    'type_label' => 'Missing Clock-Out',
                    'date'       => $r['date'],
                    'staff_id'   => $r['staff_id'],
                    'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department' => $r['department'] ?? '',
                    'details'    => 'Clocked in ' . ($r['check_in'] ? date('H:i', strtotime($r['check_in'])) : '—') . ', never clocked out',
                ];
            }
        }

        // 2) Late Arrivals (is_late = 1)
        if (!$type || $type === 'late') {
            $rows = Database::fetchAll(
                "SELECT al.date, al.check_in, e.staff_id, e.first_name, e.last_name, d.name AS department
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id = ? AND al.is_late = 1 AND al.date BETWEEN ? AND ?{$empFilter}{$deptFilter}
                 ORDER BY al.date DESC",
                array_merge([$orgId, $from, $to], $extra)
            );
            foreach ($rows as $r) {
                $out[] = [
                    'type'       => 'late',
                    'type_label' => 'Late Arrival',
                    'date'       => $r['date'],
                    'staff_id'   => $r['staff_id'],
                    'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department' => $r['department'] ?? '',
                    'details'    => 'Clocked in ' . ($r['check_in'] ? date('H:i', strtotime($r['check_in'])) : '—'),
                ];
            }
        }

        // 3) Early Departures (is_early_departure = 1)
        if (!$type || $type === 'early_departure') {
            $rows = Database::fetchAll(
                "SELECT al.date, al.check_out, e.staff_id, e.first_name, e.last_name, d.name AS department
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id = ? AND al.is_early_departure = 1 AND al.date BETWEEN ? AND ?{$empFilter}{$deptFilter}
                 ORDER BY al.date DESC",
                array_merge([$orgId, $from, $to], $extra)
            );
            foreach ($rows as $r) {
                $out[] = [
                    'type'       => 'early_departure',
                    'type_label' => 'Early Departure',
                    'date'       => $r['date'],
                    'staff_id'   => $r['staff_id'],
                    'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department' => $r['department'] ?? '',
                    'details'    => 'Clocked out ' . ($r['check_out'] ? date('H:i', strtotime($r['check_out'])) : '—'),
                ];
            }
        }

        // 4) Unapproved Corrections (attendance_corrections pending)
        if (!$type || $type === 'unapproved_correction') {
            $deptC = $dept ? ' AND e.department_id = ?' : '';
            $empC  = $empId ? ' AND ac.employee_id = ?' : '';
            $extraC = [];
            if ($empId) $extraC[] = $empId;
            if ($dept)  $extraC[] = $dept;
            $rows = Database::fetchAll(
                "SELECT ac.correction_date AS date, ac.created_at, e.staff_id, e.first_name, e.last_name, d.name AS department
                 FROM attendance_corrections ac
                 JOIN employees e ON e.id = ac.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE ac.organization_id = ? AND ac.status = 'pending' AND ac.correction_date BETWEEN ? AND ?{$empC}{$deptC}
                 ORDER BY ac.correction_date DESC",
                array_merge([$orgId, $from, $to], $extraC)
            );
            foreach ($rows as $r) {
                $out[] = [
                    'type'       => 'unapproved_correction',
                    'type_label' => 'Unapproved Correction',
                    'date'       => $r['date'],
                    'staff_id'   => $r['staff_id'],
                    'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department' => $r['department'] ?? '',
                    'details'    => 'Correction request pending review',
                ];
            }
        }

        // 5) Unapproved Early Clock-Outs (early_checkout_requests pending)
        if (!$type || $type === 'unapproved_early_checkout') {
            $deptE = $dept ? ' AND e.department_id = ?' : '';
            $empE  = $empId ? ' AND eco.employee_id = ?' : '';
            $extraE = [];
            if ($empId) $extraE[] = $empId;
            if ($dept)  $extraE[] = $dept;
            $rows = Database::fetchAll(
                "SELECT eco.request_date AS date, eco.desired_time, e.staff_id, e.first_name, e.last_name, d.name AS department
                 FROM early_checkout_requests eco
                 JOIN employees e ON e.id = eco.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE eco.organization_id = ? AND eco.status = 'pending' AND eco.request_date BETWEEN ? AND ?{$empE}{$deptE}
                 ORDER BY eco.request_date DESC",
                array_merge([$orgId, $from, $to], $extraE)
            );
            foreach ($rows as $r) {
                $out[] = [
                    'type'       => 'unapproved_early_checkout',
                    'type_label' => 'Unapproved Early Clock-Out',
                    'date'       => $r['date'],
                    'staff_id'   => $r['staff_id'],
                    'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department' => $r['department'] ?? '',
                    'details'    => 'Early clock-out request pending' . (!empty($r['desired_time']) ? ' (wants ' . date('H:i', strtotime($r['desired_time'])) . ')' : ''),
                ];
            }
        }

        // 6) Presence Integrity flags (failed / missed check, or left the zone mid-shift)
        if (!$type || $type === 'presence_flag') {
            $rows = Database::fetchAll(
                "SELECT al.date, al.presence_checks_passed, al.presence_checks_total, al.presence_flag_reason,
                        e.staff_id, e.first_name, e.last_name, d.name AS department
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id = ? AND al.presence_flagged = 1 AND al.date BETWEEN ? AND ?{$empFilter}{$deptFilter}
                 ORDER BY al.date DESC",
                array_merge([$orgId, $from, $to], $extra)
            );
            foreach ($rows as $r) {
                $out[] = [
                    'type'       => 'presence_flag',
                    'type_label' => 'Presence Integrity',
                    'date'       => $r['date'],
                    'staff_id'   => $r['staff_id'],
                    'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'department' => $r['department'] ?? '',
                    'details'    => ($r['presence_flag_reason'] ?: 'Failed presence integrity')
                                    . ' (' . (int)$r['presence_checks_passed'] . '/' . (int)$r['presence_checks_total'] . ' checks passed)',
                ];
            }
        }

        // Sort unified list by date DESC
        usort($out, fn($a, $b) => strcmp($b['date'], $a['date']));
        return $out;
    }

    // GET /api/reports/export?type=daily|monthly&format=csv|pdf|xlsx&from=&to=&dept_id=&branch_id=
    public static function export(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $type   = $_GET['type']   ?? 'monthly';
        $format = strtolower($_GET['format'] ?? 'csv');
        $from   = $_GET['from']   ?? date('Y-m-01');
        $to     = $_GET['to']     ?? date('Y-m-d');

        // FIX #14: cap the date range to 366 days to prevent multi-year queries
        // from pulling millions of rows into memory.
        $fromTs = strtotime($from);
        $toTs   = strtotime($to);
        if ($fromTs === false || $toTs === false || $toTs < $fromTs) {
            Response::error('Invalid date range', 400);
        }
        if (($toTs - $fromTs) > 366 * 86400) {
            Response::error('Date range cannot exceed 366 days. Split into smaller exports.', 400);
        }
        $dept   = $_GET['dept_id']   ?? null;
        $branch = $_GET['branch_id'] ?? null;

        // Report-type exports (individual / late / absentee / overtime) reuse the
        // same calculation logic as their JSON endpoints, then emit CSV/PDF.
        if (in_array($type, ['employee', 'late', 'absentee', 'overtime', 'exceptions', 'leave'], true)) {
            $data     = self::buildReportExportData($type, $orgId, $from, $to);
            $safeType = preg_replace('/[^a-zA-Z0-9_-]/', '', $type);
            $safeFrom = preg_replace('/[^0-9-]/', '', $from);
            $safeTo   = preg_replace('/[^0-9-]/', '', $to);
            $filename = "attendance_{$safeType}_{$safeFrom}_{$safeTo}";
            self::emitExport($data, $type, $from, $to, $filename, $format);
            return; // emitExport exits
        }

        $where  = ['e.organization_id = ?', 'e.is_active = 1'];
        $params = [$orgId];
        if ($dept)   { $where[] = 'e.department_id = ?'; $params[] = $dept; }
        if ($branch) { $where[] = 'e.branch_id = ?';     $params[] = $branch; }
        self::applyFieldWorkerFilter($where, $_GET['field_worker'] ?? null);
        $whereSQL = implode(' AND ', $where);

        // Fetch records
        $employees = Database::fetchAll(
            "SELECT e.id, e.staff_id, e.first_name, e.last_name, e.position,
                    e.is_field_worker,
                    d.name AS department, b.name AS branch
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE $whereSQL ORDER BY e.first_name",
            $params
        );

        $logs = Database::fetchAll(
            "SELECT employee_id, date, status, check_in, check_out, work_hours, overtime_hours, is_late,
                    check_in_address, check_out_address
             FROM attendance_logs
             WHERE organization_id = ? AND date BETWEEN ? AND ?",
            [$orgId, $from, $to]
        );

        $logMap = [];
        foreach ($logs as $log) {
            $logMap[$log['employee_id']][$log['date']] = $log;
        }

        // Build data rows
        $data = [];
        foreach ($employees as $emp) {
            $empLogs = $logMap[$emp['id']] ?? [];
            if ($type === 'daily') {
                foreach ($empLogs as $log) {
                    // Always include location columns so all rows have identical
                    // keys — CSV headers (derived from the first row) must match every row.
                    $data[] = [
                        'Staff ID'           => $emp['staff_id'],
                        'Name'               => $emp['first_name'] . ' ' . $emp['last_name'],
                        'Department'         => $emp['department'] ?? '',
                        'Branch'             => $emp['branch'] ?? '',
                        'Date'               => $log['date'],
                        'Status'             => $log['status'],
                        'Check In'           => $log['check_in'] ? date('H:i', strtotime($log['check_in'])) : '',
                        'Check Out'          => $log['check_out'] ? date('H:i', strtotime($log['check_out'])) : '',
                        'Work Hours'         => $log['work_hours'] ?? '',
                        'Late'               => $log['is_late'] ? 'Yes' : 'No',
                        'Field Worker'       => !empty($emp['is_field_worker']) ? 'Yes' : 'No',
                        'Check-In Location'  => !empty($emp['is_field_worker']) ? ($log['check_in_address']  ?? '') : '',
                        'Check-Out Location' => !empty($emp['is_field_worker']) ? ($log['check_out_address'] ?? '') : '',
                    ];
                }
            } else {
                $present = 0; $absent = 0; $late = 0; $leave = 0; $totalHours = 0;
                foreach ($empLogs as $log) {
                    if (in_array($log['status'], ['present','late'])) $present++;
                    elseif ($log['status'] === 'absent') $absent++;
                    elseif ($log['status'] === 'on_leave') $leave++;
                    if ($log['is_late']) $late++;
                    $totalHours += (float)$log['work_hours'];
                }
                $data[] = [
                    'Staff ID'    => $emp['staff_id'],
                    'Name'        => $emp['first_name'] . ' ' . $emp['last_name'],
                    'Department'  => $emp['department'] ?? '',
                    'Branch'      => $emp['branch'] ?? '',
                    'Present'     => $present,
                    'Absent'      => $absent,
                    'Late'        => $late,
                    'On Leave'    => $leave,
                    'Work Hours'  => round($totalHours, 2),
                ];
            }
        }

        // Sanitize filename components — only allow alphanumeric, dash, underscore
        $safeType = preg_replace('/[^a-zA-Z0-9_-]/', '', $type);
        $safeFrom = preg_replace('/[^0-9-]/', '', $from);
        $safeTo   = preg_replace('/[^0-9-]/', '', $to);
        $filename = "attendance_{$safeType}_{$safeFrom}_{$safeTo}";

        self::emitExport($data, $type, $from, $to, $filename, $format);
    }

    /** Streams $data as CSV, XLSX, or printable HTML/PDF and exits. */
    private static function emitExport(array $data, string $type, string $from, string $to, string $filename, string $format): void {
        // Flush all active output buffer levels before sending file headers.
        while (ob_get_level() > 0) ob_end_clean();

        if ($format === 'csv') {
            header('Content-Type: text/csv; charset=UTF-8');
            header("Content-Disposition: attachment; filename=\"{$filename}.csv\"");
            header('Cache-Control: no-store');
            $out = fopen('php://output', 'w');
            fprintf($out, chr(0xEF) . chr(0xBB) . chr(0xBF)); // UTF-8 BOM for Excel
            if (!empty($data)) fputcsv($out, array_keys($data[0]));
            foreach ($data as $row) fputcsv($out, $row);
            fclose($out);
            exit;
        }

        if ($format === 'xlsx') {
            $headers = empty($data) ? [] : array_keys($data[0]);
            $types   = array_map(function($k) {
                return preg_match('/hours|overtime|count|minutes|days/i', $k) ? 'number' : 'string';
            }, $headers);
            $writer  = new XLSXWriter($headers, $types);
            foreach ($data as $row) $writer->addRow(array_values($row));
            $writer->download($filename . '.xlsx');
            // download() exits
        }

        // Simple HTML-to-PDF via inline HTML (no dependencies)
        header('Content-Type: text/html; charset=UTF-8');
        echo self::buildHtmlReport($data, $type, $from, $to, $filename);
        exit;
    }

    /**
     * Builds export rows for the report-type exports (employee / late / absentee /
     * overtime). Mirrors the JSON endpoints so the CSV/PDF matches what's on screen.
     */
    private static function buildReportExportData(string $type, int $orgId, string $from, string $to): array {
        $data = [];

        if ($type === 'leave') {
            $rows = self::buildLeaveReportData($orgId, $from, $to,
                $_GET['leave_type'] ?? null, (int)($_GET['employee_id'] ?? 0), $_GET['dept_id'] ?? null);
            foreach ($rows as $r) {
                $data[] = [
                    'Employee'       => $r['employee'],
                    'Staff ID'       => $r['staff_id'],
                    'Department'     => $r['department'],
                    'Leave Type'     => ucfirst($r['leave_type']),
                    'Days'           => $r['days'],
                    'Allocation'     => $r['allocation'],
                    'Used'           => $r['used'],
                    'Remaining'      => $r['remaining'],
                    'Status'         => $r['status'],
                    'Date Requested' => $r['date_requested'],
                    'Date Approved'  => $r['date_approved'],
                ];
            }
            return $data;
        }

        if ($type === 'exceptions') {
            $filterType = $_GET['exception_type'] ?? ($_GET['type_filter'] ?? null);
            $empId = (int)($_GET['employee_id'] ?? 0);
            $dept  = $_GET['dept_id'] ?? null;
            $rows  = self::buildExceptionData($orgId, $from, $to, $filterType, $empId, $dept);
            foreach ($rows as $r) {
                $data[] = [
                    'Date'           => $r['date'],
                    'Exception Type' => $r['type_label'],
                    'Staff ID'       => $r['staff_id'],
                    'Name'           => $r['name'],
                    'Department'     => $r['department'],
                    'Details'        => $r['details'],
                ];
            }
            return $data;
        }

        if ($type === 'employee') {
            $empId = (int)($_GET['employee_id'] ?? 0);
            if (!$empId) Response::error('employee_id is required for individual export', 400);
            $statusFilter = $_GET['status'] ?? null;

            $where  = ['al.employee_id = ?', 'al.organization_id = ?', 'al.date BETWEEN ? AND ?'];
            $params = [$empId, $orgId, $from, $to];
            if ($statusFilter) { $where[] = 'al.status = ?'; $params[] = $statusFilter; }
            $records = Database::fetchAll(
                "SELECT al.date, al.status, al.check_in, al.check_out, al.work_hours, al.overtime_hours,
                        al.is_late, al.is_remote, al.check_in_address, al.check_out_address,
                        al.face_confidence, al.notes
                 FROM attendance_logs al
                 WHERE " . implode(' AND ', $where) . " ORDER BY al.date ASC",
                $params
            );
            foreach ($records as $r) {
                $data[] = [
                    'Date'         => $r['date'],
                    'Status'       => $r['status'],
                    'Check In'     => $r['check_in']  ? date('H:i', strtotime($r['check_in']))  : '',
                    'Check Out'    => $r['check_out'] ? date('H:i', strtotime($r['check_out'])) : '',
                    'Work Hours'   => $r['work_hours'] ?? '',
                    'Overtime'     => $r['overtime_hours'] ?? '',
                    'Late'         => $r['is_late'] ? 'Yes' : 'No',
                    'Remote'       => $r['is_remote'] ? 'Yes' : 'No',
                    'Check-In Location'  => $r['check_in_address']  ?? '',
                    'Check-Out Location' => $r['check_out_address'] ?? '',
                    'Face %'       => $r['face_confidence'] !== null ? round((float)$r['face_confidence'] * 100) . '%' : '',
                    'Notes'        => $r['notes'] ?? '',
                ];
            }
            return $data;
        }

        if ($type === 'late') {
            $rows = Database::fetchAll(
                "SELECT al.date, al.check_in, e.staff_id, e.first_name, e.last_name,
                        d.name AS department, b.name AS branch, s.start_time AS shift_start,
                        GREATEST(0, TIMESTAMPDIFF(MINUTE,
                            TIMESTAMP(al.date, COALESCE(s.start_time, '09:00:00')), al.check_in)) AS minutes_late
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 LEFT JOIN branches b ON b.id = e.branch_id
                 LEFT JOIN shifts s ON s.id = al.shift_id
                 WHERE al.organization_id = ? AND al.is_late = 1 AND al.date BETWEEN ? AND ?
                 ORDER BY al.date DESC, al.check_in DESC",
                [$orgId, $from, $to]
            );
            foreach ($rows as $r) {
                $data[] = [
                    'Date'        => $r['date'],
                    'Staff ID'    => $r['staff_id'],
                    'Name'        => trim($r['first_name'] . ' ' . $r['last_name']),
                    'Department'  => $r['department'] ?? '',
                    'Branch'      => $r['branch'] ?? '',
                    'Check In'    => $r['check_in'] ? date('H:i', strtotime($r['check_in'])) : '',
                    'Shift Start' => $r['shift_start'] ?? '',
                    'Minutes Late'=> (int)$r['minutes_late'],
                ];
            }
            return $data;
        }

        if ($type === 'absentee') {
            $rows = Database::fetchAll(
                "SELECT al.date, e.staff_id, e.first_name, e.last_name,
                        d.name AS department, b.name AS branch
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 LEFT JOIN branches b ON b.id = e.branch_id
                 WHERE al.organization_id = ? AND al.status = 'absent' AND al.date BETWEEN ? AND ?
                 ORDER BY al.date DESC",
                [$orgId, $from, $to]
            );
            foreach ($rows as $r) {
                $data[] = [
                    'Date'       => $r['date'],
                    'Staff ID'   => $r['staff_id'],
                    'Name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                    'Department' => $r['department'] ?? '',
                    'Branch'     => $r['branch'] ?? '',
                ];
            }
            return $data;
        }

        // overtime
        $rows = Database::fetchAll(
            "SELECT e.staff_id, e.first_name, e.last_name, d.name AS department,
                    SUM(al.overtime_hours) AS total_overtime, COUNT(*) AS days_with_overtime
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE al.organization_id = ? AND al.overtime_hours > 0 AND al.date BETWEEN ? AND ?
             GROUP BY al.employee_id, e.staff_id, e.first_name, e.last_name, d.name
             ORDER BY total_overtime DESC",
            [$orgId, $from, $to]
        );
        foreach ($rows as $r) {
            $data[] = [
                'Staff ID'         => $r['staff_id'],
                'Name'             => trim($r['first_name'] . ' ' . $r['last_name']),
                'Department'       => $r['department'] ?? '',
                'Total Overtime'   => round((float)$r['total_overtime'], 2),
                'Days w/ Overtime' => $r['days_with_overtime'],
            ];
        }
        return $data;
    }

    /**
     * Appends an is_field_worker condition to the $where array.
     * Kept as a helper to avoid duplicating the same three lines across
     * daily(), monthly(), and export().
     * Note: field_worker='1'/'0' is a string comparison (GET params are strings).
     */
    private static function applyFieldWorkerFilter(array &$where, ?string $fw): void {
        if ($fw === '1') { $where[] = 'e.is_field_worker = 1'; }
        if ($fw === '0') { $where[] = 'e.is_field_worker = 0'; }
    }

    private static function buildHtmlReport(array $data, string $type, string $from, string $to, string $filename): string {
        $cols = empty($data) ? [] : array_keys($data[0]);

        // FIX #2 (XSS): HTML-encode every cell value before injecting into markup.
        $e = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');

        $rows = '';
        foreach ($data as $row) {
            $cells = implode('', array_map(fn($v) => '<td>' . $e($v) . '</td>', $row));
            $rows .= "<tr>$cells</tr>\n";
        }
        $headers = implode('', array_map(fn($c) => '<th>' . $e($c) . '</th>', $cols));

        // FIX #18: use date() rather than raw REQUEST_TIME_FLOAT (Unix float).
        $generated = date('Y-m-d H:i:s');
        $title     = $e(ucfirst($type) . " Attendance Report: $from to $to");

        return <<<HTML
<!DOCTYPE html><html><head>
<meta charset="UTF-8">
<title>$title</title>
<style>
  body{font-family:Arial,sans-serif;font-size:11px;margin:20px}
  h2{color:#4F6CF7;margin-bottom:4px}
  .sub{color:#666;margin-bottom:16px;font-size:10px}
  table{width:100%;border-collapse:collapse}
  th{background:#4F6CF7;color:#fff;padding:6px 8px;text-align:left;font-size:10px}
  td{padding:5px 8px;border-bottom:1px solid #eee}
  tr:nth-child(even){background:#f9f9fb}
  @media print{button{display:none}}
</style>
</head><body>
<h2>$title</h2>
<p class="sub">Generated: $generated</p>
<button onclick="window.print()" style="margin-bottom:12px;padding:6px 14px;background:#4F6CF7;color:#fff;border:none;border-radius:6px;cursor:pointer">Print / Save PDF</button>
<table><thead><tr>$headers</tr></thead><tbody>$rows</tbody></table>
</body></html>
HTML;
    }
}
