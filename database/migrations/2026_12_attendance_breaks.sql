-- ============================================================
-- SmartAttend — Optional breaks (app + face terminal)
-- Idempotent: safe to run more than once.
-- A break is optional: rows exist only when someone starts one.
-- attendance_logs.break_started_at  = currently open break (NULL = not on break)
-- attendance_logs.break_minutes     = total closed break time, deducted from work_hours
-- ============================================================

CREATE TABLE IF NOT EXISTS attendance_breaks (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id   INT UNSIGNED NOT NULL,
  attendance_log_id INT UNSIGNED NOT NULL,
  employee_id       INT UNSIGNED NOT NULL,
  start_at          DATETIME     NOT NULL,
  end_at            DATETIME     NULL,
  start_source      ENUM('app','device','hr_override','auto') NOT NULL DEFAULT 'app',
  end_source        ENUM('app','device','hr_override','auto') NULL,
  start_device_id   INT UNSIGNED NULL,
  end_device_id     INT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_brk_log (attendance_log_id),
  KEY idx_brk_emp (employee_id, start_at),
  CONSTRAINT fk_brk_org FOREIGN KEY (organization_id)   REFERENCES organizations(id)   ON DELETE CASCADE,
  CONSTRAINT fk_brk_log FOREIGN KEY (attendance_log_id) REFERENCES attendance_logs(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE attendance_logs
  ADD COLUMN IF NOT EXISTS break_minutes    INT UNSIGNED NOT NULL DEFAULT 0 AFTER work_hours,
  ADD COLUMN IF NOT EXISTS break_started_at DATETIME NULL AFTER break_minutes;

ALTER TABLE device_events
  MODIFY COLUMN result ENUM('check_in','check_out','break_start','break_end','duplicate','unknown_person',
                            'on_leave','out_of_window','ignored','error') NOT NULL;
