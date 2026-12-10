<?php
// ============================================================
// SmartAttend — End-to-end test: face recognition (ArcFace) + anti-fraud
// ============================================================
//   C:\xampp\php\php.exe tests\face_antifraud_test.php [base_url]
//
// Needs the face service running (node face-service/server.js) and real
// check-in photos of at least two people in uploads/faces/. Works in a
// throw-away organisation and deletes everything afterwards. Photos are only
// sent to the local face service, never anywhere else.
// ============================================================

declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$root = dirname(__DIR__);
require_once "$root/config/app.php";
require_once "$root/config/database.php";
require_once "$root/api/models/Database.php";
require_once "$root/api/helpers/JWT.php";
require_once "$root/api/helpers/FaceMatcher.php";

$BASE = rtrim($argv[1] ?? 'http://localhost/Attendance', '/');
$TAG  = 'ZZFACE' . substr(bin2hex(random_bytes(3)), 0, 6);
$pass = 0; $fail = 0;

function check(string $label, bool $ok, string $extra = ''): void {
    global $pass, $fail;
    $ok ? $pass++ : $fail++;
    echo ($ok ? "  PASS " : "  FAIL ") . $label . ($ok || $extra === '' ? '' : "  — $extra") . "\n";
}
function http(string $method, string $url, $body = null, array $headers = []): array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 60, CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    $out = curl_exec($ch); $code = curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
    return [$code, json_decode((string)$out, true), (string)$out];
}
function photo(string $file): string { return 'data:image/jpeg;base64,' . base64_encode((string)file_get_contents($file)); }
/** Same picture, resized and re-compressed (different bytes, same image). */
function recompress(string $dataUri): string {
    $im = imagecreatefromstring(base64_decode(substr($dataUri, strpos($dataUri, ',') + 1)));
    $sm = imagescale($im, (int)(imagesx($im) * 0.9));
    ob_start(); imagejpeg($sm, null, 70); $b = ob_get_clean();
    return 'data:image/jpeg;base64,' . base64_encode($b);
}

// ── Pre-flight ───────────────────────────────────────────────
[$c, $j] = http('GET', FACE_SERVICE_URL . '/health');
if ($c !== 200 || empty($j['arcface_ready'])) { echo "SKIP: face service (ArcFace) not running at " . FACE_SERVICE_URL . "\n"; exit(0); }

// Group real photos by FACE (account labels on old photos can't be trusted).
$items = [];
foreach (glob("$root/uploads/faces/check*_*.jpg") as $f) {
    $p = photo($f);
    $r = FaceMatcher::embedPhotos([$p])[0] ?? null;
    if ($r && $r['embedding']) $items[] = ['photo' => $p, 'e' => $r['embedding']];
}
$groups = [];
foreach ($items as $it) {
    foreach ($groups as &$g) if (FaceMatcher::cosine($g[0]['e'], $it['e']) >= 0.5) { $g[] = $it; continue 2; }
    unset($g);
    $groups[] = [$it];
}
unset($g);
usort($groups, fn($a, $b) => count($b) <=> count($a));
$groups = array_values(array_filter($groups, fn($g) => count($g) >= 4));
if (count($groups) < 2) { echo "SKIP: need photos of two different people (4+ each) in uploads/faces\n"; exit(0); }
[$PA, $PB] = [array_column($groups[0], 'photo'), array_column($groups[1], 'photo')];

// ── Fixtures ─────────────────────────────────────────────────
$ORG = (int)Database::insert('organizations', ['uuid' => Database::uuid(), 'name' => "$TAG test org", 'slug' => strtolower($TAG),
    'email' => strtolower($TAG) . '@example.invalid', 'timezone' => 'Africa/Accra', 'settings' => json_encode(['closing_time' => '23:59'])]);
$created = ['users' => [], 'employees' => []];
register_shutdown_function(function () use (&$created, $ORG) {
    foreach ($created['employees'] as $e) {
        Database::query('DELETE FROM face_verifications WHERE employee_id = ?', [$e]);
        Database::query('DELETE FROM presence_checks WHERE employee_id = ?', [$e]);
        Database::query("DELETE FROM audit_logs WHERE model = 'employee' AND model_id = ?", [$e]);
        Database::query('DELETE FROM attendance_logs WHERE employee_id = ?', [$e]);
        Database::query('DELETE FROM employees WHERE id = ?', [$e]);
        foreach (glob(dirname(__DIR__) . "/uploads/faces/{check,face}*_{$e}_*", GLOB_BRACE) as $f) @unlink($f);
    }
    foreach ($created['users'] as $u) {
        Database::query('DELETE FROM notifications WHERE user_id = ?', [$u]);
        Database::query('DELETE FROM users WHERE id = ?', [$u]);
    }
    Database::query('DELETE FROM audit_logs WHERE organization_id = ?', [$ORG]);
    Database::query('DELETE FROM organizations WHERE id = ?', [$ORG]);
});
$mk = function (string $suffix, string $role = 'employee') use (&$created, $ORG, $TAG): array {
    $uid = (int)Database::insert('users', ['uuid' => Database::uuid(), 'organization_id' => $ORG,
        'email' => strtolower("$TAG-$suffix") . '@example.invalid', 'password' => password_hash(bin2hex(random_bytes(8)), PASSWORD_BCRYPT),
        'role' => $role, 'is_active' => 1, 'last_activity_at' => date('Y-m-d H:i:s')]);
    $created['users'][] = $uid;
    $eid = (int)Database::insert('employees', ['uuid' => Database::uuid(), 'user_id' => $uid, 'organization_id' => $ORG,
        'staff_id' => "$TAG-$suffix", 'first_name' => 'Zzface', 'last_name' => ucfirst($suffix), 'is_active' => 1, 'can_remote' => 1]);
    $created['employees'][] = $eid;
    $u = Database::fetchOne('SELECT id, uuid, organization_id, role, email FROM users WHERE id = ?', [$uid]);
    return ['id' => $eid, 'user' => $u, 'name' => 'Zzface ' . ucfirst($suffix)];
};
$A = $mk('ama'); $B = $mk('kofi'); $SUP = $mk('sup', 'supervisor'); $HR = $mk('hr', 'hr_manager'); $OLD = $mk('old');

$gf  = Database::fetchOne("SELECT latitude, longitude FROM geofence_locations WHERE organization_id = ? AND is_active = 1 AND type = 'radius' AND latitude IS NOT NULL LIMIT 1", [$ORG]);
$loc = ['latitude' => (float)($gf['latitude'] ?? 5.6), 'longitude' => (float)($gf['longitude'] ?? -0.19)];
$hdr = fn(array $who, string $client = 'phone-aaaa-1111') => [
    'Authorization: Bearer ' . JWT::generateAccessToken($who['user']), 'Content-Type: application/json', "X-Client-Id: $client"];
$post = fn(string $path, array $who, array $body, string $client = 'phone-aaaa-1111') =>
    http('POST', "$BASE/api/index.php?_path=$path", json_encode($body + $loc), $hdr($who, $client));
$hasFraudNote = fn(string $who) => (int)Database::fetchOne(
    "SELECT COUNT(*) c FROM notifications WHERE type = 'face_fraud_suspected' AND message LIKE ?", ["%$who%"])['c'] > 0;

echo "\n[1] Registration (server builds the template from photos)\n";
[$c, $j, $raw] = $post("/employees/{$A['id']}/face", $HR, ['face_data' => $PA[0], 'face_frames' => [$PA[1]]]);
check('HR registers Ama from 2 photos', $c === 200, "$c " . substr($raw, 0, 200));
$e = Database::fetchOne('SELECT face_registered, face_model, face_embedding FROM employees WHERE id = ?', [$A['id']]);
check('…template is a 512-D ArcFace embedding', $e['face_registered'] == 1 && $e['face_model'] === FaceMatcher::MODEL
    && FaceMatcher::isEmbedding(json_decode((string)$e['face_embedding'], true)));
[$c, $j, $raw] = $post("/employees/{$B['id']}/face", $HR, ['face_data' => $PB[0], 'face_frames' => [$PB[1]]]);
check('HR registers Kofi', $c === 200, "$c " . substr($raw, 0, 200));
[$c, $j] = $post("/employees/{$SUP['id']}/face", $HR, ['face_data' => $PA[2]]);
check('Ama\'s face on a second account → refused (FACE_ALREADY_REGISTERED)', $c === 409 && ($j['code'] ?? '') === 'FACE_ALREADY_REGISTERED', "$c " . json_encode($j));
[$c, $j] = $post("/employees/{$SUP['id']}/face", $HR, ['face_data' => $PB[2], 'face_frames' => [$PA[3]]]);
check('photos of two different people → refused', $c === 422 || $c === 409, "$c " . json_encode($j));
[$c] = $post("/employees/{$SUP['id']}/face", $A, ['face_data' => $PA[2]]);
check('an employee cannot register faces', $c === 403, "got $c");

echo "\n[2] Genuine clock-in works\n";
[$c, $j, $raw] = $post('/attendance/check-in', $A, ['face_photo' => $PA[2], 'face_frames' => [$PA[3]]]);
check('Ama, a new photo of her face → clocked in', $c === 200, "$c " . substr($raw, 0, 200));
$fv = Database::fetchOne("SELECT * FROM face_verifications WHERE employee_id = ? AND kind = 'check_in'", [$A['id']]);
check('scan remembered with score and phone id', $fv && (float)$fv['similarity'] >= FACE_CONFIDENCE_THRESHOLD && $fv['client_id'] === 'phone-aaaa-1111',
    json_encode($fv ? array_intersect_key($fv, array_flip(['similarity', 'client_id'])) : null));

echo "\n[3] Replays are refused\n";
[$c, $j] = $post('/attendance/check-out', $A, ['face_photo' => $PA[2]]);
check('same clock-in photo sent again → refused (FACE_REUSED)', $c === 422 && ($j['code'] ?? '') === 'FACE_REUSED', "$c " . json_encode($j));
check('HR told about the attempt', $hasFraudNote($A['name']));
[$c, $j] = $post('/attendance/check-out', $A, ['face_photo' => $PA[0]]);
check('registration photo sent as a scan → refused (FACE_REUSED)', $c === 422 && ($j['code'] ?? '') === 'FACE_REUSED', "$c " . json_encode($j));
[$c, $j] = $post('/attendance/check-out', $A, ['face_photo' => recompress($PA[2])]);
check('earlier photo resized + re-compressed → refused (FACE_REUSED)', $c === 422 && ($j['code'] ?? '') === 'FACE_REUSED', "$c " . json_encode($j));
[$c, $j] = $post('/attendance/check-out', $A, ['face_descriptor' => array_fill(0, 128, 0.01)]);
check('numbers without a photo → refused', $c === 422, "$c " . json_encode($j));

echo "\n[4] Clocking in for someone else\n";
[$c, $j] = $post('/attendance/check-in', $B, ['face_photo' => $PA[4] ?? $PA[3]]);
check('Ama\'s face on Kofi\'s account → refused (FACE_OTHER_PERSON)', $c === 403 && ($j['code'] ?? '') === 'FACE_OTHER_PERSON', "$c " . json_encode($j));
check('HR told it was Ama', $hasFraudNote($B['name']));
[$c, $j] = $post('/attendance/check-in', $B, ['face_photo' => $PB[2], 'face_frames' => [$PA[5] ?? $PA[3]]]);
check('Kofi\'s photo + an extra frame of Ama → refused', $c >= 400 && $c < 500, "$c " . json_encode($j));
[$c, $j] = $post('/attendance/check-in', $SUP, ['employee_id' => $B['id'], 'face_photo' => $PB[3]]);
check('supervisor face clock-in for another employee → 403', $c === 403, "$c " . json_encode($j));
[$c] = http('GET', "$BASE/api/index.php?_path=/employees/{$A['id']}/face-descriptor", null, $hdr($HR));
check('HR cannot read an employee\'s face data', $c === 403, "got $c");
[$c, $j] = http('GET', "$BASE/api/index.php?_path=/employees/{$A['id']}/face-descriptor", null, $hdr($A));
check('employee sees "registered" but never the template', $c === 200 && !empty($j['data']['registered']) && !isset($j['data']['descriptor']), "$c " . json_encode($j));

echo "\n[5] Old registrations must be redone\n";
Database::update('employees', ['face_registered' => 1, 'face_descriptor' => json_encode(array_fill(0, 128, 0.05))], 'id = ?', [$OLD['id']]);
[$c, $j] = $post('/attendance/check-in', $OLD, ['face_photo' => $PB[3]]);
check('employee with only an old-model template → asked to re-register (FACE_REENROL)', $c === 409 && ($j['code'] ?? '') === 'FACE_REENROL', "$c " . json_encode($j));

echo "\n[6] One phone, several people\n";
[$c, $j, $raw] = $post('/attendance/check-in', $B, ['face_photo' => $PB[3]], 'phone-aaaa-1111');
check('Kofi clocks in genuinely on Ama\'s phone → allowed', $c === 200, "$c " . substr($raw, 0, 200));
$l = Database::fetchOne('SELECT device_flag_reason, check_in_client_id FROM attendance_logs WHERE employee_id = ? ORDER BY id DESC LIMIT 1', [$B['id']]);
check('…but the record is flagged "Same phone also clocked in Zzface Ama"',
    $l && str_contains((string)$l['device_flag_reason'], 'Same phone') && $l['check_in_client_id'] === 'phone-aaaa-1111', json_encode($l));
check('…and HR is told', (int)Database::fetchOne("SELECT COUNT(*) c FROM notifications WHERE type = 'face_shared_device' AND message LIKE '%Zzface Kofi%'")['c'] > 0);

echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
