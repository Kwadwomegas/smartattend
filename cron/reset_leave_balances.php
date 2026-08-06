<?php
// ============================================================
// SmartAttend — Annual Leave Balance Reset
// ============================================================
//
// Creates leave balance records for the new year for all active
// employees. Run once at the start of each year (Jan 1).
//
// Schedule:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\reset_leave_balances.php"
//
// OR via HTTP:
//   GET /cron/reset_leave_balances.php?key=YOUR_CRON_SECRET
//   GET /cron/reset_leave_balances.php?key=YOUR_CRON_SECRET&year=2027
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

// ── Determine target year ────────────────────────────────────
if ($isCli) {
    $year = isset($argv[1]) && preg_match('/^\d{4}$/', $argv[1]) ? (int)$argv[1] : (int)date('Y');
} else {
    $rawYear = $_GET['year'] ?? '';
    $year    = preg_match('/^\d{4}$/', $rawYear) ? (int)$rawYear : (int)date('Y');
}

// ── Process per organisation ─────────────────────────────────
$organisations = Database::fetchAll('SELECT id, name, settings FROM organizations WHERE is_active = 1');
$totalCreated  = 0;
$totalSkipped  = 0;

foreach ($organisations as $org) {
    $orgId    = (int)$org['id'];
    $settings = json_decode($org['settings'] ?? '{}', true) ?? [];

    // Per-org defaults — same keys EmployeeController and Leave::_ensureBalance use
    // (default_*), so registration, healing and the annual reset all agree.
    $annualTotal    = (int)($settings['default_annual_leave']    ?? 21);
    $sickTotal      = (int)($settings['default_sick_leave']      ?? 10);
    $casualTotal    = (int)($settings['default_casual_leave']    ?? 7);
    $emergencyTotal = (int)($settings['default_emergency_leave'] ?? 5);

    // Get all active employees in this org
    $employees = Database::fetchAll(
        'SELECT id FROM employees WHERE organization_id = ? AND is_active = 1',
        [$orgId]
    );

    foreach ($employees as $emp) {
        $empId = (int)$emp['id'];

        // Check if balance already exists for this year
        $existing = Database::fetchOne(
            'SELECT id FROM leave_balances WHERE employee_id = ? AND year = ?',
            [$empId, $year]
        );

        if ($existing) {
            $totalSkipped++;
            continue;
        }

        Database::insert('leave_balances', [
            'employee_id'     => $empId,
            'organization_id' => $orgId,
            'year'            => $year,
            'annual_total'    => $annualTotal,
            'annual_used'     => 0,
            'sick_total'      => $sickTotal,
            'sick_used'       => 0,
            'casual_total'    => $casualTotal,
            'casual_used'     => 0,
            'emergency_total' => $emergencyTotal,
            'emergency_used'  => 0,
            'unpaid_used'     => 0,
        ]);
        $totalCreated++;
    }

    error_log(sprintf(
        '[reset_leave_balances] Org %d (%s): %d employees processed for year %d',
        $orgId, $org['name'], count($employees), $year
    ));
}

// ── Report ───────────────────────────────────────────────────
ob_end_clean();

$result = [
    'success' => true,
    'year'    => $year,
    'created' => $totalCreated,
    'skipped' => $totalSkipped,
];

if ($isCli) {
    echo str_repeat('-', 44) . "\n";
    echo "  Leave Balance Reset — Year $year\n";
    echo str_repeat('-', 44) . "\n";
    echo "  Created : $totalCreated new balance records\n";
    echo "  Skipped : $totalSkipped (already existed)\n";
    echo str_repeat('-', 44) . "\n";
    exit(0);
} else {
    header('Content-Type: application/json');
    echo json_encode($result);
}
