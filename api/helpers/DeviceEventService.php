<?php
// ============================================================
// SmartAttend — Physical terminal (Hikvision ISAPI) event ingest
// ------------------------------------------------------------
// Turns one access event pushed by a registered terminal into an
// attendance change. Differences from the app path (AttendanceController):
//   • Time is the SCAN time from the event (converted to the org tz),
//     never server "now" — events may arrive late after an outage.
//   • The terminal already showed "success" to the person, so rules are
//     never refused here: violations are recorded and FLAGGED for HR.
//   • Face + location are vouched for by the authenticated terminal
//     (it matched the face itself and is mounted at a known branch).
//   • One terminal serves both directions: first scan = in, later scan =
//     out, a later out replaces an earlier one, repeats inside the
//     debounce window are duplicates.
// Plan: docs/plans/2026-12-09-face-terminal-integration.md
// ============================================================

class DeviceEventService {

    /** ISAPI major type for access-control events. */
    const MAJOR_ACCESS = 5;

    // ── Payload parsing ───────────────────────────────────────

    /**
     * Extract every event object from the current HTTP request.
     * Hikvision terminals send either multipart/form-data (an `event_log` /
     * `AccessControllerEvent` JSON part, optionally a JPEG part) or a plain
     * JSON / XML body depending on firmware. Returns decoded arrays.
     */
    public static function eventsFromRequest(): array {
        $texts = [];
        foreach ($_POST as $v) {
            if (is_string($v)) $texts[] = $v;
        }
        foreach ($_FILES as $f) {
            if (!is_array($f) || !empty($f['error']) || empty($f['tmp_name'])) continue;
            $type = strtolower((string)($f['type'] ?? ''));
            if (str_contains($type, 'json') || str_contains($type, 'xml') || str_contains($type, 'text')) {
                $texts[] = (string)file_get_contents($f['tmp_name'], false, null, 0, 1048576);
            }
        }
        if (!$texts) {
            $raw = file_get_contents('php://input', false, null, 0, 1048576);
            if ($raw !== false && $raw !== '') $texts[] = $raw;
        }

        $events = [];
        foreach ($texts as $t) {
            $decoded = self::decode($t);
            if ($decoded === null) continue;
            // Some firmwares wrap several events in a list.
            if (array_is_list($decoded)) {
                foreach ($decoded as $d) if (is_array($d)) $events[] = $d;
            } else {
                $events[] = $decoded;
            }
        }
        return $events;
    }

    private static function decode(string $text): ?array {
        $t = trim($text);
        if ($t === '') return null;
        $j = json_decode($t, true);
        if (is_array($j)) return $j;
        if ($t[0] === '<') {
            $prev = libxml_use_internal_errors(true);
            $x = simplexml_load_string($t, 'SimpleXMLElement', LIBXML_NONET);
            libxml_use_internal_errors($prev);
            if ($x !== false) return json_decode(json_encode($x), true) ?: null;
        }
        return null;
    }

    /** Normalise one raw event to the fields the integration uses. */
    public static function normalize(array $e): array {
        $ace = is_array($e['AccessControllerEvent'] ?? null) ? $e['AccessControllerEvent'] : [];
        $empNo = $ace['employeeNoString'] ?? ($ace['employeeNo'] ?? null);
        return [
            'event_type'        => (string)($e['eventType'] ?? ''),
            'date_time'         => isset($e['dateTime']) ? (string)$e['dateTime'] : null,
            'mac'               => isset($e['macAddress']) ? self::normMac((string)$e['macAddress']) : null,
            'major'             => isset($ace['majorEventType']) ? (int)$ace['majorEventType'] : (isset($ace['major']) ? (int)$ace['major'] : null),
            'minor'             => isset($ace['subEventType'])   ? (int)$ace['subEventType']   : (isset($ace['minor']) ? (int)$ace['minor'] : null),
            'serial_no'         => isset($ace['serialNo']) && is_numeric($ace['serialNo']) ? (int)$ace['serialNo'] : null,
            'employee_no'       => ($empNo === null || $empNo === '' || $empNo === []) ? null : substr(trim((string)$empNo), 0, 64),
            'verify_mode'       => isset($ace['currentVerifyMode']) ? substr((string)$ace['currentVerifyMode'], 0, 40) : null,
            'attendance_status' => isset($ace['attendanceStatus']) ? substr((string)$ace['attendanceStatus'], 0, 30) : null,
        ];
    }

    public static function isAccessEvent(array $n): bool {
        return strcasecmp($n['event_type'], 'AccessControllerEvent') === 0 || $n['major'] !== null;
    }

    public static function normMac(string $mac): string {
        return strtolower(preg_replace('/[^0-9A-Fa-f]/', '', $mac));
    }

    // ── Ingest ────────────────────────────────────────────────

    /**
     * Store one pushed event and apply it. Idempotent on (device, serialNo):
     * a re-sent event returns ['result' => 'duplicate', 'replay' => true]
     * without touching anything.
     */
    public static function ingest(array $device, array $rawEvent): array {
        $n   = self::normalize($rawEvent);
        $tz  = self::orgTz((int)$device['organization_id']);
        $evt = self::eventTime($n['date_time'], $tz);

        if ($n['serial_no'] !== null) {
            $seen = Database::fetchOne(
                'SELECT id, result FROM device_events WHERE device_id = ? AND serial_no = ?',
                [$device['id'], $n['serial_no']]
            );
            if ($seen) return ['result' => 'duplicate', 'replay' => true, 'event_id' => (int)$seen['id']];
        }

        Database::beginTransaction();
        try {
            try {
                $eventId = Database::insert('device_events', [
                    'organization_id'   => $device['organization_id'],
                    'device_id'         => $device['id'],
                    'serial_no'         => $n['serial_no'],
                    'event_time'        => $evt ? $evt->format('Y-m-d H:i:s') : null,
                    'event_time_raw'    => $n['date_time'] !== null ? substr($n['date_time'], 0, 40) : null,
                    'employee_no'       => $n['employee_no'],
                    'major'             => $n['major'],
                    'minor'             => $n['minor'],
                    'verify_mode'       => $n['verify_mode'],
                    'attendance_status' => $n['attendance_status'],
                    'result'            => 'error',
                    'result_detail'     => 'processing',
                    'raw_payload'       => json_encode($rawEvent, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ]);
            } catch (\PDOException $e) {
                // Same serialNo inserted concurrently by a retried push.
                if ($e->getCode() === '23000') {
                    Database::rollback();
                    return ['result' => 'duplicate', 'replay' => true];
                }
                throw $e;
            }

            $outcome = self::apply($device, (int)$eventId, $n, $evt, false, null);

            $upd = ['last_event_at' => date('Y-m-d H:i:s')];
            if ($n['serial_no'] !== null && ($device['last_serial_no'] === null || $n['serial_no'] > (int)$device['last_serial_no'])) {
                $upd['last_serial_no'] = $n['serial_no'];
            }
            Database::update('attendance_devices', $upd, 'id = ?', [$device['id']]);

            Database::commit();
        } catch (\Throwable $e) {
            Database::rollback();
            throw $e;
        }

        self::afterCommit($device, $outcome);
        return self::publicOutcome($outcome) + ['event_id' => (int)$eventId];
    }

    /**
     * Re-run a stored event (HR action): after fixing a staff ID, assigning an
     * unknown scan to an employee, or approving an event older than the window.
     */
    public static function reprocess(int $eventId, int $orgId, ?int $forceEmployeeId = null): array {
        $row = Database::fetchOne(
            'SELECT * FROM device_events WHERE id = ? AND organization_id = ?',
            [$eventId, $orgId]
        );
        if (!$row) return ['result' => 'error', 'detail' => 'Event not found'];
        if (in_array($row['result'], ['check_in', 'check_out'], true)) {
            return ['result' => $row['result'], 'detail' => 'Event was already applied'];
        }
        $device = Database::fetchOne('SELECT * FROM attendance_devices WHERE id = ?', [$row['device_id']]);
        $n = [
            'employee_no' => $row['employee_no'], 'major' => $row['major'] !== null ? (int)$row['major'] : null,
            'minor' => $row['minor'] !== null ? (int)$row['minor'] : null, 'serial_no' => $row['serial_no'],
            'attendance_status' => $row['attendance_status'], 'verify_mode' => $row['verify_mode'],
        ];
        $tz  = self::orgTz($orgId);
        $evt = $row['event_time'] ? new \DateTimeImmutable($row['event_time'], $tz) : null;

        Database::beginTransaction();
        try {
            $outcome = self::apply($device, $eventId, $n, $evt, true, $forceEmployeeId);
            Database::commit();
        } catch (\Throwable $e) {
            Database::rollback();
            throw $e;
        }
        self::afterCommit($device, $outcome);
        return self::publicOutcome($outcome) + ['event_id' => $eventId];
    }

    /** Strip internal-only keys (the employee row) before returning to callers / HTTP. */
    private static function publicOutcome(array $o): array {
        unset($o['employee']);
        return $o;
    }

    // ── Core decision ─────────────────────────────────────────

    /**
     * Decide what an event means and apply it. Must run inside a transaction.
     * Always finishes by writing the outcome onto the device_events row.
     */
    private static function apply(array $device, int $eventId, array $n, ?\DateTimeImmutable $evt,
                                  bool $force, ?int $forceEmployeeId): array {
        $orgId = (int)$device['organization_id'];
        $tz    = self::orgTz($orgId);
        $done  = function (string $result, ?string $detail = null, array $extra = []) use ($eventId): array {
            $fields = [
                'result'        => $result,
                'result_detail' => $detail !== null ? substr($detail, 0, 255) : null,
                'flagged'       => !empty($extra['flagged']) ? 1 : 0,
            ];
            if (array_key_exists('employee_id', $extra))       $fields['employee_id'] = $extra['employee_id'];
            if (array_key_exists('attendance_log_id', $extra)) $fields['attendance_log_id'] = $extra['attendance_log_id'];
            Database::update('device_events', $fields, 'id = ?', [$eventId]);
            return ['result' => $result, 'detail' => $detail] + $extra;
        };

        // 1. Only verified passes count (failed face/card attempts, door events… are kept, not applied).
        $accepted = array_filter(array_map('intval', explode(',', (string)$device['accepted_minors'])));
        if ($n['major'] !== self::MAJOR_ACCESS || !in_array((int)$n['minor'], $accepted, true)) {
            return $done('ignored', "Not a verified pass (major {$n['major']}, minor {$n['minor']})");
        }
        if ($evt === null) {
            return $done('error', 'Event has no readable dateTime');
        }

        // 2. Who scanned?
        if ($forceEmployeeId) {
            $emp = self::loadEmployee($orgId, 'e.id = ?', [$forceEmployeeId]);
        } elseif ($n['employee_no'] !== null) {
            $emp = self::loadEmployee($orgId, 'e.staff_id = ?', [$n['employee_no']]);
        } else {
            return $done('ignored', 'Event carries no Employee No');
        }
        if (!$emp) {
            return $done('unknown_person', "No active employee with staff ID '{$n['employee_no']}' in this organisation");
        }
        $empId = (int)$emp['id'];
        $who   = ['employee_id' => $empId];

        // 3. Too old to apply automatically / clock clearly wrong.
        $now = new \DateTimeImmutable('now', $tz);
        $ageDays = (int)$device['max_event_age_days'];
        if (!$force && $evt < $now->modify("-{$ageDays} days")) {
            return $done('out_of_window', "Scan is older than {$ageDays} days — needs HR approval", $who);
        }
        if ($evt > $now->modify('+10 minutes')) {
            return $done('error', 'Scan time is in the future — check the terminal clock (NTP)', $who + ['flagged' => true]);
        }

        $date = $evt->format('Y-m-d');

        // 4. Approved leave covering that day → never recorded as attendance.
        $leave = Database::fetchOne(
            "SELECT leave_type FROM leave_requests
             WHERE employee_id = ? AND organization_id = ? AND status = 'approved' AND ? BETWEEN start_date AND end_date LIMIT 1",
            [$empId, $orgId, $date]
        );
        if ($leave) {
            return $done('on_leave', 'Scanned while on approved ' . str_replace('_', ' ', $leave['leave_type']) . ' leave', $who + ['flagged' => true]);
        }

        // 5. Which attendance row? Overnight shifts close yesterday's open row in the morning.
        $log = self::findLog($empId, $date);
        if (!empty($emp['is_overnight']) && (!$log || !$log['check_in']) && $evt->format('H:i:s') < (string)$emp['start_time']) {
            $prevDate = $evt->modify('-1 day')->format('Y-m-d');
            $prev = self::findLog($empId, $prevDate);
            if ($prev && $prev['check_in'] && (!$prev['check_out'] || $prev['check_out_source'] === 'device')) {
                $log = $prev;
                $date = $prevDate;
            }
        }

        // 6. Debounce: ignore a repeat scan right after the last applied one.
        $debounce = max(0, (int)$device['debounce_minutes']) * 60;
        if ($log && $debounce > 0) {
            $marks = [$log['check_in'], $log['check_out'], $log['break_started_at'] ?? null, BreakService::lastEnd((int)$log['id'])];
            foreach ($marks as $mark) {
                if (!$mark) continue;
                $diff = abs($evt->getTimestamp() - (new \DateTimeImmutable($mark, $tz))->getTimestamp());
                if ($diff < $debounce) {
                    return $done('duplicate', 'Repeat scan within ' . (int)$device['debounce_minutes'] . ' min of the previous one', $who + ['attendance_log_id' => (int)$log['id']]);
                }
            }
        }

        // 7. Optional breaks (see BreakService). Never applies to someone who doesn't break.
        $brk = self::breakAction($device, $n['attendance_status'], $log, $evt, $tz);
        if ($brk !== null) {
            return self::applyBreak($device, $brk, $log, $evt, $tz, $done, $who);
        }

        // 8. Direction.
        $direction = self::direction($device['direction_mode'], $n['attendance_status'], $log);
        if ($direction === 'in' && $log && $log['check_in']) {
            return $done('duplicate', 'Already clocked in at ' . substr($log['check_in'], 11, 5), $who + ['attendance_log_id' => (int)$log['id']]);
        }
        if ($direction === 'out' && (!$log || !$log['check_in'])) {
            return $done('ignored', 'Clock-out scan with no clock-in that day', $who + ['flagged' => true]);
        }

        return $direction === 'in'
            ? self::applyCheckIn($device, $emp, $log, $date, $evt, $tz, $done, $who)
            : self::applyCheckOut($device, $emp, $log, $evt, $tz, $done, $who);
    }

    private static function direction(string $mode, ?string $status, ?array $log): string {
        if ($mode === 'in_only')  return 'in';
        if ($mode === 'out_only') return 'out';
        if ($mode === 'key' && $status !== null) {
            $s = strtolower($status);
            if (in_array($s, ['checkin', 'overtimein'], true))   return 'in';
            if (in_array($s, ['checkout', 'overtimeout'], true)) return 'out';
        }
        return ($log && $log['check_in']) ? 'out' : 'in';
    }

    /**
     * Is this scan part of an (optional) break? Returns 'start' | 'end' | 'return' | null.
     *   start  — Break Out key pressed on the terminal
     *   end    — Break In key, or any ordinary scan while a break is open
     *   return — auto mode: the previous scan looked like a clock-out, but the person
     *            scanned again before their shift / the org day ended, so they were
     *            only out on a break. The earlier "clock-out" becomes the break.
     */
    private static function breakAction(array $device, ?string $status, ?array $log, \DateTimeImmutable $evt, \DateTimeZone $tz): ?string {
        if (!$log || empty($log['check_in'])) return null;
        $s    = strtolower((string)$status);
        $mode = $device['direction_mode'];

        $canReturn = function () use ($log, $evt, $tz, $mode, $device): bool {
            if ($mode !== 'auto' || empty($log['check_out']) || $log['check_out_source'] !== 'device') return false;
            if ($evt <= new \DateTimeImmutable($log['check_out'], $tz)) return false;
            if (!empty($log['start_time']) && !empty($log['end_time']) && $log['end_time'] <= $log['start_time']) return false; // overnight shift
            $endHm = !empty($log['end_time']) ? substr($log['end_time'], 0, 5) : null;
            if ($endHm === null) {
                $set = self::orgSettings((int)$device['organization_id']);
                $endHm = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)($set['closing_time'] ?? '')) ? $set['closing_time'] : '17:00';
            }
            return $evt < new \DateTimeImmutable($log['date'] . ' ' . $endHm, $tz);
        };

        if ($s === 'breakout') return empty($log['check_out']) ? 'start' : null;
        if ($s === 'breakin')  return !empty($log['break_started_at']) ? 'end' : ($canReturn() ? 'return' : 'end');
        if (!empty($log['break_started_at'])) {
            return ($mode === 'out_only' || $s === 'checkout') ? null : 'end';   // null → clock-out closes the break
        }
        return $canReturn() ? 'return' : null;
    }

    private static function applyBreak(array $device, string $action, array $log, \DateTimeImmutable $evt,
                                       \DateTimeZone $tz, callable $done, array $who): array {
        $at    = $evt->format('Y-m-d H:i:s');
        $devId = (int)$device['id'];
        $base  = $who + ['attendance_log_id' => (int)$log['id'], 'time' => $at];

        if ($action === 'start') {
            $err = BreakService::start($log, $at, 'device', $devId);
            return $err ? $done('ignored', $err, $base) : $done('break_start', 'Break started', $base);
        }
        if ($action === 'end') {
            if (empty($log['break_started_at'])) return $done('ignored', 'Break-in scan without a break-out', $base);
            [$mins] = BreakService::end($log, $at, 'device', $devId);
            return $done('break_end', "Back from a {$mins} min break", $base);
        }

        // 'return': the earlier device clock-out was really the start of a break.
        $from = $log['check_out'];
        $mins = BreakService::record($log, $from, $at, 'device', $devId);
        $inFlags = array_values(array_filter(
            explode('; ', (string)($log['device_flag_reason'] ?? '')),
            fn($f) => $f !== '' && stripos($f, 'Clocked out') !== 0
        ));
        Database::update('attendance_logs', [
            'check_out' => null, 'check_out_lat' => null, 'check_out_lng' => null, 'check_out_photo' => null,
            'check_out_device' => null, 'check_out_source' => null, 'check_out_device_id' => null,
            'work_hours' => null, 'overtime_hours' => 0, 'is_early_departure' => 0,
            'device_flag_reason' => $inFlags ? implode('; ', $inFlags) : null,
        ], 'id = ?', [$log['id']]);
        return $done('break_end', 'Out ' . substr($from, 11, 5) . '–' . $evt->format('H:i') . " ({$mins} min) counted as a break", $base);
    }

    private static function applyCheckIn(array $device, array $emp, ?array $log, string $date,
                                         \DateTimeImmutable $evt, \DateTimeZone $tz, callable $done, array $who): array {
        $orgId    = (int)$device['organization_id'];
        $settings = self::orgSettings($orgId);
        $flags    = [];

        // Org closing time (blanket cutoff for clocking in).
        $closing = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)($settings['closing_time'] ?? '')) ? $settings['closing_time'] : '17:00';
        if ($evt->format('H:i') >= $closing && empty($emp['is_overnight'])) {
            $flags[] = "Clocked in after closing time ({$closing})";
        }

        // Shift already over.
        if (!empty($emp['start_time']) && !empty($emp['end_time'])) {
            $shiftEnd = new \DateTimeImmutable("$date {$emp['end_time']}", $tz);
            if (!empty($emp['is_overnight']) && $evt->format('H:i:s') >= $emp['start_time']) $shiftEnd = $shiftEnd->modify('+1 day');
            if ($evt > $shiftEnd) $flags[] = 'Clocked in after the shift ended (' . substr($emp['end_time'], 0, 5) . ')';
        }

        // Lateness — same priority as the app: shift start + grace, else org late_threshold.
        $isLate = 0;
        if (!empty($emp['start_time']) && $emp['grace_period'] !== null) {
            if (!(!empty($emp['is_overnight']) && $evt->format('H:i:s') < $emp['start_time'])) {
                $cut = (new \DateTimeImmutable("$date {$emp['start_time']}", $tz))->modify('+' . (int)$emp['grace_period'] . ' minutes');
                $isLate = $evt > $cut ? 1 : 0;
            }
        } else {
            $th  = $settings['late_threshold'] ?? '09:30';
            $cut = \DateTimeImmutable::createFromFormat('Y-m-d H:i', "$date $th", $tz);
            $isLate = ($cut && $evt > $cut) ? 1 : 0;
        }

        $fields = [
            'check_in'           => $evt->format('Y-m-d H:i:s'),
            'check_in_lat'       => null,
            'check_in_lng'       => null,
            'check_in_photo'     => null,
            'check_in_device'    => substr('Terminal: ' . $device['name'], 0, 100),
            'check_in_source'    => 'device',
            'check_in_device_id' => $device['id'],
            'is_late'            => $isLate,
            'is_geofence_valid'  => 1,
            'is_remote'          => 0,
            'face_confidence'    => null,
            'status'             => $isLate ? 'late' : 'present',
            'device_flag_reason' => $flags ? substr(implode('; ', $flags), 0, 255) : null,
        ];

        if ($log) {
            // Upgrades a row created by mark_absent (no check_in yet).
            Database::update('attendance_logs', $fields, 'id = ?', [$log['id']]);
            $logId = (int)$log['id'];
        } else {
            $logId = Database::insert('attendance_logs', $fields + [
                'uuid'            => Database::uuid(),
                'organization_id' => $orgId,
                'employee_id'     => $emp['id'],
                'shift_id'        => $emp['shift_id'],
                'date'            => $date,
            ]);
        }

        $detail = $flags ? implode('; ', $flags) : ($isLate ? 'Late arrival' : null);
        return $done('check_in', $detail, $who + [
            'attendance_log_id' => $logId, 'flagged' => (bool)$flags, 'is_late' => (bool)$isLate,
            'time' => $evt->format('Y-m-d H:i:s'), 'employee' => $emp,
        ]);
    }

    private static function applyCheckOut(array $device, array $emp, array $log, \DateTimeImmutable $evt,
                                          \DateTimeZone $tz, callable $done, array $who): array {
        $orgId = (int)$device['organization_id'];
        $date  = $log['date'];
        $in    = new \DateTimeImmutable($log['check_in'], $tz);

        if ($evt <= $in) {
            return $done('ignored', 'Scan is earlier than the clock-in', $who + ['attendance_log_id' => (int)$log['id']]);
        }
        // Never overwrite a later app / HR clock-out with an earlier scan.
        if ($log['check_out'] && $evt <= new \DateTimeImmutable($log['check_out'], $tz)) {
            return $done('duplicate', 'An equal or later clock-out is already recorded (' . substr($log['check_out'], 11, 5) . ')', $who + ['attendance_log_id' => (int)$log['id']]);
        }

        // Keep only check-in flags; check-out flags are recomputed for this (latest) scan.
        $inFlags = array_values(array_filter(
            explode('; ', (string)($log['device_flag_reason'] ?? '')),
            fn($f) => $f !== '' && stripos($f, 'Clocked out') !== 0
        ));
        $outFlags = [];

        // Minimum clock-out time unless an early clock-out was approved.
        $minOut = EarlyCheckoutController::minCheckoutTime($orgId);
        if ($evt->format('Y-m-d') === $date && $evt->format('H:i') < $minOut
            && !EarlyCheckoutController::hasApproval((int)$emp['id'], $orgId, $date)) {
            $outFlags[] = "Clocked out before {$minOut} without an approved early clock-out";
        }

        // Clocking out while on a break ends the break; break time is unpaid.
        $breakMins = BreakService::closeOpenAt($log, $evt->format('Y-m-d H:i:s'), 'device');
        $workHours = BreakService::netHours($log['check_in'], $evt->format('Y-m-d H:i:s'), $breakMins);
        $isEarly = 0;
        $overtime = 0;
        if (!empty($log['end_time'])) {
            $shiftEnd = new \DateTimeImmutable("$date {$log['end_time']}", $tz);
            $shiftStart = !empty($log['start_time']) ? new \DateTimeImmutable("$date {$log['start_time']}", $tz) : $in;
            if ($shiftEnd <= $shiftStart) $shiftEnd = $shiftEnd->modify('+1 day'); // overnight
            $earlyLimit = $shiftEnd->getTimestamp() - ((int)($log['early_departure'] ?? 30) * 60);
            $isEarly = $evt->getTimestamp() < $earlyLimit ? 1 : 0;
            $shiftHours = ($shiftEnd->getTimestamp() - $shiftStart->getTimestamp()) / 3600;
            $overtime = max(0, round($workHours - $shiftHours, 2));
        }

        $allFlags = array_merge($inFlags, $outFlags);
        Database::update('attendance_logs', [
            'check_out'           => $evt->format('Y-m-d H:i:s'),
            'check_out_lat'       => null,
            'check_out_lng'       => null,
            'check_out_photo'     => null,
            'check_out_device'    => substr('Terminal: ' . $device['name'], 0, 100),
            'check_out_source'    => 'device',
            'check_out_device_id' => $device['id'],
            'is_early_departure'  => $isEarly,
            'is_remote'           => 0,
            'work_hours'          => $workHours,
            'overtime_hours'      => $overtime,
            'device_flag_reason'  => $allFlags ? substr(implode('; ', $allFlags), 0, 255) : null,
        ], 'id = ?', [$log['id']]);

        return $done('check_out', $outFlags ? implode('; ', $outFlags) : null, $who + [
            'attendance_log_id' => (int)$log['id'], 'flagged' => (bool)$outFlags,
            'time' => $evt->format('Y-m-d H:i:s'), 'date' => $date, 'employee' => $emp,
            'replaced' => (bool)$log['check_out'],
        ]);
    }

    // ── Side effects (after commit, best-effort) ──────────────

    private static function afterCommit(array $device, array $o): void {
        $orgId = (int)$device['organization_id'];
        $emp   = $o['employee'] ?? null;
        try {
            if ($o['result'] === 'check_in' && $emp && !empty($o['is_late']) && !empty($emp['user_id'])) {
                self::notifyUser($orgId, (int)$emp['user_id'], 'late_arrival', 'Late Arrival',
                    "{$emp['first_name']} {$emp['last_name']} clocked in late at " . substr($o['time'], 11, 5) . " ({$device['name']})");
            }
            if ($o['result'] === 'check_out' && $emp && empty($o['replaced'])) {
                PresenceController::cancelPendingForLog($orgId, (int)$emp['id'], $o['date']);
            }
            // A clock-out flag (e.g. before the minimum clock-out time) stays visible on the
            // record but does not ping HR: in auto mode the scan may turn out to be a break.
            if (!empty($o['flagged']) && $o['result'] !== 'check_out') {
                $name = $emp ? "{$emp['first_name']} {$emp['last_name']}" : 'A scan';
                self::notifyHR($orgId, 'device_scan_flagged', 'Terminal scan needs review',
                    "{$name} at {$device['name']}: " . ($o['detail'] ?? $o['result']));
            }
            if (in_array($o['result'], ['check_in', 'check_out'], true) && $emp) {
                WebhookDispatcher::fire($orgId, 'attendance.' . $o['result'], [
                    'employee_id' => (int)$emp['id'], 'staff_id' => $emp['staff_id'],
                    'time' => $o['time'], 'source' => 'device', 'device' => $device['name'],
                    'attendance_log_id' => $o['attendance_log_id'] ?? null,
                ]);
            }
        } catch (\Throwable $e) {
            error_log('[DeviceEventService] side effect failed: ' . $e->getMessage());
        }
    }

    public static function notifyHR(int $orgId, string $type, string $title, string $msg): void {
        $users = Database::fetchAll(
            "SELECT id FROM users WHERE organization_id = ? AND is_active = 1 AND role IN ('org_admin','hr_manager')",
            [$orgId]
        );
        foreach ($users as $u) self::notifyUser($orgId, (int)$u['id'], $type, $title, $msg);
    }

    private static function notifyUser(int $orgId, int $userId, string $type, string $title, string $msg): void {
        Database::insert('notifications', [
            'uuid' => Database::uuid(), 'organization_id' => $orgId, 'user_id' => $userId,
            'type' => $type, 'title' => $title, 'message' => substr($msg, 0, 1000),
        ]);
    }

    // ── Lookups ───────────────────────────────────────────────

    private static function loadEmployee(int $orgId, string $where, array $params): ?array {
        return Database::fetchOne(
            "SELECT e.*, s.start_time, s.end_time, s.grace_period, s.is_overnight, s.early_departure
             FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id
             WHERE $where AND e.organization_id = ? AND e.is_active = 1 LIMIT 1",
            array_merge($params, [$orgId])
        );
    }

    private static function findLog(int $empId, string $date): ?array {
        return Database::fetchOne(
            'SELECT al.*, s.start_time, s.end_time, s.early_departure
             FROM attendance_logs al LEFT JOIN shifts s ON s.id = al.shift_id
             WHERE al.employee_id = ? AND al.date = ? FOR UPDATE',
            [$empId, $date]
        );
    }

    private static array $tzCache = [];
    public static function orgTz(int $orgId): \DateTimeZone {
        if (!isset(self::$tzCache[$orgId])) {
            $row = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
            try { self::$tzCache[$orgId] = new \DateTimeZone($row['timezone'] ?? APP_TIMEZONE); }
            catch (\Throwable $e) { self::$tzCache[$orgId] = new \DateTimeZone(APP_TIMEZONE); }
        }
        return self::$tzCache[$orgId];
    }

    private static function orgSettings(int $orgId): array {
        $row = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
        return $row ? (json_decode($row['settings'] ?? '{}', true) ?? []) : [];
    }

    /** Device dateTime (ISO-8601, usually with offset) → org-local time. No offset = already org-local. */
    public static function eventTime(?string $raw, \DateTimeZone $tz): ?\DateTimeImmutable {
        if ($raw === null || trim($raw) === '') return null;
        try {
            $dt = new \DateTimeImmutable(trim($raw), $tz);
        } catch (\Throwable $e) {
            return null;
        }
        return $dt->setTimezone($tz);
    }
}
