-- ============================================================
-- Migration: Presence Integrity System
-- Combats "clock in then leave" time-theft by sampling presence
-- DURING the shift (not just at clock-in / clock-out):
--   • randomized face + GPS presence checks
--   • supervisor-initiated spot checks
--   • interval location pings + geofence-exit alerts
--   • anomaly detection on existing attendance data
-- All behaviour is governed per employee category by attendance_policies.
-- Idempotent.
-- ============================================================

-- ── Per-category configurable rules ─────────────────────────
-- One row per (organization, category). Employees resolve to a
-- category (field / remote / supervisor / office), falling back to
-- 'default'. category 'default' always exists per org.
CREATE TABLE IF NOT EXISTS `attendance_policies` (
  `id`                       INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id`          INT UNSIGNED NOT NULL,
  `category`                 ENUM('default','office','field','supervisor','remote') NOT NULL DEFAULT 'default',
  `is_enabled`               TINYINT(1)   NOT NULL DEFAULT 1   COMMENT 'master switch for this category',
  -- Layer 2: randomized presence checks
  `random_face_checks`       TINYINT(1)   NOT NULL DEFAULT 1,
  `checks_per_shift`         TINYINT UNSIGNED NOT NULL DEFAULT 2,
  `response_window_min`      SMALLINT UNSIGNED NOT NULL DEFAULT 15 COMMENT 'minutes to respond before MISSED',
  `require_face`             TINYINT(1)   NOT NULL DEFAULT 1   COMMENT 'face match required (else GPS-only)',
  -- Layer 3 / 9: interval location pings + geofence-exit alerts
  `location_ping_interval_min` SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = off; foreground pings every N min',
  `geofence_exit_alerts`     TINYINT(1)   NOT NULL DEFAULT 1   COMMENT 'alert when a check/ping lands outside the zone',
  `enforce_geofence`         TINYINT(1)   NOT NULL DEFAULT 1   COMMENT 'out-of-zone counts as a failed check (off for field)',
  -- Layer 1: anomaly detection
  `anomaly_detection`        TINYINT(1)   NOT NULL DEFAULT 1,
  `min_onsite_ratio`         DECIMAL(3,2) NOT NULL DEFAULT 0.50 COMMENT 'flag if actual on-site time < ratio*shift length',
  -- Layer 11: grace / breaks
  `break_grace_min`          SMALLINT UNSIGNED NOT NULL DEFAULT 60 COMMENT 'allowed deferral window for breaks/meetings',
  `notify_supervisor`        TINYINT(1)   NOT NULL DEFAULT 1,
  `created_at`               DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`               DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_policy_org_cat` (`organization_id`, `category`),
  KEY `idx_policy_org` (`organization_id`),
  CONSTRAINT `fk_policy_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed a sensible default policy for every existing organization.
INSERT INTO `attendance_policies` (`organization_id`, `category`)
SELECT o.`id`, 'default' FROM `organizations` o
WHERE NOT EXISTS (
  SELECT 1 FROM `attendance_policies` p
  WHERE p.`organization_id` = o.`id` AND p.`category` = 'default'
);

-- Field workers are legitimately mobile: keep checks but never enforce a zone.
INSERT INTO `attendance_policies`
  (`organization_id`, `category`, `enforce_geofence`, `geofence_exit_alerts`, `checks_per_shift`)
SELECT o.`id`, 'field', 0, 0, 1 FROM `organizations` o
WHERE NOT EXISTS (
  SELECT 1 FROM `attendance_policies` p
  WHERE p.`organization_id` = o.`id` AND p.`category` = 'field'
);

-- ── Presence check records ──────────────────────────────────
CREATE TABLE IF NOT EXISTS `presence_checks` (
  `id`                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`              CHAR(36)     NOT NULL,
  `organization_id`   INT UNSIGNED NOT NULL,
  `employee_id`       INT UNSIGNED NOT NULL,
  `attendance_log_id` INT UNSIGNED DEFAULT NULL,
  `date`              DATE         NOT NULL,
  `type`              ENUM('random','supervisor','interval','geofence_exit') NOT NULL DEFAULT 'random',
  `scheduled_at`      DATETIME     NOT NULL COMMENT 'when the check becomes due',
  `due_at`            DATETIME     NOT NULL COMMENT 'scheduled_at + response window',
  `responded_at`      DATETIME     DEFAULT NULL,
  `status`            ENUM('pending','passed','failed','missed','out_of_zone','deferred','cancelled')
                      NOT NULL DEFAULT 'pending',
  `lat`               DECIMAL(10,8) DEFAULT NULL,
  `lng`               DECIMAL(11,8) DEFAULT NULL,
  `accuracy`          FLOAT         DEFAULT NULL,
  `address`           VARCHAR(500)  DEFAULT NULL,
  `face_confidence`   DECIMAL(5,4)  DEFAULT NULL,
  `in_geofence`       TINYINT(1)    DEFAULT NULL,
  `distance`          INT UNSIGNED  DEFAULT NULL COMMENT 'metres to nearest zone when outside',
  `triggered_by`      INT UNSIGNED  DEFAULT NULL COMMENT 'user_id for supervisor spot checks',
  `note`              VARCHAR(500)  DEFAULT NULL COMMENT 'defer reason / failure detail',
  `created_at`        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pc_uuid` (`uuid`),
  KEY `idx_pc_org` (`organization_id`),
  KEY `idx_pc_emp_date` (`employee_id`, `date`),
  KEY `idx_pc_status` (`status`),
  KEY `idx_pc_due` (`status`, `due_at`),
  KEY `idx_pc_log` (`attendance_log_id`),
  CONSTRAINT `fk_pc_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_pc_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_pc_log` FOREIGN KEY (`attendance_log_id`) REFERENCES `attendance_logs`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A running tally on the attendance row makes the admin view + anomaly
-- detection cheap (no per-row subqueries).
ALTER TABLE `attendance_logs`
  ADD COLUMN IF NOT EXISTS `presence_checks_total`  SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER `location_flagged`,
  ADD COLUMN IF NOT EXISTS `presence_checks_passed` SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER `presence_checks_total`,
  ADD COLUMN IF NOT EXISTS `presence_flagged`       TINYINT(1) NOT NULL DEFAULT 0 AFTER `presence_checks_passed`,
  ADD COLUMN IF NOT EXISTS `presence_flag_reason`   VARCHAR(255) DEFAULT NULL AFTER `presence_flagged`;
