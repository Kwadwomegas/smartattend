-- ============================================================
-- SmartAttend — Performance Indexes Migration
-- Run once against the smartattend database to speed up all
-- the most-queried tables.
--
-- Every statement uses IF NOT EXISTS so it is safe to re-run.
-- ============================================================

-- ── attendance_logs ──────────────────────────────────────────
-- Used by Dashboard stats, monthly rate, trend, dept breakdown,
-- Attendance list, employee history, Analytics, Reports.
ALTER TABLE attendance_logs
    ADD INDEX IF NOT EXISTS idx_org_date        (organization_id, date),
    ADD INDEX IF NOT EXISTS idx_emp_date        (employee_id, date),
    ADD INDEX IF NOT EXISTS idx_org_date_status (organization_id, date, status);

-- ── employees ────────────────────────────────────────────────
-- Used by every list query and the auth middleware self-lookup.
ALTER TABLE employees
    ADD INDEX IF NOT EXISTS idx_org_active (organization_id, is_active),
    ADD INDEX IF NOT EXISTS idx_user_id    (user_id);

-- ── users ────────────────────────────────────────────────────
-- AuthMiddleware fetches by id on every request.
-- `id` is already the PRIMARY KEY so no extra index needed.
-- email is used for uniqueness checks on store().
ALTER TABLE users
    ADD INDEX IF NOT EXISTS idx_email (email);

-- ── leave_requests ───────────────────────────────────────────
-- Dashboard pending count, LeaveController list + calendar.
ALTER TABLE leave_requests
    ADD INDEX IF NOT EXISTS idx_org_status     (organization_id, status),
    ADD INDEX IF NOT EXISTS idx_emp_status     (employee_id, status),
    ADD INDEX IF NOT EXISTS idx_org_dates      (organization_id, start_date, end_date);

-- ── leave_balances ───────────────────────────────────────────
-- Checked on every leave submission.
ALTER TABLE leave_balances
    ADD INDEX IF NOT EXISTS idx_emp_year (employee_id, year);

-- ── notifications ────────────────────────────────────────────
-- Dashboard unread count, NotificationController list.
ALTER TABLE notifications
    ADD INDEX IF NOT EXISTS idx_user_read (user_id, is_read);

-- ── audit_logs ───────────────────────────────────────────────
-- SettingsController audit log viewer.
ALTER TABLE audit_logs
    ADD INDEX IF NOT EXISTS idx_org_created (organization_id, created_at);
