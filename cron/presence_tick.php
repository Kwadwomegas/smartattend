<?php
// ============================================================
// SmartAttend — Presence tick (runs every minute)
// ------------------------------------------------------------
//  1. Sends a phone notification to each employee whose presence
//     check has just opened (web push; staff turn alerts on in the app).
//  2. Marks checks nobody answered in time as "missed" and alerts
//     the supervisor/HR — on time, instead of waiting for the
//     employee to open the app again.
//  3. Every 15 minutes, also runs the attendance anomaly scan.
//
// Scheduled by cron/setup_tasks.ps1 ("SmartAttend - Presence Alerts").
// Replaces scripts/presence-run-due.ps1.
// CLI only:  "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\presence_tick.php"
// ============================================================

declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/Response.php';
require_once __DIR__ . '/../api/helpers/Mailer.php';
require_once __DIR__ . '/../api/helpers/WebPush.php';
require_once __DIR__ . '/../api/middleware/AuthMiddleware.php';
require_once __DIR__ . '/../api/controllers/PresenceController.php';

// One run at a time: if a slow push service makes a run overlap the next
// minute, the newer one just exits.
$lockFile = __DIR__ . '/../storage/cache/presence_tick.lock';
@mkdir(dirname($lockFile), 0775, true);
$lock = fopen($lockFile, 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) exit(0);

$withScan = ((int)date('i')) % 15 === 0;
$totals   = ['notified' => 0, 'expired' => 0, 'flagged' => 0];

foreach (Database::fetchAll('SELECT id FROM organizations') as $org) {
    try {
        $r = PresenceController::sweep((int)$org['id'], $withScan);
        foreach ($totals as $k => $_) $totals[$k] += $r[$k];
    } catch (\Throwable $e) {
        error_log("[presence_tick] org {$org['id']}: " . $e->getMessage());
    }
}

if (array_sum($totals) > 0) {
    echo date('c') . "  notified={$totals['notified']} expired={$totals['expired']} flagged={$totals['flagged']}\n";
}
flock($lock, LOCK_UN);
