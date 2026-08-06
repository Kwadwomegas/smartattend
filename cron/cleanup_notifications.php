<?php
// ============================================================
// SmartAttend — Notification Cleanup
// ============================================================
//
// Removes old read notifications (>90 days) and very old unread
// ones (>180 days) to prevent unbounded table growth.
//
// Schedule daily:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\cleanup_notifications.php"
//
// OR via HTTP:
//   GET /cron/cleanup_notifications.php?key=YOUR_CRON_SECRET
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

// ── Cleanup thresholds ───────────────────────────────────────
$readCutoff   = date('Y-m-d H:i:s', time() - (90 * 86400));   // 90 days
$unreadCutoff = date('Y-m-d H:i:s', time() - (180 * 86400));  // 180 days

// Count before delete
$readCount = Database::fetchOne(
    'SELECT COUNT(*) AS cnt FROM notifications WHERE is_read = 1 AND created_at < ?',
    [$readCutoff]
);
$unreadCount = Database::fetchOne(
    'SELECT COUNT(*) AS cnt FROM notifications WHERE is_read = 0 AND created_at < ?',
    [$unreadCutoff]
);

// Delete old read notifications
Database::fetchAll(
    'DELETE FROM notifications WHERE is_read = 1 AND created_at < ?',
    [$readCutoff]
);

// Delete very old unread notifications
Database::fetchAll(
    'DELETE FROM notifications WHERE is_read = 0 AND created_at < ?',
    [$unreadCutoff]
);

$totalCleaned = (int)($readCount['cnt'] ?? 0) + (int)($unreadCount['cnt'] ?? 0);

error_log("[cleanup_notifications] Removed {$readCount['cnt']} old read + {$unreadCount['cnt']} stale unread notifications");

// ── Report ───────────────────────────────────────────────────
ob_end_clean();

$result = [
    'success'      => true,
    'cleaned'      => $totalCleaned,
    'read_removed' => (int)($readCount['cnt'] ?? 0),
    'unread_removed' => (int)($unreadCount['cnt'] ?? 0),
];

if ($isCli) {
    echo "Cleanup: removed {$result['read_removed']} old read + {$result['unread_removed']} stale unread notifications\n";
    exit(0);
} else {
    header('Content-Type: application/json');
    echo json_encode($result);
}
