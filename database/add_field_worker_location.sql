-- ============================================================
-- SmartAttend — Field Worker Location Tracking
-- Run this migration to add location tracking support.
-- ============================================================

-- 1. Add is_field_worker flag to employees
ALTER TABLE employees
  ADD COLUMN is_field_worker TINYINT(1) NOT NULL DEFAULT 0 AFTER can_remote;

-- 2. Add location address and device info columns to attendance_logs
ALTER TABLE attendance_logs
  ADD COLUMN check_in_address  VARCHAR(500) NULL AFTER check_in_lng,
  ADD COLUMN check_out_address VARCHAR(500) NULL AFTER check_out_lng,
  ADD COLUMN check_in_accuracy  FLOAT NULL AFTER check_in_address,
  ADD COLUMN check_out_accuracy FLOAT NULL AFTER check_out_address,
  ADD COLUMN location_flagged  TINYINT(1) NOT NULL DEFAULT 0 AFTER check_out_accuracy;

-- 3. Index for efficient field worker queries
CREATE INDEX idx_employees_field_worker
  ON employees (organization_id, is_field_worker, is_active);
