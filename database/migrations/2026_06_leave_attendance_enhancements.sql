-- ============================================================
-- Leave Management & Attendance Enhancements Migration
-- ============================================================

-- 1. Add 'incomplete' status to attendance_logs
--    Distinguishes "clocked in but never clocked out" from "never showed up" (absent)
ALTER TABLE attendance_logs
  MODIFY COLUMN status ENUM('present','absent','late','half_day','on_leave','holiday','remote','incomplete')
  NOT NULL DEFAULT 'absent';

-- 2. Add 'returned' status to leave_requests
--    Allows supervisors to return a leave request for correction
ALTER TABLE leave_requests
  MODIFY COLUMN status ENUM('pending','pending_supervisor','approved','rejected','cancelled','returned')
  NOT NULL DEFAULT 'pending';

-- 3. Add desired_time to early_checkout_requests
--    Lets employees specify what time they want to leave
ALTER TABLE early_checkout_requests
  ADD COLUMN desired_time TIME DEFAULT NULL AFTER request_date;

-- 4. Ensure uploads directory exists for leave attachments
-- (Run manually: mkdir -p uploads/leave_attachments)
