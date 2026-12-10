# Plan: Physical clock-in terminal (Hikvision DS-K1T342MFWX-E1)

**Status:** software built, **not yet verified on a real terminal** · **Date:** 2026-12-09 ·
**Updated:** 2026-12-10

| Phase | Status (2026-12-10) |
|---|---|
| 0 — Device verification | **Open.** Needs the physical unit on the LAN. Capture tooling is ready in `tools/device-capture/`. No terminal registered and no events received yet. |
| 1 — Push ingest (MVP) | **Built** (commit 38a2d32), tested against synthetic fixtures only. |
| 2 — LAN agent | **Not started.** Only needed if Phase 0 finds no HTTPS push, or for automatic face enrolment. |
| 3 — Hardening | **Mostly built** (commit c92780b). Door relay rules not done (only relevant if the terminal drives a door). |

Also since the original plan: optional breaks via the terminal's Break Out / Break In keys
(38a2d32), and an org **break window** that `BreakService::start()` enforces for the Break Out key
as well as the app (2046783).

## Goal

Staff can clock in and out **either** in the SmartAttend app (as today) **or** at a Hikvision
DS-K1T342MFWX-E1 face terminal mounted at a branch. Both paths write to the same
`attendance_logs` row, so reports, lateness, absence marking, leave and payroll exports keep working
without knowing which path was used.

## 1. How clock-in works today (what the device must fit into)

| Concern | Where | Today's behaviour |
|---|---|---|
| Check-in / out | `api/controllers/AttendanceController.php` `checkIn()` (l.20), `checkOut()` (l.348) | One row per employee per day (`uq_att_emp_date`). All rules are inline in the controller. |
| Identity | JWT → `employees.user_id` | Employees can only clock themselves. |
| Biometrics | `FaceMatcher::verify()` | Server re-checks a 128-d face-api.js descriptor against `employees.face_descriptor`. |
| Location | `geofenceCheck()` | Outside the zone is refused unless field worker / approved field request. |
| Business rules | inline | Approved leave → refused; after org `closing_time` → refused; shift already ended → refused; late = shift start + grace (or org `late_threshold`); clock-out before `min_checkout_time` needs early-checkout approval; work/overtime hours computed at clock-out. |
| Side effects | inline | Presence checks scheduled (`PresenceController::scheduleForLog`), late notification. |
| Time | `new DateTime('now')` / `time()` | **Always server "now"** — no concept of an event that happened earlier. |
| Kiosk precedent | `qrToken()` / `qrCheckIn()` (l.973) | Shared kiosk QR + employee's own phone. |
| Absence | `cron/mark_absent.php` | Creates/updates `status='absent'` rows with no `check_in`. |
| Hosting | `.env` `APP_URL=https://smarterattend.com/...` | **Production is in the cloud**; the terminal will sit on an office LAN behind NAT. |

`attendance_logs` already has `check_in_device` / `check_out_device` (VARCHAR, holds the user agent or
`[HR Override by user X]`) — useful, but not enough to identify a physical device or filter by source.

## 2. What the terminal gives us

The DS-K1T342MFWX-E1 is a Hikvision *MinMoe Value Series* access/time terminal (face; the `M`/`F`
suffixes indicate Mifare card and fingerprint readers; `W` = Wi-Fi). It does **1:N face matching on the
device itself** and exposes **ISAPI** (HTTP + digest auth):

| Need | ISAPI mechanism |
|---|---|
| Real-time events to us | **HTTP listening / alarm host**: `PUT /ISAPI/Event/notification/httpHosts` — the device POSTs each event (JSON `AccessControllerEvent`, often multipart with a face snapshot) to a URL we give it. Outbound from the LAN, so it works through NAT. |
| Catch-up / backfill | `POST /ISAPI/AccessControl/AcsEvent?format=json` — search the on-device event log by time range / `serialNo`. Requires reaching the device (LAN). |
| Person management | `/ISAPI/AccessControl/UserInfo/Record`, `/Modify`, `/Delete` (`employeeNo`, name, validity). |
| Face enrollment | `/ISAPI/Intelligent/FDLib/FaceDataRecord` (upload a JPEG for an `employeeNo`). |

Key event fields: `serialNo` (monotonic per device — our idempotency key), `dateTime` (device clock,
with offset), `major` = 5 (access event), `minor` (e.g. 75 = face verified on several models —
**model/firmware specific**), `employeeNoString`, `currentVerifyMode`, optional `attendanceStatus`
(`checkIn`/`checkOut`/`breakOut`…). Device push carries **no auth header** of its own.

> **Unknowns that must be confirmed on the actual unit (Phase 0):** HTTPS support for the listening
> host, whether a domain name (not just an IP) is accepted, the exact `minor` codes this firmware emits,
> whether events missed while offline are re-sent on reconnect, and the face capacity of this SKU.
> Several of these vary by firmware region/version.

## 3. Architecture decisions

### D1 — How events reach the cloud server  *(recommended: direct HTTPS push, agent later)*

| Option | Pros | Cons |
|---|---|---|
| **A. Direct push** — terminal POSTs to `https://smarterattend.com/...` | No extra hardware; real-time; simplest. | Server cannot reach the device → no automatic enrollment or backfill; needs HTTPS on device to be safe over the internet; device can't authenticate except via a secret in the URL. |
| **B. LAN bridge agent** — small service on an office PC/Raspberry Pi talks ISAPI to the terminal and HTTPS (HMAC-signed) to the cloud | Two-way: auto-enrolls staff + faces from SmartAttend, backfills gaps by `serialNo`, strong auth, works with HTTP-only firmware. | Extra always-on box per site; more code to maintain. |
| C. Hikvision ISUP / Hik-Connect cloud | Official remote management. | Binary protocol / vendor SDK or third-party cloud dependency; not a fit for a PHP app. |

**Recommendation:** ship **A** in Phase 1 (if Phase 0 confirms HTTPS push to a domain), build **B** in
Phase 2 for automated enrollment and gap-free history. If the firmware only pushes plain HTTP, skip
straight to **B** — don't send biometric events and the device secret over the internet unencrypted.
The ingest code is shared: both paths feed the same `DeviceEventService`.

### D2 — Identity mapping  *(recommended: `employees.staff_id` = device Employee No)*

The device's `employeeNo` (≤ 32 chars) is set to the employee's `staff_id`, scoped by the device's
organisation (`staff_id` is unique per org via `uq_emp_staff_org`). Validate `staff_id` against the
device's charset/length when a device exists in the org. Unknown numbers are kept and shown in an
"unmatched scans" queue, never dropped.

### D3 — Enrollment  *(Phase 1 manual, Phase 2 automatic)*

* **Phase 1:** HR enrolls each person **at the terminal** (Employee No = staff ID, capture face on the
  device). SmartAttend shows per-employee "enrolled on device" status derived from received events.
* **Phase 2:** the agent pushes `UserInfo` + face from `employees.photo` and removes deactivated staff
  (`employees.is_active = 0`). The device's face template is separate from our face-api.js
  descriptor; the two are not interchangeable.

### D4 — Check-in vs check-out  *(recommended: first-in / last-out with debounce)*

One terminal, both directions. Per employee per org-day:
1. First accepted scan → **check-in**.
2. Scans within `debounce_minutes` (default 5) of the previous accepted scan → **duplicate**, ignored.
3. Any later scan → **check-out**; a later scan **replaces** an earlier device check-out ("last out wins")
   and recomputes `work_hours` / `overtime_hours` / `is_early_departure`.
4. If the device sends `attendanceStatus` (staff pressed an In/Out key), honour it over the rule
   (configurable per device: `direction_mode = auto | in_only | out_only | key`).

An app check-out is never overwritten by a device scan that is *earlier* than it.

### D5 — Trust and rule enforcement  *(recommended: record + flag, don't refuse)*

The device has already shown "success" to the person before we see the event — a push is async, so the
server **cannot refuse** a device scan the way the app refuses a request. Therefore:

* **Face + location:** an authenticated device replaces `FaceMatcher::verify()` and the geofence check.
  The device's branch/zone is configured on the device record; `is_geofence_valid = 1`, `is_remote = 0`.
  `face_confidence` stays NULL (the device doesn't report a comparable score).
* **Rule violations:** on approved leave → the raw event is stored (`result = on_leave`) with **no
  attendance change**. Timing violations (after closing time, after shift end, clock-out before
  `min_checkout_time` without approval) → attendance **is recorded and flagged**
  (`device_flag_reason`) and HR is notified; HR resolves via the existing corrections flow.
* **Time:** use the **event's `dateTime`**, converted to the org timezone — never server "now". Events
  older than the configured backfill window (default 7 days) are stored but need HR approval to apply.

## 4. Data model (one migration: `database/migrations/2026_12_attendance_devices.sql`, idempotent)

```sql
CREATE TABLE IF NOT EXISTS attendance_devices (
  id, uuid, organization_id, branch_id NULL, geofence_location_id NULL,
  name, model DEFAULT 'DS-K1T342MFWX-E1', serial_number NULL, mac_address NULL,
  ingest_token_hash CHAR(64),            -- sha256 of the secret in the push URL
  direction_mode ENUM('auto','in_only','out_only','key') DEFAULT 'auto',
  debounce_minutes SMALLINT DEFAULT 5,
  is_active, last_seen_at, last_event_at, last_serial_no, last_ip,
  created_by, created_at, updated_at,
  UNIQUE(uuid), UNIQUE(organization_id, serial_number), KEY(organization_id)
);

CREATE TABLE IF NOT EXISTS device_events (            -- raw, append-only audit of every push
  id, organization_id, device_id, serial_no, event_time, received_at,
  employee_no NULL, employee_id NULL, major, minor, verify_mode NULL, attendance_status NULL,
  result ENUM('check_in','check_out','duplicate','unknown_person','on_leave','flagged',
              'out_of_window','ignored','error'),
  result_detail VARCHAR(255) NULL, attendance_log_id NULL,
  snapshot_path NULL,                    -- only if org enables snapshot retention
  raw_payload JSON,
  UNIQUE(device_id, serial_no),          -- idempotency: re-sent events are no-ops
  KEY(organization_id, event_time), KEY(employee_id, event_time), KEY(result)
);

ALTER TABLE attendance_logs
  ADD COLUMN IF NOT EXISTS check_in_source  ENUM('app','qr','device','hr_override') NULL,
  ADD COLUMN IF NOT EXISTS check_out_source ENUM('app','qr','device','hr_override') NULL,
  ADD COLUMN IF NOT EXISTS check_in_device_id  INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS check_out_device_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS device_flag_reason VARCHAR(255) NULL;
-- Backfill: check_in_source = 'hr_override' where check_in_device LIKE '[HR Override%', else 'app'.
```

Phase 2 adds `device_person_sync (device_id, employee_id, status, face_synced_at, last_error)` and
`device_agents (id, organization_id, name, key_hash, last_seen_at)`.

## 5. Backend changes

1. **Extract `api/helpers/AttendanceService.php`** from `checkIn()`/`checkOut()`:
   `recordCheckIn(array $ctx)` / `recordCheckOut(array $ctx)` where `$ctx` carries
   `employee, org, eventTime (DateTimeImmutable), source, deviceId, mode (enforce|flag)`.
   Lateness, shift window, closing time, early-departure, work/overtime hours and presence scheduling
   all take `eventTime` instead of `time()`. The controller keeps request parsing, JWT/role checks,
   face + geofence, then calls the service in `enforce` mode — **app behaviour must not change**
   (covered by regression checks before the device path is added).
2. **`api/helpers/DeviceEventService.php`** — `ingest(device, eventArray)`: dedupe on
   `(device_id, serial_no)`, filter to major 5 + accepted minor codes, resolve `employeeNoString` →
   employee in the device's org, apply D4 + D5 via `AttendanceService` in `flag` mode, write
   `device_events`, update device `last_*`. One transaction with the attendance write.
   Late-arriving events upgrade a `mark_absent` row (existing row with no `check_in`) — the current
   upsert already supports this.
3. **`api/controllers/DeviceController.php`**
   * `POST /devices/ingest?t=<token>` — **public** (no JWT). Accepts `multipart/form-data`
     (`event_log` / `AccessControllerEvent` JSON part + optional picture) and plain JSON. Auth: token
     hash match **and**, once learned, the device's serial/MAC in the payload; optional per-org IP
     allow-list. Rate-limited via `rate_limits`. Answers `200 OK` quickly for authenticated devices
     (heartbeats included) so the device doesn't retry-storm; failures are stored as
     `device_events.result = 'error'`.
     > Note: `api/index.php` passes route params through `array_map('intval', …)`, so the secret
     > **must not** be a `{path}` segment — use the query string.
   * HR CRUD: `GET/POST /devices`, `GET/PUT/DELETE /devices/{id}`, `POST /devices/{id}/rotate-token`
     (returns the full push URL once), `GET /devices/{id}/events`, `GET /devices/{id}/status`.
   * `GET /device-events/unmatched`, `POST /device-events/{id}/assign` (map an Employee No to an
     employee and re-process), `POST /device-events/{id}/reprocess`.
   * Register all in `api/index.php` (`requireHR()` for management routes).
4. **Notifications / webhooks:** reuse `notify()` for late arrival, add `device_scan_flagged` and
   `device_offline` types; fire `WebhookDispatcher::fire($org, 'attendance.check_in', [... 'source' => 'device'])`.
5. **Presence checks:** do **not** schedule mid-shift presence checks for device check-ins in Phase 1
   (device users may have no phone on them). A policy flag `apply_to_device_checkins` can come later.
6. **Cron:** `cron/device_health.php` — mark devices with no heartbeat/event for N minutes as offline
   and notify HR once.

## 6. Frontend changes (`public/assets/js/modules/`)

* **`devices.js`** (new, HR/admin nav): list devices with online/offline + last event; add/edit
  (name, branch, zone, direction mode, debounce); "Setup instructions" panel showing the exact push URL
  and step-by-step device settings; recent scans table; unmatched-scans queue with "assign to employee".
* **`attendance.js` / `reports.js`:** source badge (App / QR / Device / HR) per check-in/out, filter by
  source and device; show `device_flag_reason`.
* **`employees.js`:** "Device ID = staff ID" hint and per-device enrollment status column.
* **`employee-portal.js`:** today's card shows e.g. "Clocked in at Front Desk terminal 08:02".
  App clock-out stays available after a device clock-in (and vice versa).

## 7. Device configuration (per terminal)

1. Reserved IP on the office LAN / Wi-Fi; **NTP** enabled with the org timezone — clock drift directly
   corrupts lateness.
2. "HTTP listening" / alarm-host settings (menu name varies by firmware): host `smarterattend.com`,
   port 443, HTTPS, URL `/Attendance/api/index.php?_path=/devices/ingest&t=…` (copied from the
   SmartAttend device page).
3. Authentication mode: face (optionally + card / fingerprint per site policy).
4. Persons: Employee No = SmartAttend staff ID (Phase 1: enroll faces on the device).
5. Change the default admin password; disable services not in use (e.g. P2P / Hik-Connect).

## 8. Phases

**Phase 0 — Device verification (½–1 day, needs the physical unit).** On the LAN, query
`/ISAPI/System/deviceInfo`, `/ISAPI/Event/notification/httpHosts/capabilities` and
`/ISAPI/AccessControl/AcsEvent/capabilities`; point the listening host at a request-capture endpoint;
do a face pass, a failed pass, a card tap; unplug the network, scan, reconnect. Record: payload shape
(multipart vs JSON), `minor` codes, HTTPS/domain support, offline re-send behaviour, face capacity.
Save sample payloads to `tests/fixtures/hikvision/`. **This decides D1.**

> **Status 2026-12-10 — open.** Blocked on having the unit on site. Ready: `tools/device-capture/`
> (`probe-device.ps1` for the ISAPI queries, `capture.php` as the listening host). Needs the device
> on the same network as the server and its admin login entered by an operator. When done, replace
> the synthetic fixtures, fix any field-name / `minor`-code differences in `DeviceEventService`,
> re-run `tests/device_ingest_test.php`, and set the health-cron wait from what heartbeats show.

**Phase 1 — Push ingest (MVP).** Migration; `AttendanceService` extraction with app-path regression
checks; `DeviceEventService`; `DeviceController` + routes; `devices.js`; source badges; device-health
cron; manual enrollment. Exit criteria: a face pass at the terminal shows as a check-in within
seconds; a second pass after the debounce becomes the check-out; replaying the same payload changes
nothing; app clock-in/out behaves exactly as before; an unknown staff ID lands in the unmatched queue.

> **Status 2026-12-09 — Phase 1 built ahead of Phase 0** (device not on site yet).
> Deviation: the app path was **not** refactored into `AttendanceService`. There are no automated
> tests around `AttendanceController`, so moving its rules was riskier than duplicating the small,
> time-aware subset the terminal needs in `api/helpers/DeviceEventService.php`. The app path only
> gained `check_in_source` / `check_out_source` tagging. Revisit once a test harness exists.
> Built: migration, `DeviceEventService`, `DeviceController` + routes, `devices.js` (Terminals page),
> source badges on the Attendance list, `cron/device_health.php`, `scripts/device-replay.php`,
> synthetic fixtures, `tests/device_ingest_test.php` (33 checks, self-cleaning).
> **Still owed by Phase 0:** confirm payload field names and `minor` codes against
> `tests/fixtures/hikvision/` (marked UNVERIFIED); whether the firmware sends heartbeats (the
> health cron waits 2 h because it assumes it does not); HTTPS/domain support (decides D1).

**Phase 2 — LAN agent (if D1 → B, or for automation).** Small service (PHP CLI or Node; Windows
service / systemd) per site: polls `AcsEvent` from `last_serial_no` (no gaps), forwards batches to
`POST /agent/events` (HMAC-signed), pulls `GET /agent/jobs` to sync persons + faces from
`employees.photo`, removes deactivated staff, keeps device time in sync.

> **Status 2026-12-10 — not started**, by design: whether it is needed depends on Phase 0. Note that
> app face matching moved to server-side ArcFace (8b291ac); the terminal still matches faces on the
> device, so an agent that syncs faces would push photos, not SmartAttend templates.

**Phase 3 — Hardening.** Snapshot retention policy (off by default; biometric data), per-org IP
allow-lists, reconciliation report (device event count vs applied), several devices per branch, door
relay rules if the terminal also controls a door.

> **Status 2026-12-10 — mostly built** (c92780b, migration `2026_12_device_hardening.sql`):
> per-terminal IP/CIDR allow-list (403 otherwise); optional scan photos, off by default, stored
> outside the web root with audited HR viewing; nightly purge by retention days
> (`cron/purge_device_snapshots.php`); reconciliation report with serial-number gap detection;
> several terminals per branch (tested as a two-terminal in/out day). `tests/device_ingest_test.php`
> now runs 68 checks. **Not done:** door relay rules — only if the terminal also controls a door.

## 9. Testing

* **Fixtures:** real payloads from Phase 0 + synthetic edge cases (duplicate `serialNo`, unknown
  employee, scan before midnight arriving after midnight, overnight shift, on-leave day, scan before
  `min_checkout_time`, event 3 days old, device clock 10 min fast).
* **Replay script** `scripts/device-replay.php <fixture> <url>` posts fixtures the way the device does.
* **Regression:** before extracting `AttendanceService`, capture today's `checkIn`/`checkOut` responses
  for the main scenarios (on time, late, outside zone, field worker, HR override, early checkout) and
  assert they are unchanged afterwards.
* **Concurrency:** app clock-in and device scan in the same second → one row (unique key); one wins,
  the other becomes the check-out or a duplicate.

## 10. Risks

| Risk | Mitigation |
|---|---|
| Firmware lacks HTTPS push | Use the LAN agent (Phase 2) instead of plain HTTP over the internet. |
| Lost events during an internet outage | Phase 0 tests re-send; agent backfills by `serialNo`; reconciliation report. |
| Wrong lateness from device clock drift | NTP on device; flag events whose `dateTime` differs from receive time by > 5 min while online. |
| Push URL secret leaks | HTTPS only; token rotation; bind to device serial/MAC; optional IP allow-list; every event audited. |
| Staff scan on leave / after hours and think they're clocked | Store + flag + notify HR; the employee portal shows the outcome. |
| Biometric data protection | Templates stay on the device; SmartAttend stores no device templates and no snapshots by default. |

## 11. Found in passing (not part of this plan)

`qrCheckIn()` validates `face_confidence` but delegates to `checkIn()`, which requires
`face_descriptor` — so every QR kiosk clock-in currently fails with a 422. Worth fixing separately;
the `AttendanceService` extraction is a natural moment to do it.

> **Resolved** in a8d5abf (QR kiosk validation fixed). `face_descriptor` no longer exists at all
> since the ArcFace switch (8b291ac): the server matches faces from photos.
