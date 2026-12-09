<?php
// ============================================================
// SmartAttend — Attendance terminal health check
// ============================================================
//
// Notifies HR (once per outage) when an active terminal has not
// contacted the server for a long time during working hours.
// A terminal only "talks" when it pushes a scan (or a heartbeat, if
// the firmware sends them — to be confirmed in Phase 0), so quiet
// periods are normal: the threshold is deliberately long and the
// check only runs Mon–Fri between 07:00 and the org closing time.
//
// Run every 15 minutes (see setup_tasks.ps1):
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\device_health.php"
// OR via HTTP:
//   GET /cron/device_health.php?key=YOUR_CRON_SECRET
//
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors',     '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/DeviceEventService.php';

const ALERT_AFTER_MINUTES = 120;

$isCli = (PHP_SAPI === 'cli');
if (!$isCli) {
    $key = $_GET['key'] ?? '';
    if (!hash_equals(CRON_SECRET, $key)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
}

$devices = Database::fetchAll(
    "SELECT d.id, d.organization_id, d.name, d.last_seen_at, o.settings
     FROM attendance_devices d JOIN organizations o ON o.id = d.organization_id
     WHERE d.is_active = 1 AND d.last_seen_at IS NOT NULL AND d.offline_notified_at IS NULL",
    []
);

$alerted = 0;
foreach ($devices as $d) {
    $tz  = DeviceEventService::orgTz((int)$d['organization_id']);
    $now = new DateTimeImmutable('now', $tz);
    if ((int)$now->format('N') >= 6) continue;                         // weekend

    $settings = json_decode($d['settings'] ?? '{}', true) ?: [];
    $closing  = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)($settings['closing_time'] ?? '')) ? $settings['closing_time'] : '17:00';
    $hm = $now->format('H:i');
    if ($hm < '07:00' || $hm > $closing) continue;                     // outside working hours

    // last_seen_at is written in server time (date()), so compare in server time.
    $silentMin = (int)floor((time() - strtotime($d['last_seen_at'])) / 60);
    if ($silentMin < ALERT_AFTER_MINUTES) continue;

    $hours = round($silentMin / 60, 1);
    DeviceEventService::notifyHR((int)$d['organization_id'], 'device_offline', 'Attendance terminal offline?',
        "{$d['name']} has not contacted SmartAttend for {$hours} h. Check its power and Wi-Fi. "
        . 'Scans made while it is offline are stored on the terminal and sent when it reconnects.');
    Database::update('attendance_devices', ['offline_notified_at' => date('Y-m-d H:i:s')], 'id = ?', [$d['id']]);
    $alerted++;
}

$out = ['success' => true, 'checked' => count($devices), 'alerted' => $alerted];
error_log('[device_health] ' . json_encode($out));
ob_end_clean();
if ($isCli) { echo json_encode($out) . PHP_EOL; } else { header('Content-Type: application/json'); echo json_encode($out); }
