<?php
// ============================================================
// SmartAttend — Scheduled Report Sender
// ============================================================
//
// Run every 5–15 minutes via Windows Task Scheduler or cron:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\send_scheduled_reports.php"
//
// Or via HTTP (requires CRON_SECRET):
//   GET http://localhost/Attendance/cron/send_scheduled_reports.php?key=YOUR_SECRET
//
// Logic:
//   - Loads all active scheduled_reports rows
//   - Checks if current time matches the configured send_time window (+/- 5 min)
//   - Checks frequency (daily/weekly/monthly) to ensure correct day
//   - Generates the report CSV as a string
//   - Sends it by email to each recipient
//   - Updates last_sent_at on success
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors', '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/Mailer.php';

$isCli = (PHP_SAPI === 'cli');

if (!$isCli) {
    $key = $_GET['key'] ?? '';
    if (!hash_equals(CRON_SECRET, $key)) {
        http_response_code(403);
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
}

$now       = new DateTime('now');
$dayOfWeek = (int)$now->format('N'); // 1=Mon…7=Sun
$dayOfMonth= (int)$now->format('j');
$timeHi    = $now->format('H:i');    // e.g. "08:05"

$reports = Database::fetchAll(
    'SELECT sr.*, o.name AS org_name FROM scheduled_reports sr
     JOIN organizations o ON o.id = sr.organization_id
     WHERE sr.is_active = 1',
    []
);

$sent = 0;
$skipped = 0;

foreach ($reports as $sr) {
    $sendTime = substr($sr['send_time'], 0, 5); // HH:MM

    // Check time window: send if within ±5 minutes of the configured time
    $configTs  = strtotime($now->format('Y-m-d') . ' ' . $sendTime);
    $nowTs     = $now->getTimestamp();
    if (abs($nowTs - $configTs) > 300) { $skipped++; continue; }

    // Frequency guard
    if ($sr['frequency'] === 'weekly' && (int)$sr['day_of_week'] !== $dayOfWeek) { $skipped++; continue; }
    if ($sr['frequency'] === 'monthly' && (int)$sr['day_of_month'] !== $dayOfMonth) { $skipped++; continue; }

    // Avoid double-sending: skip if last_sent_at is today and the window overlaps
    if ($sr['last_sent_at']) {
        $lastDate = substr($sr['last_sent_at'], 0, 10);
        if ($lastDate === $now->format('Y-m-d')) { $skipped++; continue; }
    }

    $recipients = json_decode($sr['recipients'] ?? '[]', true) ?: [];
    if (empty($recipients)) { $skipped++; continue; }

    $orgId      = (int)$sr['organization_id'];
    $reportType = $sr['report_type'];
    $from       = date('Y-m-d', strtotime('-30 days'));
    $to         = date('Y-m-d');

    $csvContent = self_buildCsv($orgId, $reportType, $from, $to);
    $subject    = "[SmartAttend] {$sr['name']} — " . $now->format('Y-m-d');
    $body       = "Attached is your scheduled attendance report: {$sr['name']}.\n\n"
                . "Report Type : {$reportType}\n"
                . "Period      : {$from} to {$to}\n"
                . "Organization: {$sr['org_name']}\n";

    foreach ($recipients as $email) {
        try {
            Mailer::sendWithAttachment($email, $subject, $body, $csvContent, "{$reportType}_{$to}.csv");
            $sent++;
        } catch (\Throwable $e) {
            error_log("[scheduled_reports] Failed to send to {$email}: " . $e->getMessage());
        }
    }

    Database::query(
        'UPDATE scheduled_reports SET last_sent_at = ? WHERE id = ?',
        [date('Y-m-d H:i:s'), $sr['id']]
    );
    error_log("[scheduled_reports] Sent '{$sr['name']}' (org {$orgId}) to " . implode(', ', $recipients));
}

ob_end_clean();
$msg = "Processed. Sent: {$sent}, Skipped: {$skipped}";
if ($isCli) { echo $msg . "\n"; exit(0); }
header('Content-Type: application/json');
echo json_encode(['success' => true, 'sent' => $sent, 'skipped' => $skipped]);

// ---- CSV builder ---------------------------------------------------

function self_buildCsv(int $orgId, string $type, string $from, string $to): string {
    $rows = [];
    switch ($type) {
        case 'late':
            $rows = Database::fetchAll(
                "SELECT al.date, e.staff_id, CONCAT(e.first_name,' ',e.last_name) AS name,
                        d.name AS department, al.check_in
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id=? AND al.is_late=1 AND al.date BETWEEN ? AND ?
                 ORDER BY al.date DESC",
                [$orgId, $from, $to]
            );
            break;

        case 'absentee':
            $rows = Database::fetchAll(
                "SELECT al.date, e.staff_id, CONCAT(e.first_name,' ',e.last_name) AS name,
                        d.name AS department
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id=? AND al.status='absent' AND al.date BETWEEN ? AND ?
                 ORDER BY al.date DESC",
                [$orgId, $from, $to]
            );
            break;

        case 'overtime':
            $rows = Database::fetchAll(
                "SELECT e.staff_id, CONCAT(e.first_name,' ',e.last_name) AS name,
                        d.name AS department,
                        SUM(al.overtime_hours) AS total_overtime
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id=? AND al.overtime_hours>0 AND al.date BETWEEN ? AND ?
                 GROUP BY al.employee_id, e.staff_id, e.first_name, e.last_name, d.name
                 ORDER BY total_overtime DESC",
                [$orgId, $from, $to]
            );
            break;

        case 'leave':
            $rows = Database::fetchAll(
                "SELECT lr.leave_type, lr.days, lr.status, lr.start_date, lr.end_date,
                        e.staff_id, CONCAT(e.first_name,' ',e.last_name) AS name
                 FROM leave_requests lr
                 JOIN employees e ON e.id = lr.employee_id
                 WHERE lr.organization_id=? AND lr.start_date BETWEEN ? AND ?
                 ORDER BY lr.created_at DESC",
                [$orgId, $from, $to]
            );
            break;

        default: // daily
            $rows = Database::fetchAll(
                "SELECT al.date, al.status, e.staff_id, CONCAT(e.first_name,' ',e.last_name) AS name,
                        d.name AS department,
                        al.check_in, al.check_out, al.work_hours
                 FROM attendance_logs al
                 JOIN employees e ON e.id = al.employee_id
                 LEFT JOIN departments d ON d.id = e.department_id
                 WHERE al.organization_id=? AND al.date BETWEEN ? AND ?
                 ORDER BY al.date DESC, e.first_name",
                [$orgId, $from, $to]
            );
    }

    if (empty($rows)) return "No data for the selected period.\n";

    $handle = fopen('php://temp', 'r+');
    fwrite($handle, "\xEF\xBB\xBF"); // UTF-8 BOM
    fputcsv($handle, array_keys($rows[0]));
    foreach ($rows as $row) fputcsv($handle, $row);
    rewind($handle);
    $csv = stream_get_contents($handle);
    fclose($handle);
    return $csv;
}
