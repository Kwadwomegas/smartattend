<?php
// ============================================================
// Phase 0 — Hikvision push capture (DEV TOOL, do not deploy)
// ------------------------------------------------------------
// Point the terminal's "HTTP Listening" host at:
//   http://<this-PC-LAN-IP>/Attendance/tools/device-capture/capture.php
// Every request is saved verbatim to ./captures/<timestamp>_<n>/ :
//   request.txt   method, URI, remote IP, headers
//   body.bin      exact raw body (multipart or JSON) — replayable fixture
//   part_N_*.*    decoded multipart parts (event JSON, snapshot JPEG)
//   summary.json  key event fields, for quick review
// PHP form parsing is disabled in this folder (.htaccess) so the raw body is intact.
// See docs/plans/2026-12-09-face-terminal-integration.md (Phase 0).
// ============================================================

// LAN only: refuse anything that isn't a private / loopback address.
$ip = $_SERVER['REMOTE_ADDR'] ?? '';
$private = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false;
if (!$private) { http_response_code(403); exit('LAN only'); }

$maxBytes = 15 * 1024 * 1024;
$raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
if (strlen($raw) > $maxBytes) { http_response_code(413); exit('Too large'); }

$base = __DIR__ . '/captures';
if (!is_dir($base)) mkdir($base, 0775, true);
$stamp = (new DateTime('now'))->format('Ymd_His_v');
$dir = "$base/{$stamp}_" . substr(bin2hex(random_bytes(3)), 0, 6);
mkdir($dir, 0775, true);

$headers = function_exists('getallheaders') ? getallheaders() : [];
$req  = ($_SERVER['REQUEST_METHOD'] ?? '?') . ' ' . ($_SERVER['REQUEST_URI'] ?? '') . "\n";
$req .= 'Remote: ' . $ip . ':' . ($_SERVER['REMOTE_PORT'] ?? '') . "\n";
$req .= 'Received: ' . date('c') . "\n\n";
foreach ($headers as $k => $v) $req .= "$k: $v\n";
file_put_contents("$dir/request.txt", $req);
file_put_contents("$dir/body.bin", $raw);

// ── Decode body for the summary ──
$ctype  = $_SERVER['CONTENT_TYPE'] ?? ($headers['Content-Type'] ?? '');
$events = [];
$parts  = [];

$collect = function (string $text) use (&$events) {
    $t = trim($text);
    if ($t === '') return;
    $j = json_decode($t, true);
    if (is_array($j)) { $events[] = ['format' => 'json', 'data' => $j]; return; }
    if ($t[0] === '<') {
        libxml_use_internal_errors(true);
        $x = simplexml_load_string($t);
        if ($x !== false) { $events[] = ['format' => 'xml', 'data' => json_decode(json_encode($x), true)]; return; }
    }
    $events[] = ['format' => 'text', 'data' => substr($t, 0, 2000)];
};

if (preg_match('/boundary="?([^";]+)"?/i', $ctype, $m)) {
    $chunks = explode('--' . $m[1], $raw);
    $n = 0;
    foreach ($chunks as $chunk) {
        $chunk = ltrim($chunk, "\r\n");
        if ($chunk === '' || strpos($chunk, '--') === 0) continue;
        $split = strpos($chunk, "\r\n\r\n");
        if ($split === false) continue;
        $ph   = substr($chunk, 0, $split);
        $body = substr($chunk, $split + 4);
        if (substr($body, -2) === "\r\n") $body = substr($body, 0, -2);
        $n++;
        preg_match('/name="([^"]*)"/i', $ph, $nm);
        preg_match('/filename="([^"]*)"/i', $ph, $fn);
        preg_match('/Content-Type:\s*([^\r\n;]+)/i', $ph, $ct);
        $pType = strtolower(trim($ct[1] ?? ''));
        $ext = str_contains($pType, 'jpeg') || str_contains($pType, 'jpg') ? 'jpg'
             : (str_contains($pType, 'json') ? 'json' : (str_contains($pType, 'xml') ? 'xml' : 'txt'));
        $safe = preg_replace('/[^A-Za-z0-9_.-]/', '_', $nm[1] ?? 'part');
        file_put_contents("$dir/part_{$n}_{$safe}.{$ext}", $body);
        $parts[] = ['name' => $nm[1] ?? null, 'filename' => $fn[1] ?? null,
                    'content_type' => $pType ?: null, 'bytes' => strlen($body)];
        if ($ext !== 'jpg') $collect($body);
    }
} else {
    $collect($raw);
}

// Pull out the fields the integration depends on, wherever they sit.
$pick = function (array $a) {
    $ace = $a['AccessControllerEvent'] ?? [];
    return array_filter([
        'eventType'         => $a['eventType'] ?? null,
        'dateTime'          => $a['dateTime'] ?? null,
        'ipAddress'         => $a['ipAddress'] ?? null,
        'macAddress'        => $a['macAddress'] ?? null,
        'deviceID'          => $a['deviceID'] ?? ($a['deviceId'] ?? null),
        'major'             => $ace['majorEventType'] ?? ($ace['major'] ?? null),
        'minor'             => $ace['subEventType'] ?? ($ace['minor'] ?? null),
        'serialNo'          => $ace['serialNo'] ?? null,
        'employeeNoString'  => $ace['employeeNoString'] ?? ($ace['employeeNo'] ?? null),
        'name'              => isset($ace['name']) ? '[present]' : null,
        'currentVerifyMode' => $ace['currentVerifyMode'] ?? null,
        'attendanceStatus'  => $ace['attendanceStatus'] ?? null,
        'label'             => $ace['label'] ?? null,
        'picturesNumber'    => $ace['picturesNumber'] ?? null,
    ], fn($v) => $v !== null);
};

$summary = [
    'received'     => date('c'),
    'remote_ip'    => $ip,
    'method'       => $_SERVER['REQUEST_METHOD'] ?? null,
    'uri'          => $_SERVER['REQUEST_URI'] ?? null,
    'content_type' => $ctype,
    'bytes'        => strlen($raw),
    'parts'        => $parts,
    'events'       => array_map(fn($e) => ['format' => $e['format']] +
                        (is_array($e['data']) ? $pick($e['data']) : ['text' => $e['data']]), $events),
];
file_put_contents("$dir/summary.json", json_encode($summary, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

// Answer like a well-behaved alarm host so the device doesn't retry.
http_response_code(200);
header('Content-Type: text/plain');
echo 'OK';
