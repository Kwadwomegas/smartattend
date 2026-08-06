<?php
// ============================================================
// SmartAttend — Auto Absent Marker
// ============================================================
//
// Marks every active employee absent for any working day on
// which they did not clock in and were not on approved leave.
//
// Schedule via Windows Task Scheduler — run ONCE per night
// at 23:59 (11:59 PM) to process today, OR at 00:05 to
// process yesterday:
//
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\mark_absent.php"
//
// OR trigger via HTTP (requires CRON_SECRET):
//   GET http://localhost/Attendance/cron/mark_absent.php?key=YOUR_SECRET
//   GET http://localhost/Attendance/cron/mark_absent.php?key=YOUR_SECRET&date=2026-05-26
//
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors',     '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/WebhookDispatcher.php';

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

// ── Determine target date ────────────────────────────────────
// CLI: use today by default; pass date as first argument to override
// HTTP: use ?date= param, fallback to today
if ($isCli) {
    $targetDate = isset($argv[1]) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $argv[1])
        ? $argv[1]
        : date('Y-m-d');
} else {
    $rawDate    = $_GET['date'] ?? '';
    $targetDate = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawDate) ? $rawDate : date('Y-m-d');
}

// ── Skip weekends ────────────────────────────────────────────
$dow = (int)date('N', strtotime($targetDate));  // 1=Mon … 7=Sun
if ($dow >= 6) {
    $msg = "Skipped: $targetDate is a weekend (day $dow)";
    if ($isCli) {
        echo $msg . "\n";
        exit(0);
    }
    ob_end_clean();
    header('Content-Type: application/json');
    echo json_encode(['success' => true, 'message' => $msg, 'marked' => 0]);
    exit;
}

// ── Core logic — run per organisation ───────────────────────
$organisations = Database::fetchAll(
    'SELECT id, name FROM organizations WHERE is_active = 1'
);

$totalMarked  = 0;
$totalSkipped = 0;

foreach ($organisations as $org) {
    $orgId = (int)$org['id'];

    // Public holiday for this org on target date?
    $holiday = Database::fetchOne(
        'SELECT id FROM holidays WHERE organization_id = ? AND date = ?',
        [$orgId, $targetDate]
    );
    if ($holiday) {
        error_log("[mark_absent] Org $orgId: $targetDate is a public holiday — skipping");
        continue;
    }

    // Find every ACTIVE employee who:
    //   1. Has no attendance log for target date at all, OR log with no check_in
    //   2. Is NOT on approved leave on target date
    $employees = Database::fetchAll(
        "SELECT e.id, e.first_name, e.last_name, e.shift_id, e.user_id
         FROM employees e
         WHERE e.organization_id = ?
           AND e.is_active = 1
           -- Employed on the target date (never mark absent before the hire date).
           -- date_hired NULL or 0000-00-00 = unknown → treat as always employed.
           AND (e.date_hired IS NULL OR e.date_hired = '0000-00-00' OR e.date_hired <= ?)
           -- No check-in recorded today
           AND NOT EXISTS (
               SELECT 1 FROM attendance_logs al
               WHERE al.employee_id = e.id
                 AND al.date        = ?
                 AND al.check_in   IS NOT NULL
           )
           -- Not on approved leave
           AND NOT EXISTS (
               SELECT 1 FROM leave_requests lr
               WHERE lr.employee_id = e.id
                 AND lr.status      = 'approved'
                 AND ?             BETWEEN lr.start_date AND lr.end_date
           )",
        [$orgId, $targetDate, $targetDate, $targetDate]
    );

    if (empty($employees)) continue;

    // Separate employees that already have a row from those that don't
    $empIds = array_column($employees, 'id');
    $empMap = [];
    foreach ($employees as $emp) $empMap[(int)$emp['id']] = $emp;

    // Fetch existing attendance rows in one query
    $placeholders = implode(',', array_fill(0, count($empIds), '?'));
    $existingRows = Database::fetchAll(
        "SELECT id, employee_id FROM attendance_logs WHERE employee_id IN ($placeholders) AND date = ?",
        array_merge($empIds, [$targetDate])
    );
    $existingEmpIds = [];
    $existingLogIds = [];
    foreach ($existingRows as $row) {
        $existingEmpIds[] = (int)$row['employee_id'];
        $existingLogIds[] = (int)$row['id'];
    }

    // Batch update existing rows to 'absent'
    if (!empty($existingLogIds)) {
        $updatePlaceholders = implode(',', array_fill(0, count($existingLogIds), '?'));
        Database::fetchAll(
            "UPDATE attendance_logs SET status = 'absent' WHERE id IN ($updatePlaceholders)",
            $existingLogIds
        );
    }

    // Batch insert new absent records for employees with no row
    $toInsert = array_diff(array_map('intval', $empIds), $existingEmpIds);
    foreach ($toInsert as $eid) {
        $emp = $empMap[$eid];
        Database::insert('attendance_logs', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'employee_id'     => $eid,
            'shift_id'        => $emp['shift_id'] ?: null,
            'date'            => $targetDate,
            'status'          => 'absent',
            'is_late'         => 0,
        ]);
    }

    $orgMarked = count($employees);
    $totalMarked += $orgMarked;
    error_log(sprintf(
        '[mark_absent] Org %d (%s): marked %d employee(s) absent for %s (%d updated, %d inserted)',
        $orgId, $org['name'], $orgMarked, $targetDate,
        count($existingLogIds), count($toInsert)
    ));

    // Notify each newly absent employee and fire webhooks
    foreach ($employees as $emp) {
        if (empty($emp['user_id'])) continue;
        try {
            Database::insert('notifications', [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'user_id'         => (int)$emp['user_id'],
                'type'            => 'absent_marked',
                'title'           => 'Absence Recorded',
                'message'         => "You have been marked absent for {$targetDate}. Please contact HR if this is incorrect.",
                'data'            => json_encode(['date' => $targetDate]),
            ]);
        } catch (\Throwable $e) {
            error_log('[mark_absent] notification insert failed for user ' . $emp['user_id'] . ': ' . $e->getMessage());
        }
    }
    // Fire one webhook per org (not per employee) to avoid flooding
    try {
        WebhookDispatcher::fire($orgId, 'attendance.check_in', [
            'event_subtype' => 'batch_absent',
            'date'          => $targetDate,
            'count'         => $orgMarked,
        ]);
    } catch (\Throwable $e) {
        error_log('[mark_absent] webhook fire failed for org ' . $orgId . ': ' . $e->getMessage());
    }
}

// ── Report ───────────────────────────────────────────────────
ob_end_clean();

$result = [
    'success' => true,
    'date'    => $targetDate,
    'marked'  => $totalMarked,
];

if ($isCli) {
    echo str_repeat('-', 44) . "\n";
    echo "  SmartAttend Auto Absent Marker\n";
    echo str_repeat('-', 44) . "\n";
    echo "  Date   : $targetDate\n";
    echo "  Marked : $totalMarked employee(s) as absent\n";
    echo str_repeat('-', 44) . "\n";
    exit(0);
} else {
    header('Content-Type: application/json');
    echo json_encode($result);
}
