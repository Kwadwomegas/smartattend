<?php
// Break-window rule check. Everything happens inside one transaction that is
// rolled back, so the database is left exactly as it was.
$root = dirname(__DIR__);
require_once "$root/config/app.php";
require_once "$root/config/database.php";
require_once "$root/api/models/Database.php";
require_once "$root/api/helpers/BreakService.php";
$pass = 0; $fail = 0;
function check($label, $ok, $extra = '') { global $pass, $fail; $ok ? $pass++ : $fail++; echo ($ok ? 'PASS ' : 'FAIL ') . $label . ($extra !== '' ? "  [$extra]" : '') . "\n"; }

Database::beginTransaction();
try {
    $org = 1; $emp = (int)Database::fetchOne('SELECT id FROM employees WHERE organization_id = 1 AND is_active = 1 LIMIT 1')['id'];
    $orig = Database::fetchOne('SELECT settings FROM organizations WHERE id = 1')['settings'];
    $setWin = function ($from, $to) use ($orig) {
        $s = json_decode($orig ?? '', true) ?: [];
        $s['break_window_start'] = $from; $s['break_window_end'] = $to;
        Database::query('UPDATE organizations SET settings = ? WHERE id = 1', [json_encode($s)]);
    };
    $day = '2001-01-01';   // a date with no real attendance
    Database::query('DELETE FROM attendance_logs WHERE employee_id = ? AND date = ?', [$emp, $day]);
    $logId = Database::insert('attendance_logs', ['organization_id' => $org, 'employee_id' => $emp, 'date' => $day,
                                                  'check_in' => "$day 08:00:00", 'status' => 'present']);
    $fresh = fn() => Database::fetchOne('SELECT * FROM attendance_logs WHERE id = ?', [$logId]);
    $reset = fn() => Database::query('UPDATE attendance_logs SET break_started_at = NULL WHERE id = ?', [$logId]);

    $setWin('12:00', '14:00');
    check('window() reads the setting', BreakService::window($org) === ['12:00', '14:00']);
    $e = BreakService::start($fresh(), "$day 10:30:00", 'app');
    check('app start before window is refused', $e === 'Breaks are only allowed between 12:00 and 14:00', (string)$e);
    $e = BreakService::start($fresh(), "$day 14:00:00", 'device', null);
    check('terminal start exactly at window end is refused', $e !== null, (string)$e);
    $e = BreakService::start($fresh(), "$day 11:59:00", 'app');
    check('one minute early is refused', $e !== null);
    $e = BreakService::start($fresh(), "$day 12:00:00", 'app');
    check('start at window opening is allowed', $e === null, (string)$e);
    [$m, $e2] = BreakService::end($fresh(), "$day 15:30:00", 'app');
    check('ending after the window closes is allowed', $e2 === null && $m === 210, "mins=$m");
    $e = BreakService::start($fresh(), "$day 16:00:00", 'hr_override');
    check('HR override outside window is allowed', $e === null, (string)$e);
    $reset();

    $setWin('', '');
    check('empty window = no restriction', BreakService::window($org) === null);
    $e = BreakService::start($fresh(), "$day 09:00:00", 'app');
    check('any time allowed with no window', $e === null, (string)$e);
    $reset();

    $setWin('14:00', '12:00');
    check('backwards window is ignored (no lockout)', BreakService::window($org) === null);
    $setWin('12:00', '');
    check('half-filled window is ignored', BreakService::window($org) === null);
} finally {
    Database::rollback();
}
echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
