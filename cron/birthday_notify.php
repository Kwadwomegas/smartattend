<?php
// ============================================================
// SmartAttend — Birthday Notification Cron
// ============================================================
//
// Sends birthday notifications to HR and a greeting to the
// employee whose birthday falls on today's date.
//
// Schedule via Windows Task Scheduler — run ONCE per day at 08:00:
//   "C:\xampp\php\php.exe" "C:\xampp\htdocs\Attendance\cron\birthday_notify.php"
//
// ============================================================

declare(strict_types=1);
ob_start();
ini_set('display_errors', '0');
ini_set('log_errors',     '1');

require_once __DIR__ . '/../config/app.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../api/models/Database.php';
require_once __DIR__ . '/../api/helpers/Mailer.php';

$isCli = (PHP_SAPI === 'cli');
$today = date('Y-m-d');
$md    = date('m-d'); // month-day for matching regardless of year

$totalNotified = 0;

// ── Find employees with today's birthday ─────────────────────
$employees = Database::fetchAll(
    "SELECT e.id, e.first_name, e.last_name, e.staff_id, e.photo,
            e.date_of_birth, e.organization_id,
            d.name AS dept_name,
            u.id AS user_id, u.email AS user_email,
            o.name AS org_name
     FROM employees e
     JOIN users u ON u.id = e.user_id
     LEFT JOIN organizations o ON o.id = e.organization_id
     LEFT JOIN departments d ON d.id = e.department_id
     WHERE e.is_active = 1
       AND e.date_of_birth IS NOT NULL
       AND e.date_of_birth <> '0000-00-00'
       AND DATE_FORMAT(e.date_of_birth, '%m-%d') = ?",
    [$md]
);

$totalEmails = 0;

foreach ($employees as $emp) {
    $orgId   = (int)$emp['organization_id'];
    $orgName = $emp['org_name'] ?: APP_NAME;
    $age     = (int)date('Y') - (int)date('Y', strtotime($emp['date_of_birth']));

    // Idempotency guard: if this employee already received a birthday notification
    // today, the cron has already run — skip so re-runs/catch-ups don't duplicate
    // notifications or re-send emails.
    $alreadyDone = Database::fetchOne(
        "SELECT id FROM notifications
         WHERE user_id = ? AND type = 'birthday' AND DATE(created_at) = ? LIMIT 1",
        [(int)$emp['user_id'], $today]
    );
    if ($alreadyDone) continue;

    // Ordinal suffix (1st, 2nd, 3rd, 21st, 22nd, 23rd, …th)
    $ageSuffix = 'th';
    if ($age % 100 < 11 || $age % 100 > 13) {
        switch ($age % 10) {
            case 1: $ageSuffix = 'st'; break;
            case 2: $ageSuffix = 'nd'; break;
            case 3: $ageSuffix = 'rd'; break;
        }
    }

    $empFullName = trim($emp['first_name'] . ' ' . $emp['last_name']);
    $deptName    = $emp['dept_name'] ?? '';

    // 1. Notify the employee themselves (in-app + email)
    Database::insert('notifications', [
        'uuid'            => Database::uuid(),
        'organization_id' => $orgId,
        'user_id'         => (int)$emp['user_id'],
        'type'            => 'birthday',
        'title'           => '🎂 Happy Birthday!',
        'message'         => "SmartAttend wishes you a wonderful {$age}{$ageSuffix} birthday, {$emp['first_name']}! 🎉",
        'data'            => json_encode(['employee_id' => $emp['id']]),
    ]);

    if (!empty($emp['user_email'])) {
        if (Mailer::sendBirthdayGreeting($emp['user_email'], $empFullName, $orgName)) $totalEmails++;
    }

    // 2. Notify HR/Admin users in same org (in-app + email)
    $hrUsers = Database::fetchAll(
        "SELECT u.id, u.email FROM users u
         WHERE u.organization_id = ? AND u.role IN ('hr_manager','org_admin') AND u.is_active = 1",
        [$orgId]
    );

    $deptStr = $deptName !== '' ? " ({$deptName})" : '';
    foreach ($hrUsers as $hr) {
        Database::insert('notifications', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'user_id'         => (int)$hr['id'],
            'type'            => 'birthday_alert',
            'title'           => "Birthday: {$empFullName}",
            'message'         => "{$empFullName}{$deptStr} is celebrating their birthday today (turns {$age}). Don't forget to greet them!",
            'data'            => json_encode(['employee_id' => $emp['id']]),
        ]);

        if (!empty($hr['email'])) {
            if (Mailer::sendBirthdayAlert($hr['email'], $hr['email'], $empFullName, $deptName, $age, $orgName)) $totalEmails++;
        }
    }

    $totalNotified++;
    error_log(sprintf(
        '[birthday_notify] %s %s (id=%d, org=%d) — age %d, notified HR',
        $emp['first_name'],
        $emp['last_name'],
        $emp['id'],
        $orgId,
        $age
    ));
}

ob_end_clean();

if ($isCli) {
    echo str_repeat('-', 44) . "\n";
    echo "  SmartAttend Birthday Notifier\n";
    echo str_repeat('-', 44) . "\n";
    echo "  Date      : $today\n";
    echo "  Birthdays : $totalNotified employee(s)\n";
    echo "  Emails    : $totalEmails sent\n";
    echo str_repeat('-', 44) . "\n";
    exit(0);
}
