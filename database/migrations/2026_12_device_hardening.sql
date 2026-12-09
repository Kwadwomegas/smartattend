-- ============================================================
-- SmartAttend — Terminal hardening (Phase 3). Idempotent.
--   allowed_ips             optional allow-list for the push endpoint
--                           (comma-separated IPs / IPv4 CIDRs; NULL = any)
--   store_snapshots         keep the face photo the terminal sends (OFF by
--                           default — biometric data)
--   snapshot_retention_days photos older than this are deleted by cron
--   device_events.snapshot_path  file under storage/device-snapshots/
-- ============================================================

ALTER TABLE attendance_devices
  ADD COLUMN IF NOT EXISTS allowed_ips             VARCHAR(500) NULL AFTER max_event_age_days,
  ADD COLUMN IF NOT EXISTS store_snapshots         TINYINT(1) NOT NULL DEFAULT 0 AFTER allowed_ips,
  ADD COLUMN IF NOT EXISTS snapshot_retention_days SMALLINT UNSIGNED NOT NULL DEFAULT 30 AFTER store_snapshots;

ALTER TABLE device_events
  ADD COLUMN IF NOT EXISTS snapshot_path VARCHAR(255) NULL AFTER attendance_log_id;
