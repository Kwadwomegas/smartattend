<?php
// ============================================================
// SmartAttend — Attendance Statistics Engine
// ============================================================
//
// Calendar-aware attendance statistics for a date range. Unlike the older
// reports (which only counted existing log rows and produced 0/0/0 when an
// employee had no rows), this derives the TOTAL WORKING DAYS from the calendar
// (weekdays minus org holidays, capped at today) and classifies each working
// day as present / late / absent / on-leave — so absences are counted even when
// no attendance row was ever written.
// ============================================================

class StatsService {

    /** Org holidays in a range -> ['exact'=>[YYYY-MM-DD=>1], 'recurring'=>[MM-DD=>1]]. */
    public static function holidayMap(int $orgId, string $from, string $to): array {
        $rows = Database::fetchAll(
            'SELECT date, is_recurring FROM holidays
             WHERE organization_id = ?
               AND ((is_recurring = 0 AND date BETWEEN ? AND ?) OR is_recurring = 1)',
            [$orgId, $from, $to]
        );
        $exact = []; $recurring = [];
        foreach ($rows as $h) {
            if ($h['is_recurring']) $recurring[substr($h['date'], 5)] = 1; // MM-DD
            else                    $exact[$h['date']] = 1;
        }
        return ['exact' => $exact, 'recurring' => $recurring];
    }

    /**
     * Full attendance statistics for one employee over [from, to].
     * Returns counts, hours, percentages and a 0-100 performance score.
     */
    public static function employeeStats(int $orgId, int $empId, string $from, string $to): array {
        $today = date('Y-m-d');
        if ($to > $today) $to = $today;             // never count future days as absent
        if ($from > $to) return self::emptyStats();

        $holidays = self::holidayMap($orgId, $from, $to);

        // Employee's scheduled shift start (for late / early-arrival detection on
        // days that have no per-log shift). Falls back to org late_threshold.
        $emp = Database::fetchOne(
            'SELECT e.shift_id, s.start_time FROM employees e
             LEFT JOIN shifts s ON s.id = e.shift_id WHERE e.id = ?', [$empId]
        );
        $shiftStart = $emp['start_time'] ?? null;
        if (!$shiftStart) {
            $org = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
            $settings = $org ? (json_decode($org['settings'] ?? '{}', true) ?? []) : [];
            $shiftStart = $settings['late_threshold'] ?? '09:00';
        }
        $startSecs = strtotime("1970-01-01 {$shiftStart}");

        // Logs indexed by date.
        $logRows = Database::fetchAll(
            'SELECT date, status, check_in, check_out, work_hours, overtime_hours,
                    is_late, is_early_departure
             FROM attendance_logs
             WHERE employee_id = ? AND organization_id = ? AND date BETWEEN ? AND ?',
            [$empId, $orgId, $from, $to]
        );
        $logs = [];
        foreach ($logRows as $l) $logs[$l['date']] = $l;

        $workingDays = 0; $present = 0; $absent = 0; $late = 0; $earlyDeparture = 0;
        $earlyArrival = 0; $onLeave = 0; $holiday = 0;
        $totalHours = 0.0; $overtime = 0.0; $onTime = 0;
        $curStreak = 0; $longestStreak = 0;       // consecutive present working days

        $cur = new DateTime($from);
        $end = new DateTime($to);
        for (; $cur <= $end; $cur->modify('+1 day')) {
            $dateStr = $cur->format('Y-m-d');
            $dow     = (int)$cur->format('N'); // 1=Mon..7=Sun

            // Holidays still surface in the breakdown but are not working days.
            $isHoliday = isset($holidays['exact'][$dateStr]) || isset($holidays['recurring'][$cur->format('m-d')]);
            if ($isHoliday) { $holiday++; continue; }
            if ($dow >= 6)  { continue; }           // weekend (Sat/Sun)

            $workingDays++;
            $log = $logs[$dateStr] ?? null;

            if ($log && in_array($log['status'], ['present', 'late'], true)) {
                $present++;
                $curStreak++; $longestStreak = max($longestStreak, $curStreak);
                if ($log['is_late']) $late++; else $onTime++;
                if ($log['is_early_departure']) $earlyDeparture++;
                $totalHours += (float)$log['work_hours'];
                $overtime   += (float)$log['overtime_hours'];
                // Early arrival: clocked in before scheduled start.
                if (!empty($log['check_in']) && $startSecs !== false) {
                    $ci = strtotime('1970-01-01 ' . date('H:i:s', strtotime($log['check_in'])));
                    if ($ci !== false && $ci < $startSecs) $earlyArrival++;
                }
            } elseif ($log && $log['status'] === 'on_leave') {
                $onLeave++;                         // excused — does not break the streak
            } else {
                $absent++;                          // absent row OR no row at all
                $curStreak = 0;
            }
        }

        $scheduled  = max(0, $workingDays - $onLeave); // exclude approved leave
        $attendancePct = $scheduled > 0 ? round($present / $scheduled * 100, 1) : 0.0;
        $avgDaily   = $present > 0 ? round($totalHours / $present, 2) : 0.0;
        $punctuality= $present > 0 ? round($onTime / $present * 100, 1) : 0.0;

        return [
            'from'              => $from,
            'to'                => $to,
            'working_days'      => $workingDays,
            'present'           => $present,
            'absent'            => $absent,
            'late'              => $late,
            'early_departure'   => $earlyDeparture,
            'early_arrival'     => $earlyArrival,
            'on_leave'          => $onLeave,
            'holidays'          => $holiday,
            'on_time'           => $onTime,
            'longest_streak'    => $longestStreak,
            'total_work_hours'  => round($totalHours, 2),
            'overtime_hours'    => round($overtime, 2),
            'avg_daily_hours'   => $avgDaily,
            'attendance_pct'    => $attendancePct,
            'punctuality_pct'   => $punctuality,
            'performance_score' => self::performanceScore($attendancePct, $punctuality, $avgDaily, $absent, $scheduled, $earlyArrival, $present),
        ];
    }

    /**
     * 0-100 weighted performance score (#10):
     *   attendance 40% + punctuality 30% + work-hours 15% + early-arrival 10%
     *   - absenteeism penalty 5%.
     */
    public static function performanceScore(float $attPct, float $punctPct, float $avgHours, int $absent, int $scheduled, int $earlyArrival, int $present): float {
        $hoursScore   = min(100.0, ($avgHours / 8.0) * 100.0);          // 8h target
        $earlyScore   = $present > 0 ? min(100.0, $earlyArrival / $present * 100.0) : 0.0;
        $absenteeism  = $scheduled > 0 ? ($absent / $scheduled * 100.0) : 0.0;
        $score = $attPct * 0.40 + $punctPct * 0.30 + $hoursScore * 0.15 + $earlyScore * 0.10 - $absenteeism * 0.05;
        return round(max(0.0, min(100.0, $score)), 1);
    }

    private static function emptyStats(): array {
        return [
            'working_days' => 0, 'present' => 0, 'absent' => 0, 'late' => 0,
            'early_departure' => 0, 'early_arrival' => 0, 'on_leave' => 0, 'holidays' => 0,
            'on_time' => 0, 'longest_streak' => 0, 'total_work_hours' => 0, 'overtime_hours' => 0,
            'avg_daily_hours' => 0, 'attendance_pct' => 0, 'punctuality_pct' => 0,
            'performance_score' => 0,
        ];
    }
}
