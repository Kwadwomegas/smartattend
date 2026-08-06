-- ============================================================
-- SmartAttend - Complete Database Schema
-- Version: 1.0.0
-- Engine: InnoDB | Charset: utf8mb4
-- ============================================================

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
SET time_zone = "+00:00";

CREATE DATABASE IF NOT EXISTS `smartattend` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `smartattend`;

-- ============================================================
-- TABLE: organizations (Multi-tenant root)
-- ============================================================
CREATE TABLE `organizations` (
  `id`           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`         CHAR(36)     NOT NULL,
  `name`         VARCHAR(150) NOT NULL,
  `slug`         VARCHAR(100) NOT NULL,
  `email`        VARCHAR(150) NOT NULL,
  `phone`        VARCHAR(30)  DEFAULT NULL,
  `address`      TEXT         DEFAULT NULL,
  `logo`         VARCHAR(255) DEFAULT NULL,
  `plan`         ENUM('basic','school','enterprise','government') NOT NULL DEFAULT 'basic',
  `timezone`     VARCHAR(60)  NOT NULL DEFAULT 'Africa/Lagos',
  `country`      VARCHAR(80)  DEFAULT 'Nigeria',
  `max_employees` INT UNSIGNED NOT NULL DEFAULT 50,
  `is_active`    TINYINT(1)   NOT NULL DEFAULT 1,
  `trial_ends_at` DATETIME    DEFAULT NULL,
  `settings`     JSON         DEFAULT NULL,
  `created_at`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_org_uuid` (`uuid`),
  UNIQUE KEY `uq_org_slug` (`slug`),
  KEY `idx_org_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: branches
-- ============================================================
CREATE TABLE `branches` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `name`            VARCHAR(120) NOT NULL,
  `code`            VARCHAR(20)  DEFAULT NULL,
  `address`         TEXT         DEFAULT NULL,
  `city`            VARCHAR(80)  DEFAULT NULL,
  `state`           VARCHAR(80)  DEFAULT NULL,
  `country`         VARCHAR(80)  DEFAULT NULL,
  `latitude`        DECIMAL(10,8) DEFAULT NULL,
  `longitude`       DECIMAL(11,8) DEFAULT NULL,
  `phone`           VARCHAR(30)  DEFAULT NULL,
  `email`           VARCHAR(150) DEFAULT NULL,
  `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_branch_uuid` (`uuid`),
  KEY `idx_branch_org` (`organization_id`),
  CONSTRAINT `fk_branch_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: departments
-- ============================================================
CREATE TABLE `departments` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `branch_id`       INT UNSIGNED DEFAULT NULL,
  `name`            VARCHAR(120) NOT NULL,
  `code`            VARCHAR(20)  DEFAULT NULL,
  `description`     TEXT         DEFAULT NULL,
  `manager_id`      INT UNSIGNED DEFAULT NULL,
  `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dept_uuid` (`uuid`),
  KEY `idx_dept_org` (`organization_id`),
  KEY `idx_dept_branch` (`branch_id`),
  CONSTRAINT `fk_dept_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_dept_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: shifts
-- ============================================================
CREATE TABLE `shifts` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `name`            VARCHAR(100) NOT NULL,
  `start_time`      TIME         NOT NULL,
  `end_time`        TIME         NOT NULL,
  `grace_period`    SMALLINT UNSIGNED NOT NULL DEFAULT 15 COMMENT 'minutes',
  `early_departure` SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT 'minutes before end_time',
  `is_overnight`    TINYINT(1)   NOT NULL DEFAULT 0,
  `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_shift_uuid` (`uuid`),
  KEY `idx_shift_org` (`organization_id`),
  CONSTRAINT `fk_shift_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: users (Authentication accounts)
-- ============================================================
CREATE TABLE `users` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `email`           VARCHAR(150) NOT NULL,
  `password`        VARCHAR(255) NOT NULL,
  `role`            ENUM('super_admin','org_admin','hr_manager','supervisor','employee') NOT NULL DEFAULT 'employee',
  `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
  `is_verified`     TINYINT(1)   NOT NULL DEFAULT 0,
  `must_reset_password` TINYINT(1) NOT NULL DEFAULT 0,
  `two_fa_enabled`  TINYINT(1)   NOT NULL DEFAULT 0,
  `two_fa_secret`   VARCHAR(64)  DEFAULT NULL,
  `last_login_at`   DATETIME     DEFAULT NULL,
  `last_login_ip`   VARCHAR(45)  DEFAULT NULL,
  `password_reset_token` VARCHAR(100) DEFAULT NULL,
  `password_reset_expires` DATETIME DEFAULT NULL,
  `email_verify_token` VARCHAR(100) DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_uuid` (`uuid`),
  UNIQUE KEY `uq_user_email_org` (`email`, `organization_id`),
  KEY `idx_user_org` (`organization_id`),
  KEY `idx_user_role` (`role`),
  CONSTRAINT `fk_user_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: employees
-- ============================================================
CREATE TABLE `employees` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `user_id`         INT UNSIGNED NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `branch_id`       INT UNSIGNED DEFAULT NULL,
  `department_id`   INT UNSIGNED DEFAULT NULL,
  `shift_id`        INT UNSIGNED DEFAULT NULL,
  `supervisor_id`   INT UNSIGNED DEFAULT NULL,
  `staff_id`        VARCHAR(50)  NOT NULL,
  `first_name`      VARCHAR(80)  NOT NULL,
  `last_name`       VARCHAR(80)  NOT NULL,
  `phone`           VARCHAR(30)  DEFAULT NULL,
  `position`        VARCHAR(100) DEFAULT NULL,
  `photo`           VARCHAR(255) DEFAULT NULL,
  `face_data`       MEDIUMTEXT   DEFAULT NULL COMMENT 'Base64 face descriptor JSON',
  `face_descriptor` TEXT         DEFAULT NULL COMMENT 'Raw 128-D descriptor JSON array',
  `face_registered` TINYINT(1)   NOT NULL DEFAULT 0,
  `gender`          ENUM('male','female','other') DEFAULT NULL,
  `date_of_birth`   DATE         DEFAULT NULL,
  `date_hired`      DATE         DEFAULT NULL,
  `employment_type` ENUM('full_time','part_time','contract','intern') NOT NULL DEFAULT 'full_time',
  `can_remote`      TINYINT(1)   NOT NULL DEFAULT 0,
  `is_field_worker` TINYINT(1)   NOT NULL DEFAULT 0,
  `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
  `notes`           TEXT         DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_emp_uuid` (`uuid`),
  UNIQUE KEY `uq_emp_staff_org` (`staff_id`, `organization_id`),
  KEY `idx_emp_user` (`user_id`),
  KEY `idx_emp_org` (`organization_id`),
  KEY `idx_emp_branch` (`branch_id`),
  KEY `idx_emp_dept` (`department_id`),
  KEY `idx_emp_shift` (`shift_id`),
  KEY `idx_emp_active` (`is_active`),
  CONSTRAINT `fk_emp_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_emp_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_emp_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_emp_dept` FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_emp_shift` FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: employee_transfers
-- ============================================================
CREATE TABLE `employee_transfers` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_id`     INT UNSIGNED NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `from_branch_id`  INT UNSIGNED DEFAULT NULL,
  `to_branch_id`    INT UNSIGNED NOT NULL,
  `effective_date`  DATE         NOT NULL,
  `reason`          TEXT         DEFAULT NULL,
  `transferred_by`  INT UNSIGNED NOT NULL COMMENT 'user_id of HR/admin who initiated',
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_transfer_emp`  (`employee_id`),
  KEY `idx_transfer_org`  (`organization_id`),
  KEY `idx_transfer_date` (`effective_date`),
  CONSTRAINT `fk_transfer_emp`  FOREIGN KEY (`employee_id`)    REFERENCES `employees`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_transfer_org`  FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_transfer_from` FOREIGN KEY (`from_branch_id`) REFERENCES `branches`(`id`)  ON DELETE SET NULL,
  CONSTRAINT `fk_transfer_to`   FOREIGN KEY (`to_branch_id`)   REFERENCES `branches`(`id`)  ON DELETE CASCADE,
  CONSTRAINT `fk_transfer_by`   FOREIGN KEY (`transferred_by`) REFERENCES `users`(`id`)     ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: geofence_locations
-- ============================================================
CREATE TABLE `geofence_locations` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `branch_id`       INT UNSIGNED DEFAULT NULL,
  `name`            VARCHAR(120) NOT NULL,
  `type`            ENUM('radius','polygon') NOT NULL DEFAULT 'radius',
  `latitude`        DECIMAL(10,8) DEFAULT NULL,
  `longitude`       DECIMAL(11,8) DEFAULT NULL,
  `radius`          INT UNSIGNED  DEFAULT 100 COMMENT 'meters',
  `polygon_coords`  JSON          DEFAULT NULL COMMENT 'Array of {lat,lng} for polygon type',
  `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_geo_uuid` (`uuid`),
  KEY `idx_geo_org` (`organization_id`),
  KEY `idx_geo_branch` (`branch_id`),
  CONSTRAINT `fk_geo_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_geo_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: attendance_logs
-- ============================================================
CREATE TABLE `attendance_logs` (
  `id`               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`             CHAR(36)     NOT NULL,
  `organization_id`  INT UNSIGNED NOT NULL,
  `employee_id`      INT UNSIGNED NOT NULL,
  `shift_id`         INT UNSIGNED DEFAULT NULL,
  `date`             DATE         NOT NULL,
  `check_in`         DATETIME     DEFAULT NULL,
  `check_out`        DATETIME     DEFAULT NULL,
  `check_in_lat`     DECIMAL(10,8) DEFAULT NULL,
  `check_in_lng`     DECIMAL(11,8) DEFAULT NULL,
  `check_in_address` VARCHAR(500)  DEFAULT NULL,
  `check_in_accuracy` FLOAT        DEFAULT NULL,
  `check_out_lat`    DECIMAL(10,8) DEFAULT NULL,
  `check_out_lng`    DECIMAL(11,8) DEFAULT NULL,
  `check_out_address` VARCHAR(500) DEFAULT NULL,
  `check_out_accuracy` FLOAT       DEFAULT NULL,
  `location_flagged` TINYINT(1)   NOT NULL DEFAULT 0,
  `check_in_photo`   VARCHAR(255)  DEFAULT NULL,
  `check_out_photo`  VARCHAR(255)  DEFAULT NULL,
  `check_in_device`  VARCHAR(100)  DEFAULT NULL,
  `check_out_device` VARCHAR(100)  DEFAULT NULL,
  `status`           ENUM('present','absent','late','half_day','on_leave','holiday','remote') NOT NULL DEFAULT 'absent',
  `is_late`          TINYINT(1)   NOT NULL DEFAULT 0,
  `is_early_departure` TINYINT(1) NOT NULL DEFAULT 0,
  `is_remote`        TINYINT(1)   NOT NULL DEFAULT 0,
  `field_request_id` INT UNSIGNED DEFAULT NULL COMMENT 'FK to field_attendance_requests if this clock-in/out was authorised by an approved field assignment',
  `is_geofence_valid` TINYINT(1)  DEFAULT NULL,
  `face_confidence`  DECIMAL(5,4) DEFAULT NULL COMMENT '0.0 - 1.0',
  `work_hours`       DECIMAL(5,2) DEFAULT NULL,
  `overtime_hours`   DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `notes`            TEXT         DEFAULT NULL,
  `verified_by`      INT UNSIGNED DEFAULT NULL,
  `created_at`       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_att_uuid` (`uuid`),
  UNIQUE KEY `uq_att_emp_date` (`employee_id`, `date`),
  KEY `idx_att_org` (`organization_id`),
  KEY `idx_att_date` (`date`),
  KEY `idx_att_status` (`status`),
  KEY `idx_att_emp_date_range` (`employee_id`, `date`),
  KEY `idx_att_field_req` (`field_request_id`),
  CONSTRAINT `fk_att_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_att_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_att_shift` FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- (double-default fix no longer needed — column defined correctly above)

-- ============================================================
-- TABLE: leave_requests
-- ============================================================
CREATE TABLE `leave_requests` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `employee_id`     INT UNSIGNED NOT NULL,
  `supervisor_id`   INT UNSIGNED DEFAULT NULL,
  `leave_type`      ENUM('annual','sick','maternity','paternity','emergency','unpaid','other') NOT NULL,
  `start_date`      DATE         NOT NULL,
  `end_date`        DATE         NOT NULL,
  `days`            TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `reason`          TEXT         NOT NULL,
  `status`          ENUM('pending','pending_supervisor','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  `reviewed_by`     INT UNSIGNED DEFAULT NULL,
  `reviewed_at`     DATETIME     DEFAULT NULL,
  `review_note`     TEXT         DEFAULT NULL,
  `supervisor_reviewed_by` INT UNSIGNED DEFAULT NULL,
  `supervisor_reviewed_at` DATETIME     DEFAULT NULL,
  `supervisor_note` TEXT         DEFAULT NULL,
  `attachment`      VARCHAR(255) DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leave_uuid` (`uuid`),
  KEY `idx_leave_emp` (`employee_id`),
  KEY `idx_leave_org` (`organization_id`),
  KEY `idx_leave_status` (`status`),
  KEY `idx_leave_dates` (`start_date`, `end_date`),
  CONSTRAINT `fk_leave_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_leave_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: leave_balances
-- ============================================================
CREATE TABLE `leave_balances` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_id`     INT UNSIGNED NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `year`            YEAR         NOT NULL,
  `annual_total`    TINYINT UNSIGNED NOT NULL DEFAULT 21,
  `annual_used`     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `sick_total`      TINYINT UNSIGNED NOT NULL DEFAULT 10,
  `sick_used`       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `emergency_total` TINYINT UNSIGNED NOT NULL DEFAULT 5,
  `emergency_used`  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `unpaid_used`     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_balance_emp_year` (`employee_id`, `year`),
  KEY `idx_balance_org` (`organization_id`),
  CONSTRAINT `fk_balance_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: employee_shifts (Many-to-many for flexible scheduling)
-- ============================================================
CREATE TABLE `employee_shifts` (
  `id`          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_id` INT UNSIGNED NOT NULL,
  `shift_id`    INT UNSIGNED NOT NULL,
  `day_of_week` TINYINT UNSIGNED NOT NULL COMMENT '0=Sun,1=Mon,...,6=Sat',
  `effective_from` DATE NOT NULL,
  `effective_to`   DATE DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_empshift_emp` (`employee_id`),
  KEY `idx_empshift_shift` (`shift_id`),
  CONSTRAINT `fk_empshift_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_empshift_shift` FOREIGN KEY (`shift_id`) REFERENCES `shifts`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: notifications
-- ============================================================
CREATE TABLE `notifications` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `user_id`         INT UNSIGNED NOT NULL,
  `type`            VARCHAR(60)  NOT NULL COMMENT 'late_arrival,absent,leave_request,etc',
  `title`           VARCHAR(200) NOT NULL,
  `message`         TEXT         NOT NULL,
  `data`            JSON         DEFAULT NULL,
  `is_read`         TINYINT(1)   NOT NULL DEFAULT 0,
  `read_at`         DATETIME     DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_uuid` (`uuid`),
  KEY `idx_notif_user` (`user_id`),
  KEY `idx_notif_org` (`organization_id`),
  KEY `idx_notif_read` (`is_read`),
  CONSTRAINT `fk_notif_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: audit_logs
-- ============================================================
CREATE TABLE `audit_logs` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id` INT UNSIGNED DEFAULT NULL,
  `user_id`         INT UNSIGNED DEFAULT NULL,
  `action`          VARCHAR(100) NOT NULL,
  `model`           VARCHAR(60)  DEFAULT NULL,
  `model_id`        INT UNSIGNED DEFAULT NULL,
  `old_values`      JSON         DEFAULT NULL,
  `new_values`      JSON         DEFAULT NULL,
  `ip_address`      VARCHAR(45)  DEFAULT NULL,
  `user_agent`      VARCHAR(255) DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_org` (`organization_id`),
  KEY `idx_audit_user` (`user_id`),
  KEY `idx_audit_model` (`model`, `model_id`),
  KEY `idx_audit_date` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: rate_limits (Login attempt throttling)
-- ============================================================
CREATE TABLE `rate_limits` (
  `id`         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `ip_address` VARCHAR(45)  NOT NULL,
  `action`     VARCHAR(30)  NOT NULL DEFAULT 'login',
  `attempts`   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `reset_at`   DATETIME     NOT NULL,
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rl_ip_action` (`ip_address`, `action`),
  KEY `idx_rl_reset` (`reset_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: refresh_tokens (JWT rotation)
-- ============================================================
CREATE TABLE `refresh_tokens` (
  `id`          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`     INT UNSIGNED NOT NULL,
  `token`       VARCHAR(255) NOT NULL,
  `device`      VARCHAR(100) DEFAULT NULL,
  `ip_address`  VARCHAR(45)  DEFAULT NULL,
  `expires_at`  DATETIME     NOT NULL,
  `revoked`     TINYINT(1)   NOT NULL DEFAULT 0,
  `created_at`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_refresh_token` (`token`),
  KEY `idx_refresh_user` (`user_id`),
  CONSTRAINT `fk_refresh_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: holidays
-- ============================================================
CREATE TABLE `holidays` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `organization_id` INT UNSIGNED NOT NULL,
  `name`            VARCHAR(120) NOT NULL,
  `date`            DATE         NOT NULL,
  `is_recurring`    TINYINT(1)   NOT NULL DEFAULT 0,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_holiday_org` (`organization_id`),
  KEY `idx_holiday_date` (`date`),
  CONSTRAINT `fk_holiday_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: attendance_corrections
-- ============================================================
CREATE TABLE `attendance_corrections` (
  `id`                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`                CHAR(36)     NOT NULL,
  `organization_id`     INT UNSIGNED NOT NULL,
  `employee_id`         INT UNSIGNED NOT NULL,
  `attendance_id`       INT UNSIGNED DEFAULT NULL,
  `correction_date`     DATE         NOT NULL,
  `requested_check_in`  DATETIME     DEFAULT NULL,
  `requested_check_out` DATETIME     DEFAULT NULL,
  `reason`              TEXT         NOT NULL,
  `status`              ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  `reviewed_by`         INT UNSIGNED DEFAULT NULL,
  `reviewed_at`         DATETIME     DEFAULT NULL,
  `review_note`         TEXT         DEFAULT NULL,
  `created_at`          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_corr_uuid` (`uuid`),
  KEY `idx_corr_org` (`organization_id`),
  KEY `idx_corr_emp` (`employee_id`),
  KEY `idx_corr_att` (`attendance_id`),
  KEY `idx_corr_date` (`correction_date`),
  KEY `idx_corr_status` (`status`),
  CONSTRAINT `fk_corr_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_corr_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_corr_att` FOREIGN KEY (`attendance_id`) REFERENCES `attendance_logs`(`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: field_attendance_requests
-- Temporary field-assignment permission for non-field workers. An approved
-- request lets the employee clock in/out remotely (outside the geofence) for
-- the approved date up to its end_time. See FieldAttendanceController.
-- ============================================================
CREATE TABLE `field_attendance_requests` (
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

-- ============================================================
-- TABLE: early_checkout_requests
-- Staff may only clock out after the org min_checkout_time (default 16:00).
-- Earlier clock-out needs an approved request. See EarlyCheckoutController.
-- ============================================================
CREATE TABLE `early_checkout_requests` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `employee_id`     INT UNSIGNED NOT NULL,
  `request_date`    DATE         NOT NULL,
  `reason`          TEXT         NOT NULL,
  `status`          ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  `reviewed_by`     INT UNSIGNED DEFAULT NULL,
  `reviewed_at`     DATETIME     DEFAULT NULL,
  `review_note`     TEXT         DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_eco_uuid` (`uuid`),
  KEY `idx_eco_org` (`organization_id`),
  KEY `idx_eco_emp` (`employee_id`),
  KEY `idx_eco_status` (`status`),
  KEY `idx_eco_emp_date_status` (`employee_id`, `request_date`, `status`),
  CONSTRAINT `fk_eco_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_eco_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- TABLE: employee_documents
-- ============================================================
CREATE TABLE `employee_documents` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `employee_id`     INT UNSIGNED NOT NULL,
  `document_type`   ENUM('contract','national_id','passport','certificate','performance_review','medical','other') NOT NULL DEFAULT 'other',
  `title`           VARCHAR(200) NOT NULL,
  `file_path`       VARCHAR(500) NOT NULL,
  `file_name`       VARCHAR(255) NOT NULL,
  `file_size`       INT UNSIGNED DEFAULT NULL,
  `mime_type`       VARCHAR(100) DEFAULT NULL,
  `expires_at`      DATE         DEFAULT NULL,
  `notes`           TEXT         DEFAULT NULL,
  `uploaded_by`     INT UNSIGNED NOT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_uuid` (`uuid`),
  KEY `idx_doc_org` (`organization_id`),
  KEY `idx_doc_emp` (`employee_id`),
  KEY `idx_doc_expires` (`expires_at`),
  KEY `idx_doc_uploaded_by` (`uploaded_by`),
  CONSTRAINT `fk_doc_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_doc_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_doc_uploader` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- SEED: Default Super Admin Organization
-- ============================================================
INSERT INTO `organizations` (`uuid`,`name`,`slug`,`email`,`plan`,`timezone`,`is_active`) VALUES
  (UUID(), 'KabTech Demo', 'kabtech-demo', 'admin@smartattend.com', 'enterprise', 'Africa/Lagos', 1);

INSERT INTO `users` (`uuid`,`organization_id`,`email`,`password`,`role`,`is_active`,`is_verified`) VALUES
  (UUID(), 1, 'admin@smartattend.com', '$2y$12$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'super_admin', 1, 1);
-- Default password: password
