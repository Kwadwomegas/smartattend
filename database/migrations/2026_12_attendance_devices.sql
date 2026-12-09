-- ============================================================
-- Migration: Physical attendance terminals (Hikvision face terminals)
-- Staff can clock in/out in the app OR at a registered terminal; both
-- write the same attendance_logs row. See
-- docs/plans/2026-12-09-face-terminal-integration.md
-- Idempotent.
-- ============================================================

-- ── Registered terminals ────────────────────────────────────
CREATE TABLE IF NOT EXISTS `attendance_devices` (
  `id`                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`               CHAR(36)     NOT NULL,
  `organization_id`    INT UNSIGNED NOT NULL,
  `branch_id`          INT UNSIGNED DEFAULT NULL COMMENT 'where the terminal is mounted',
  `name`               VARCHAR(100) NOT NULL,
  `model`              VARCHAR(60)  NOT NULL DEFAULT 'DS-K1T342MFWX-E1',
  `serial_number`      VARCHAR(64)  DEFAULT NULL COMMENT 'learned from the first event if not entered',
  `mac_address`        VARCHAR(32)  DEFAULT NULL COMMENT 'learned from the first event if not entered',
  `ingest_token_hash`  CHAR(64)     NOT NULL COMMENT 'sha256 of the secret in the push URL',
  `ingest_token_hint`  VARCHAR(8)   NOT NULL COMMENT 'last chars of the secret, to identify it',
  `direction_mode`     ENUM('auto','in_only','out_only','key') NOT NULL DEFAULT 'auto'
                       COMMENT 'auto = first scan in / last scan out; key = trust device In/Out key',
  `debounce_minutes`   SMALLINT UNSIGNED NOT NULL DEFAULT 5,
  `accepted_minors`    VARCHAR(100) NOT NULL DEFAULT '1,38,75'
                       COMMENT 'ISAPI minor codes (major 5) that count as a verified pass: 1 card, 38 fingerprint, 75 face',
  `max_event_age_days` SMALLINT UNSIGNED NOT NULL DEFAULT 7 COMMENT 'older events are stored but not applied',
  `is_active`          TINYINT(1)   NOT NULL DEFAULT 1,
  `last_seen_at`       DATETIME     DEFAULT NULL COMMENT 'any request incl. heartbeats',
  `last_event_at`      DATETIME     DEFAULT NULL,
  `last_serial_no`     BIGINT UNSIGNED DEFAULT NULL,
  `last_ip`            VARCHAR(45)  DEFAULT NULL,
  `offline_notified_at` DATETIME    DEFAULT NULL,
  `created_by`         INT UNSIGNED DEFAULT NULL,
  `created_at`         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dev_uuid` (`uuid`),
  UNIQUE KEY `uq_dev_token` (`ingest_token_hash`),
  UNIQUE KEY `uq_dev_org_serial` (`organization_id`, `serial_number`),
  KEY `idx_dev_org` (`organization_id`),
  KEY `idx_dev_branch` (`branch_id`),
  CONSTRAINT `fk_dev_org`    FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_dev_branch` FOREIGN KEY (`branch_id`)       REFERENCES `branches`(`id`)      ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Raw, append-only log of every event a terminal pushes ───
CREATE TABLE IF NOT EXISTS `device_events` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id`   INT UNSIGNED NOT NULL,
  `device_id`         INT UNSIGNED NOT NULL,
  `serial_no`         BIGINT UNSIGNED DEFAULT NULL COMMENT 'device event serial — idempotency key',
  `event_time`        DATETIME     DEFAULT NULL COMMENT 'scan time in the org timezone',
  `event_time_raw`    VARCHAR(40)  DEFAULT NULL COMMENT 'dateTime exactly as the device sent it',
  `received_at`       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `employee_no`       VARCHAR(64)  DEFAULT NULL COMMENT 'device Employee No (= employees.staff_id)',
  `employee_id`       INT UNSIGNED DEFAULT NULL,
  `major`             SMALLINT UNSIGNED DEFAULT NULL,
  `minor`             SMALLINT UNSIGNED DEFAULT NULL,
  `verify_mode`       VARCHAR(40)  DEFAULT NULL,
  `attendance_status` VARCHAR(30)  DEFAULT NULL,
  `result`            ENUM('check_in','check_out','duplicate','unknown_person','on_leave',
                           'out_of_window','ignored','error') NOT NULL,
  `flagged`           TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'recorded, but broke a rule HR should review',
  `result_detail`     VARCHAR(255) DEFAULT NULL,
  `attendance_log_id` INT UNSIGNED DEFAULT NULL,
  `raw_payload`       MEDIUMTEXT   DEFAULT NULL COMMENT 'decoded event JSON (no snapshot)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_devev_serial` (`device_id`, `serial_no`),
  KEY `idx_devev_org_time` (`organization_id`, `event_time`),
  KEY `idx_devev_emp_time` (`employee_id`, `event_time`),
  KEY `idx_devev_result` (`organization_id`, `result`),
  CONSTRAINT `fk_devev_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_devev_dev` FOREIGN KEY (`device_id`)       REFERENCES `attendance_devices`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Where each clock-in / clock-out came from ───────────────
ALTER TABLE `attendance_logs`
  ADD COLUMN IF NOT EXISTS `check_in_source`     ENUM('app','qr','device','hr_override') DEFAULT NULL AFTER `check_in_device`,
  ADD COLUMN IF NOT EXISTS `check_out_source`    ENUM('app','qr','device','hr_override') DEFAULT NULL AFTER `check_out_device`,
  ADD COLUMN IF NOT EXISTS `check_in_device_id`  INT UNSIGNED DEFAULT NULL AFTER `check_in_source`,
  ADD COLUMN IF NOT EXISTS `check_out_device_id` INT UNSIGNED DEFAULT NULL AFTER `check_out_source`,
  ADD COLUMN IF NOT EXISTS `device_flag_reason`  VARCHAR(255) DEFAULT NULL;

-- Backfill sources for existing rows (only where still unknown).
UPDATE `attendance_logs`
   SET `check_in_source` = IF(`check_in_device` LIKE '[HR Override%', 'hr_override', 'app')
 WHERE `check_in` IS NOT NULL AND `check_in_source` IS NULL;
UPDATE `attendance_logs`
   SET `check_out_source` = IF(`check_out_device` LIKE '[HR Override%', 'hr_override', 'app')
 WHERE `check_out` IS NOT NULL AND `check_out_source` IS NULL;
