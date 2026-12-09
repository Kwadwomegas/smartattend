<?php
// ============================================================
// SmartAttend — Physical attendance terminals
// ------------------------------------------------------------
//   POST /devices/ingest?t=<secret>   PUBLIC — terminal push endpoint
//   GET/POST /devices, GET/PUT/DELETE /devices/{id}, POST /devices/{id}/rotate-token
//   GET /devices/{id}/events, GET /device-events (review queue)
//   POST /device-events/{id}/reprocess, POST /device-events/{id}/assign
// The secret travels in the query string because api/index.php casts
// every {path} parameter to int.
// ============================================================

class DeviceController {

    /** A terminal not heard from for this long is shown (and alerted) as offline. */
    const OFFLINE_AFTER_MINUTES = 30;

    const DIRECTION_MODES = ['auto', 'in_only', 'out_only', 'key'];

    // ── Terminal push (no JWT) ────────────────────────────────

    public static function ingest(): void {
        $ip    = $_SERVER['REMOTE_ADDR'] ?? '';
        $token = (string)($_GET['t'] ?? ($_SERVER['HTTP_X_DEVICE_TOKEN'] ?? ''));

        $device = null;
        if (preg_match('/^[a-f0-9]{48}$/', $token)) {
            $device = Database::fetchOne(
                'SELECT * FROM attendance_devices WHERE ingest_token_hash = ?',
                [hash('sha256', $token)]
            );
        }
        if (!$device) {
            self::throttleFailures($ip);
            Response::unauthorized('Unknown terminal');
        }
        if (!$device['is_active']) Response::forbidden('Terminal is disabled');

        $touch = ['last_seen_at' => date('Y-m-d H:i:s'), 'last_ip' => substr($ip, 0, 45), 'offline_notified_at' => null];
        Database::update('attendance_devices', $touch, 'id = ?', [$device['id']]);

        $events  = DeviceEventService::eventsFromRequest();
        $results = [];
        foreach ($events as $raw) {
            $n = DeviceEventService::normalize($raw);

            // Bind the secret to the physical terminal: learn its MAC on first
            // contact, then refuse the same secret from different hardware.
            if ($n['mac']) {
                if (empty($device['mac_address'])) {
                    Database::update('attendance_devices', ['mac_address' => $n['mac']], 'id = ?', [$device['id']]);
                    $device['mac_address'] = $n['mac'];
                } elseif (DeviceEventService::normMac($device['mac_address']) !== $n['mac']) {
                    error_log("[Device] token for device {$device['id']} used by MAC {$n['mac']} from $ip — rejected");
                    Response::forbidden('Terminal identity mismatch');
                }
            }

            if (!DeviceEventService::isAccessEvent($n)) {
                $results[] = ['result' => 'heartbeat'];
                continue;
            }
            // A processing failure surfaces as a 500 so the terminal re-sends;
            // the serialNo idempotency key makes the retry safe.
            $results[] = DeviceEventService::ingest($device, $raw);
            $device = Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ?', [$device['id']]);
        }

        Response::success(['received' => count($events), 'results' => $results], 'OK');
    }

    private static function throttleFailures(string $ip): void {
        $rl = Database::fetchOne('SELECT id, attempts, reset_at FROM rate_limits WHERE ip_address = ? AND action = ?', [$ip, 'device_ingest']);
        $now = date('Y-m-d H:i:s');
        if ($rl && $rl['reset_at'] > $now) {
            if ((int)$rl['attempts'] >= 30) Response::error('Too many failed terminal requests', 429);
            Database::update('rate_limits', ['attempts' => (int)$rl['attempts'] + 1], 'id = ?', [$rl['id']]);
        } elseif ($rl) {
            Database::update('rate_limits', ['attempts' => 1, 'reset_at' => date('Y-m-d H:i:s', time() + 900)], 'id = ?', [$rl['id']]);
        } else {
            Database::insert('rate_limits', ['ip_address' => $ip, 'action' => 'device_ingest', 'attempts' => 1, 'reset_at' => date('Y-m-d H:i:s', time() + 900)]);
        }
    }

    // ── Management (HR / admin) ───────────────────────────────

    public static function index(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $rows = Database::fetchAll(
            "SELECT d.id, d.uuid, d.name, d.model, d.branch_id, b.name AS branch_name, d.serial_number, d.mac_address,
                    d.ingest_token_hint, d.direction_mode, d.debounce_minutes, d.accepted_minors, d.max_event_age_days,
                    d.is_active, d.last_seen_at, d.last_event_at, d.last_ip, d.created_at,
                    (SELECT COUNT(*) FROM device_events ev WHERE ev.device_id = d.id AND ev.result IN ('check_in','check_out')
                       AND ev.event_time >= CURDATE()) AS scans_today,
                    (SELECT COUNT(*) FROM device_events ev WHERE ev.device_id = d.id
                       AND ev.result IN ('unknown_person','out_of_window','error')) AS needs_review
             FROM attendance_devices d LEFT JOIN branches b ON b.id = d.branch_id
             WHERE d.organization_id = ? ORDER BY d.name",
            [$orgId]
        );
        foreach ($rows as &$r) $r['online'] = self::isOnline($r['last_seen_at']);
        unset($r);
        Response::success(['devices' => $rows, 'offline_after_minutes' => self::OFFLINE_AFTER_MINUTES]);
    }

    public static function show(int $id): void {
        AuthMiddleware::requireHR();
        $d = self::findOwned($id);
        unset($d['ingest_token_hash']);
        $d['online'] = self::isOnline($d['last_seen_at']);
        Response::success($d);
    }

    public static function store(): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $data  = self::validated(self::body(), $orgId, true);

        [$token, $hash, $hint] = self::newToken();
        $id = Database::insert('attendance_devices', $data + [
            'uuid'              => Database::uuid(),
            'organization_id'   => $orgId,
            'ingest_token_hash' => $hash,
            'ingest_token_hint' => $hint,
            'created_by'        => AuthMiddleware::userId(),
        ]);
        self::audit('device.create', $id, $data);
        Response::success(['id' => $id, 'push_url' => self::pushUrl($token)] + self::setup($token),
            'Terminal registered — copy the push URL now, it is shown only once', 201);
    }

    public static function update(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        self::findOwned($id);
        $data = self::validated(self::body(), $orgId, false);
        if (!$data) Response::error('Nothing to update', 422);
        Database::update('attendance_devices', $data, 'id = ? AND organization_id = ?', [$id, $orgId]);
        self::audit('device.update', $id, $data);
        Response::success(null, 'Terminal updated');
    }

    public static function destroy(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        self::findOwned($id);
        $n = Database::fetchOne('SELECT COUNT(*) AS c FROM device_events WHERE device_id = ?', [$id]);
        if ((int)$n['c'] > 0) {
            Response::error('This terminal has recorded scans, which are kept for audit. Disable it instead of deleting.', 409);
        }
        Database::query('DELETE FROM attendance_devices WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        self::audit('device.delete', $id, []);
        Response::success(null, 'Terminal deleted');
    }

    public static function rotateToken(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        self::findOwned($id);
        [$token, $hash, $hint] = self::newToken();
        Database::update('attendance_devices', ['ingest_token_hash' => $hash, 'ingest_token_hint' => $hint],
            'id = ? AND organization_id = ?', [$id, $orgId]);
        self::audit('device.rotate_token', $id, []);
        Response::success(['push_url' => self::pushUrl($token)] + self::setup($token),
            'New push URL generated — update the terminal now; the old URL has stopped working');
    }

    // GET /devices/{id}/events?result=&flagged=1&page=
    public static function events(int $id): void {
        AuthMiddleware::requireHR();
        self::findOwned($id);
        self::eventList('ev.device_id = ?', [$id]);
    }

    // GET /device-events?status=review|flagged|all&page=   (org-wide)
    public static function review(): void {
        AuthMiddleware::requireHR();
        $status = $_GET['status'] ?? 'review';
        if ($status === 'flagged') self::eventList('ev.flagged = 1', []);
        if ($status === 'all')     self::eventList('1 = 1', []);
        self::eventList("ev.result IN ('unknown_person','out_of_window','error')", []);
    }

    public static function reprocess(int $eventId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $out = DeviceEventService::reprocess($eventId, $orgId);
        if (($out['detail'] ?? '') === 'Event not found') Response::notFound('Scan not found');
        self::audit('device_event.reprocess', $eventId, ['result' => $out['result']]);
        Response::success($out, 'Scan re-processed: ' . str_replace('_', ' ', $out['result']));
    }

    // POST /device-events/{id}/assign  { employee_id }
    public static function assign(int $eventId): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $empId = (int)(self::body()['employee_id'] ?? 0);
        $emp = Database::fetchOne('SELECT id, staff_id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1', [$empId, $orgId]);
        if (!$emp) Response::error('Choose an active employee', 422);
        $out = DeviceEventService::reprocess($eventId, $orgId, $empId);
        if (($out['detail'] ?? '') === 'Event not found') Response::notFound('Scan not found');
        self::audit('device_event.assign', $eventId, ['employee_id' => $empId, 'result' => $out['result']]);
        Response::success($out + ['hint' => "Set this person's Employee No on the terminal to {$emp['staff_id']} so future scans match automatically."],
            'Scan assigned: ' . str_replace('_', ' ', $out['result']));
    }

    // ── Helpers ───────────────────────────────────────────────

    private static function eventList(string $where, array $params): void {
        $orgId = AuthMiddleware::orgId();
        $page  = max(1, (int)($_GET['page'] ?? 1));
        $limit = min(max(1, (int)($_GET['limit'] ?? 25)), 100);
        $w = ['ev.organization_id = ?', $where];
        $p = array_merge([$orgId], $params);
        if (!empty($_GET['result']))  { $w[] = 'ev.result = ?'; $p[] = (string)$_GET['result']; }
        if (!empty($_GET['flagged'])) { $w[] = 'ev.flagged = 1'; }
        $whereSql = implode(' AND ', $w);
        $total = (int)Database::fetchOne("SELECT COUNT(*) AS c FROM device_events ev WHERE $whereSql", $p)['c'];
        $rows = Database::fetchAll(
            "SELECT ev.id, ev.device_id, d.name AS device_name, ev.serial_no, ev.event_time, ev.received_at,
                    ev.employee_no, ev.employee_id, e.first_name, e.last_name, e.staff_id,
                    ev.minor, ev.verify_mode, ev.attendance_status, ev.result, ev.flagged, ev.result_detail, ev.attendance_log_id
             FROM device_events ev
             JOIN attendance_devices d ON d.id = ev.device_id
             LEFT JOIN employees e ON e.id = ev.employee_id
             WHERE $whereSql
             ORDER BY COALESCE(ev.event_time, ev.received_at) DESC, ev.id DESC
             LIMIT $limit OFFSET " . (($page - 1) * $limit),
            $p
        );
        Response::paginated($rows, $total, $page, $limit);
    }

    private static function validated(array $b, int $orgId, bool $creating): array {
        $out = [];
        if ($creating || array_key_exists('name', $b)) {
            $name = trim((string)($b['name'] ?? ''));
            if ($name === '' || mb_strlen($name) > 100) Response::error('Name is required (max 100 characters)', 422);
            $out['name'] = $name;
        }
        if (array_key_exists('branch_id', $b)) {
            $bid = ($b['branch_id'] === null || $b['branch_id'] === '') ? null : (int)$b['branch_id'];
            if ($bid !== null && !Database::fetchOne('SELECT id FROM branches WHERE id = ? AND organization_id = ?', [$bid, $orgId])) {
                Response::error('Branch not found', 422);
            }
            $out['branch_id'] = $bid;
        }
        if (array_key_exists('model', $b)) $out['model'] = substr(trim((string)$b['model']), 0, 60) ?: 'DS-K1T342MFWX-E1';
        if (array_key_exists('serial_number', $b)) {
            $s = trim((string)$b['serial_number']);
            $out['serial_number'] = $s === '' ? null : substr($s, 0, 64);
        }
        if (array_key_exists('mac_address', $b)) {
            $mac = trim((string)$b['mac_address']);
            if ($mac !== '' && strlen(DeviceEventService::normMac($mac)) !== 12) Response::error('MAC address looks invalid', 422);
            $out['mac_address'] = $mac === '' ? null : DeviceEventService::normMac($mac);
        }
        if (array_key_exists('direction_mode', $b)) {
            if (!in_array($b['direction_mode'], self::DIRECTION_MODES, true)) Response::error('Invalid direction mode', 422);
            $out['direction_mode'] = $b['direction_mode'];
        }
        if (array_key_exists('debounce_minutes', $b)) {
            $v = (int)$b['debounce_minutes'];
            if ($v < 0 || $v > 120) Response::error('Debounce must be 0–120 minutes', 422);
            $out['debounce_minutes'] = $v;
        }
        if (array_key_exists('accepted_minors', $b)) {
            $v = preg_replace('/\s+/', '', (string)$b['accepted_minors']);
            if (!preg_match('/^\d{1,3}(,\d{1,3}){0,19}$/', $v)) Response::error('Accepted event codes must be comma-separated numbers, e.g. 1,38,75', 422);
            $out['accepted_minors'] = $v;
        }
        if (array_key_exists('max_event_age_days', $b)) {
            $v = (int)$b['max_event_age_days'];
            if ($v < 1 || $v > 90) Response::error('Backfill window must be 1–90 days', 422);
            $out['max_event_age_days'] = $v;
        }
        if (array_key_exists('is_active', $b)) $out['is_active'] = !empty($b['is_active']) ? 1 : 0;
        return $out;
    }

    private static function findOwned(int $id): array {
        $d = Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ? AND organization_id = ?', [$id, AuthMiddleware::orgId()]);
        if (!$d) Response::notFound('Terminal not found');
        return $d;
    }

    private static function newToken(): array {
        $token = bin2hex(random_bytes(24));
        return [$token, hash('sha256', $token), substr($token, -6)];
    }

    private static function pushUrl(string $token): string {
        return rtrim(APP_URL, '/') . '/api/index.php?_path=/devices/ingest&t=' . $token;
    }

    /** The pieces the terminal's "HTTP Listening" screen asks for. */
    private static function setup(string $token): array {
        $p = parse_url(rtrim(APP_URL, '/'));
        $https = ($p['scheme'] ?? 'http') === 'https';
        return ['setup' => [
            'host'     => $p['host'] ?? '',
            'port'     => $p['port'] ?? ($https ? 443 : 80),
            'protocol' => $https ? 'HTTPS' : 'HTTP',
            'url'      => ($p['path'] ?? '') . '/api/index.php?_path=/devices/ingest&t=' . $token,
        ]];
    }

    private static function isOnline(?string $lastSeen): bool {
        return $lastSeen !== null && strtotime($lastSeen) >= time() - self::OFFLINE_AFTER_MINUTES * 60;
    }

    private static function body(): array {
        return json_decode(file_get_contents('php://input'), true) ?? [];
    }

    private static function audit(string $action, int $modelId, array $new): void {
        try {
            Database::insert('audit_logs', [
                'organization_id' => AuthMiddleware::orgId(),
                'user_id'         => AuthMiddleware::userId(),
                'action'          => $action,
                'model'           => 'attendance_device',
                'model_id'        => $modelId,
                'new_values'      => $new ? json_encode($new) : null,
                'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
                'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
            ]);
        } catch (\Throwable $e) { /* audit is best-effort */ }
    }
}
