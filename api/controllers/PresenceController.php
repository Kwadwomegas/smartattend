<?php
// ============================================================
// SmartAttend — Presence Integrity Controller
// ------------------------------------------------------------
// Samples employee presence DURING the shift to stop the
// "clock in, leave, come back to clock out" loophole:
//   • randomized face + GPS presence checks   (Layer 2)
//   • interval pings + geofence-exit alerts    (Layer 3 / 9)
//   • supervisor-initiated spot checks         (Layer 6)
//   • anomaly detection on attendance data     (Layer 1)
// Behaviour is governed per employee category by attendance_policies.
// ============================================================

class PresenceController {

    // Buffer so checks never land right at clock-in or shift end.
    private const START_BUFFER_MIN = 10;
    private const END_BUFFER_MIN   = 5;
    // Debounce window for repeated geofence-exit alerts (minutes).
    private const EXIT_ALERT_DEBOUNCE_MIN = 15;

    // ════════════════════════════════════════════════════════
    //  EMPLOYEE-FACING
    // ════════════════════════════════════════════════════════

    // GET /api/presence/pending
    // The employee app polls this; returns any check that is due now.
    public static function pending(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $emp   = self::currentEmployee($orgId);
        if (!$emp) { Response::success(['checks' => []]); return; }

        $tz  = self::orgTz($orgId);
        $now = new \DateTime('now', $tz);
        $nowS = $now->format('Y-m-d H:i:s');

        // Lazily expire anything this employee let lapse.
        self::expireOverdue($orgId, (int)$emp['id'], $now);

        $rows = Database::fetchAll(
            "SELECT id, uuid, type, scheduled_at, due_at, triggered_by
             FROM presence_checks
             WHERE employee_id = ? AND organization_id = ?
               AND status = 'pending' AND scheduled_at <= ? AND due_at >= ?
             ORDER BY scheduled_at ASC",
            [$emp['id'], $orgId, $nowS, $nowS]
        );

        $policy = self::policyFor($orgId, $emp, AuthMiddleware::role());
        Response::success([
            'checks'        => $rows,
            'require_face'  => (bool)($policy['require_face'] ?? true),
            'ping_interval' => (int)($policy['location_ping_interval_min'] ?? 0),
            'server_time'   => $nowS,
        ]);
    }

    // POST /api/presence/{id}/respond
    // Body: latitude, longitude, location_accuracy?, location_address?, face_confidence?
    public static function respond(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $emp   = self::currentEmployee($orgId);
        if (!$emp) Response::error('No employee profile for this account', 403);

        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $check = Database::fetchOne(
            'SELECT * FROM presence_checks WHERE id = ? AND organization_id = ?', [$id, $orgId]
        );
        if (!$check) Response::notFound('Presence check not found');
        if ((int)$check['employee_id'] !== (int)$emp['id']) Response::forbidden();
        if ($check['status'] !== 'pending') {
            Response::error('This check is no longer active (' . $check['status'] . ').', 409);
        }

        $tz  = self::orgTz($orgId);
        $now = new \DateTime('now', $tz);
        if ($now > new \DateTime($check['due_at'], $tz)) {
            self::markMissed($check, $orgId, $emp);
            Response::error('The response window for this check has expired.', 410);
        }

        $lat = isset($body['latitude'])  ? (float)$body['latitude']  : null;
        $lng = isset($body['longitude']) ? (float)$body['longitude'] : null;
        if ($lat === null || $lng === null) Response::error('GPS coordinates are required', 422);

        $policy      = self::policyFor($orgId, $emp, AuthMiddleware::role());
        $requireFace = !empty($policy['require_face']);
        // SECURITY: same as check-in/check-out — never trusts a client-supplied
        // face_confidence; the server recognises the face from the photo.
        $conf = null;
        if ($requireFace) {
            // The server recognises the face in the photo itself (ArcFace).
            $match = FaceMatcher::assess((int)$emp['id'], $orgId, FaceMatcher::photosFrom($body));
            if (!$match['ok'] && !in_array($match['code'], ['FACE_NO_MATCH', 'FACE_OTHER_PERSON'], true)) {
                Response::json(['success' => false, 'message' => $match['error'], 'code' => $match['code']], $match['http']);
            }
            // A clear miss / someone else's face is recorded as a failed check (below), not just refused.
            $conf = $match['ok'] ? $match['similarity'] : min((float)($match['similarity'] ?? 0), FACE_CONFIDENCE_THRESHOLD - 0.01);
            if ($match['ok']) FaceMatcher::remember($orgId, (int)$emp['id'], null, 'presence', $match, null);
        }

        $geo    = AttendanceController::geofenceEvaluate($orgId, $emp['branch_id'] ?? null, $lat, $lng);
        $inside = (bool)$geo['inside'];

        // Decide outcome: face first, then zone.
        $status = 'passed';
        $note   = null;
        if ($requireFace && ($conf === null || $conf < FACE_CONFIDENCE_THRESHOLD)) {
            $status = 'failed';
            $note   = 'Face match too low (' . round(($conf ?? 0) * 100) . '%)';
        } elseif (!empty($policy['enforce_geofence']) && !$inside) {
            $status = 'out_of_zone';
            $note   = 'Outside allowed zone' . ($geo['distance'] !== null ? " (~{$geo['distance']} m away)" : '');
        }

        Database::update('presence_checks', [
            'status'          => $status,
            'responded_at'    => $now->format('Y-m-d H:i:s'),
            'lat'             => $lat,
            'lng'             => $lng,
            'accuracy'        => isset($body['location_accuracy']) ? (float)$body['location_accuracy'] : null,
            'address'         => isset($body['location_address']) ? substr(trim($body['location_address']), 0, 500) : null,
            'face_confidence' => $conf,
            'in_geofence'     => $inside ? 1 : 0,
            'distance'        => $geo['distance'],
            'note'            => $note,
        ], 'id = ?', [$id]);

        self::tallyOnLog($check['attendance_log_id'], $status);

        if ($status === 'out_of_zone' && !empty($policy['geofence_exit_alerts'])) {
            self::alertGeofenceExit($orgId, $emp, $geo, 'presence check');
        }
        if ($status !== 'passed') {
            self::flagLog(
                $check['attendance_log_id'],
                $status === 'out_of_zone' ? 'Left the zone during a presence check' : 'Failed a face presence check'
            );
        }

        Response::success(
            ['status' => $status, 'inside' => $inside],
            $status === 'passed' ? 'Presence confirmed — thank you.' : 'Recorded (' . str_replace('_', ' ', $status) . ').'
        );
    }

    // POST /api/presence/{id}/defer   Body: { reason }
    // Employee is on an approved break/meeting; suppress this one check.
    public static function defer(int $id): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $emp   = self::currentEmployee($orgId);
        if (!$emp) Response::forbidden();

        $body   = json_decode(file_get_contents('php://input'), true) ?? [];
        $reason = trim($body['reason'] ?? '');
        if ($reason === '') Response::error('A reason is required to defer a presence check', 422);

        $check = Database::fetchOne(
            'SELECT * FROM presence_checks WHERE id = ? AND organization_id = ? AND employee_id = ?',
            [$id, $orgId, $emp['id']]
        );
        if (!$check) Response::notFound('Presence check not found');
        if ($check['status'] !== 'pending') Response::error('This check is no longer active.', 409);

        Database::update('presence_checks', [
            'status'       => 'deferred',
            'responded_at' => self::orgNow($orgId),
            'note'         => substr($reason, 0, 500),
        ], 'id = ?', [$id]);

        // Supervisors should know a check was deferred (so it can't be abused).
        self::alertSupervisorAndHR(
            $orgId, $emp, 'presence_deferred', 'Presence check deferred',
            "{$emp['first_name']} {$emp['last_name']} deferred a presence check: {$reason}"
        );
        Response::success(null, 'Presence check deferred.');
    }

    // POST /api/presence/ping   Body: { latitude, longitude, location_accuracy? }
    // Layer 3/9: while clocked in & app open, the client posts location every
    // few minutes. If it lands outside the zone during the shift we raise a
    // (debounced) geofence-exit alert.
    public static function ping(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $emp   = self::currentEmployee($orgId);
        if (!$emp) { Response::success(['inside' => true]); return; }

        $body = json_decode(file_get_contents('php://input'), true) ?? [];
        $lat  = isset($body['latitude'])  ? (float)$body['latitude']  : null;
        $lng  = isset($body['longitude']) ? (float)$body['longitude'] : null;
        if ($lat === null || $lng === null) Response::error('GPS coordinates are required', 422);

        $policy = self::policyFor($orgId, $emp, AuthMiddleware::role());
        if (empty($policy['geofence_exit_alerts']) || empty($policy['enforce_geofence'])) {
            Response::success(['inside' => true]); // monitoring off for this category
            return;
        }

        // Only meaningful while currently clocked in.
        $today = self::orgToday($orgId);
        $log = Database::fetchOne(
            "SELECT id FROM attendance_logs
             WHERE employee_id = ? AND date = ? AND check_in IS NOT NULL AND check_out IS NULL",
            [$emp['id'], $today]
        );
        if (!$log) { Response::success(['inside' => true]); return; }

        $geo    = AttendanceController::geofenceEvaluate($orgId, $emp['branch_id'] ?? null, $lat, $lng);
        $inside = (bool)$geo['inside'];
        if ($inside) { Response::success(['inside' => true]); return; }

        // Outside the zone — debounce so we don't spam alerts every interval.
        $recent = Database::fetchOne(
            "SELECT id FROM presence_checks
             WHERE employee_id = ? AND type = 'geofence_exit' AND date = ?
               AND created_at >= (NOW() - INTERVAL ? MINUTE)",
            [$emp['id'], $today, self::EXIT_ALERT_DEBOUNCE_MIN]
        );
        if (!$recent) {
            $now = self::orgNow($orgId);
            Database::insert('presence_checks', [
                'uuid'              => Database::uuid(),
                'organization_id'   => $orgId,
                'employee_id'       => $emp['id'],
                'attendance_log_id' => $log['id'],
                'date'              => $today,
                'type'              => 'geofence_exit',
                'scheduled_at'      => $now,
                'due_at'            => $now,
                'responded_at'      => $now,
                'status'            => 'out_of_zone',
                'lat'               => $lat,
                'lng'               => $lng,
                'accuracy'          => isset($body['location_accuracy']) ? (float)$body['location_accuracy'] : null,
                'in_geofence'       => 0,
                'distance'          => $geo['distance'],
                'note'              => 'Geofence exit detected during shift',
            ]);
            self::alertGeofenceExit($orgId, $emp, $geo, 'live location');
            self::flagLog($log['id'], 'Left the geofence during the shift');
        }
        Response::success(['inside' => false, 'distance' => $geo['distance']]);
    }

    // ════════════════════════════════════════════════════════
    //  SUPERVISOR / ADMIN
    // ════════════════════════════════════════════════════════

    // POST /api/presence/spot-check   Body: { employee_id }
    public static function spotCheck(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $empId = (int)($body['employee_id'] ?? 0);
        if (!$empId) Response::error('employee_id is required', 422);

        $emp = Database::fetchOne(
            'SELECT e.id, e.user_id, e.first_name, e.last_name, u.email, o.name AS org_name
             FROM employees e
             JOIN users u ON u.id = e.user_id
             JOIN organizations o ON o.id = e.organization_id
             WHERE e.id = ? AND e.organization_id = ? AND e.is_active = 1',
            [$empId, $orgId]
        );
        if (!$emp) Response::notFound('Employee not found');

        $today = self::orgToday($orgId);
        $log = Database::fetchOne(
            "SELECT id FROM attendance_logs WHERE employee_id = ? AND date = ?
               AND check_in IS NOT NULL AND check_out IS NULL",
            [$empId, $today]
        );
        if (!$log) Response::error('This employee is not currently clocked in.', 409);

        $policy = self::policyFor($orgId, $emp, 'employee');
        $tz  = self::orgTz($orgId);
        $now = new \DateTime('now', $tz);
        $due = (clone $now)->modify('+' . (int)($policy['response_window_min'] ?: 15) . ' minutes');

        $pcId = Database::insert('presence_checks', [
            'uuid'              => Database::uuid(),
            'organization_id'   => $orgId,
            'employee_id'       => $empId,
            'attendance_log_id' => $log['id'],
            'date'              => $today,
            'type'              => 'supervisor',
            'scheduled_at'      => $now->format('Y-m-d H:i:s'),
            'due_at'            => $due->format('Y-m-d H:i:s'),
            'status'            => 'pending',
            'triggered_by'      => AuthMiddleware::userId(),
        ]);

        self::notify($orgId, (int)$emp['user_id'], 'presence_spot_check',
            'Presence verification required',
            'Your supervisor has requested an immediate presence check. Please open the app and verify now.',
            ['presence_check_id' => $pcId]);

        // Phone notification straight away (the email can take minutes).
        if (class_exists('WebPush') && WebPush::enabled()) {
            Database::update('presence_checks', ['notified_at' => $now->format('Y-m-d H:i:s')], 'id = ?', [$pcId]);
            WebPush::toUser((int)$emp['user_id'],
                self::pushPayload(['id' => $pcId, 'type' => 'supervisor', 'due_at' => $due->format('Y-m-d H:i:s')]),
                (int)($policy['response_window_min'] ?: 15) * 60);
        }

        try {
            Mailer::sendPresenceSpotCheck(
                $emp['email'], $emp['first_name'] ?: $emp['email'],
                $emp['org_name'], (int)($policy['response_window_min'] ?: 15)
            );
        } catch (\Throwable $e) {
            error_log("[Presence] spot-check email failed for {$emp['email']}: " . $e->getMessage());
        }

        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'presence.spot_check',
            'model'           => 'presence_checks',
            'model_id'        => $pcId,
            'new_values'      => json_encode(['employee_id' => $empId]),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
        ]);

        Response::success(['presence_check_id' => $pcId], 'Spot check sent to ' . $emp['first_name'] . '.');
    }

    // GET /api/presence  — list checks (filters: date, status, employee_id, type)
    public static function index(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();
        $page  = max(1, (int)($_GET['page'] ?? 1));
        $limit = min((int)($_GET['limit'] ?? 25), 100);
        $offset= ($page - 1) * $limit;

        $where  = ['pc.organization_id = ?'];
        $params = [$orgId];
        if (!empty($_GET['date']))   { $where[] = 'pc.date = ?';        $params[] = $_GET['date']; }
        if (!empty($_GET['status'])) { $where[] = 'pc.status = ?';      $params[] = $_GET['status']; }
        if (!empty($_GET['type']))   { $where[] = 'pc.type = ?';        $params[] = $_GET['type']; }
        if (!empty($_GET['employee_id'])) { $where[] = 'pc.employee_id = ?'; $params[] = (int)$_GET['employee_id']; }
        $whereSQL = implode(' AND ', $where);

        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS c FROM presence_checks pc WHERE $whereSQL", $params
        )['c'];

        $rows = Database::fetchAll(
            "SELECT pc.*, e.first_name, e.last_name, e.staff_id
             FROM presence_checks pc
             JOIN employees e ON e.id = pc.employee_id
             WHERE $whereSQL
             ORDER BY pc.scheduled_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );
        Response::paginated($rows, $total, $page, $limit);
    }

    // GET /api/presence/stats?date=YYYY-MM-DD
    public static function stats(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();
        $date  = $_GET['date'] ?? self::orgToday($orgId);

        $s = Database::fetchOne(
            "SELECT
                COUNT(*)                                                   AS total,
                SUM(status='pending')                                      AS pending,
                SUM(status='passed')                                       AS passed,
                SUM(status='failed')                                       AS failed,
                SUM(status='missed')                                       AS missed,
                SUM(status='out_of_zone')                                  AS out_of_zone,
                SUM(status='deferred')                                     AS deferred
             FROM presence_checks WHERE organization_id = ? AND date = ?",
            [$orgId, $date]
        );
        $flagged = (int)Database::fetchOne(
            "SELECT COUNT(*) AS c FROM attendance_logs
             WHERE organization_id = ? AND date = ? AND presence_flagged = 1",
            [$orgId, $date]
        )['c'];
        $s['flagged_employees'] = $flagged;
        Response::success($s);
    }

    // GET /api/presence/policy  — all category rules for the org
    public static function policy(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        self::ensureDefaultPolicy($orgId);
        $rows = Database::fetchAll(
            'SELECT * FROM attendance_policies WHERE organization_id = ? ORDER BY FIELD(category,\'default\',\'office\',\'field\',\'supervisor\',\'remote\')',
            [$orgId]
        );
        Response::success($rows);
    }

    // PUT /api/presence/policy  — upsert one category's rules
    public static function updatePolicy(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $cat   = $body['category'] ?? 'default';
        if (!in_array($cat, ['default','office','field','supervisor','remote'], true)) {
            Response::error('Invalid category', 422);
        }

        $bool = fn($k, $d) => array_key_exists($k, $body) ? (!empty($body[$k]) ? 1 : 0) : $d;
        $int  = fn($k, $d) => array_key_exists($k, $body) ? max(0, (int)$body[$k]) : $d;

        $existing = Database::fetchOne(
            'SELECT * FROM attendance_policies WHERE organization_id = ? AND category = ?', [$orgId, $cat]
        );
        $fields = [
            'is_enabled'                 => $bool('is_enabled',                 $existing['is_enabled'] ?? 1),
            'random_face_checks'         => $bool('random_face_checks',         $existing['random_face_checks'] ?? 1),
            'checks_per_shift'           => min(8, $int('checks_per_shift',     $existing['checks_per_shift'] ?? 2)),
            'response_window_min'        => max(5, $int('response_window_min',  $existing['response_window_min'] ?? 15)),
            'require_face'               => $bool('require_face',               $existing['require_face'] ?? 1),
            'location_ping_interval_min' => $int('location_ping_interval_min',  $existing['location_ping_interval_min'] ?? 0),
            'geofence_exit_alerts'       => $bool('geofence_exit_alerts',       $existing['geofence_exit_alerts'] ?? 1),
            'enforce_geofence'           => $bool('enforce_geofence',           $existing['enforce_geofence'] ?? 1),
            'anomaly_detection'          => $bool('anomaly_detection',          $existing['anomaly_detection'] ?? 1),
            'break_grace_min'            => $int('break_grace_min',             $existing['break_grace_min'] ?? 60),
            'notify_supervisor'          => $bool('notify_supervisor',          $existing['notify_supervisor'] ?? 1),
        ];
        if (array_key_exists('min_onsite_ratio', $body)) {
            $fields['min_onsite_ratio'] = max(0, min(1, (float)$body['min_onsite_ratio']));
        }

        if ($existing) {
            Database::update('attendance_policies', $fields, 'id = ?', [$existing['id']]);
        } else {
            $fields['organization_id'] = $orgId;
            $fields['category']        = $cat;
            Database::insert('attendance_policies', $fields);
        }
        Response::success(null, ucfirst($cat) . ' policy saved.');
    }

    // POST /api/presence/run-due
    // Maintenance tick (call from Windows Task Scheduler / cron every ~5 min,
    // or manually by an admin). Expires overdue checks and runs anomaly scan.
    public static function runDue(): void {
        // Allow either an authenticated admin OR a shared cron token header.
        $token = $_SERVER['HTTP_X_CRON_TOKEN'] ?? '';
        $cronOk = defined('CRON_TOKEN') && CRON_TOKEN !== '' && hash_equals(CRON_TOKEN, $token);
        if (!$cronOk) {
            AuthMiddleware::requireHR();
        }
        // Scope: a specific org for an authenticated admin, all orgs for cron.
        $orgs = $cronOk
            ? array_column(Database::fetchAll('SELECT id FROM organizations'), 'id')
            : [AuthMiddleware::orgId()];

        $expired = 0; $scanned = 0;
        foreach ($orgs as $orgId) {
            $expired += self::expireOverdue((int)$orgId, null, new \DateTime('now', self::orgTz((int)$orgId)));
            $scanned += self::anomalyScan((int)$orgId, self::orgToday((int)$orgId));
        }
        Response::success(['expired' => $expired, 'anomaly_flagged' => $scanned], 'Presence maintenance complete.');
    }

    /**
     * Unattended maintenance for one organisation (cron/presence_tick.php):
     * alert staff whose check just opened, then mark lapsed checks missed.
     * Anomaly scanning is heavier, so the caller asks for it only every so often.
     */
    public static function sweep(int $orgId, bool $withAnomalyScan = false): array {
        $now = new \DateTime('now', self::orgTz($orgId));
        return [
            'notified' => self::notifyDue($orgId, $now),
            'expired'  => self::expireOverdue($orgId, null, $now),
            'flagged'  => $withAnomalyScan ? self::anomalyScan($orgId, self::orgToday($orgId)) : 0,
        ];
    }

    /** Push a notification for every check that is open now and not yet announced. */
    private static function notifyDue(int $orgId, \DateTime $now): int {
        if (!class_exists('WebPush') || !WebPush::enabled()) return 0;
        $nowS = $now->format('Y-m-d H:i:s');
        $rows = Database::fetchAll(
            "SELECT pc.id, pc.type, pc.due_at, e.user_id
             FROM presence_checks pc
             JOIN employees e ON e.id = pc.employee_id
             WHERE pc.organization_id = ? AND pc.status = 'pending' AND pc.notified_at IS NULL
               AND pc.scheduled_at <= ? AND pc.due_at > ?",
            [$orgId, $nowS, $nowS]
        );
        $sent = 0;
        foreach ($rows as $c) {
            // Claim it first so an overlapping run can't announce it twice.
            $claimed = Database::update('presence_checks', ['notified_at' => $nowS],
                'id = ? AND notified_at IS NULL', [$c['id']]);
            if (!$claimed || empty($c['user_id'])) continue;
            $ttl = max(60, strtotime($c['due_at']) - strtotime($nowS));
            if (WebPush::toUser((int)$c['user_id'], self::pushPayload($c), $ttl) > 0) $sent++;
        }
        return $sent;
    }

    /** What the phone shows for a due check. Tapping opens the app, which shows the check. */
    private static function pushPayload(array $check): array {
        $by   = (new \DateTime($check['due_at']))->format('g:i A');
        $spot = ($check['type'] ?? '') === 'supervisor';
        return [
            'title'  => $spot ? 'Spot check from your supervisor' : 'Presence check — verify now',
            'body'   => "Confirm you're at work by $by. Tap to open SmartAttend and verify.",
            'tag'    => 'presence-' . $check['id'],
            'url'    => '/Attendance/',
            'kind'   => 'presence',
            'sticky' => true,
        ];
    }

    // ════════════════════════════════════════════════════════
    //  SCHEDULING (called from AttendanceController::checkIn)
    // ════════════════════════════════════════════════════════

    /**
     * Seed randomized presence checks across the remainder of the shift.
     * Best-effort: callers wrap this so a failure never blocks clock-in.
     * $employee must carry: id, branch_id, is_field_worker, can_remote,
     * start_time, end_time, is_overnight.
     */
    public static function scheduleForLog(int $orgId, array $employee, int $logId,
                                          string $today, \DateTime $now, \DateTimeZone $tz): void {
        $policy = self::policyFor($orgId, $employee, AuthMiddleware::role());
        if (!$policy || empty($policy['is_enabled']) || empty($policy['random_face_checks'])) return;
        $n = (int)$policy['checks_per_shift'];
        if ($n < 1) return;

        // Window end = shift end (rolled for overnight) or now + 8h.
        $end = null;
        if (!empty($employee['end_time'])) {
            $end = \DateTime::createFromFormat('Y-m-d H:i:s', "$today {$employee['end_time']}", $tz);
            if ($end && !empty($employee['is_overnight']) && !empty($employee['start_time'])
                && $now->format('H:i:s') >= $employee['start_time']) {
                $end->modify('+1 day');
            }
        }
        if (!$end || $end <= $now) { $end = (clone $now)->modify('+8 hours'); }

        $startTs = $now->getTimestamp() + self::START_BUFFER_MIN * 60;
        $endTs   = $end->getTimestamp() - self::END_BUFFER_MIN * 60;
        if ($endTs <= $startTs) return; // shift too short or already ending
        $window  = $endTs - $startTs;
        $winMin  = (int)$policy['response_window_min'];

        // One check per equal segment, randomized inside the segment, so the
        // checks are spread out but unpredictable.
        $inserted = 0;
        for ($i = 0; $i < $n; $i++) {
            $segStart = $startTs + (int)floor($window * $i / $n);
            $segEnd   = $startTs + (int)floor($window * ($i + 1) / $n);
            if ($segEnd <= $segStart) continue;
            $ts = random_int($segStart, $segEnd);

            $sched = (new \DateTime('@' . $ts))->setTimezone($tz)->format('Y-m-d H:i:s');
            $due   = (new \DateTime('@' . ($ts + $winMin * 60)))->setTimezone($tz)->format('Y-m-d H:i:s');
            Database::insert('presence_checks', [
                'uuid'              => Database::uuid(),
                'organization_id'   => $orgId,
                'employee_id'       => $employee['id'],
                'attendance_log_id' => $logId,
                'date'              => $today,
                'type'              => 'random',
                'scheduled_at'      => $sched,
                'due_at'            => $due,
                'status'            => 'pending',
            ]);
            $inserted++;
        }

        if ($inserted > 0 && !empty($employee['user_id'])) {
            $u = Database::fetchOne(
                'SELECT u.email, o.name AS org_name FROM users u
                 JOIN organizations o ON o.id = u.organization_id
                 WHERE u.id = ?',
                [(int)$employee['user_id']]
            );
            if ($u) {
                try {
                    Mailer::sendPresenceScheduled(
                        $u['email'],
                        trim(($employee['first_name'] ?? '') . '') ?: $u['email'],
                        $u['org_name'],
                        $inserted
                    );
                } catch (\Throwable $e) {
                    error_log("[Presence] scheduled email failed for {$u['email']}: " . $e->getMessage());
                }
            }
        }
    }

    /** Cancel still-pending future checks when an employee legitimately clocks out. */
    public static function cancelPendingForLog(int $orgId, int $empId, string $today): void {
        Database::query(
            "UPDATE presence_checks SET status = 'cancelled', updated_at = NOW()
             WHERE organization_id = ? AND employee_id = ? AND date = ? AND status = 'pending'",
            [$orgId, $empId, $today]
        );
    }

    // ════════════════════════════════════════════════════════
    //  INTERNAL HELPERS
    // ════════════════════════════════════════════════════════

    /** Resolve an employee category to its effective policy row (falls back to default). */
    private static function policyFor(int $orgId, array $employee, ?string $role): array {
        self::ensureDefaultPolicy($orgId);
        $cat = self::categoryFor($employee, $role);
        $p = Database::fetchOne(
            'SELECT * FROM attendance_policies WHERE organization_id = ? AND category = ?', [$orgId, $cat]
        );
        if (!$p) {
            $p = Database::fetchOne(
                'SELECT * FROM attendance_policies WHERE organization_id = ? AND category = ?', [$orgId, 'default']
            );
        }
        return $p ?: [];
    }

    private static function categoryFor(array $employee, ?string $role): string {
        if (!empty($employee['is_field_worker'])) return 'field';
        if ($role === 'supervisor')               return 'supervisor';
        if (!empty($employee['can_remote']))      return 'remote';
        return 'office';
    }

    private static function ensureDefaultPolicy(int $orgId): void {
        $exists = Database::fetchOne(
            'SELECT id FROM attendance_policies WHERE organization_id = ? AND category = ?', [$orgId, 'default']
        );
        if (!$exists) {
            Database::insert('attendance_policies', ['organization_id' => $orgId, 'category' => 'default']);
        }
    }

    private static function currentEmployee(int $orgId): ?array {
        return Database::fetchOne(
            "SELECT e.*, s.start_time, s.end_time, s.is_overnight
             FROM employees e
             LEFT JOIN shifts s ON s.id = e.shift_id
             WHERE e.user_id = ? AND e.organization_id = ? AND e.is_active = 1",
            [AuthMiddleware::userId(), $orgId]
        ) ?: null;
    }

    /** Expire pending checks past their window. $empId null = whole org. Returns count. */
    private static function expireOverdue(int $orgId, ?int $empId, \DateTime $now): int {
        $nowS  = $now->format('Y-m-d H:i:s');
        $where = 'organization_id = ? AND status = ? AND due_at < ?';
        $params = [$orgId, 'pending', $nowS];
        if ($empId !== null) { $where .= ' AND employee_id = ?'; $params[] = $empId; }

        $overdue = Database::fetchAll("SELECT * FROM presence_checks WHERE $where", $params);
        foreach ($overdue as $c) {
            $emp = Database::fetchOne(
                'SELECT id, user_id, first_name, last_name, supervisor_id, organization_id FROM employees WHERE id = ?',
                [$c['employee_id']]
            );
            if ($emp) self::markMissed($c, $orgId, $emp);
        }
        return count($overdue);
    }

    private static function markMissed(array $check, int $orgId, array $emp): void {
        Database::update('presence_checks',
            ['status' => 'missed', 'note' => 'No response within the window'],
            'id = ? AND status = ?', [$check['id'], 'pending']
        );
        self::tallyOnLog($check['attendance_log_id'], 'missed');
        self::flagLog($check['attendance_log_id'], 'Missed a presence check');
        self::alertSupervisorAndHR(
            $orgId, $emp, 'presence_missed', 'Missed presence check',
            ($emp['first_name'] ?? 'An employee') . ' ' . ($emp['last_name'] ?? '') .
            ' did not respond to a presence check during their shift.'
        );
    }

    private static function tallyOnLog(?int $logId, string $status): void {
        if (!$logId) return;
        $passInc = ($status === 'passed') ? 1 : 0;
        Database::query(
            "UPDATE attendance_logs
             SET presence_checks_total  = presence_checks_total + 1,
                 presence_checks_passed = presence_checks_passed + ?,
                 updated_at = NOW()
             WHERE id = ?",
            [$passInc, $logId]
        );
    }

    private static function flagLog(?int $logId, string $reason): void {
        if (!$logId) return;
        Database::update('attendance_logs',
            ['presence_flagged' => 1, 'presence_flag_reason' => substr($reason, 0, 255)],
            'id = ?', [$logId]
        );
    }

    private static function alertGeofenceExit(int $orgId, array $emp, array $geo, string $source): void {
        $dist = $geo['distance'] !== null ? " (~{$geo['distance']} m from the zone)" : '';
        self::alertSupervisorAndHR(
            $orgId, $emp, 'geofence_exit', 'Employee left the work zone',
            "{$emp['first_name']} {$emp['last_name']} appears to have left the allowed zone during their shift{$dist}, detected via {$source}."
        );
        // Let the employee know too — keeps it transparent (privacy: no secret tracking).
        if (!empty($emp['user_id'])) {
            self::notify($orgId, (int)$emp['user_id'], 'geofence_exit',
                'You left the work zone',
                "Our system detected you outside the allowed work zone during your shift. If this is for an approved reason, please submit a Field Attendance request.");
        }
    }

    private static function alertSupervisorAndHR(int $orgId, array $emp, string $type, string $title, string $msg): void {
        // Direct supervisor (if any).
        if (!empty($emp['supervisor_id'])) {
            $sup = Database::fetchOne('SELECT user_id FROM employees WHERE id = ?', [$emp['supervisor_id']]);
            if ($sup && !empty($sup['user_id'])) self::notify($orgId, (int)$sup['user_id'], $type, $title, $msg);
        }
        // HR managers + org admins.
        $reviewers = Database::fetchAll(
            "SELECT id FROM users WHERE organization_id = ? AND role IN ('hr_manager','org_admin') AND is_active = 1",
            [$orgId]
        );
        foreach ($reviewers as $r) self::notify($orgId, (int)$r['id'], $type, $title, $msg);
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

    /**
     * Layer 1 — anomaly detection. Flags completed attendance for today where
     * the on-site evidence looks too thin. Returns number newly flagged.
     */
    private static function anomalyScan(int $orgId, string $date): int {
        $logs = Database::fetchAll(
            "SELECT al.*, e.is_field_worker, e.can_remote, s.start_time AS shift_start,
                    s.end_time AS shift_end, s.is_overnight
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN shifts s ON s.id = e.shift_id
             WHERE al.organization_id = ? AND al.date = ?
               AND al.check_in IS NOT NULL AND al.check_out IS NOT NULL
               AND al.presence_flagged = 0",
            [$orgId, $date]
        );

        $flagged = 0;
        foreach ($logs as $log) {
            // Field workers roam by design — skip the on-site ratio test.
            if (!empty($log['is_field_worker'])) continue;
            $reason = null;

            // (a) Presence checks failed/missed already handled at response time,
            //     but catch the case where most checks were not passed.
            if ((int)$log['presence_checks_total'] > 0) {
                $passRate = (int)$log['presence_checks_passed'] / (int)$log['presence_checks_total'];
                if ($passRate < 0.5) $reason = 'Passed fewer than half of presence checks';
            }

            // (b) Check-out location far from check-in (came back only to clock out).
            if (!$reason && $log['check_in_lat'] && $log['check_out_lat']) {
                $d = self::metres(
                    (float)$log['check_in_lat'], (float)$log['check_in_lng'],
                    (float)$log['check_out_lat'], (float)$log['check_out_lng']
                );
                if ($d > 300) $reason = 'Check-out location ~' . (int)round($d) . ' m from check-in';
            }

            if ($reason) { self::flagLog((int)$log['id'], $reason); $flagged++; }
        }
        return $flagged;
    }

    private static function metres(float $la1, float $lo1, float $la2, float $lo2): float {
        $R = 6371000;
        $p1 = deg2rad($la1); $p2 = deg2rad($la2);
        $dp = deg2rad($la2 - $la1); $dl = deg2rad($lo2 - $lo1);
        $a = sin($dp / 2) ** 2 + cos($p1) * cos($p2) * sin($dl / 2) ** 2;
        return $R * 2 * atan2(sqrt($a), sqrt(1 - $a));
    }

    private static function orgTz(int $orgId): \DateTimeZone {
        $o = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
        return new \DateTimeZone($o['timezone'] ?? APP_TIMEZONE);
    }
    private static function orgNow(int $orgId): string {
        return (new \DateTime('now', self::orgTz($orgId)))->format('Y-m-d H:i:s');
    }
    private static function orgToday(int $orgId): string {
        return (new \DateTime('now', self::orgTz($orgId)))->format('Y-m-d');
    }
}
