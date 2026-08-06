<?php
// ============================================================
// SmartAttend — Audit Log Retention Cleanup
// ============================================================
//
// Removes audit log entries older than 365 days to manage table
// size. Adjust $retentionDays to match your compliance needs.
//
// Schedule monthly:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\cleanup_audit_logs.php"
//
// OR via HTTP:
//   GET /cron/cleanup_audit_logs.php?key=YOUR_CRON_SECRET
//
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors',     '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';

$isCli = (PHP_SAPI === 'cli');

// ── Authenticate HTTP triggers ───────────────────────────────
if (!$isCli) {
    $key = $_GET['key'] ?? '';
    if (!hash_equals(CRON_SECRET, $key)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
}

// ── Retention period ─────────────────────────────────────────
$retentionDays = 365;
$cutoff = date('Y-m-d H:i:s', time() - ($retentionDays * 86400));

$count = Database::fetchOne(
    'SELECT COUNT(*) AS cnt FROM audit_logs WHERE created_at < ?',
    [$cutoff]
);

Database::fetchAll('DELETE FROM audit_logs WHERE created_at < ?', [$cutoff]);

$removed = (int)($count['cnt'] ?? 0);
error_log("[cleanup_audit_logs] Removed $removed audit entries older than $retentionDays days");

// ── Report ───────────────────────────────────────────────────
ob_end_clean();

if ($isCli) {
    echo "Audit cleanup: removed $removed entries older than $retentionDays days\n";
    exit(0);
} else {
    header('Content-Type: application/json');
    echo json_encode(['success' => true, 'removed' => $removed, 'retention_days' => $retentionDays]);
}
