<?php
// ============================================================
// SmartAttend — Optional breaks
// ------------------------------------------------------------
// Shared by the app (AttendanceController break endpoints / check-out)
// and the face terminal (DeviceEventService). Breaks are optional: a
// row exists only when someone starts one. Break time is unpaid —
// it is deducted from work_hours at clock-out.
//   attendance_logs.break_started_at  open break (NULL = not on break)
//   attendance_logs.break_minutes     total closed break minutes
// Callers own the transaction.
// ============================================================

class BreakService {

    /** Start a break. Returns null on success, or an error message. */
    public static function start(array $log, string $at, string $source, ?int $deviceId = null): ?string {
        if (empty($log['check_in']))          return 'Clock in before starting a break';
        if (!empty($log['check_out']))        return 'You have already clocked out';
        if (!empty($log['break_started_at'])) return 'A break is already in progress since ' . substr($log['break_started_at'], 11, 5);
        if (strtotime($at) < strtotime($log['check_in'])) return 'Break cannot start before the clock-in';
        // Org break window (Settings → Attendance Policy). HR overrides are exempt;
        // ending a break is never restricted, so nobody gets stuck "on break".
        if ($source !== 'hr_override' && ($win = self::window((int)$log['organization_id']))) {
            $hm = substr($at, 11, 5);   // $at is org-local 'Y-m-d H:i:s'
            if ($hm < $win[0] || $hm >= $win[1]) {
                return "Breaks are only allowed between {$win[0]} and {$win[1]}";
            }
        }

        Database::insert('attendance_breaks', [
            'organization_id'   => $log['organization_id'],
            'attendance_log_id' => $log['id'],
            'employee_id'       => $log['employee_id'],
            'start_at'          => $at,
            'start_source'      => $source,
            'start_device_id'   => $deviceId,
        ]);
        Database::update('attendance_logs', ['break_started_at' => $at], 'id = ?', [$log['id']]);
        return null;
    }

    /**
     * The org's break window as ['HH:MM', 'HH:MM'], or null when none is set
     * (breaks allowed any time — the original behaviour). Same-day windows only.
     */
    public static function window(int $orgId): ?array {
        $row = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
        $s   = json_decode($row['settings'] ?? '', true) ?: [];
        $from = substr(trim((string)($s['break_window_start'] ?? '')), 0, 5);
        $to   = substr(trim((string)($s['break_window_end']   ?? '')), 0, 5);
        $ok   = fn($t) => (bool)preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t);
        return ($ok($from) && $ok($to) && $from < $to) ? [$from, $to] : null;
    }

    /** End the open break. Returns [minutes, null] on success or [0, error]. */
    public static function end(array $log, string $at, string $source, ?int $deviceId = null): array {
        if (empty($log['break_started_at'])) return [0, 'You are not on a break'];
        $start = strtotime($log['break_started_at']);
        $end   = max($start, strtotime($at));
        $mins  = (int)round(($end - $start) / 60);

        Database::query(
            'UPDATE attendance_breaks SET end_at = ?, end_source = ?, end_device_id = ?
             WHERE attendance_log_id = ? AND end_at IS NULL',
            [date('Y-m-d H:i:s', $end), $source, $deviceId, $log['id']]
        );
        Database::query(
            'UPDATE attendance_logs SET break_started_at = NULL, break_minutes = break_minutes + ? WHERE id = ?',
            [$mins, $log['id']]
        );
        return [$mins, null];
    }

    /** Record an already-finished break in one go (terminal: out-scan, then a back-in scan). */
    public static function record(array $log, string $from, string $to, string $source, ?int $deviceId = null): int {
        $mins = (int)round(max(0, strtotime($to) - strtotime($from)) / 60);
        Database::insert('attendance_breaks', [
            'organization_id'   => $log['organization_id'],
            'attendance_log_id' => $log['id'],
            'employee_id'       => $log['employee_id'],
            'start_at'          => $from,
            'end_at'            => $to,
            'start_source'      => $source,
            'end_source'        => $source,
            'start_device_id'   => $deviceId,
            'end_device_id'     => $deviceId,
        ]);
        Database::query('UPDATE attendance_logs SET break_minutes = break_minutes + ? WHERE id = ?', [$mins, $log['id']]);
        return $mins;
    }

    /** Clocking out while on break closes the break at the clock-out time. Returns total break minutes. */
    public static function closeOpenAt(array $log, string $at, string $source): int {
        if (!empty($log['break_started_at'])) self::end($log, $at, $source);
        $row = Database::fetchOne('SELECT break_minutes FROM attendance_logs WHERE id = ?', [$log['id']]);
        return (int)($row['break_minutes'] ?? 0);
    }

    /** End of the most recent finished break on this log (terminal debounce). */
    public static function lastEnd(int $logId): ?string {
        $row = Database::fetchOne('SELECT MAX(end_at) AS e FROM attendance_breaks WHERE attendance_log_id = ?', [$logId]);
        return $row['e'] ?? null;
    }

    /** Paid hours between two timestamps minus break minutes, never negative. */
    public static function netHours(string $in, string $out, int $breakMinutes): float {
        return max(0, round((strtotime($out) - strtotime($in) - $breakMinutes * 60) / 3600, 2));
    }
}
