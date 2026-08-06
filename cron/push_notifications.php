<?php
// ============================================================
// SmartAttend — Push Notification Sender (Expo)
// ============================================================
//
// Delivers any notifications that haven't been pushed to devices yet, via the
// Expo Push API. Decoupled from notification creation: every row written to the
// `notifications` table is picked up here and pushed to that user's registered
// device(s). Runs frequently (every minute).
//
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\push_notifications.php"
//   GET http://localhost/Attendance/cron/push_notifications.php?key=YOUR_SECRET
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors', '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';

$isCli = (PHP_SAPI === 'cli');
if (!$isCli) {
    if (!hash_equals(CRON_SECRET, $_GET['key'] ?? '')) {
        http_response_code(403); echo json_encode(['success' => false, 'error' => 'Forbidden']); exit;
    }
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

// 1) Pending notifications (recent only — don't spam old backlog on first run).
$rows = Database::fetchAll(
    "SELECT id, user_id, title, message, type, data
     FROM notifications
     WHERE pushed = 0 AND created_at >= (NOW() - INTERVAL 1 DAY)
     ORDER BY id ASC
     LIMIT 200"
);

if (empty($rows)) {
    ob_end_clean();
    if ($isCli) { exit(0); }
    header('Content-Type: application/json'); echo json_encode(['success' => true, 'sent' => 0]); exit;
}

// 2) Tokens for the involved users (one query).
$userIds = array_values(array_unique(array_map(fn($r) => (int)$r['user_id'], $rows)));
$ph = implode(',', array_fill(0, count($userIds), '?'));
$tokRows = Database::fetchAll("SELECT user_id, token FROM push_tokens WHERE user_id IN ($ph)", $userIds);
$tokensByUser = [];
foreach ($tokRows as $t) { $tokensByUser[(int)$t['user_id']][] = $t['token']; }

// 3) Build Expo messages + remember which token each maps to (for cleanup).
$messages = [];
$msgTokens = [];
foreach ($rows as $r) {
    $tokens = $tokensByUser[(int)$r['user_id']] ?? [];
    foreach ($tokens as $tok) {
        $messages[] = [
            'to'       => $tok,
            'title'    => $r['title'] ?: 'SmartAttend',
            'body'     => mb_substr((string)$r['message'], 0, 180),
            'sound'    => 'default',
            'priority' => 'high',
            'channelId'=> 'default',
            'data'     => ['notification_id' => (int)$r['id'], 'type' => $r['type']],
        ];
        $msgTokens[] = $tok;
    }
}

$sentCount  = 0;
$deadTokens = [];

// 4) Send in batches of 100 (Expo limit).
for ($i = 0; $i < count($messages); $i += 100) {
    $batch = array_slice($messages, $i, 100);
    $ch = curl_init(EXPO_PUSH_URL);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST           => true,
        CURLOPT_HTTPHEADER     => ['Content-Type: application/json', 'Accept: application/json'],
        CURLOPT_POSTFIELDS     => json_encode($batch),
        CURLOPT_TIMEOUT        => 30,
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($code !== 200 || !$resp) {
        error_log("[push] Expo send failed (HTTP $code) for batch at $i");
        continue;
    }
    $sentCount += count($batch);
    $tickets = json_decode($resp, true)['data'] ?? [];
    foreach ($tickets as $idx => $ticket) {
        if (($ticket['status'] ?? '') === 'error'
            && ($ticket['details']['error'] ?? '') === 'DeviceNotRegistered') {
            $deadTokens[] = $msgTokens[$i + $idx] ?? null;
        }
    }
}

// 5) Mark all selected notifications as pushed (even ones with no device — so
//    users without the app don't keep the queue from draining).
$ids = array_map(fn($r) => (int)$r['id'], $rows);
$idPh = implode(',', array_fill(0, count($ids), '?'));
Database::query("UPDATE notifications SET pushed = 1 WHERE id IN ($idPh)", $ids);

// 6) Remove tokens Expo reported as no longer valid.
$deadTokens = array_values(array_filter(array_unique($deadTokens)));
foreach ($deadTokens as $dt) {
    Database::query('DELETE FROM push_tokens WHERE token = ?', [$dt]);
}

error_log(sprintf('[push] processed %d notification(s), %d message(s), %d dead token(s)',
    count($rows), $sentCount, count($deadTokens)));

ob_end_clean();
if ($isCli) {
    echo "Push: processed " . count($rows) . " notification(s), sent $sentCount message(s)\n";
    exit(0);
}
header('Content-Type: application/json');
echo json_encode(['success' => true, 'processed' => count($rows), 'sent' => $sentCount]);
