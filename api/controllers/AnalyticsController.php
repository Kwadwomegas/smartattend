<?php
// ============================================================
// SmartAttend — Attendance Analytics Controller
// ============================================================

class AnalyticsController {

    // GET /api/analytics/trend
    // Returns daily attendance counts for a date range
    // ?from=YYYY-MM-DD&to=YYYY-MM-DD&dept_id=&branch_id=
    public static function trend(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $from   = $_GET['from']      ?? date('Y-m-01');
        $to     = $_GET['to']        ?? date('Y-m-d');
        $deptId = $_GET['dept_id']   ?? null;
        $branchId = $_GET['branch_id'] ?? null;

        $join   = '';
        $where  = ['al.organization_id = ?', 'al.date BETWEEN ? AND ?'];
        $params = [$orgId, $from, $to];

        if ($deptId || $branchId) {
            $join = 'JOIN employees e ON e.id = al.employee_id';
            if ($deptId)   { $where[] = 'e.department_id = ?'; $params[] = $deptId; }
            if ($branchId) { $where[] = 'e.branch_id = ?';     $params[] = $branchId; }
        }

        $whereSQL = implode(' AND ', $where);

        $rows = Database::fetchAll(
            "SELECT
               al.date,
               COUNT(*) AS total,
               SUM(al.status = 'present') AS present,
               SUM(al.status = 'late')    AS late,
               SUM(al.status = 'absent')  AS absent,
               SUM(al.status = 'on_leave') AS on_leave,
               ROUND(AVG(al.work_hours), 2) AS avg_work_hours
             FROM attendance_logs al
             $join
             WHERE $whereSQL
             GROUP BY al.date
             ORDER BY al.date ASC",
            $params
        );

        Response::success($rows);
    }

    // GET /api/analytics/lateness
    // Returns top N late employees over a period
    // ?from=&to=&limit=10
    public static function lateness(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from']  ?? date('Y-m-01');
        $to    = $_GET['to']    ?? date('Y-m-d');
        $limit = min((int)($_GET['limit'] ?? 10), 50);

        // FIX #13: replace the correlated subquery (one extra query per employee row)
        // with a JOIN against a pre-aggregated inline view so the whole thing runs
        // as a single pass over the table.
        $rows = Database::fetchAll(
            "SELECT
               e.id, e.first_name, e.last_name, e.staff_id, e.photo,
               d.name AS dept_name,
               SUM(al.status = 'late') AS late_count,
               ROUND(
                 SUM(al.status = 'late') * 100.0 /
                 NULLIF(COUNT(*), 0), 1
               ) AS late_pct
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE al.organization_id = ?
               AND al.date BETWEEN ? AND ?
               AND e.is_active = 1
             GROUP BY e.id, e.first_name, e.last_name, e.staff_id, e.photo, d.name
             HAVING late_count > 0
             ORDER BY late_count DESC
             LIMIT ?",
            [$orgId, $from, $to, $limit]
        );

        Response::success($rows);
    }

    // GET /api/analytics/department-summary
    // Dept-level present/absent/late breakdown for a month
    public static function departmentSummary(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');

        $rows = Database::fetchAll(
            "SELECT
               COALESCE(d.name, 'No Department') AS dept_name,
               d.id AS dept_id,
               COUNT(DISTINCT e.id) AS employee_count,
               SUM(al.status = 'present') AS present,
               SUM(al.status = 'late')    AS late,
               SUM(al.status = 'absent')  AS absent,
               SUM(al.status = 'on_leave') AS on_leave,
               ROUND(
                 SUM(al.status IN ('present','late')) * 100.0 /
                 NULLIF(SUM(al.status IN ('present','late','absent')), 0), 1
               ) AS attendance_rate
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE al.organization_id = ?
               AND al.date BETWEEN ? AND ?
               AND e.is_active = 1
             GROUP BY d.id, d.name
             ORDER BY attendance_rate DESC",
            [$orgId, $from, $to]
        );

        Response::success($rows);
    }

    // GET /api/analytics/branch-comparison?from=&to=
    // Side-by-side attendance metrics for every branch in the org
    public static function branchComparison(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');

        $rows = Database::fetchAll(
            "SELECT
               COALESCE(b.name, 'No Branch') AS branch_name,
               b.id AS branch_id,
               COUNT(DISTINCT e.id) AS employee_count,
               SUM(al.status = 'present') AS present,
               SUM(al.status = 'late')    AS late,
               SUM(al.status = 'absent')  AS absent,
               SUM(al.status = 'on_leave') AS on_leave,
               ROUND(AVG(al.work_hours), 2) AS avg_work_hours,
               ROUND(
                 SUM(al.status IN ('present','late')) * 100.0 /
                 NULLIF(SUM(al.status IN ('present','late','absent')), 0), 1
               ) AS attendance_rate
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE al.organization_id = ?
               AND al.date BETWEEN ? AND ?
               AND e.is_active = 1
             GROUP BY b.id, b.name
             ORDER BY attendance_rate DESC",
            [$orgId, $from, $to]
        );

        Response::success($rows);
    }

    // GET /api/analytics/map-data?date=YYYY-MM-DD
    // Returns today's check-in GPS coordinates for the live attendance map
    public static function mapData(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $date  = $_GET['date'] ?? date('Y-m-d');

        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) {
            Response::error('Invalid date format. Use YYYY-MM-DD.', 400);
        }

        $rows = Database::fetchAll(
            "SELECT
               e.id AS employee_id,
               CONCAT(e.first_name,' ',e.last_name) AS name,
               e.staff_id, e.photo,
               d.name AS department, b.name AS branch,
               al.status, al.check_in, al.check_out,
               al.check_in_lat  AS lat,
               al.check_in_lng  AS lng,
               al.check_in_address AS address,
               al.is_remote, al.is_geofence_valid,
               al.face_confidence
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE al.organization_id = ?
               AND al.date = ?
               AND al.check_in_lat IS NOT NULL
               AND al.check_in_lng IS NOT NULL
             ORDER BY al.check_in ASC",
            [$orgId, $date]
        );

        Response::success(['date' => $date, 'pins' => $rows]);
    }

    // GET /api/analytics/employee-summary/{id}
    // Per-employee 12-month trend
    public static function employeeSummary(int $empId): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $role  = AuthMiddleware::role();

        if ($role === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ?',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self || (int)$self['id'] !== $empId) Response::forbidden('Access denied');
        }

        $rows = Database::fetchAll(
            "SELECT
               DATE_FORMAT(al.date, '%Y-%m') AS month,
               SUM(al.status = 'present') AS present,
               SUM(al.status = 'late')    AS late,
               SUM(al.status = 'absent')  AS absent,
               SUM(al.status = 'on_leave') AS on_leave,
               ROUND(AVG(al.work_hours), 2) AS avg_work_hours
             FROM attendance_logs al
             WHERE al.organization_id = ?
               AND al.employee_id = ?
               AND al.date >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
             GROUP BY DATE_FORMAT(al.date, '%Y-%m')
             ORDER BY month ASC",
            [$orgId, $empId]
        );

        Response::success($rows);
    }
}
