<?php
// ============================================================
// SmartAttend — Refresh Token Cleanup
// ============================================================
//
// Removes expired and revoked refresh tokens to keep the table
// lean. Run daily via Task Scheduler or cron:
//
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\cleanup_tokens.php"
//
// OR via HTTP:
//   GET /cron/cleanup_tokens.php?key=YOUR_CRON_SECRET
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

// ── Delete expired or revoked tokens older than 7 days ───────
$cutoff = date('Y-m-d H:i:s', time() - (7 * 86400));

// Expired tokens
$expired = Database::fetchOne(
    'SELECT COUNT(*) AS cnt FROM refresh_tokens WHERE expires_at < NOW()',
    []
);
Database::fetchAll('DELETE FROM refresh_tokens WHERE expires_at < NOW()', []);

// Old revoked tokens (keep recent ones briefly for audit trail)
$revoked = Database::fetchOne(
    'SELECT COUNT(*) AS cnt FROM refresh_tokens WHERE revoked = 1 AND created_at < ?',
    [$cutoff]
);
Database::fetchAll('DELETE FROM refresh_tokens WHERE revoked = 1 AND created_at < ?', [$cutoff]);

$totalCleaned = (int)($expired['cnt'] ?? 0) + (int)($revoked['cnt'] ?? 0);

// ── Clean up expired rate limit entries ───────────────────────
Database::fetchAll('DELETE FROM rate_limits WHERE reset_at < NOW()', []);

error_log("[cleanup_tokens] Removed {$expired['cnt']} expired + {$revoked['cnt']} old revoked tokens + stale rate limits");

// ── Report ───────────────────────────────────────────────────
ob_end_clean();

$result = [
    'success' => true,
    'cleaned' => $totalCleaned,
    'expired' => (int)($expired['cnt'] ?? 0),
    'revoked' => (int)($revoked['cnt'] ?? 0),
];

if ($isCli) {
    echo "Cleanup: removed {$result['expired']} expired + {$result['revoked']} revoked tokens\n";
    exit(0);
} else {
    header('Content-Type: application/json');
    echo json_encode($result);
}
