<?php
// ============================================================
// SmartAttend — End-to-end test: face-terminal ingest + app regression
// ============================================================
//   C:\xampp\php\php.exe tests\device_ingest_test.php [base_url]
//   base_url defaults to http://localhost/Attendance
//
// Creates a throw-away user, employee and terminal in organisation 1,
// exercises the ingest service directly and over HTTP, then deletes
// everything it created (also on failure). Exit code 1 if any check fails.
// ============================================================

declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$root = dirname(__DIR__);
require_once "$root/config/app.php";
require_once "$root/config/database.php";
require_once "$root/api/models/Database.php";
require_once "$root/api/helpers/JWT.php";
require_once "$root/api/helpers/Response.php";
require_once "$root/api/helpers/WebhookDispatcher.php";
require_once "$root/api/helpers/BreakService.php";
require_once "$root/api/helpers/DeviceEventService.php";
require_once "$root/api/middleware/AuthMiddleware.php";
require_once "$root/api/controllers/EarlyCheckoutController.php";
require_once "$root/api/controllers/PresenceController.php";
require_once "$root/api/controllers/DeviceController.php";

$BASE  = rtrim($argv[1] ?? 'http://localhost/Attendance', '/');
$ORG   = 1;
$TAG   = 'ZZDEV' . substr(bin2hex(random_bytes(3)), 0, 6);
$NAME  = ['Zz', 'Devicetest'];
$pass = 0; $fail = 0;

function check(string $label, bool $ok, string $extra = ''): void {
    global $pass, $fail;
    $ok ? $pass++ : $fail++;
    echo ($ok ? "  PASS " : "  FAIL ") . $label . ($ok || $extra === '' ? '' : "  — $extra") . "\n";
}
function ev(int $serial, string $when, ?string $empNo, int $minor = 75, string $mac = 'aa:bb:cc:00:11:22', string $status = 'undefined'): array {
    return ['macAddress' => $mac, 'dateTime' => $when, 'eventType' => 'AccessControllerEvent',
        'AccessControllerEvent' => ['majorEventType' => 5, 'subEventType' => $minor, 'serialNo' => $serial,
            'employeeNoString' => $empNo, 'currentVerifyMode' => 'face', 'attendanceStatus' => $status]];
}
/** Terminal scan with the In/Out/Break key pressed. */
function evKey(int $serial, string $when, string $empNo, string $status): array {
    return ev($serial, $when, $empNo, 75, 'aa:bb:cc:00:11:22', $status);
}
function http(string $method, string $url, $body = null, array $headers = []): array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 30, CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    $out = curl_exec($ch); $code = curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
    return [$code, json_decode((string)$out, true), (string)$out];
}
function logFor(int $empId, string $date): ?array {
    return Database::fetchOne('SELECT * FROM attendance_logs WHERE employee_id = ? AND date = ?', [$empId, $date]);
}

$tz   = DeviceEventService::orgTz($ORG);
$day  = fn(int $ago, string $hm) => (new DateTimeImmutable("today -$ago days $hm", $tz))->format('Y-m-d\TH:i:sP');
$date = fn(int $ago) => (new DateTimeImmutable("today -$ago days", $tz))->format('Y-m-d');

// ── Fixtures ─────────────────────────────────────────────────
$created = ['users' => [], 'employees' => [], 'device' => null, 'device2' => null];
$cleanup = function () use (&$created, $NAME) {
    foreach (array_filter([$created['device'], $created['device2'] ?? null]) as $dv) {
        Database::query("DELETE FROM audit_logs WHERE model = 'device_event' AND model_id IN (SELECT id FROM device_events WHERE device_id = ?)", [$dv]);
        Database::query('DELETE FROM device_events WHERE device_id = ?', [$dv]);
        $snapDir = DeviceController::snapshotDir() . "dev$dv";
        if (is_dir($snapDir)) {
            $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($snapDir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
            foreach ($it as $p) $p->isDir() ? @rmdir($p->getPathname()) : @unlink($p->getPathname());
            @rmdir($snapDir);
        }
    }
    if (!empty($created['device2'])) Database::query('DELETE FROM attendance_devices WHERE id = ?', [$created['device2']]);
    foreach ($created['employees'] as $e) {
        Database::query('DELETE FROM presence_checks WHERE employee_id = ?', [$e]);
        Database::query('DELETE FROM attendance_logs WHERE employee_id = ?', [$e]);
        Database::query('DELETE FROM leave_requests WHERE employee_id = ?', [$e]);
        Database::query('DELETE FROM employees WHERE id = ?', [$e]);
    }
    if ($created['device']) {
        Database::query("DELETE FROM audit_logs WHERE model = 'attendance_device' AND model_id = ?", [$created['device']]);
        Database::query('DELETE FROM attendance_devices WHERE id = ?', [$created['device']]);
    }
    Database::query('DELETE FROM notifications WHERE message LIKE ?', ["%{$NAME[0]} {$NAME[1]}%"]);
    Database::query("DELETE FROM notifications WHERE type = 'device_scan_flagged' AND message LIKE '%E2E Terminal%'");
    foreach ($created['users'] as $u) {
        Database::query('DELETE FROM notifications WHERE user_id = ?', [$u]);
        Database::query('DELETE FROM users WHERE id = ?', [$u]);
    }
    Database::query("DELETE FROM rate_limits WHERE action = 'device_ingest' AND ip_address IN ('127.0.0.1','::1')");
    $created = ['users' => [], 'employees' => [], 'device' => null, 'device2' => null];
};
register_shutdown_function($cleanup);

$mkEmployee = function (string $staffId, ?int $shiftId) use (&$created, $ORG, $NAME): array {
    $uid = Database::insert('users', ['uuid' => Database::uuid(), 'organization_id' => $ORG,
        'email' => strtolower($staffId) . '@example.invalid', 'password' => password_hash(bin2hex(random_bytes(8)), PASSWORD_BCRYPT),
        'role' => 'employee', 'is_active' => 1]);
    $created['users'][] = (int)$uid;
    $eid = Database::insert('employees', ['uuid' => Database::uuid(), 'user_id' => $uid, 'organization_id' => $ORG,
        'staff_id' => $staffId, 'first_name' => $NAME[0], 'last_name' => $NAME[1], 'shift_id' => $shiftId, 'is_active' => 1]);
    $created['employees'][] = (int)$eid;
    return ['user_id' => (int)$uid, 'id' => (int)$eid, 'staff_id' => $staffId];
};

$emp   = $mkEmployee("$TAG-1", 1);                 // Morning shift 08:00–13:00, grace 15
$token = bin2hex(random_bytes(24));
$created['device'] = (int)Database::insert('attendance_devices', [
    'uuid' => Database::uuid(), 'organization_id' => $ORG, 'name' => 'E2E Terminal',
    'ingest_token_hash' => hash('sha256', $token), 'ingest_token_hint' => substr($token, -6),
]);
$dev = fn() => Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ?', [$created['device']]);

echo "\n[1] Ingest service rules (employee {$emp['staff_id']})\n";
$s = $emp['staff_id'];
$r = DeviceEventService::ingest($dev(), ev(1, $day(1, '07:58'), $s));
$l = logFor($emp['id'], $date(1));
check('first scan → check_in', $r['result'] === 'check_in', json_encode($r));
check('log tagged source=device, not late, geofence vouched', $l && $l['check_in_source'] === 'device' && !$l['is_late'] && (int)$l['is_geofence_valid'] === 1 && (int)$l['check_in_device_id'] === $created['device']);

$before = (int)Database::fetchOne('SELECT COUNT(*) c FROM device_events WHERE device_id = ?', [$created['device']])['c'];
$r = DeviceEventService::ingest($dev(), ev(1, $day(1, '07:58'), $s));
$after = (int)Database::fetchOne('SELECT COUNT(*) c FROM device_events WHERE device_id = ?', [$created['device']])['c'];
check('re-sent serialNo → duplicate replay, no new row', $r['result'] === 'duplicate' && !empty($r['replay']) && $before === $after);

$r = DeviceEventService::ingest($dev(), ev(2, $day(1, '08:01'), $s));
check('scan 3 min later → debounced duplicate', $r['result'] === 'duplicate', json_encode($r));

$r = DeviceEventService::ingest($dev(), ev(3, $day(1, '08:30'), $s, 76));
check('failed face (minor 76) → ignored', $r['result'] === 'ignored');

$r = DeviceEventService::ingest($dev(), ev(4, $day(1, '13:05'), $s));
$l = logFor($emp['id'], $date(1));
check('later scan → check_out, flagged before min clock-out', $r['result'] === 'check_out' && !empty($r['flagged']), json_encode($r));
check('work hours computed (≈5.12 h)', $l && abs((float)$l['work_hours'] - 5.12) < 0.02, (string)($l['work_hours'] ?? 'null'));

$r = DeviceEventService::ingest($dev(), ev(5, $day(1, '17:10'), $s));
$l = logFor($emp['id'], $date(1));
check('even later scan replaces clock-out (last out wins)', $r['result'] === 'check_out' && substr($l['check_out'], 11, 5) === '17:10');
check('early-clock-out flag cleared by the later scan', empty($l['device_flag_reason']), (string)$l['device_flag_reason']);

$r = DeviceEventService::ingest($dev(), ev(6, $day(1, '16:00'), $s));
check('delayed earlier scan does not overwrite a later clock-out', $r['result'] === 'duplicate' && substr(logFor($emp['id'], $date(1))['check_out'], 11, 5) === '17:10');

$r = DeviceEventService::ingest($dev(), ev(7, $day(2, '09:00'), $s));
$l = logFor($emp['id'], $date(2));
check('09:00 vs 08:00 + 15 min grace → late', $r['result'] === 'check_in' && (int)$l['is_late'] === 1 && $l['status'] === 'late');

$r = DeviceEventService::ingest($dev(), ev(8, $day(2, '12:00'), 'NO-SUCH-ID'));
check('unknown Employee No → unknown_person', $r['result'] === 'unknown_person');
$r2 = DeviceEventService::reprocess((int)$r['event_id'], $ORG, $emp['id']);
check('HR assigns it → applied as check_out', $r2['result'] === 'check_out', json_encode($r2));

Database::update('attendance_logs', ['check_out' => $date(2) . ' 18:00:00', 'check_out_source' => 'app'], 'id = ?', [logFor($emp['id'], $date(2))['id']]);
$r = DeviceEventService::ingest($dev(), ev(9, $day(2, '17:00'), $s));
check('device scan never overwrites a later app clock-out', $r['result'] === 'duplicate' && logFor($emp['id'], $date(2))['check_out_source'] === 'app');

$r = DeviceEventService::ingest($dev(), ev(10, $day(10, '08:05'), $s));
check('10-day-old scan → out_of_window', $r['result'] === 'out_of_window');
$r2 = DeviceEventService::reprocess((int)$r['event_id'], $ORG);
check('HR "apply anyway" → check_in on that date', $r2['result'] === 'check_in' && logFor($emp['id'], $date(10)) !== null);

Database::insert('leave_requests', ['uuid' => Database::uuid(), 'organization_id' => $ORG, 'employee_id' => $emp['id'],
    'leave_type' => 'annual', 'start_date' => $date(3), 'end_date' => $date(3), 'reason' => 'e2e', 'status' => 'approved']);
$r = DeviceEventService::ingest($dev(), ev(11, $day(3, '08:00'), $s));
check('scan on approved leave → on_leave, flagged, no attendance', $r['result'] === 'on_leave' && !empty($r['flagged']) && logFor($emp['id'], $date(3)) === null);

$r = DeviceEventService::ingest($dev(), ev(12, (new DateTimeImmutable('+1 day', $tz))->format('Y-m-d\TH:i:sP'), $s));
check('scan dated tomorrow → error (clock wrong), flagged', $r['result'] === 'error' && !empty($r['flagged']));

$r = DeviceEventService::ingest($dev(), ev(13, (new DateTimeImmutable("today -4 days 09:00", new DateTimeZone('+01:00')))->format('Y-m-d\TH:i:sP'), $s));
$l = logFor($emp['id'], $date(4));
check('event offset +01:00 converted to org time (08:00)', $r['result'] === 'check_in' && $l && substr($l['check_in'], 11, 5) === '08:00', $l['check_in'] ?? 'no log');

echo "\n[1b] Optional breaks at the terminal (shift 08:00–13:00)\n";
// These scenarios use days 7–9 ago; widen the backfill window just for them.
Database::update('attendance_devices', ['max_event_age_days' => 30], 'id = ?', [$created['device']]);
// Auto mode, no keys: out at 10:00, back at 10:30 → that "clock-out" was a break.
DeviceEventService::ingest($dev(), ev(60, $day(7, '08:00'), $s));
$r = DeviceEventService::ingest($dev(), ev(61, $day(7, '10:00'), $s));
check('mid-shift scan first looks like a clock-out', $r['result'] === 'check_out');
$r = DeviceEventService::ingest($dev(), ev(62, $day(7, '10:30'), $s));
$l = logFor($emp['id'], $date(7));
check('scanning back in before shift end → break_end, clock-out undone', $r['result'] === 'break_end' && $l['check_out'] === null && (int)$l['break_minutes'] === 30, json_encode([$r['result'], $l['check_out'], $l['break_minutes']]));
$r = DeviceEventService::ingest($dev(), ev(63, $day(7, '12:45'), $s));
$l = logFor($emp['id'], $date(7));
check('final scan → clock-out, break deducted (4.75 h − 30 min = 4.25 h)', $r['result'] === 'check_out' && abs((float)$l['work_hours'] - 4.25) < 0.01, (string)$l['work_hours']);
$r = DeviceEventService::ingest($dev(), ev(64, $day(7, '13:30'), $s));
$l = logFor($emp['id'], $date(7));
check('scan after shift end replaces clock-out, not a new break', $r['result'] === 'check_out' && (int)$l['break_minutes'] === 30 && abs((float)$l['work_hours'] - 5.0) < 0.01, json_encode([$r['result'], $l['work_hours']]));
$nb = (int)Database::fetchOne("SELECT COUNT(*) c FROM attendance_breaks WHERE attendance_log_id = ?", [$l['id']])['c'];
check('exactly one break row recorded', $nb === 1, (string)$nb);
$pinged = (int)Database::fetchOne("SELECT COUNT(*) c FROM notifications WHERE type = 'device_scan_flagged' AND message LIKE '%Clocked out%' AND message LIKE ?", ["%{$NAME[0]} {$NAME[1]}%"])['c'];
check('provisional mid-day clock-out did not ping HR', $pinged === 0, (string)$pinged);

// Break keys on the terminal, two breaks; the second ended by an ordinary scan.
DeviceEventService::ingest($dev(), ev(70, $day(8, '08:00'), $s));
$r = DeviceEventService::ingest($dev(), evKey(71, $day(8, '10:00'), $s, 'breakOut'));
check('Break Out key → break_start, still clocked in', $r['result'] === 'break_start' && logFor($emp['id'], $date(8))['break_started_at'] !== null);
$r = DeviceEventService::ingest($dev(), evKey(72, $day(8, '10:20'), $s, 'breakIn'));
check('Break In key → break_end (20 min)', $r['result'] === 'break_end' && (int)logFor($emp['id'], $date(8))['break_minutes'] === 20);
DeviceEventService::ingest($dev(), evKey(73, $day(8, '11:00'), $s, 'breakOut'));
$r = DeviceEventService::ingest($dev(), ev(74, $day(8, '11:40'), $s));
check('ordinary scan while on break ends the break', $r['result'] === 'break_end' && (int)logFor($emp['id'], $date(8))['break_minutes'] === 60);
DeviceEventService::ingest($dev(), ev(75, $day(8, '12:00'), $s));
$l = logFor($emp['id'], $date(8));
check('clock-out deducts both breaks (4 h − 60 min = 3 h)', abs((float)$l['work_hours'] - 3.0) < 0.01, (string)$l['work_hours']);

// Clocking out while still on a break closes the break at the clock-out time.
DeviceEventService::ingest($dev(), ev(80, $day(9, '08:00'), $s));
DeviceEventService::ingest($dev(), evKey(81, $day(9, '10:00'), $s, 'breakOut'));
$r = DeviceEventService::ingest($dev(), evKey(82, $day(9, '10:30'), $s, 'checkOut'));
$l = logFor($emp['id'], $date(9));
check('Check Out key during a break → clock-out, break closed (2.5 h − 30 min)', $r['result'] === 'check_out' && $l['break_started_at'] === null && abs((float)$l['work_hours'] - 2.0) < 0.01, json_encode([$r['result'], $l['work_hours']]));

Database::update('attendance_devices', ['max_event_age_days' => 7], 'id = ?', [$created['device']]);

echo "\n[2] HTTP push endpoint\n";
$url = "$BASE/api/index.php?_path=/devices/ingest&t=";
[$c] = http('POST', $url . str_repeat('0', 48), json_encode(ev(50, $day(5, '08:00'), $s)), ['Content-Type: application/json']);
check('unknown token → 401', $c === 401, "got $c");

$jpg = sys_get_temp_dir() . DIRECTORY_SEPARATOR . "$TAG.jpg";
file_put_contents($jpg, "\xFF\xD8\xFF\xE0fake-jpeg\xFF\xD9");
[$c, $j, $raw] = http('POST', $url . $token, [
    'AccessControllerEvent' => json_encode(ev(51, $day(5, '07:55'), $s)),
    'Picture' => new CURLFile($jpg, 'image/jpeg', 'face.jpg'),
]);
@unlink($jpg);
check('multipart push (JSON field + JPEG) → 200 check_in', $c === 200 && ($j['data']['results'][0]['result'] ?? '') === 'check_in', "$c $raw");
$d = $dev();
check('terminal MAC learned and last contact recorded', $d['mac_address'] === 'aabbcc001122' && $d['last_seen_at'] !== null);

[$c] = http('POST', $url . $token, json_encode(ev(52, $day(5, '17:30'), $s, 75, '11:22:33:44:55:66')), ['Content-Type: application/json']);
check('same secret from a different MAC → 403', $c === 403, "got $c");

[$c, $j] = http('POST', $url . $token, json_encode(['eventType' => 'heartBeat', 'macAddress' => 'aa:bb:cc:00:11:22', 'dateTime' => $day(0, '09:00')]), ['Content-Type: application/json']);
check('raw JSON heartbeat → 200 heartbeat', $c === 200 && ($j['data']['results'][0]['result'] ?? '') === 'heartbeat', (string)$c);

echo "\n[2b] Hardening: network allow-list, scan photos, two terminals\n";
check('allow-list: exact IP matches', DeviceController::ipAllowed('41.66.10.25', '41.66.10.25'));
check('allow-list: IPv4 range matches inside, not outside',
    DeviceController::ipAllowed('41.66.10.99', '10.0.0.1,41.66.10.0/24') && !DeviceController::ipAllowed('41.66.11.1', '41.66.10.0/24'));
check('allow-list: empty means any network', DeviceController::ipAllowed('8.8.8.8', null) && DeviceController::ipAllowed('8.8.8.8', ''));
$hb = json_encode(['eventType' => 'heartBeat', 'macAddress' => 'aa:bb:cc:00:11:22']);
Database::update('attendance_devices', ['allowed_ips' => '203.0.113.0/24'], 'id = ?', [$created['device']]);
[$c] = http('POST', $url . $token, $hb, ['Content-Type: application/json']);
check('push from a network not on the list → 403', $c === 403, "got $c");
Database::update('attendance_devices', ['allowed_ips' => '127.0.0.1,::1'], 'id = ?', [$created['device']]);
[$c] = http('POST', $url . $token, $hb, ['Content-Type: application/json']);
check('push from an allowed network → 200', $c === 200, "got $c");
Database::update('attendance_devices', ['allowed_ips' => null], 'id = ?', [$created['device']]);

// Scan photos: kept only when the terminal's setting is on, in a private folder.
$jpg = sys_get_temp_dir() . DIRECTORY_SEPARATOR . "$TAG-real.jpg";
$im = imagecreatetruecolor(8, 8); imagejpeg($im, $jpg); imagedestroy($im);
$pushWithPhoto = fn(int $serial, string $when) => http('POST', $url . $token, [
    'AccessControllerEvent' => json_encode(ev($serial, $when, $s)),
    'Picture' => new CURLFile($jpg, 'image/jpeg', 'face.jpg'),
]);
$pushWithPhoto(53, $day(5, '12:00'));
$row = Database::fetchOne('SELECT id, snapshot_path FROM device_events WHERE device_id = ? AND serial_no = 53', [$created['device']]);
check('photo discarded while the setting is off (default)', $row && $row['snapshot_path'] === null, json_encode($row));
Database::update('attendance_devices', ['store_snapshots' => 1], 'id = ?', [$created['device']]);
$pushWithPhoto(54, $day(5, '15:00'));
$photoEvt = Database::fetchOne('SELECT id, snapshot_path FROM device_events WHERE device_id = ? AND serial_no = 54', [$created['device']]);
$photoFile = $photoEvt && $photoEvt['snapshot_path'] ? DeviceController::snapshotDir() . $photoEvt['snapshot_path'] : '';
check('photo kept when the setting is on', $photoFile !== '' && is_file($photoFile), json_encode($photoEvt));
[$c] = http('GET', "$BASE/storage/device-snapshots/" . ($photoEvt['snapshot_path'] ?? 'x'));
check('photo folder is not reachable from the web', $c === 403 || $c === 404, "got $c");
@unlink($jpg);

// Second terminal: in at the entrance, out at the back door.
$token2 = bin2hex(random_bytes(24));
$created['device2'] = (int)Database::insert('attendance_devices', [
    'uuid' => Database::uuid(), 'organization_id' => $ORG, 'name' => 'E2E Terminal B',
    'ingest_token_hash' => hash('sha256', $token2), 'ingest_token_hint' => substr($token2, -6),
]);
$dev2 = Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ?', [$created['device2']]);
DeviceEventService::ingest($dev(), ev(90, $day(4, '08:00'), $s));
$r = DeviceEventService::ingest($dev2, ev(51, $day(4, '13:10'), $s));   // serial 51 already used on terminal A
$l = logFor($emp['id'], $date(4));
check('same serial number on another terminal is a new scan, not a repeat', $r['result'] === 'check_out' && empty($r['replay']), json_encode($r));
check('log records which terminal saw the in and the out',
    (int)$l['check_in_device_id'] === $created['device'] && (int)$l['check_out_device_id'] === $created['device2'],
    json_encode([$l['check_in_device_id'], $l['check_out_device_id']]));

echo "\n[3] Replay script idempotency\n";
$fx = json_decode(file_get_contents("$root/tests/fixtures/hikvision/acsevent_search.json"), true);
foreach ($fx['AcsEvent']['InfoList'] as &$i) {
    $i['serialNo'] += 1000;
    $i['time'] = $day(6, substr($i['time'], 11, 5));
    if (isset($i['employeeNoString'])) $i['employeeNoString'] = $s;
}
unset($i);
$tmp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . "$TAG-replay.json";
file_put_contents($tmp, json_encode($fx));
$run = fn() => (string)shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg("$root/scripts/device-replay.php")
    . " --device={$created['device']} " . escapeshellarg($tmp) . ' 2>&1');
$o1 = $run(); $o2 = $run();
@unlink($tmp);
check('first replay applies in + out, ignores failed face', str_contains($o1, '"check_in":1') && str_contains($o1, '"check_out":1') && str_contains($o1, '"ignored":1'), trim($o1));
check('second replay is all duplicates', str_contains($o2, '"duplicate":3'), trim($o2));

echo "\n[4] Management API + app-path regression\n";
$hr = Database::fetchOne("SELECT id, uuid, organization_id, role, email FROM users WHERE organization_id = ? AND role IN ('org_admin','hr_manager') AND is_active = 1 AND COALESCE(must_reset_password,0) = 0 LIMIT 1", [$ORG]);
if (!$hr) { echo "  SKIP no HR user without a pending password reset in org $ORG\n"; }
else {
    Database::update('users', ['last_activity_at' => date('Y-m-d H:i:s')], 'id = ?', [$hr['id']]);
    $auth = ['Authorization: Bearer ' . JWT::generateAccessToken($hr), 'Content-Type: application/json'];
    [$c, $j] = http('GET', "$BASE/api/index.php?_path=/devices", null, $auth);
    $mine = array_values(array_filter($j['data']['devices'] ?? [], fn($x) => (int)$x['id'] === $created['device']));
    check('HR lists terminals; hash never exposed', $c === 200 && $mine && !array_key_exists('ingest_token_hash', $mine[0]), (string)$c);
    [$c, $j] = http('GET', "$BASE/api/index.php?_path=/devices/{$created['device']}/events", null, $auth);
    check('HR reads terminal scans', $c === 200 && ($j['pagination']['total'] ?? 0) > 10, (string)$c);
    [$c, $j] = http('GET', "$BASE/api/index.php?_path=/device-events&status=review", null, $auth);
    check('HR review queue lists unknown / old / error scans', $c === 200 && is_array($j['data'] ?? null), (string)$c);
    [$c, $j] = http('POST', "$BASE/api/index.php?_path=/devices/{$created['device']}/rotate-token", '{}', $auth);
    check('rotate-token returns a push URL once', $c === 200 && str_contains($j['data']['push_url'] ?? '', '&t='), (string)$c);
    [$c] = http('POST', $url . $token, json_encode(['eventType' => 'heartBeat']), ['Content-Type: application/json']);
    check('old secret stops working after rotation', $c === 401, "got $c");

    // Phase 3: settings validation, photo viewer, reconciliation, retention purge.
    [$c] = http('PUT', "$BASE/api/index.php?_path=/devices/{$created['device']}", json_encode(['allowed_ips' => 'not-an-ip']), $auth);
    check('invalid allowed network rejected → 422', $c === 422, "got $c");
    [$c, $j] = http('PUT', "$BASE/api/index.php?_path=/devices/{$created['device']}", json_encode(['allowed_ips' => '41.66.10.0/24 127.0.0.1', 'snapshot_retention_days' => 14]), $auth);
    $d = $dev();
    check('allowed networks and retention saved', $c === 200 && $d['allowed_ips'] === '41.66.10.0/24,127.0.0.1' && (int)$d['snapshot_retention_days'] === 14, json_encode([$c, $d['allowed_ips']]));
    Database::update('attendance_devices', ['allowed_ips' => null], 'id = ?', [$created['device']]);

    if (!empty($photoEvt['id'])) {
        $ch = curl_init("$BASE/api/index.php?_path=/device-events/{$photoEvt['id']}/snapshot");
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => [$auth[0]]]);
        $img = curl_exec($ch); $c = curl_getinfo($ch, CURLINFO_HTTP_CODE); $ct = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE); curl_close($ch);
        check('HR views a scan photo through the API', $c === 200 && str_starts_with($ct, 'image/jpeg') && @getimagesizefromstring((string)$img) !== false, "$c $ct");
        $aud = (int)Database::fetchOne("SELECT COUNT(*) c FROM audit_logs WHERE action = 'device_event.view_snapshot' AND model = 'device_event' AND model_id = ?", [$photoEvt['id']])['c'];
        check('photo view is audit-logged', $aud === 1, (string)$aud);
        [$c] = http('GET', "$BASE/api/index.php?_path=/device-events/{$photoEvt['id']}/snapshot", null, ['Authorization: Bearer ' . JWT::generateAccessToken($eu ?? Database::fetchOne('SELECT id, uuid, organization_id, role, email FROM users WHERE id = ?', [$emp['user_id']]))]);
        check('employees cannot view scan photos', $c === 403, "got $c");
    }

    [$c, $j] = http('GET', "$BASE/api/index.php?_path=/devices/{$created['device']}/reconciliation&from=" . $date(10) . '&to=' . $date(0), null, $auth);
    $gap = array_values(array_filter($j['data']['missing'] ?? [], fn($g) => $g['from'] <= 65 && $g['to'] >= 69));
    $sumRecv = array_sum(array_column($j['data']['days'] ?? [], 'received'));
    $dbRecv  = (int)Database::fetchOne('SELECT COUNT(*) c FROM device_events WHERE device_id = ? AND COALESCE(event_time, received_at) BETWEEN ? AND ?',
        [$created['device'], $date(10) . ' 00:00:00', $date(0) . ' 23:59:59'])['c'];
    check('reconciliation counts every stored scan', $c === 200 && $sumRecv === $dbRecv && $dbRecv > 0, "$c $sumRecv vs $dbRecv");
    check('reconciliation finds the never-delivered serials 65–69', (bool)$gap, json_encode($j['data']['missing'] ?? null));

    if (!empty($photoEvt['id'])) {
        Database::query('UPDATE device_events SET received_at = DATE_SUB(NOW(), INTERVAL 20 DAY) WHERE id = ?', [$photoEvt['id']]);
        exec('"' . PHP_BINARY . '" ' . escapeshellarg("$root/cron/purge_device_snapshots.php") . ' 2>&1', $po);
        $after = Database::fetchOne('SELECT snapshot_path FROM device_events WHERE id = ?', [$photoEvt['id']]);
        check('photos past retention (14 days) are deleted by the purge job', $after['snapshot_path'] === null && !is_file($photoFile), implode(' ', $po));
    }

    $eu = Database::fetchOne('SELECT id, uuid, organization_id, role, email FROM users WHERE id = ?', [$emp['user_id']]);
    Database::update('users', ['last_activity_at' => date('Y-m-d H:i:s')], 'id = ?', [$eu['id']]);
    [$c] = http('GET', "$BASE/api/index.php?_path=/devices", null, ['Authorization: Bearer ' . JWT::generateAccessToken($eu)]);
    check('employee role cannot manage terminals (403)', $c === 403, "got $c");

    $emp2 = $mkEmployee("$TAG-2", null);
    $today = (new DateTimeImmutable('now', $tz))->format('Y-m-d');
    // Stand inside a real geofence so the location rule passes.
    $gf = Database::fetchOne("SELECT latitude, longitude FROM geofence_locations WHERE organization_id = ? AND is_active = 1 AND type = 'radius' AND latitude IS NOT NULL LIMIT 1", [$ORG]);
    [$c, $j, $raw] = http('POST', "$BASE/api/index.php?_path=/attendance/check-in",
        json_encode(['employee_id' => $emp2['id'], 'latitude' => (float)($gf['latitude'] ?? 5.6), 'longitude' => (float)($gf['longitude'] ?? -0.19), 'is_manual_override' => true]), $auth);
    if ($c === 200 || $c === 201) {
        $l = logFor($emp2['id'], $today);
        check('app HR-override clock-in still works and is tagged hr_override', $l && $l['check_in_source'] === 'hr_override', json_encode($l['check_in_source'] ?? null));

        // Optional breaks in the app, as the employee themself.
        $u2 = Database::fetchOne('SELECT id, uuid, organization_id, role, email FROM users WHERE id = ?', [$emp2['user_id']]);
        Database::update('users', ['last_activity_at' => date('Y-m-d H:i:s')], 'id = ?', [$u2['id']]);
        $eAuth = ['Authorization: Bearer ' . JWT::generateAccessToken($u2), 'Content-Type: application/json'];
        $brk = fn(string $k, array $h) => http('POST', "$BASE/api/index.php?_path=/attendance/break/$k", '{}', $h);
        [$c, $j] = $brk('start', $eAuth);
        check('employee starts a break', $c === 200, "got $c " . substr((string)($j['message'] ?? ''), 0, 120));
        [$c] = $brk('start', $eAuth);
        check('second start while on break → 409', $c === 409, "got $c");
        [$c] = $brk('end', $eAuth);
        check('employee ends the break', $c === 200 && logFor($emp2['id'], $today)['break_started_at'] === null, "got $c");
        [$c] = $brk('end', $eAuth);
        check('ending with no break open → 409', $c === 409, "got $c");
        [$c] = $brk('start', ['Authorization: Bearer ' . JWT::generateAccessToken($eu), 'Content-Type: application/json']);
        check('break without clocking in today → 409', $c === 409, "got $c");

        $brk('start', $eAuth);
        [$c, $j, $raw] = http('POST', "$BASE/api/index.php?_path=/attendance/check-out",
            json_encode(['employee_id' => $emp2['id'], 'latitude' => (float)($gf['latitude'] ?? 5.6), 'longitude' => (float)($gf['longitude'] ?? -0.19), 'is_manual_override' => true]), $auth);
        if ($c === 200) {
            $l  = logFor($emp2['id'], $today);
            $br = Database::fetchOne('SELECT end_source FROM attendance_breaks WHERE attendance_log_id = ? ORDER BY id DESC LIMIT 1', [$l['id']]);
            check('app clock-out during a break closes it', $l['break_started_at'] === null && ($br['end_source'] ?? '') === 'hr_override', json_encode($br));
        } else {
            echo "  SKIP app clock-out refused by a business rule right now ($c: " . ($j['message'] ?? $raw) . ")\n";
        }
    } else {
        echo "  SKIP app clock-in refused by a business rule right now ($c: " . ($j['message'] ?? $raw) . ")\n";
    }
}

echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
