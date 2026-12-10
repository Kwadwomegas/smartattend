<?php
// ============================================================
// SmartAttend — Attendance Controller
// ============================================================

class AttendanceController {

    private static ?array $qrBody = null;

    /**
     * Get today's date in the organization's configured timezone.
     */
    private static function orgToday(int $orgId): string {
        $orgRow = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
        $tz     = new \DateTimeZone($orgRow['timezone'] ?? APP_TIMEZONE);
        return (new \DateTime('now', $tz))->format('Y-m-d');
    }

    // POST /api/attendance/check-in
    public static function checkIn(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        // qrCheckIn() pre-parses the body (php://input is already consumed there)
        $viaQr = self::$qrBody !== null;
        $body  = self::$qrBody ?? (json_decode(file_get_contents('php://input'), true) ?? []);
        self::$qrBody = null;

        // FIX #1 (IDOR): employees can only clock in for themselves.
        // Derive employee_id from the JWT so a client-supplied value cannot
        // be used to record attendance on behalf of a different employee.
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self) Response::notFound('Employee profile not found');
            $body['employee_id'] = $self['id'];
        }

        // HR Manual Override — API contract:
        //   body.is_manual_override = true  (boolean)
        //   Allowed roles: hr_manager, org_admin, super_admin
        //   Effect: skips face_photo and face_confidence validation entirely.
        //   Logged in check_in_device as "[HR Override by user X]".
        //   All other roles (employee, supervisor) must present real biometric data.
        $hrOverrideRoles = ['hr_manager', 'org_admin', 'super_admin'];
        $isManualOverride = !empty($body['is_manual_override'])
            && in_array(AuthMiddleware::role(), $hrOverrideRoles, true);
        // A face scan only ever clocks in the person holding the phone — even for HR roles.
        if (!$isManualOverride) self::requireOwnRecord($orgId, $body);

        // SECURITY: every non-override clock-in MUST carry a real biometric match
        // score from the client face-recognition engine. There is no "photo only"
        // bypass — attendance can never be recorded without a verified face match
        // at or above FACE_CONFIDENCE_THRESHOLD. (HR manual override is a separate,
        // role-restricted, fully-audited path.)
        //
        // Nothing the client says about the face is trusted: it sends the photo
        // (plus up to 2 extra frames, face_frames) and the SERVER finds and
        // recognises the face itself (FaceMatcher::assess → ArcFace).
        $faceRequired = $isManualOverride ? '' : 'required';
        $v = Validator::make($body, [
            'employee_id'    => 'required|numeric',
            'latitude'       => 'required|numeric',
            'longitude'      => 'required|numeric',
            'face_photo'     => $faceRequired,
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $empId = (int)$body['employee_id'];
        $today = self::orgToday($orgId);

        // Get employee + shift
        $employee = Database::fetchOne(
            'SELECT e.*, s.start_time, s.end_time, s.grace_period, s.is_overnight
             FROM employees e
             LEFT JOIN shifts s ON s.id = e.shift_id
             WHERE e.id = ? AND e.organization_id = ? AND e.is_active = 1',
            [$empId, $orgId]
        );
        if (!$employee) Response::notFound('Employee not found');

        // ── On-leave block ──
        // An employee with approved leave covering today may NOT clock in. If they
        // actually need to work, HR must cancel/reject the leave first.
        $leave = self::approvedLeaveToday($empId, $orgId, $today);
        if ($leave) {
            Response::error(
                'You are on approved ' . str_replace('_', ' ', $leave['leave_type']) .
                ' leave today (' . $leave['start_date'] . ' to ' . $leave['end_date'] .
                '). You cannot clock in while on leave. Contact HR if this is a mistake.',
                403
            );
        }

        // ── Temporary field-assignment permission ──
        // An approved field-attendance request for today temporarily authorises
        // this (non-field) employee to clock in/out outside their geofence.
        $fieldReq   = self::approvedFieldRequest($empId, $orgId, $today);
        $fieldReqId = $fieldReq['id'] ?? null;

        // ── Universal location: capture the reverse-geocoded address + accuracy for
        //    EVERY clock-in (office or field), whenever the client provides it. ──
        $checkInAddress  = isset($body['location_address'])  ? substr(trim($body['location_address']), 0, 500) : null;
        $checkInAccuracy = isset($body['location_accuracy']) ? (float)$body['location_accuracy'] : null;

        // Prevent duplicate check-in
        $existing = Database::fetchOne(
            'SELECT id, check_in FROM attendance_logs WHERE employee_id = ? AND date = ?',
            [$empId, $today]
        );
        if ($existing && $existing['check_in']) {
            Response::error('Already checked in today at ' . $existing['check_in'], 409);
        }

        // ── Resolve "now" in the organisation's timezone ──
        // (also reused by the lateness calculation further down).
        $orgRow    = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
        $tz        = new \DateTimeZone($orgRow['timezone'] ?? APP_TIMEZONE);
        $nowDT     = new \DateTime('now', $tz);
        $checkInDT = $nowDT->format('Y-m-d H:i:s');

        // ── Organization closing-time enforcement ──
        // Blanket cutoff for ALL staff, regardless of shift: once the org's daily
        // closing time has passed, nobody who hasn't already clocked in today may
        // do so — the working day is over. This is separate from (and generally
        // stricter for shift-less staff than) the per-shift check below, which
        // only applies to employees with an assigned shift. HR manual overrides
        // bypass this, like face verification and the shift-window check.
        if (!$isManualOverride) {
            $orgSettingsRow = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
            $orgSettings    = $orgSettingsRow ? (json_decode($orgSettingsRow['settings'] ?? '{}', true) ?? []) : [];
            $closingTimeRaw = $orgSettings['closing_time'] ?? '17:00';
            $closingTime    = preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)$closingTimeRaw) ? $closingTimeRaw : '17:00';
            $closingCutoff  = \DateTime::createFromFormat('Y-m-d H:i', "$today $closingTime", $tz);
            if ($closingCutoff && $nowDT >= $closingCutoff) {
                Response::error(
                    "The organization's closing time ({$closingTime}) has passed. " .
                    'You can no longer clock in today. Contact HR if this is a mistake.',
                    403
                );
            }
        }

        // ── Shift-window enforcement ──
        // An employee with an assigned shift may not clock in once that shift has
        // already ended. Overnight shifts (end earlier than start) roll their end
        // into the next calendar day. HR manual overrides bypass this, like face.
        if (!$isManualOverride && !empty($employee['start_time']) && !empty($employee['end_time'])) {
            $shiftEnd = \DateTime::createFromFormat('Y-m-d H:i:s', "$today {$employee['end_time']}", $tz);
            if ($shiftEnd) {
                if (!empty($employee['is_overnight']) && $nowDT->format('H:i:s') >= $employee['start_time']) {
                    // Evening portion of an overnight shift → it ends tomorrow.
                    $shiftEnd->modify('+1 day');
                }
                if ($nowDT > $shiftEnd) {
                    Response::error(
                        'Your shift (' . substr($employee['start_time'], 0, 5) . '–' . substr($employee['end_time'], 0, 5) .
                        ') has already ended, so you can no longer clock in for it. ' .
                        'Submit a correction request if this is a mistake.',
                        403
                    );
                }
            }
        }

        // Geofence validation
        // Inside a configured zone → normal on-site check-in.
        // Outside a zone → BLOCKED, unless the employee is either:
        //   • a permanent field worker (is_field_worker = 1), or
        //   • covered by an approved field-attendance request for today.
        // NOTE: the standing "can_remote" permission does NOT bypass the geofence
        // — off-site clock-in must be explicitly authorised via field attendance.
        $geo = self::geofenceCheck(
            $orgId, $employee['branch_id'],
            (float)$body['latitude'], (float)$body['longitude']
        );
        $insideGeofence = $geo['inside'];
        $isRemote = 0;
        if (!$insideGeofence) {
            $allowedOutside = $fieldReq || !empty($employee['is_field_worker']);
            if (!$allowedOutside) {
                // Tell the user HOW far out they are so they can tell GPS drift from
                // a wrong zone centre / radius.
                $detail = ($geo['distance'] !== null && $geo['radius'] !== null)
                    ? " You are about {$geo['distance']} m from the nearest zone" .
                      ($geo['name'] ? " ({$geo['name']})" : '') . ", but the allowed radius is {$geo['radius']} m."
                    : '';
                Response::json([
                    'success'        => false,
                    'message'        => "You are outside the allowed check-in zone.{$detail} To work off-site, submit a Field Attendance request for HR approval.",
                    'code'           => 'OUTSIDE_GEOFENCE',
                    'distance'       => $geo['distance'],
                    'radius'         => $geo['radius'],
                ], 403);
            }
            // Authorised off-site (field worker or approved field assignment).
            $isRemote = 1;
        }

        // Face confidence + photo
        // HR manual overrides skip biometric verification entirely; all other roles must pass.
        if ($isManualOverride) {
            $confidence = null;
            $photoPath  = null;
        } else {
            // SECURITY: the match result is computed HERE, server-side, from the
            // stored descriptor — never taken from a client-reported number.
            // The browser also runs its own comparison for responsive UI, but a
            // direct API call could otherwise fabricate any face_confidence value.
            // FaceMatcher::assess adds replay, wrong-person and server photo checks.
            $faceCheck  = self::faceGate($empId, $orgId, $body, $employee, $viaQr ? 'qr' : 'check_in');
            $confidence = $faceCheck['similarity'];
            $photoPath = Upload::savePhoto($body['face_photo'], "checkin_{$empId}_{$today}");
        }

        // Determine if late
        // Priority: shift start_time + grace_period  >  org-wide late_threshold  >  never
        $isLate    = 0;
        // $orgRow, $tz, $nowDT and $checkInDT were resolved above (shift-window check).

        if ($employee['start_time'] && $employee['grace_period'] !== null) {
            // Shift assigned — use shift start + grace period
            $shiftStart  = strtotime("$today {$employee['start_time']}");
            // Overnight shifts (e.g. 22:00–06:00): if the current time is before
            // the shift start on the same calendar day, the employee likely started
            // yesterday. In that case, don't mark as late — they're in the middle
            // of an overnight shift that spans midnight.
            if (!empty($employee['is_overnight']) && $nowDT->format('H:i:s') < $employee['start_time']) {
                $isLate = 0;
                // Shift start was yesterday — adjust for grace period reference
                $shiftStart  = strtotime("-1 day $today {$employee['start_time']}");
                $graceCutoff = $shiftStart + ((int)$employee['grace_period'] * 60);
            } else {
                $graceCutoff = $shiftStart + ((int)$employee['grace_period'] * 60);
                $isLate      = (time() > $graceCutoff) ? 1 : 0;
            }
        } else {
            // No shift — fall back to org-wide late threshold (default 09:30)
            $orgSettings   = Database::fetchOne('SELECT settings FROM organizations WHERE id = ?', [$orgId]);
            $settings      = $orgSettings ? (json_decode($orgSettings['settings'] ?? '{}', true) ?? []) : [];
            $lateThreshold = $settings['late_threshold'] ?? '09:30';
            $cutoff        = strtotime("$today $lateThreshold");
            $isLate        = (time() > $cutoff) ? 1 : 0;
        }

        // Upsert attendance log
        // is_remote is determined by the server's geofence check above — never trusted from client
        if ($existing) {
            $updateFields = [
                'check_in'         => $checkInDT,
                'check_in_lat'     => $body['latitude'],
                'check_in_lng'     => $body['longitude'],
                'check_in_photo'   => $photoPath,
                'check_in_device'  => $isManualOverride
                    ? '[HR Override by user ' . AuthMiddleware::userId() . ']'
                    : substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 100),
                'check_in_source'  => $isManualOverride ? 'hr_override' : ($viaQr ? 'qr' : 'app'),
                'is_late'          => $isLate,
                'is_geofence_valid'=> $insideGeofence ? 1 : 0,
                'face_confidence'  => $confidence,
                'status'           => $isLate ? 'late' : 'present',
                'is_remote'        => $isRemote,
            ];
            if ($checkInAddress !== null)  $updateFields['check_in_address']  = $checkInAddress;
            if ($checkInAccuracy !== null) $updateFields['check_in_accuracy'] = $checkInAccuracy;
            if ($fieldReqId)               $updateFields['field_request_id']  = $fieldReqId;
            Database::update('attendance_logs', $updateFields, 'id = ?', [$existing['id']]);
            $logId = $existing['id'];
        } else {
            $uuid  = Database::uuid();
            $insertFields = [
                'uuid'             => $uuid,
                'organization_id'  => $orgId,
                'employee_id'      => $empId,
                'shift_id'         => $employee['shift_id'],
                'date'             => $today,
                'check_in'         => $checkInDT,
                'check_in_lat'     => $body['latitude'],
                'check_in_lng'     => $body['longitude'],
                'check_in_photo'   => $photoPath,
                'check_in_device'  => $isManualOverride
                    ? '[HR Override by user ' . AuthMiddleware::userId() . ']'
                    : substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 100),
                'check_in_source'  => $isManualOverride ? 'hr_override' : ($viaQr ? 'qr' : 'app'),
                'is_late'          => $isLate,
                'is_geofence_valid'=> $insideGeofence ? 1 : 0,
                'face_confidence'  => $confidence,
                'status'           => $isLate ? 'late' : 'present',
                'is_remote'        => $isRemote,
            ];
            if ($checkInAddress !== null)  $insertFields['check_in_address']  = $checkInAddress;
            if ($checkInAccuracy !== null) $insertFields['check_in_accuracy'] = $checkInAccuracy;
            if ($fieldReqId)               $insertFields['field_request_id']  = $fieldReqId;
            try {
                $logId = Database::insert('attendance_logs', $insertFields);
            } catch (\PDOException $e) {
                // uq_att_emp_date unique constraint: a concurrent request already
                // created today's row between our duplicate-check and this insert.
                // Surface the same friendly 409 the sequential path returns.
                if ($e->getCode() === '23000') {
                    Response::error('Already checked in today', 409);
                }
                throw $e;
            }
        }

        if (!$isManualOverride) {
            self::afterFace($orgId, $employee, (int)$logId, $viaQr ? 'qr' : 'check_in', $body, $faceCheck, $today);
        }

        // Schedule randomized mid-shift presence checks (best-effort: never block
        // the clock-in if this fails). Skipped for HR manual overrides since the
        // employee isn't the one operating the app.
        if (!$isManualOverride) {
            try {
                PresenceController::scheduleForLog($orgId, $employee, (int)$logId, $today, $nowDT, $tz);
            } catch (\Throwable $e) { /* non-critical */ }
        }

        // Fire notification if late
        if ($isLate) {
            self::notify($orgId, $employee['user_id'], 'late_arrival',
                'Late Arrival', "{$employee['first_name']} {$employee['last_name']} checked in late at " . date('H:i'));
        }

        $responseData = [
            'log_id'         => $logId,
            'check_in'       => $checkInDT,
            'is_late'        => (bool)$isLate,
            'is_remote'      => (bool)$isRemote,
            'geo_valid'      => (bool)$insideGeofence,
            'status'         => $isLate ? 'late' : 'present',
            'is_field_worker'=> (bool)($employee['is_field_worker'] ?? false),
            'is_field_assignment' => (bool)$fieldReq,
        ];
        if ($checkInAddress !== null) $responseData['location_address'] = $checkInAddress;
        $checkInMsg = $fieldReq
            ? 'Field check-in recorded'
            : ($isRemote ? 'Remote check-in recorded' : 'Check-in recorded successfully');
        Response::success($responseData, $checkInMsg);
    }

    // POST /api/attendance/check-out
    public static function checkOut(): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        // FIX #1 (IDOR): mirror the check-in guard — employees can only
        // clock out for themselves.
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne(
                'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]
            );
            if (!$self) Response::notFound('Employee profile not found');
            $body['employee_id'] = $self['id'];
        }

        // Peek at override flag early so we can adjust validation rules.
        $hrOverrideRolesEarly = ['hr_manager', 'org_admin', 'super_admin'];
        $isOverrideEarly = !empty($body['is_manual_override'])
            && in_array(AuthMiddleware::role(), $hrOverrideRolesEarly, true);
        if (!$isOverrideEarly) self::requireOwnRecord($orgId, $body);

        // SECURITY: real biometric match score required for every non-override
        // clock-out. The server recognises the face in the photo itself
        // (FaceMatcher::assess) rather than trusting anything the client reports.
        $v = Validator::make($body, [
            'employee_id'    => 'required|numeric',
            'latitude'       => 'required|numeric',
            'longitude'      => 'required|numeric',
            'face_photo'     => $isOverrideEarly ? '' : 'required',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        $empId = (int)$body['employee_id'];
        $today = self::orgToday($orgId);

        // ── On-leave block (mirror check-in) ──
        $leave = self::approvedLeaveToday($empId, $orgId, $today);
        if ($leave) {
            Response::error(
                'You are on approved ' . str_replace('_', ' ', $leave['leave_type']) .
                ' leave today. You cannot clock out while on leave. Contact HR if this is a mistake.',
                403
            );
        }

        $log = Database::fetchOne(
            'SELECT al.*, s.start_time, s.end_time, s.early_departure,
                    e.branch_id, e.can_remote, e.is_field_worker
             FROM attendance_logs al
             LEFT JOIN shifts s ON s.id = al.shift_id
             JOIN employees e ON e.id = al.employee_id
             WHERE al.employee_id = ? AND al.date = ? AND al.organization_id = ?',
            [$empId, $today, $orgId]
        );

        // Was this attendance authorised by an approved field assignment? If so,
        // the check-out is allowed off-site regardless of the geofence (the
        // employee must be able to close out the day they were approved for).
        $fieldReqId = $log['field_request_id'] ?? null;

        if (!$log) Response::error('No check-in found for today', 400);
        if ($log['check_out']) Response::error('Already checked out today', 409);

        // Face confidence validation — same override logic as check-in
        $hrOverrideRoles  = ['hr_manager', 'org_admin', 'super_admin'];
        $isManualOverride = !empty($body['is_manual_override'])
            && in_array(AuthMiddleware::role(), $hrOverrideRoles, true);

        // ── Minimum clock-out time ──
        // Staff may only clock out after the org's min_checkout_time (default 16:00).
        // To leave earlier they need an approved early-checkout request for today.
        // HR manual overrides bypass this rule.
        if (!$isManualOverride) {
            $minCheckout = EarlyCheckoutController::minCheckoutTime($orgId);
            $tzRow = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
            $nowHm = (new \DateTime('now', new \DateTimeZone($tzRow['timezone'] ?? APP_TIMEZONE)))->format('H:i');
            if ($nowHm < $minCheckout && !EarlyCheckoutController::hasApproval($empId, $orgId, $today)) {
                Response::json([
                    'success'           => false,
                    'message'           => "You can only clock out after {$minCheckout}. To leave earlier, submit an Early Clock-Out request for HR approval.",
                    'code'              => 'EARLY_CHECKOUT_NOT_ALLOWED',
                    'min_checkout_time' => $minCheckout,
                ], 403);
            }
        }

        if ($isManualOverride) {
            $outConfidence    = null;
            $checkoutPhotoPath = null;
        } else {
            // SECURITY: server-computed match, not a client-reported number —
            // see the identical note in checkIn() above.
            $outEmp   = Database::fetchOne('SELECT id, first_name, last_name FROM employees WHERE id = ?', [$empId]) ?: ['id' => $empId];
            $outCheck = self::faceGate($empId, $orgId, $body, $outEmp, 'check_out');
            $outConfidence = $outCheck['similarity'];
        }

        // Geofence validation — mirrors check-in logic. Outside the zone is only
        // permitted for permanent field workers or an approved field assignment
        // (the field_request_id captured at check-in). can_remote does NOT bypass.
        $outGeo = self::geofenceCheck(
            $orgId, $log['branch_id'],
            (float)$body['latitude'], (float)$body['longitude']
        );
        $outInsideGeofence = $outGeo['inside'];
        if (!$outInsideGeofence && empty($log['is_field_worker']) && !$fieldReqId) {
            $detail = ($outGeo['distance'] !== null && $outGeo['radius'] !== null)
                ? " You are about {$outGeo['distance']} m from the nearest zone, but the allowed radius is {$outGeo['radius']} m."
                : '';
            Response::error(
                "You are outside the allowed check-out zone.{$detail} To clock out off-site you need an approved Field Attendance request.",
                403
            );
        }
        // Track live remote status at check-out time (overwrites the check-in value
        // for employees who change location mid-day — e.g. came in, left early remotely).
        $checkoutIsRemote = $outInsideGeofence ? 0 : 1;

        // ── Universal location: capture address + accuracy for EVERY clock-out. ──
        $checkOutAddress  = isset($body['location_address'])  ? substr(trim($body['location_address']), 0, 500) : null;
        $checkOutAccuracy = isset($body['location_accuracy']) ? (float)$body['location_accuracy'] : null;

        $orgRow2           = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
        $tz2               = new \DateTimeZone($orgRow2['timezone'] ?? APP_TIMEZONE);
        $checkOutDT        = (new \DateTime('now', $tz2))->format('Y-m-d H:i:s');
        $checkoutPhotoPath = $isManualOverride
            ? null
            : Upload::savePhoto($body['face_photo'], "checkout_{$empId}_{$today}");
        $isEarlyDep   = 0;
        $workHours    = 0;
        $overtimeHours= 0;

        if ($log['check_in']) {
            // FIX #21: derive work hours from the recorded timestamps — not from
            // time() which can drift a few seconds from $checkOutDT.
            $checkInTime  = strtotime($log['check_in']);
            $checkOutTime = strtotime($checkOutDT);
            // Optional breaks: clocking out mid-break ends it; break time is unpaid.
            $breakMins    = BreakService::closeOpenAt($log, $checkOutDT, $isManualOverride ? 'hr_override' : 'app');
            $workHours    = BreakService::netHours($log['check_in'], $checkOutDT, $breakMins);

            if ($log['end_time']) {
                $shiftEnd = strtotime("$today {$log['end_time']}");
                $earlyLimit = $shiftEnd - ((int)($log['early_departure'] ?? 30) * 60);
                $isEarlyDep = ($checkOutTime < $earlyLimit) ? 1 : 0;

                // start_time already fetched in the initial JOIN — no extra query needed
                $shiftStart    = $log['start_time']
                    ? strtotime("$today {$log['start_time']}")
                    : strtotime($log['check_in']);
                $shiftDuration = ($shiftEnd - $shiftStart) / 3600;

                $overtimeHours = max(0, round($workHours - $shiftDuration, 2));
            }
        }

        $checkOutFields = [
            'check_out'          => $checkOutDT,
            'check_out_lat'      => $body['latitude'],
            'check_out_lng'      => $body['longitude'],
            'check_out_photo'    => $checkoutPhotoPath,
            'check_out_device'   => $isManualOverride
                ? '[HR Override by user ' . AuthMiddleware::userId() . ']'
                : substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 100),
            'check_out_source'   => $isManualOverride ? 'hr_override' : 'app',
            'check_out_device_id'=> null,
            'is_early_departure' => $isEarlyDep,
            'is_remote'          => $checkoutIsRemote,
            'work_hours'         => $workHours,
            'overtime_hours'     => $overtimeHours,
            'face_confidence'    => $outConfidence,
        ];
        if ($checkOutAddress !== null)  $checkOutFields['check_out_address']  = $checkOutAddress;
        if ($checkOutAccuracy !== null) $checkOutFields['check_out_accuracy'] = $checkOutAccuracy;
        Database::update('attendance_logs', $checkOutFields, 'id = ?', [$log['id']]);
        if (!$isManualOverride) self::afterFace($orgId, $outEmp, (int)$log['id'], 'check_out', $body, $outCheck, $today);

        // The employee legitimately clocked out → cancel any still-pending
        // presence checks scheduled for the rest of the (now-ended) shift.
        try {
            PresenceController::cancelPendingForLog($orgId, (int)$log['employee_id'], $today);
        } catch (\Throwable $e) { /* non-critical */ }

        Response::success([
            'check_out'     => $checkOutDT,
            'work_hours'    => $workHours,
            'overtime_hours'=> $overtimeHours,
            'is_early'      => (bool)$isEarlyDep,
        ], 'Check-out recorded successfully');
    }

    // POST /attendance/break/start  |  POST /attendance/break/end
    // Optional breaks. Employees act on themselves; HR may pass employee_id.
    public static function breakStart(): void { self::breakAction('start'); }
    public static function breakEnd(): void   { self::breakAction('end'); }

    // GET /attendance/break/window → {start:'HH:MM', end:'HH:MM'} or null (no restriction).
    // Display only; BreakService::start() enforces it.
    public static function breakWindow(): void {
        AuthMiddleware::requireAny();
        $w = BreakService::window(AuthMiddleware::orgId());
        Response::success($w ? ['start' => $w[0], 'end' => $w[1]] : null);
    }

    private static function breakAction(string $action): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];
        $isHR  = in_array(AuthMiddleware::role(), ['hr_manager', 'org_admin', 'super_admin'], true);

        if ($isHR && !empty($body['employee_id'])) {
            $emp = Database::fetchOne('SELECT id FROM employees WHERE id = ? AND organization_id = ? AND is_active = 1',
                [(int)$body['employee_id'], $orgId]);
        } else {
            $emp = Database::fetchOne('SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
                [AuthMiddleware::userId(), $orgId]);
        }
        if (!$emp) Response::notFound('Employee profile not found');

        $today = self::orgToday($orgId);
        $now   = (new \DateTime('now', new \DateTimeZone(
            Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId])['timezone'] ?? APP_TIMEZONE
        )))->format('Y-m-d H:i:s');
        $source = ($isHR && !empty($body['employee_id'])) ? 'hr_override' : 'app';

        Database::beginTransaction();
        try {
            $log = Database::fetchOne(
                'SELECT * FROM attendance_logs WHERE employee_id = ? AND date = ? AND organization_id = ? FOR UPDATE',
                [$emp['id'], $today, $orgId]
            );
            if (!$log || !$log['check_in']) { Database::rollback(); Response::error('Clock in before starting a break', 409); }

            if ($action === 'start') {
                $err = BreakService::start($log, $now, $source);
                if ($err) { Database::rollback(); Response::error($err, 409); }
                Database::commit();
                Response::success(['break_started_at' => $now], 'Break started — tap End Break when you are back');
            }
            [$mins, $err] = BreakService::end($log, $now, $source);
            if ($err) { Database::rollback(); Response::error($err, 409); }
            Database::commit();
            $total = (int)$log['break_minutes'] + $mins;
            Response::success(['break_minutes' => $mins, 'total_break_minutes' => $total], "Welcome back — {$mins} min break recorded");
        } catch (\Throwable $e) {
            if (Database::getInstance()->inTransaction()) Database::rollback();
            throw $e;
        }
    }

    // GET /api/attendance
    public static function index(): void {
        AuthMiddleware::requireSupervisor();
        $orgId  = AuthMiddleware::orgId();
        $page   = max(1, (int)($_GET['page'] ?? 1));
        $limit  = min((int)($_GET['limit'] ?? DEFAULT_PER_PAGE), MAX_PER_PAGE);
        $offset = ($page - 1) * $limit;
        $date   = $_GET['date']   ?? date('Y-m-d');
        $branchId  = $_GET['branch_id']  ?? null;
        $deptId    = $_GET['dept_id']    ?? null;
        $status    = $_GET['status']     ?? null;
        $search    = $_GET['search']     ?? null;

        $where  = ['al.organization_id = ?'];
        $params = [$orgId];

        if ($date) { $where[] = 'al.date = ?'; $params[] = $date; }
        if ($branchId) { $where[] = 'e.branch_id = ?'; $params[] = $branchId; }
        if ($deptId) { $where[] = 'e.department_id = ?'; $params[] = $deptId; }
        if ($status) { $where[] = 'al.status = ?'; $params[] = $status; }
        if ($search) {
            $where[] = "(e.first_name LIKE ? OR e.last_name LIKE ? OR e.staff_id LIKE ?)";
            $params  = array_merge($params, ["%$search%", "%$search%", "%$search%"]);
        }

        // Field worker filter
        $fieldWorker = $_GET['field_worker'] ?? null;
        if ($fieldWorker !== null) {
            $where[]  = 'e.is_field_worker = ?';
            $params[] = (int)$fieldWorker;
        }

        $whereSQL = implode(' AND ', $where);

        $total = (int)Database::fetchOne(
            "SELECT COUNT(*) AS cnt FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             WHERE $whereSQL", $params
        )['cnt'];

        $rows = Database::fetchAll(
            "SELECT al.*, e.first_name, e.last_name, e.staff_id, e.photo,
                    e.is_field_worker,
                    d.name AS dept_name, b.name AS branch_name
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             LEFT JOIN branches b ON b.id = e.branch_id
             WHERE $whereSQL
             ORDER BY al.check_in DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // GET /api/attendance/today-summary
    public static function todaySummary(): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();
        $today = self::orgToday($orgId);

        $summary = Database::fetchOne(
            "SELECT
                COUNT(DISTINCT e.id)                                                AS total_employees,
                SUM(CASE WHEN al.status IN ('present','late') THEN 1 ELSE 0 END)   AS present,
                SUM(CASE WHEN al.status = 'absent' OR al.id IS NULL THEN 1 ELSE 0 END) AS absent,
                SUM(CASE WHEN al.status = 'late' THEN 1 ELSE 0 END)                AS late,
                SUM(CASE WHEN al.status = 'on_leave' THEN 1 ELSE 0 END)            AS on_leave,
                SUM(CASE WHEN al.is_remote = 1 THEN 1 ELSE 0 END)                  AS remote,
                SUM(CASE WHEN al.check_in IS NOT NULL AND al.check_out IS NULL THEN 1 ELSE 0 END) AS checked_in_only
             FROM employees e
             LEFT JOIN attendance_logs al ON al.employee_id = e.id AND al.date = ?
             WHERE e.organization_id = ? AND e.is_active = 1",
            [$today, $orgId]
        );

        Response::success($summary);
    }

    // GET /api/attendance/employee/{id}
    public static function employeeHistory(int $empId): void {
        AuthMiddleware::requireAny();
        $orgId = AuthMiddleware::orgId();
        $page  = max(1, (int)($_GET['page'] ?? 1));
        $limit = min((int)($_GET['limit'] ?? 30), 100);
        $offset= ($page - 1) * $limit;
        $from  = $_GET['from'] ?? date('Y-m-01');
        $to    = $_GET['to']   ?? date('Y-m-d');

        // Employees can only see their own (unless supervisor+)
        if (AuthMiddleware::role() === 'employee') {
            $self = Database::fetchOne('SELECT id FROM employees WHERE user_id = ?', [AuthMiddleware::userId()]);
            if (!$self || (int)$self['id'] !== $empId) Response::forbidden();
        }

        $total = (int)Database::fetchOne(
            'SELECT COUNT(*) AS cnt FROM attendance_logs
             WHERE employee_id = ? AND organization_id = ? AND date BETWEEN ? AND ?',
            [$empId, $orgId, $from, $to]
        )['cnt'];

        $rows = Database::fetchAll(
            'SELECT * FROM attendance_logs
             WHERE employee_id = ? AND organization_id = ? AND date BETWEEN ? AND ?
             ORDER BY date DESC LIMIT ? OFFSET ?',
            [$empId, $orgId, $from, $to, $limit, $offset]
        );

        Response::paginated($rows, $total, $page, $limit);
    }

    // PATCH /api/attendance/{id}/correct
    public static function correct(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $log = Database::fetchOne(
            'SELECT * FROM attendance_logs WHERE id = ? AND organization_id = ?', [$id, $orgId]);
        if (!$log) Response::notFound('Attendance record not found');

        $allowed = ['check_in', 'check_out', 'status', 'is_late', 'is_early_departure',
                    'work_hours', 'overtime_hours', 'notes', 'is_remote'];
        $updateData = [];
        foreach ($allowed as $field) {
            if (array_key_exists($field, $body)) {
                $updateData[$field] = $body[$field];
            }
        }

        if (empty($updateData)) Response::error('No fields to update', 400);

        // Recalculate work hours if both times provided
        if (isset($updateData['check_in']) && isset($updateData['check_out'])) {
            $in  = strtotime($updateData['check_in']);
            $out = strtotime($updateData['check_out']);
            if ($out > $in) {
                $updateData['work_hours'] = BreakService::netHours($updateData['check_in'], $updateData['check_out'], (int)($log['break_minutes'] ?? 0));
            }
        }

        $updateData['verified_by'] = AuthMiddleware::userId();

        Database::update('attendance_logs', $updateData, 'id = ?', [$id]);

        // Audit log
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'attendance.correct',
            'model'           => 'attendance_logs',
            'model_id'        => $id,
            'old_values'      => json_encode(array_intersect_key($log, array_flip($allowed))),
            'new_values'      => json_encode($updateData),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);

        Response::success(null, 'Attendance record corrected successfully');
    }

    // POST /api/attendance/face-fail
    // Logs a failed face-recognition attempt for security auditing.
    // Called client-side whenever openVerification() returns matched:false.
    public static function logFaceFail(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];

        // Whitelist reason codes so only known values enter the audit log
        $validReasons = [
            'no_face', 'no_match', 'multiple_faces',
            'poor_quality', 'liveness_failed', 'timeout', 'camera_error',
        ];
        $reason = in_array($body['reason'] ?? '', $validReasons, true)
            ? $body['reason']
            : 'unknown';

        $action = in_array($body['action'] ?? '', ['check_in', 'check_out'], true)
            ? $body['action']
            : 'check_in';

        $empId = isset($body['employee_id']) ? (int)$body['employee_id'] : null;

        // Verify the employee belongs to this org (prevents logging for another org)
        if ($empId) {
            $emp = Database::fetchOne(
                'SELECT id FROM employees WHERE id = ? AND organization_id = ?',
                [$empId, $orgId]
            );
            if (!$emp) $empId = null;
        }

        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => 'face_recognition.failed',
            'model'           => 'employees',
            'model_id'        => $empId,
            'new_values'      => json_encode([
                'reason'     => $reason,
                'clock_action'  => $action,
                'timestamp'  => date('Y-m-d H:i:s'),
            ]),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);

        Response::success(null, 'Logged');
    }

    // GET /api/attendance/{id}/location
    // Returns location details for a single attendance record (admin/HR only).
    public static function location(int $id): void {
        AuthMiddleware::requireSupervisor();
        $orgId = AuthMiddleware::orgId();

        $row = Database::fetchOne(
            "SELECT al.id, al.date, al.check_in, al.check_out,
                    al.check_in_lat, al.check_in_lng, al.check_in_address, al.check_in_accuracy,
                    al.check_out_lat, al.check_out_lng, al.check_out_address, al.check_out_accuracy,
                    al.check_in_device, al.check_out_device, al.location_flagged,
                    e.first_name, e.last_name, e.staff_id, e.is_field_worker
             FROM attendance_logs al
             JOIN employees e ON e.id = al.employee_id
             WHERE al.id = ? AND al.organization_id = ?",
            [$id, $orgId]
        );

        if (!$row) Response::notFound('Attendance record not found');
        Response::success($row);
    }

    // PATCH /api/attendance/{id}/flag-location
    // HR/Admin can flag a location record as suspicious.
    public static function flagLocation(int $id): void {
        AuthMiddleware::requireHR();
        $orgId = AuthMiddleware::orgId();
        $body  = json_decode(file_get_contents('php://input'), true) ?? [];

        $log = Database::fetchOne(
            'SELECT id FROM attendance_logs WHERE id = ? AND organization_id = ?',
            [$id, $orgId]
        );
        if (!$log) Response::notFound('Attendance record not found');

        $flagged = !empty($body['flagged']) ? 1 : 0;
        Database::update('attendance_logs', ['location_flagged' => $flagged], 'id = ?', [$id]);

        // Audit log
        Database::insert('audit_logs', [
            'organization_id' => $orgId,
            'user_id'         => AuthMiddleware::userId(),
            'action'          => $flagged ? 'attendance.flag_location' : 'attendance.unflag_location',
            'model'           => 'attendance_logs',
            'model_id'        => $id,
            'new_values'      => json_encode(['location_flagged' => $flagged]),
            'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
            'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
        ]);

        Response::success(null, $flagged ? 'Location flagged as suspicious' : 'Location flag removed');
    }

    // ---- Private helpers ----

    /**
     * Return the approved field-attendance request authorising this employee to
     * work off-site today, or null. The approved window must not have fully
     * expired — once the current org-local time passes end_time, normal geofence
     * restrictions are automatically restored.
     */
    private static function approvedFieldRequest(int $empId, int $orgId, string $today): ?array {
        $row = Database::fetchOne(
            "SELECT * FROM field_attendance_requests
             WHERE employee_id = ? AND organization_id = ? AND request_date = ? AND status = 'approved'
             ORDER BY id DESC LIMIT 1",
            [$empId, $orgId, $today]
        );
        if (!$row) return null;

        $orgRow = Database::fetchOne('SELECT timezone FROM organizations WHERE id = ?', [$orgId]);
        $tz     = new \DateTimeZone($orgRow['timezone'] ?? APP_TIMEZONE);
        $now    = (new \DateTime('now', $tz))->format('H:i:s');

        // Window expired → no longer valid for a fresh check-in.
        if ($now > $row['end_time']) return null;
        return $row;
    }

    /**
     * Returns the approved leave_request row covering $date for this employee,
     * or null. Used to block clock-in/out while on leave.
     */
    private static function approvedLeaveToday(int $empId, int $orgId, string $date): ?array {
        $row = Database::fetchOne(
            "SELECT id, leave_type, start_date, end_date
             FROM leave_requests
             WHERE employee_id = ? AND organization_id = ? AND status = 'approved'
               AND ? BETWEEN start_date AND end_date
             LIMIT 1",
            [$empId, $orgId, $date]
        );
        return $row ?: null;
    }

    private static function validateGeofence(int $orgId, ?int $branchId, float $lat, float $lng): bool {
        return self::geofenceCheck($orgId, $branchId, $lat, $lng)['inside'];
    }

    /**
     * Evaluate a point against the applicable geofences and report detail.
     * Returns: ['inside' => bool, 'has_fences' => bool, 'distance' => ?int (m to
     * nearest radius-fence edge... actually centre), 'radius' => ?int, 'name' => ?string]
     */
    /**
     * Public wrapper so other controllers (e.g. PresenceController's
     * mid-shift checks and geofence-exit pings) evaluate a point against
     * the exact same geofence rules used at clock-in / clock-out.
     */
    public static function geofenceEvaluate(int $orgId, ?int $branchId, float $lat, float $lng): array {
        return self::geofenceCheck($orgId, $branchId, $lat, $lng);
    }

    private static function geofenceCheck(int $orgId, ?int $branchId, float $lat, float $lng): array {
        $fences = Database::fetchAll(
            'SELECT * FROM geofence_locations WHERE organization_id = ? AND is_active = 1
             AND (branch_id IS NULL OR branch_id = ?)',
            [$orgId, $branchId]
        );

        if (empty($fences)) {
            return ['inside' => true, 'has_fences' => false, 'distance' => null, 'radius' => null, 'name' => null];
        }

        $nearest = null; // ['distance'=>m, 'radius'=>m, 'name'=>...]
        foreach ($fences as $fence) {
            if ($fence['type'] === 'radius') {
                $dist   = self::haversine($lat, $lng, (float)$fence['latitude'], (float)$fence['longitude']);
                $radius = (int)$fence['radius'];
                if ($dist <= $radius) {
                    return ['inside' => true, 'has_fences' => true, 'distance' => (int)round($dist), 'radius' => $radius, 'name' => $fence['name']];
                }
                if ($nearest === null || $dist < $nearest['distance']) {
                    $nearest = ['distance' => $dist, 'radius' => $radius, 'name' => $fence['name']];
                }
            }
            if ($fence['type'] === 'polygon') {
                $polygon = json_decode($fence['polygon_coords'], true);
                if (is_array($polygon) && self::pointInPolygon($lat, $lng, $polygon)) {
                    return ['inside' => true, 'has_fences' => true, 'distance' => 0, 'radius' => null, 'name' => $fence['name']];
                }
            }
        }
        return [
            'inside'   => false,
            'has_fences' => true,
            'distance' => $nearest ? (int)round($nearest['distance']) : null,
            'radius'   => $nearest['radius'] ?? null,
            'name'     => $nearest['name'] ?? null,
        ];
    }

    private static function haversine(float $lat1, float $lng1, float $lat2, float $lng2): float {
        $R  = 6371000; // metres
        $p1 = deg2rad($lat1); $p2 = deg2rad($lat2);
        $dp = deg2rad($lat2 - $lat1);
        $dl = deg2rad($lng2 - $lng1);
        $a  = sin($dp / 2) ** 2 + cos($p1) * cos($p2) * sin($dl / 2) ** 2;
        return $R * 2 * atan2(sqrt($a), sqrt(1 - $a));
    }

    private static function pointInPolygon(float $lat, float $lng, array $polygon): bool {
        $n  = count($polygon);
        $inside = false;
        for ($i = 0, $j = $n - 1; $i < $n; $j = $i++) {
            $xi = $polygon[$i]['lat']; $yi = $polygon[$i]['lng'];
            $xj = $polygon[$j]['lat']; $yj = $polygon[$j]['lng'];
            if ((($yi > $lng) !== ($yj > $lng)) &&
                ($lat < ($xj - $xi) * ($lng - $yi) / ($yj - $yi) + $xi)) {
                $inside = !$inside;
            }
        }
        return $inside;
    }

    private static function savePhoto(string $base64, string $name): ?string {
        try {
            $data = preg_replace('/^data:image\/\w+;base64,/', '', $base64);
            $bin  = base64_decode($data, true);
            if (!$bin) return null;
            if (strlen($bin) > MAX_UPLOAD_SIZE) return null; // enforce 5 MB cap

            // FIX #7: verify the decoded bytes are actually an image before writing.
            // getimagesizefromstring() returns false for non-image binary data.
            $imgInfo = @getimagesizefromstring($bin);
            if ($imgInfo === false) return null;

            $filename = $name . '_' . time() . '.jpg';
            $path     = UPLOAD_FACES . $filename;
            file_put_contents($path, $bin);
            return 'uploads/faces/' . $filename;
        } catch (\Throwable $e) {
            return null;
        }
    }

    // ── Face clock-in anti-fraud ──────────────────────────────

    /** Per-install id the app sends (X-Client-Id); used to spot one phone clocking in several people. */
    private static function clientId(): ?string {
        $v = (string)($_SERVER['HTTP_X_CLIENT_ID'] ?? '');
        return preg_match('/^[A-Za-z0-9-]{8,64}$/', $v) ? $v : null;
    }

    /**
     * A face clock-in is always for the person holding the phone. Whatever the
     * role, a non-override scan may only be recorded on the caller's OWN
     * employee record — recording someone else needs the audited HR override.
     */
    private static function requireOwnRecord(int $orgId, array &$body): void {
        $self = Database::fetchOne(
            'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
            [AuthMiddleware::userId(), $orgId]
        );
        if (!$self) Response::error('Face clock-in is only for your own attendance. Use HR override to record someone else.', 403);
        if (isset($body['employee_id']) && (int)$body['employee_id'] !== (int)$self['id']) {
            Response::error('Face clock-in is only for your own attendance. Use HR override to record someone else.', 403);
        }
        $body['employee_id'] = $self['id'];
    }

    /** Runs every face check; refuses the request (and tells HR about cheating) on failure. */
    private static function faceGate(int $empId, int $orgId, array $body, array $employee, string $kind): array {
        $a = FaceMatcher::assess($empId, $orgId, FaceMatcher::photosFrom($body));
        if ($a['ok']) return $a;

        if ($a['fraud']) {
            $name = trim(($employee['first_name'] ?? '') . ' ' . ($employee['last_name'] ?? ''));
            $why  = [
                'FACE_REUSED'         => 'an earlier scan or photo was sent again',
                'FACE_OTHER_PERSON'   => 'the face belongs to ' . ($a['other']['name'] ?? 'another employee'),
            ][$a['code']] ?? $a['code'];
            try {
                Database::insert('audit_logs', [
                    'organization_id' => $orgId,
                    'user_id'         => AuthMiddleware::userId(),
                    'action'          => 'face_recognition.fraud_suspected',
                    'model'           => 'employee',
                    'model_id'        => $empId,
                    'new_values'      => json_encode(['kind' => $kind, 'code' => $a['code'], 'similarity' => $a['similarity'],
                                                      'other' => $a['other'] ?? null, 'client_id' => self::clientId()]),
                    'ip_address'      => $_SERVER['REMOTE_ADDR'] ?? null,
                    'user_agent'      => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 255),
                ]);
                DeviceEventService::notifyHR($orgId, 'face_fraud_suspected', 'Suspicious face clock-in blocked',
                    "A " . str_replace('_', '-', $kind) . " for $name was blocked: $why.");
            } catch (\Throwable $e) {
                error_log('[Attendance] fraud log failed: ' . $e->getMessage());
            }
        }
        Response::json(['success' => false, 'message' => $a['error'], 'code' => $a['code']], $a['http']);
        return $a;   // unreachable — Response::json exits
    }

    /**
     * After a face clock-in is saved: remember the scan (so it can't be
     * replayed), store the phone's id, and flag the record when the same phone
     * clocked in someone else today or the server couldn't check the photo.
     */
    private static function afterFace(int $orgId, array $employee, int $logId, string $kind, array $body, array $a, string $today): void {
        try {
            $client = self::clientId();
            FaceMatcher::remember($orgId, (int)$employee['id'], $logId, $kind, $a, $client);
            $flags = $a['flags'];
            if ($client) {
                Database::update('attendance_logs', [$kind === 'check_out' ? 'check_out_client_id' : 'check_in_client_id' => $client], 'id = ?', [$logId]);
                $others = Database::fetchAll(
                    "SELECT DISTINCT e.first_name, e.last_name FROM face_verifications fv
                     JOIN employees e ON e.id = fv.employee_id
                     WHERE fv.organization_id = ? AND fv.client_id = ? AND fv.employee_id != ? AND DATE(fv.created_at) = ?",
                    [$orgId, $client, $employee['id'], $today]);
                if ($others) {
                    $names = implode(', ', array_map(fn($o) => trim($o['first_name'] . ' ' . $o['last_name']), $others));
                    $flags[] = "Same phone also clocked in $names today";
                    DeviceEventService::notifyHR($orgId, 'face_shared_device', 'One phone, several people',
                        "{$employee['first_name']} {$employee['last_name']} clocked " . ($kind === 'check_out' ? 'out' : 'in') .
                        " on the same phone that was used today for $names.");
                }
            }
            // Only the important flags go on the record; "no photo"/"not checked" stay in face_verifications.
            $show = array_values(array_filter($flags, fn($f) => !str_starts_with($f, 'No photo')));
            if ($show) {
                $cur = Database::fetchOne('SELECT device_flag_reason FROM attendance_logs WHERE id = ?', [$logId]);
                $txt = trim(implode('; ', array_filter([$cur['device_flag_reason'] ?? null, implode('; ', $show)])));
                Database::update('attendance_logs', ['device_flag_reason' => substr($txt, 0, 255)], 'id = ?', [$logId]);
            }
        } catch (\Throwable $e) {
            error_log('[Attendance] afterFace failed: ' . $e->getMessage());
        }
    }

    private static function notify(int $orgId, int $userId, string $type, string $title, string $msg): void {
        Database::insert('notifications', [
            'uuid'            => Database::uuid(),
            'organization_id' => $orgId,
            'user_id'         => $userId,
            'type'            => $type,
            'title'           => $title,
            'message'         => $msg,
        ]);
    }

    // =========================================================
    // QR Attendance
    // =========================================================
    // GET /api/attendance/qr-token
    // HR/admin generates a time-based HMAC QR code for a kiosk.
    // The token encodes {orgId, date, windowMinutes} — signed with
    // the org's JWT secret so no DB row is needed.
    public static function qrToken(): void {
        AuthMiddleware::requireHR();
        $orgId  = AuthMiddleware::orgId();
        $window = max(1, min((int)($_GET['window'] ?? 15), 60)); // minutes, 1-60
        $date   = self::orgToday($orgId);

        // Expire token at the next full $window boundary
        $now      = time();
        $expiry   = $now + ($window * 60) - ($now % ($window * 60));

        $payload  = base64_encode(json_encode([
            'org'     => $orgId,
            'date'    => $date,
            'exp'     => $expiry,
            'window'  => $window,
        ]));
        $sig      = hash_hmac('sha256', $payload, JWT_SECRET);
        $token    = $payload . '.' . $sig;

        Response::success([
            'token'      => $token,
            'expires_at' => date('c', $expiry),
            'window'     => $window,
        ]);
    }

    // POST /api/attendance/qr-checkin
    // Employee scans the QR and submits their face photo + GPS.
    // Server validates the HMAC token; all other security rules apply normally.
    public static function qrCheckIn(): void {
        AuthMiddleware::requireAny();
        $orgId  = AuthMiddleware::orgId();
        $userId = AuthMiddleware::userId();
        $body   = json_decode(file_get_contents('php://input'), true) ?? [];

        // Same biometric contract as checkIn(): the photo is required and the
        // server recognises the face itself (FaceMatcher::assess).
        $v = Validator::make($body, [
            'token'          => 'required',
            'latitude'       => 'required|numeric',
            'longitude'      => 'required|numeric',
            'face_photo'     => 'required',
        ]);
        if ($v->fails()) Response::error('Validation failed', 422, $v->errors());

        // Validate the HMAC token
        $parts = explode('.', $body['token'], 2);
        if (count($parts) !== 2) Response::error('Invalid QR token', 400);
        [$payload, $sig] = $parts;
        $expected = hash_hmac('sha256', $payload, JWT_SECRET);
        if (!hash_equals($expected, $sig)) Response::error('Invalid QR token signature', 403);

        $data = json_decode(base64_decode($payload), true);
        if (!$data || (int)$data['org'] !== $orgId) Response::error('QR token not for this organization', 403);
        if (time() > (int)$data['exp'])             Response::error('QR code has expired. Please scan a new one.', 410);

        // Resolve employee profile
        $self = Database::fetchOne(
            'SELECT id FROM employees WHERE user_id = ? AND organization_id = ? AND is_active = 1',
            [$userId, $orgId]
        );
        if (!$self) Response::notFound('Employee profile not found');
        $body['employee_id'] = $self['id'];

        // Delegate to the normal check-in logic by calling it inline.
        // To avoid re-reading php://input (already consumed) we put $body
        // into a static property checked by checkIn() when present.
        self::$qrBody = $body;
        self::checkIn();
    }

}
