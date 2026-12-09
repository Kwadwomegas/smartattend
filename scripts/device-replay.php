<?php
// ============================================================
// SmartAttend — Replay terminal events through the ingest pipeline
// ============================================================
//
//   php scripts/device-replay.php --device=<id> [--dry-run] <file.json> [...]
//
// Accepts any of:
//   • one pushed event          {"eventType":"AccessControllerEvent", ...}
//   • a list of pushed events   [ {...}, {...} ]
//   • an ISAPI AcsEvent search response (pull / backfill), e.g. the
//     probe output tools/device-capture/probe/<ts>/acsevent_search_*.json
//       {"AcsEvent":{"InfoList":[{"major":5,"minor":75,"time":"...","serialNo":..}]}}
//
// Safe to re-run: events are idempotent on (device, serialNo), so a
// replay only applies scans the server has not seen yet.
// ============================================================

declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/Response.php';
require_once __DIR__ . '/../api/helpers/WebhookDispatcher.php';
require_once __DIR__ . '/../api/helpers/BreakService.php';
require_once __DIR__ . '/../api/helpers/DeviceEventService.php';
require_once __DIR__ . '/../api/middleware/AuthMiddleware.php';
require_once __DIR__ . '/../api/controllers/EarlyCheckoutController.php';
require_once __DIR__ . '/../api/controllers/PresenceController.php';

$opts  = getopt('', ['device:', 'dry-run'], $rest);
$files = array_slice($argv, $rest);
$devId = (int)($opts['device'] ?? 0);
$dry   = isset($opts['dry-run']);
if (!$devId || !$files) {
    fwrite(STDERR, "Usage: php scripts/device-replay.php --device=<id> [--dry-run] <file.json> [...]\n");
    exit(2);
}
$device = Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ?', [$devId]);
if (!$device) { fwrite(STDERR, "No terminal with id $devId\n"); exit(2); }

/** Expand one decoded file into a list of push-shaped events. */
function expandEvents(array $j): array {
    if (isset($j['AcsEvent']['InfoList']) && is_array($j['AcsEvent']['InfoList'])) {
        return array_map(fn($i) => [
            'eventType'             => 'AccessControllerEvent',
            'dateTime'              => $i['time'] ?? null,
            'AccessControllerEvent' => $i,
        ], $j['AcsEvent']['InfoList']);
    }
    return array_is_list($j) ? $j : [$j];
}

$tally = [];
foreach ($files as $file) {
    $j = json_decode((string)@file_get_contents($file), true);
    if (!is_array($j)) { fwrite(STDERR, "Skipping $file: not JSON\n"); continue; }
    $events = expandEvents($j);
    // Apply in scan order so first-in / last-out logic sees them chronologically.
    usort($events, fn($a, $b) => strcmp((string)($a['dateTime'] ?? ''), (string)($b['dateTime'] ?? '')));

    foreach ($events as $raw) {
        $n = DeviceEventService::normalize($raw);
        $tag = sprintf('%-25s serial=%-8s emp=%-12s minor=%-3s', $n['date_time'] ?? '?', $n['serial_no'] ?? '-', $n['employee_no'] ?? '-', $n['minor'] ?? '-');
        if (!DeviceEventService::isAccessEvent($n)) { echo "$tag  skip (not an access event)\n"; continue; }
        if ($dry) { echo "$tag  (dry run)\n"; continue; }
        $out = DeviceEventService::ingest($device, $raw);
        $device = Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ?', [$devId]);
        $tally[$out['result']] = ($tally[$out['result']] ?? 0) + 1;
        echo "$tag  {$out['result']}" . (!empty($out['detail']) ? " — {$out['detail']}" : '') . "\n";
    }
}
if ($tally) { echo "\nSummary: " . json_encode($tally) . "\n"; }
