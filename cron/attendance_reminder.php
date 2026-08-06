<?php
// ============================================================
// SmartAttend — Attendance Reminder Cron Script
// ============================================================
//
// Run via Windows Task Scheduler (recommended):
//
//   Clock-in reminder  (10:00 AM daily):
//     "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\attendance_reminder.php" checkin
//
//   Clock-out reminder (5:30 PM daily):
//     "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\attendance_reminder.php" checkout
//
// OR trigger via HTTP (requires CRON_SECRET from config/app.php):
//   GET http://localhost/Attendance/cron/attendance_reminder.php?type=checkin&key=YOUR_SECRET
//   GET http://localhost/Attendance/cron/attendance_reminder.php?type=checkout&key=YOUR_SECRET
//
// ============================================================

declare(strict_types=1);

// Suppress any stray output so JSON remains clean
ob_start();

ini_set('display_errors', '0');
ini_set('log_errors',     '1');

// ── Bootstrap ───────────────────────────────────────────────────────────────
require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/Mailer.php';

$isCli = (PHP_SAPI === 'cli');

// ── Determine type + authenticate ────────────────────────────────────────────
if ($isCli) {
    $type = $argv[1] ?? '';
} else {
    // HTTP trigger — verify the secret key to prevent public abuse
    $providedKey = $_GET['key'] ?? '';
    if (!hash_equals(CRON_SECRET, $providedKey)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
    $type = $_GET['type'] ?? '';
}

if (!in_array($type, ['checkin', 'checkout'], true)) {
    $msg = "Invalid type. Use: checkin  or  checkout\n";
    if ($isCli) { fwrite(STDERR, $msg); exit(1); }
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => trim($msg)]);
    exit;
}

// ── Run ──────────────────────────────────────────────────────────────────────
$today  = date('Y-m-d');
$sent   = 0;
$failed = 0;
$total  = 0;

// ── Skip weekends (Sat=6, Sun=7 in ISO-8601) ───────────────────────────────
$dow = (int)date('N', strtotime($today));  // 1=Mon … 7=Sun
if ($dow >= 6) {
    $msg = "Skipped: $today is a weekend (day $dow) — no reminders sent";
    if ($isCli) {
        echo $msg . "\n";
        exit(0);
    }
    ob_end_clean();
    header('Content-Type: application/json');
    echo json_encode(['success' => true, 'message' => $msg, 'sent' => 0]);
    exit;
}

if ($type === 'checkin') {
    // All active employees who have NOT clocked in today,
    // are NOT on approved leave, and whose org does NOT have a holiday today.
    $employees = Database::fetchAll(
        "SELECT e.id, e.first_name, e.last_name,
                u.email,
                o.name AS org_name
         FROM   employees    e
         JOIN   users        u ON u.id              = e.user_id          AND u.is_active = 1
         JOIN   organizations o ON o.id             = e.organization_id  AND o.is_active = 1
         WHERE  e.is_active = 1
           -- No attendance record at all today
           AND NOT EXISTS (
               SELECT 1 FROM attendance_logs al
               WHERE  al.employee_id = e.id
                 AND  al.date        = ?
           )
           -- Not on approved leave today
           AND NOT EXISTS (
               SELECT 1 FROM leave_requests lr
               WHERE  lr.employee_id = e.id
                 AND  lr.status      = 'approved'
                 AND  ? BETWEEN lr.start_date AND lr.end_date
           )
           -- Org does not have a holiday today (fixed or recurring)
           AND NOT EXISTS (
               SELECT 1 FROM holidays h
               WHERE  h.organization_id = e.organization_id
                 AND  (
                        (h.is_recurring = 0 AND h.date = ?)
                     OR (h.is_recurring = 1 AND DATE_FORMAT(h.date, '%m-%d') = DATE_FORMAT(?, '%m-%d'))
                 )
           )",
        [$today, $today, $today, $today]
    );

    $total = count($employees);
    foreach ($employees as $emp) {
        $name = trim(($emp['first_name'] ?? '') . ' ' . ($emp['last_name'] ?? '')) ?: 'Staff';
        $ok   = Mailer::sendClockInReminder($emp['email'], $name, $emp['org_name']);
        if ($ok) {
            $sent++;
            error_log("[SmartAttend Cron] Clock-in reminder sent  → {$emp['email']}");
        } else {
            $failed++;
            error_log("[SmartAttend Cron] Clock-in reminder FAILED → {$emp['email']}");
        }
        usleep(200000); // 200 ms between sends — stays within Gmail burst limits
    }

} else {
    // All active employees who have clocked IN today but NOT clocked out yet,
    // and whose org does NOT have a holiday today.
    $employees = Database::fetchAll(
        "SELECT e.id, e.first_name, e.last_name,
                u.email,
                o.name    AS org_name,
                al.check_in
         FROM   employees     e
         JOIN   users         u  ON u.id              = e.user_id         AND u.is_active = 1
         JOIN   organizations o  ON o.id              = e.organization_id AND o.is_active = 1
         JOIN   attendance_logs al ON al.employee_id  = e.id
                                  AND al.date          = ?
         WHERE  e.is_active  = 1
           AND  al.check_in  IS NOT NULL
           AND  al.check_out IS NULL
           AND  al.status    != 'on_leave'
           -- Org does not have a holiday today
           AND NOT EXISTS (
               SELECT 1 FROM holidays h
               WHERE  h.organization_id = e.organization_id
                 AND  (
                        (h.is_recurring = 0 AND h.date = ?)
                     OR (h.is_recurring = 1 AND DATE_FORMAT(h.date, '%m-%d') = DATE_FORMAT(?, '%m-%d'))
                 )
           )",
        [$today, $today, $today]
    );

    $total = count($employees);
    foreach ($employees as $emp) {
        $name       = trim(($emp['first_name'] ?? '') . ' ' . ($emp['last_name'] ?? '')) ?: 'Staff';
        $checkInFmt = $emp['check_in'] ? date('g:i A', strtotime($emp['check_in'])) : '—';
        $ok         = Mailer::sendClockOutReminder($emp['email'], $name, $emp['org_name'], $checkInFmt);
        if ($ok) {
            $sent++;
            error_log("[SmartAttend Cron] Clock-out reminder sent  → {$emp['email']} (in: {$checkInFmt})");
        } else {
            $failed++;
            error_log("[SmartAttend Cron] Clock-out reminder FAILED → {$emp['email']}");
        }
        usleep(200000); // 200 ms between sends — stays within Gmail burst limits
    }
}

// ── Report ───────────────────────────────────────────────────────────────────
$result = [
    'success' => true,
    'type'    => $type,
    'date'    => $today,
    'total'   => $total,
    'sent'    => $sent,
    'failed'  => $failed,
];

ob_end_clean();

if ($isCli) {
    // Pretty-print to terminal
    echo str_repeat('─', 44) . "\n";
    echo "  SmartAttend Attendance Reminder\n";
    echo str_repeat('─', 44) . "\n";
    echo "  Type   : {$type}\n";
    echo "  Date   : {$today}\n";
    echo "  Total  : {$total} employee(s) matched\n";
    echo "  Sent   : {$sent}\n";
    echo "  Failed : {$failed}\n";
    echo str_repeat('─', 44) . "\n";
    exit($failed > 0 ? 1 : 0);
} else {
    header('Content-Type: application/json');
    echo json_encode($result);
}
