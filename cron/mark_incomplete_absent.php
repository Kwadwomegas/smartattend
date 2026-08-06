<?php
// ============================================================
// SmartAttend — Mark Incomplete Attendance as Absent
// ============================================================
//
// Policy: if a staff member clocks IN on a day but never clocks
// OUT, that day is treated as ABSENT (incomplete attendance does
// not count as a present day, and must not carry into the next).
//
// This finalises every PAST-day record that has a check-in but no
// check-out: status -> 'absent', work_hours -> 0, with an audit
// note so HR can see what happened (and fix it via Attendance
// Corrections if the clock-out was genuinely missed). Today's
// record is never touched; already-closed records are never touched.
//
// Schedule once per night (e.g. 00:05, after midnight) so the
// previous day is finalised:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\mark_incomplete_absent.php"
// OR HTTP (needs CRON_SECRET):
//   GET http://localhost/Attendance/cron/mark_incomplete_absent.php?key=YOUR_SECRET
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
    $key = $_GET['key'] ?? '';
    if (!hash_equals(CRON_SECRET, $key)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
}

// Only records strictly BEFORE this date are finalised (default: server today).
if ($isCli) {
    $cutoff = isset($argv[1]) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $argv[1]) ? $argv[1] : date('Y-m-d');
} else {
    $raw    = $_GET['date'] ?? '';
    $cutoff = preg_match('/^\d{4}-\d{2}-\d{2}$/', $raw) ? $raw : date('Y-m-d');
}

// Past-day records that were clocked in but never clocked out.
$open = Database::fetchAll(
    "SELECT id, notes FROM attendance_logs
     WHERE check_in IS NOT NULL
       AND check_out IS NULL
       AND date < ?
       AND status NOT IN ('absent','on_leave','holiday','incomplete')",
    [$cutoff]
);

$marked = 0;
foreach ($open as $row) {
    $note = trim(($row['notes'] ? $row['notes'] . ' ' : '') .
        '[Auto] Clocked in but never clocked out — marked incomplete.');
    Database::update('attendance_logs', [
        'status'             => 'incomplete',
        'work_hours'         => 0,
        'overtime_hours'     => 0,
        'is_early_departure' => 0,
        'notes'              => $note,
    ], 'id = ?', [$row['id']]);
    $marked++;
}

error_log("[mark_incomplete_absent] Marked $marked record(s) as incomplete before $cutoff");

ob_end_clean();
$result = ['success' => true, 'cutoff' => $cutoff, 'marked_absent' => $marked];

if ($isCli) {
    echo str_repeat('-', 44) . "\n";
    echo "  SmartAttend — Incomplete Attendance Flagging\n";
    echo str_repeat('-', 44) . "\n";
    echo "  Before : $cutoff\n";
    echo "  Marked : $marked record(s) incomplete\n";
    echo str_repeat('-', 44) . "\n";
    exit(0);
} else {
    header('Content-Type: application/json');
    echo json_encode($result);
}
