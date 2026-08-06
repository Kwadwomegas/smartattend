<?php
// ============================================================
// SmartAttend — Approved-Leave Attendance Healer
// ============================================================
//
// Ensures every APPROVED leave has an `on_leave` attendance row for
// each working day it covers (weekends + org holidays excluded).
//
// Why this exists: on_leave rows are normally written at approval time
// (LeaveController::_insertOnLeaveAttendance). Leaves created outside that
// path (seed data, manual DB edits, older code) can leave gaps where an
// employee is on approved leave but has no attendance record — which makes
// reports under-count and mark_absent skip them with nothing recorded.
//
// This job is NON-DESTRUCTIVE: it only fills days that have NO record.
// Days that already hold a conflicting record (e.g. a check-in dated inside
// an approved leave) are LEFT ALONE and reported for a human to resolve.
//
// Run any time, repeatedly — it is idempotent:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\backfill_on_leave.php"
// OR HTTP (needs CRON_SECRET):
//   GET http://localhost/Attendance/cron/backfill_on_leave.php?key=YOUR_SECRET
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

$orgs = Database::fetchAll('SELECT id FROM organizations WHERE is_active = 1');

$totalInserted = 0;
$conflicts     = [];

foreach ($orgs as $org) {
    $orgId = (int)$org['id'];

    $leaves = Database::fetchAll(
        "SELECT id, employee_id, start_date, end_date
         FROM leave_requests
         WHERE organization_id = ? AND status = 'approved'",
        [$orgId]
    );
    if (!$leaves) continue;

    // Holidays for the org (recurring + any fixed within the leave span are caught per-day below)
    $holidayRows = Database::fetchAll(
        'SELECT date, is_recurring FROM holidays WHERE organization_id = ?',
        [$orgId]
    );
    $holidayDates = [];
    $recurringMD  = [];
    foreach ($holidayRows as $h) {
        if ($h['is_recurring']) $recurringMD[substr($h['date'], 5)] = true;
        else                    $holidayDates[$h['date']] = true;
    }

    foreach ($leaves as $lv) {
        $empId = (int)$lv['employee_id'];

        // Existing rows for this employee within the leave span, keyed by date.
        $existing = [];
        foreach (Database::fetchAll(
            'SELECT date, status FROM attendance_logs
             WHERE employee_id = ? AND date BETWEEN ? AND ?',
            [$empId, $lv['start_date'], $lv['end_date']]
        ) as $row) {
            $existing[$row['date']] = $row['status'];
        }

        $toInsert = [];
        $start = new \DateTime($lv['start_date']);
        $end   = new \DateTime($lv['end_date']);
        for ($d = clone $start; $d <= $end; $d->modify('+1 day')) {
            $dow     = (int)$d->format('w');
            $dateStr = $d->format('Y-m-d');
            if ($dow === 0 || $dow === 6)            continue; // weekend
            if (isset($holidayDates[$dateStr]))      continue; // fixed holiday
            if (isset($recurringMD[$d->format('m-d')])) continue; // recurring holiday

            if (!isset($existing[$dateStr])) {
                $toInsert[] = $dateStr;                       // empty day → fill
            } elseif (!in_array($existing[$dateStr], ['on_leave', 'absent'], true)) {
                // A real record exists that contradicts the approved leave.
                // Don't overwrite — surface it for manual review.
                $conflicts[] = [
                    'leave_id'    => (int)$lv['id'],
                    'employee_id' => $empId,
                    'date'        => $dateStr,
                    'status'      => $existing[$dateStr],
                ];
            }
        }

        if ($toInsert) {
            $placeholders = implode(',', array_fill(0, count($toInsert), '(?,?,?,?,?)'));
            $params = [];
            foreach ($toInsert as $dateStr) {
                array_push($params, Database::uuid(), $orgId, $empId, $dateStr, 'on_leave');
            }
            Database::query(
                "INSERT IGNORE INTO attendance_logs (uuid, organization_id, employee_id, date, status) VALUES $placeholders",
                $params
            );
            $totalInserted += count($toInsert);
        }
    }
}

ob_end_clean();
$result = ['success' => true, 'inserted' => $totalInserted, 'conflicts' => $conflicts];

if ($isCli) {
    echo str_repeat('-', 52) . "\n";
    echo "  SmartAttend — Approved-Leave Attendance Healer\n";
    echo str_repeat('-', 52) . "\n";
    echo "  on_leave rows inserted : {$totalInserted}\n";
    echo "  conflicts (left as-is) : " . count($conflicts) . "\n";
    foreach ($conflicts as $c) {
        echo "    • emp {$c['employee_id']} on {$c['date']} has '{$c['status']}' during approved leave #{$c['leave_id']}\n";
    }
    echo str_repeat('-', 52) . "\n";
    exit(0);
}

header('Content-Type: application/json');
echo json_encode($result);
