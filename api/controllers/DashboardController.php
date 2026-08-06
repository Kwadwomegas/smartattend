<?php
// ============================================================
// SmartAttend — Dashboard Controller
// ============================================================

class DashboardController {

    // GET /api/dashboard/stats
    public static function stats(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();

        // Use the org's configured timezone for "today" so the dashboard's day
        // matches the day attendance is actually recorded under (AttendanceController
        // records against the org timezone, not the server's).
        $orgRow = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
        $tz     = new \DateTimeZone($orgRow['timezone'] ?? APP_TIMEZONE);
        $now    = new \DateTime('now', $tz);
        $today      = $now->format('Y-m-d');
        $monthStart = $now->format('Y-m-01'); // first day of current month
        $monthEnd   = $now->format('Y-m-t');  // last day  of current month

        // Today summary
        $todayStats = Database::fetchOne(
            "SELECT
                COUNT(DISTINCT e.id) AS total_employees,
                SUM(CASE WHEN al.status IN ('present','late') AND al.check_out IS NULL THEN 1 ELSE 0 END) AS checked_in,
                SUM(CASE WHEN al.status = 'present' THEN 1 ELSE 0 END) AS present,
                SUM(CASE WHEN al.status = 'late'    THEN 1 ELSE 0 END) AS late,
                SUM(CASE WHEN al.status = 'on_leave' THEN 1 ELSE 0 END) AS on_leave,
                SUM(CASE WHEN al.is_remote = 1      THEN 1 ELSE 0 END) AS remote,
                SUM(CASE WHEN al.status = 'incomplete' THEN 1 ELSE 0 END) AS incomplete,
                -- Absent = explicitly marked absent OR no record at all. Counting by
                -- status (not total − distinct) stays correct after the mark_absent
                -- cron writes 'absent' rows, which would otherwise hide them.
                SUM(CASE WHEN al.status = 'absent' OR al.id IS NULL THEN 1 ELSE 0 END) AS absent
             FROM employees e
             LEFT JOIN attendance_logs al ON al.employee_id = e.id AND al.date = ?
             WHERE e.organization_id = ? AND e.is_active = 1",
            [$today, $orgId]
        );

        // ── Monthly trend (last 30 days) ───────────────────────────────────────
        // Absence must NOT be read from status='absent' rows alone — those only
        // exist after the nightly mark_absent cron runs. Instead we derive, for
        // each working day, absent = (employees eligible that day) − (employees
        // with any non-absent record). This stays correct whether or not the cron
        // has run, skips weekends/holidays, and accounts for hire dates.
        $trendStart = (new \DateTime($today, $tz))->modify('-29 days')->format('Y-m-d');

        // Per-day distinct-employee tallies. present = attended-but-not-late so the
        // client can add present+late without double-counting late arrivals.
        $trendRows = Database::fetchAll(
            "SELECT date,
                COUNT(DISTINCT CASE WHEN status IN ('present','remote','incomplete') THEN employee_id END) AS present,
                COUNT(DISTINCT CASE WHEN status = 'late' THEN employee_id END) AS late,
                COUNT(DISTINCT CASE WHEN status <> 'absent' THEN employee_id END) AS accounted
             FROM attendance_logs
             WHERE organization_id = ? AND date BETWEEN ? AND ?
             GROUP BY date",
            [$orgId, $trendStart, $today]
        );
        $byDate = [];
        foreach ($trendRows as $r) $byDate[$r['date']] = $r;

        // Roster (hire dates) + holidays, fetched once for the whole window.
        $hireDates = array_column(
            Database::fetchAll(
                'SELECT date_hired FROM employees WHERE organization_id = ? AND is_active = 1',
                [$orgId]
            ),
            'date_hired'
        );
        $holRows = Database::fetchAll(
            "SELECT date, is_recurring FROM holidays WHERE organization_id = ?
               AND ((is_recurring = 0 AND date BETWEEN ? AND ?) OR is_recurring = 1)",
            [$orgId, $trendStart, $today]
        );
        $holDates = [];
        $recurringMD = [];
        foreach ($holRows as $h) {
            if ($h['is_recurring']) $recurringMD[substr($h['date'], 5)] = true;
            else                    $holDates[$h['date']] = true;
        }

        $trend  = [];
        $cursor = new \DateTime($trendStart, $tz);
        $endDt  = new \DateTime($today, $tz);
        for (; $cursor <= $endDt; $cursor->modify('+1 day')) {
            $d   = $cursor->format('Y-m-d');
            $dow = (int)$cursor->format('w');
            $isWorkingDay = !($dow === 0 || $dow === 6)
                && !isset($holDates[$d])
                && !isset($recurringMD[$cursor->format('m-d')]);

            $row       = $byDate[$d] ?? null;
            $present   = (int)($row['present'] ?? 0);
            $late      = (int)($row['late'] ?? 0);
            $accounted = (int)($row['accounted'] ?? 0);

            // Headcount eligible on this day = active staff hired on/before it.
            $eligible = 0;
            foreach ($hireDates as $hd) {
                if (!$hd || $hd <= $d) $eligible++;
            }

            $absent = $isWorkingDay ? max(0, $eligible - $accounted) : 0;
            $trend[] = ['date' => $d, 'present' => $present, 'late' => $late, 'absent' => $absent];
        }

        // Dept breakdown
        $deptBreakdown = Database::fetchAll(
            "SELECT d.name AS department,
                COUNT(DISTINCT e.id) AS total,
                SUM(CASE WHEN al.status IN ('present','late') THEN 1 ELSE 0 END) AS present,
                SUM(CASE WHEN al.status = 'absent' OR al.id IS NULL THEN 1 ELSE 0 END) AS absent
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN attendance_logs al ON al.employee_id = e.id AND al.date = ?
             WHERE e.organization_id = ? AND e.is_active = 1
             GROUP BY e.department_id, d.name
             ORDER BY total DESC",
            [$today, $orgId]
        );

        // Branch breakdown
        $branchBreakdown = Database::fetchAll(
            "SELECT b.name AS branch,
                COUNT(DISTINCT e.id) AS total,
                SUM(CASE WHEN al.status IN ('present','late') THEN 1 ELSE 0 END) AS present
             FROM employees e
             LEFT JOIN branches b ON b.id = e.branch_id
             LEFT JOIN attendance_logs al ON al.employee_id = e.id AND al.date = ?
             WHERE e.organization_id = ? AND e.is_active = 1
             GROUP BY e.branch_id, b.name",
            [$today, $orgId]
        );

        // Recent activity (last 10 check-ins)
        $recentActivity = Database::fetchAll(
            "SELECT al.check_in, al.check_out, al.status, al.is_late, al.is_remote,
                    e.first_name, e.last_name, e.photo, e.staff_id,
                    d.name AS dept_name
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE al.organization_id = ? AND al.date = ?
             ORDER BY al.check_in DESC LIMIT 10",
            [$orgId, $today]
        );

        // Pending leave requests
        $pendingLeaves = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM leave_requests WHERE organization_id = ? AND status IN ('pending','pending_supervisor')",
            [$orgId]
        )['cnt'];

        // Unread notifications
        $unread = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0",
            [AuthMiddleware::userId()]
        )['cnt'];

        // Monthly attendance rate — use BETWEEN so the (organization_id, date) index fires
        $monthlyRate = Database::fetchOne(
            "SELECT
                COUNT(*) AS total_records,
                SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) AS attended
             FROM attendance_logs
             WHERE organization_id = ? AND date BETWEEN ? AND ?",
            [$orgId, $monthStart, $monthEnd]
        );

        $attendanceRate = $monthlyRate['total_records'] > 0
            ? round(($monthlyRate['attended'] / $monthlyRate['total_records']) * 100, 1)
            : 0;

        // Birthdays this month (org timezone) — ordered by day, with a flag for today.
        $curMonth = (int)$now->format('n');
        $curDay   = (int)$now->format('j');
        $bdayRows = Database::fetchAll(
            "SELECT e.id, e.first_name, e.last_name, e.photo,
                    d.name AS dept_name,
                    DAY(e.date_of_birth)  AS day,
                    YEAR(e.date_of_birth) AS birth_year
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE e.organization_id = ? AND e.is_active = 1
               AND e.date_of_birth IS NOT NULL AND e.date_of_birth <> '0000-00-00'
               AND MONTH(e.date_of_birth) = ?
             ORDER BY DAY(e.date_of_birth) ASC, e.first_name",
            [$orgId, $curMonth]
        );
        $thisYear  = (int)$now->format('Y');
        $birthdays = array_map(function ($r) use ($curDay, $curMonth, $thisYear) {
            $day = (int)$r['day'];
            return [
                'id'         => (int)$r['id'],
                'name'       => trim($r['first_name'] . ' ' . $r['last_name']),
                'first_name' => $r['first_name'],
                'last_name'  => $r['last_name'],
                'photo'      => $r['photo'],
                'dept_name'  => $r['dept_name'],
                'day'        => $day,
                'turning'    => $r['birth_year'] ? $thisYear - (int)$r['birth_year'] : null,
                'is_today'   => ($day === $curDay),
                'is_past'    => ($day < $curDay),
            ];
        }, $bdayRows);

        Response::success([
            'today'            => $todayStats,
            'trend'            => $trend,
            'dept_breakdown'   => $deptBreakdown,
            'branch_breakdown' => $branchBreakdown,
            'recent_activity'  => $recentActivity,
            'pending_leaves'   => $pendingLeaves,
            'unread_notifs'    => $unread,
            'monthly_rate'     => $attendanceRate,
            'birthdays'        => $birthdays,
            'month_name'       => $now->format('F'),
        ]);
    }
}
