-- ============================================================
-- Migration: Temporary Field Assignment & Remote Attendance Approval
-- Adds field_attendance_requests table + attendance_logs.field_request_id link.
-- Idempotent: safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS `field_attendance_requests` (
  `id`                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`              CHAR(36)     NOT NULL,
  `organization_id`   INT UNSIGNED NOT NULL,
  `employee_id`       INT UNSIGNED NOT NULL,
  `supervisor_id`     INT UNSIGNED DEFAULT NULL,
  `request_date`      DATE         NOT NULL,
  `start_time`        TIME         NOT NULL,
  `end_time`          TIME         NOT NULL,
  `reason`            TEXT         NOT NULL,
  `expected_location` VARCHAR(500) NOT NULL,
  `notes`             TEXT         DEFAULT NULL,
  `status`            ENUM('pending','approved','rejected','info_requested','cancelled') NOT NULL DEFAULT 'pending',
  `reviewed_by`       INT UNSIGNED DEFAULT NULL,
  `reviewed_at`       DATETIME     DEFAULT NULL,
  `review_note`       TEXT         DEFAULT NULL,
  `created_at`        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_far_uuid` (`uuid`),
  KEY `idx_far_org` (`organization_id`),
  KEY `idx_far_emp` (`employee_id`),
  KEY `idx_far_status` (`status`),
  KEY `idx_far_date` (`request_date`),
  KEY `idx_far_emp_date_status` (`employee_id`, `request_date`, `status`),
  CONSTRAINT `fk_far_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_far_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Link an attendance record to the field request that authorised it (if any).
-- Guarded by a stored-proc pattern so re-running doesn't error on existing column.
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'attendance_logs'
    AND COLUMN_NAME = 'field_request_id'
);
SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `attendance_logs`
     ADD COLUMN `field_request_id` INT UNSIGNED DEFAULT NULL AFTER `is_remote`,
     ADD KEY `idx_att_field_req` (`field_request_id`)',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
