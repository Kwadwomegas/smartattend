<?php
// ============================================================
// SmartAttend — Delete old terminal scan photos
// ============================================================
//
// Scan photos are biometric data, so each terminal keeps them only for
// its snapshot_retention_days (default 30). This deletes older files and
// clears device_events.snapshot_path. Photos of a terminal whose photo
// setting was switched off are deleted on the same schedule.
//
// Run daily (see setup_tasks.ps1):
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\purge_device_snapshots.php"
// OR via HTTP:
//   GET /cron/purge_device_snapshots.php?key=YOUR_CRON_SECRET
//
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors',     '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/Response.php';
require_once __DIR__ . '/../api/controllers/DeviceController.php';

$isCli = (PHP_SAPI === 'cli');
if (!$isCli) {
    $key = $_GET['key'] ?? '';
    if (!hash_equals(CRON_SECRET, $key)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
}

$dir  = DeviceController::snapshotDir();
$root = realpath($dir);
$rows = Database::fetchAll(
    "SELECT ev.id, ev.snapshot_path
     FROM device_events ev JOIN attendance_devices d ON d.id = ev.device_id
     WHERE ev.snapshot_path IS NOT NULL
       AND ev.received_at < DATE_SUB(NOW(), INTERVAL d.snapshot_retention_days DAY)
     LIMIT 5000",
    []
);

$deleted = 0;
foreach ($rows as $r) {
    $abs = realpath($dir . $r['snapshot_path']);
    if ($abs && $root && strpos($abs, $root) === 0 && is_file($abs)) {
        @unlink($abs);
    }
    Database::update('device_events', ['snapshot_path' => null], 'id = ?', [$r['id']]);
    $deleted++;
}

$msg = "[purge_device_snapshots] removed $deleted photo(s)";
error_log($msg);
ob_end_clean();
if ($isCli) echo $msg . PHP_EOL;
else { header('Content-Type: application/json'); echo json_encode(['success' => true, 'deleted' => $deleted]); }
