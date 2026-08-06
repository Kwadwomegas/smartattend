<?php
// ============================================================
// SmartAttend — Employee Rewards & Recognition Controller
// Computes attendance-based reward rankings from the StatsService engine,
// and stores/approves granted awards.
// ============================================================

class RewardsController {

    public const CATEGORIES = [
        'employee_of_month'  => 'Employee of the Month',
        'most_punctual'      => 'Most Punctual Employee',
        'early_bird'         => 'Early Bird Award',
        'perfect_attendance' => 'Perfect Attendance Award',
        'best_percentage'    => 'Best Attendance Percentage',
        'longest_streak'     => 'Longest Attendance Streak',
    ];

    /** Score every active employee over [from,to] and rank by category. */
    private static function buildLeaderboard(int $orgId, string $from, string $to, int $top = 5): array {
        $emps = Database::fetchAll(
            "SELECT e.id, e.staff_id, e.first_name, e.last_name, e.photo, d.name AS department
             FROM employees e LEFT JOIN departments d ON d.id = e.department_id
             WHERE e.organization_id = ? AND e.is_active = 1",
            [$orgId]
        );

        $scored = [];
        foreach ($emps as $e) {
            $s = StatsService::employeeStats($orgId, (int)$e['id'], $from, $to);
            $scored[] = array_merge([
                'employee_id' => (int)$e['id'],
                'staff_id'    => $e['staff_id'],
                'name'        => trim($e['first_name'] . ' ' . $e['last_name']),
                'department'  => $e['department'],
                'photo'       => $e['photo'],
            ], $s);
        }

        // Ranking helper: sort desc by $key (optionally filtered), add rank_position.
        $rankBy = function (string $key, ?callable $filter = null, array $tie = []) use ($scored, $top) {
            $list = $filter ? array_values(array_filter($scored, $filter)) : $scored;
            usort($list, function ($a, $b) use ($key, $tie) {
                if ($b[$key] != $a[$key]) return $b[$key] <=> $a[$key];
                foreach ($tie as $t) { if ($b[$t] != $a[$t]) return $b[$t] <=> $a[$t]; }
                return 0;
            });
            $list = array_slice($list, 0, $top);
            foreach ($list as $i => &$row) $row['rank_position'] = $i + 1;
            return $list;
        };

        return [
            'overall'    => $rankBy('performance_score', null, ['attendance_pct', 'punctuality_pct']),
            'categories' => [
                'employee_of_month'  => $rankBy('performance_score', fn($r) => $r['present'] > 0, ['attendance_pct']),
                'most_punctual'      => $rankBy('punctuality_pct', fn($r) => $r['present'] > 0, ['on_time', 'present']),
                'early_bird'         => $rankBy('early_arrival', fn($r) => $r['early_arrival'] > 0, ['punctuality_pct']),
                'perfect_attendance' => $rankBy('present', fn($r) => $r['absent'] === 0 && $r['present'] > 0, ['attendance_pct']),
                'best_percentage'    => $rankBy('attendance_pct', fn($r) => $r['working_days'] > 0, ['present']),
                'longest_streak'     => $rankBy('longest_streak', fn($r) => $r['longest_streak'] > 0, ['present']),
            ],
        ];
    }

    // GET /api/rewards/leaderboard?from=&to=
    public static function leaderboard(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) {
            Response::error('Invalid date range', 400);
        }
        $board = self::buildLeaderboard($orgId, $from, $to);
        Response::success(array_merge(['from' => $from, 'to' => $to, 'category_labels' => self::CATEGORIES], $board));
    }

    // POST /api/rewards/generate   { period_type, period_label, from, to }
    // Computes the top winner of each category and stores them as pending awards.
    public static function generate(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $type  = in_array(($body['period_type'] ?? ''), ['monthly','quarterly','annual','custom'], true) ? $body['period_type'] : 'monthly';
        $from  = $body['from'] ?? date('Y-m-01');
        $to    = $body['to']   ?? date('Y-m-d');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to) || $to < $from) {
            Response::error('Invalid date range', 400);
        }
        $label = $body['period_label'] ?? date('Y-m', strtotime($from));

        $board   = self::buildLeaderboard($orgId, $from, $to, 1);
        $created = 0;
        foreach (self::CATEGORIES as $cat => $title) {
            $winner = $board['categories'][$cat][0] ?? null;
            if (!$winner) continue;
            try {
                Database::query(
                    "INSERT INTO reward_assignments
                       (uuid, organization_id, employee_id, category, period_type, period_label,
                        from_date, to_date, score, rank_position, title, status, created_by)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',?)
                     ON DUPLICATE KEY UPDATE score = VALUES(score), rank_position = VALUES(rank_position),
                                             from_date = VALUES(from_date), to_date = VALUES(to_date),
                                             title = VALUES(title)",
                    [Database::uuid(), $orgId, $winner['employee_id'], $cat, $type, $label,
                     $from, $to, $winner['performance_score'], 1, $title, AuthMiddleware::userId()]
                );
                $created++;
            } catch (\Throwable $e) { /* skip dupes */ }
        }
        Response::success(['generated' => $created, 'period' => $label], "Generated $created reward(s) for $label");
    }

    // GET /api/rewards?period=&status=&category=
    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $where = ['ra.organization_id = ?']; $params = [$orgId];
        if (!empty($_GET['period']))   { $where[] = 'ra.period_label = ?'; $params[] = $_GET['period']; }
        if (!empty($_GET['status']))   { $where[] = 'ra.status = ?';       $params[] = $_GET['status']; }
        if (!empty($_GET['category'])) { $where[] = 'ra.category = ?';     $params[] = $_GET['category']; }

        $rows = Database::fetchAll(
            "SELECT ra.*, e.first_name, e.last_name, e.staff_id, e.photo, d.name AS department,
                    ru.email AS approved_by_email
             FROM reward_assignments ra
             JOIN employees e ON e.id = ra.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN users ru ON ru.id = ra.approved_by
             WHERE " . implode(' AND ', $where) . "
             ORDER BY ra.period_label DESC, ra.category ASC",
            $params
        );
        Response::success($rows);
    }

    // POST /api/rewards   (custom award)  { employee_id, title, period_label, from, to, notes }
    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $v = Validator::make($body, ['employee_id' => 'required|numeric', 'title' => 'required|min:3']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ?', [(int)$body['employee_id'], $orgId]);
        if (!$emp) Response::notFound('Employee not found');

        $from  = $body['from'] ?? date('Y-m-01');
        $to    = $body['to']   ?? date('Y-m-d');
        $label = $body['period_label'] ?? ('custom-' . date('Ymd-His'));

        $id = Database::insert('reward_assignments', [
            'uuid' => Database::uuid(), 'organization_id' => $orgId, 'employee_id' => (int)$body['employee_id'],
            'category' => 'custom', 'period_type' => 'custom', 'period_label' => $label,
            'from_date' => $from, 'to_date' => $to, 'title' => substr(trim($body['title']), 0, 150),
            'notes' => $body['notes'] ?? null, 'status' => 'approved',
            'approved_by' => AuthMiddleware::userId(), 'approved_at' => date('Y-m-d H:i:s'),
            'created_by' => AuthMiddleware::userId(),
        ]);
        Response::success(['reward_id' => $id], 'Custom reward added', 201);
    }

    // PATCH /api/rewards/{id}/review   { status: approved|rejected }
    public static function review(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $v = Validator::make($body, ['status' => 'required|in:approved,rejected']);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $r = Database::fetchOne('SELECT * FROM reward_assignments WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$r) Response::notFound('Reward not found');

        Database::update('reward_assignments', [
            'status'      => $body['status'],
            'approved_by' => AuthMiddleware::userId(),
            'approved_at' => date('Y-m-d H:i:s'),
        ], 'id = ?', [$id]);

        // Notify the employee on approval.
        if ($body['status'] === 'approved') {
            $u = Database::fetchOne('SELECT u.id FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ?', [$r['employee_id']]);
            if ($u) {
                Database::insert('notifications', [
                    'uuid' => Database::uuid(), 'organization_id' => $orgId, 'user_id' => (int)$u['id'],
                    'type' => 'reward', 'title' => '🏆 You received a reward!',
                    'message' => ($r['title'] ?: 'Attendance Award') . ' — ' . $r['period_label'],
                    'data' => json_encode(['reward_id' => $id]),
                ]);
            }
        }
        Response::success(null, 'Reward ' . $body['status']);
    }

    // DELETE /api/rewards/{id}
    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $r = Database::fetchOne('SELECT id FROM reward_assignments WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$r) Response::notFound('Reward not found');
        Database::query('DELETE FROM reward_assignments WHERE id = ?', [$id]);
        Response::success(null, 'Reward removed');
    }
}
