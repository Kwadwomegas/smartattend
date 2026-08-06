<!DOCTYPE html>
<html>
<head>
<title>SmartAttend — Database Setup</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Inter,-apple-system,sans-serif;background:#F2F4F7;padding:40px;color:#111827}
  .container{max-width:680px;margin:0 auto;background:#fff;border-radius:16px;padding:32px;box-shadow:0 4px 24px rgba(0,0,0,0.09)}
  h1{font-size:1.5rem;font-weight:800;margin-bottom:4px;letter-spacing:-0.02em}
  .sub{color:#6B7280;margin-bottom:24px;font-size:0.9rem}
  .step{display:flex;align-items:flex-start;gap:10px;padding:10px 14px;border-radius:8px;margin-bottom:6px;font-size:0.875rem;line-height:1.5}
  .step.ok  {background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0}
  .step.fail{background:#FEF2F2;color:#991B1B;border:1px solid #FECACA}
  .step.info{background:#EFF6FF;color:#1E40AF;border:1px solid #BFDBFE}
  .step.warn{background:#FFFBEB;color:#92400E;border:1px solid #FDE68A}
  .btn{display:inline-flex;align-items:center;gap:8px;padding:12px 28px;background:linear-gradient(135deg,#4F6CF7,#818CF8);color:#fff;border:none;border-radius:10px;font-size:1rem;font-weight:600;cursor:pointer;text-decoration:none;margin-top:20px;box-shadow:0 4px 12px rgba(79,108,247,0.3)}
  code{background:#F3F4F6;padding:2px 6px;border-radius:4px;font-family:monospace;font-size:0.85em}
  .divider{height:1px;background:#F3F4F6;margin:20px 0}
  .cred{background:linear-gradient(135deg,#EEF2FF,#F5F3FF);border:1px solid #C7D2FE;border-radius:10px;padding:16px;margin-top:20px}
  .cred h3{font-size:0.9rem;font-weight:700;margin-bottom:10px;color:#3730A3}
  .cred table{width:100%;border-collapse:collapse;font-size:0.875rem}
  .cred td{padding:5px 0}
  .cred td:first-child{color:#6B7280;width:120px}
  .cred td strong{font-family:monospace;background:#E0E7FF;padding:2px 8px;border-radius:4px}
</style>
</head>
<body>
<div class="container">
  <h1>🚀 SmartAttend — Database Setup</h1>
  <p class="sub">Creates the <code>smartattend</code> database and all required tables using MySQLi.</p>

<?php
$steps = [];
$fatal = false;

require_once __DIR__ . '/../config/database.php';
$steps[] = ['ok', '✅ Config loaded — Host: <code>'.DB_HOST.'</code> | DB: <code>'.DB_NAME.'</code>'];

// ── STEP 1: Connect with MySQLi (no DB selected yet) ──────────
$mysqli = @new mysqli(DB_HOST, DB_USER, DB_PASS, '', (int)DB_PORT);
if ($mysqli->connect_errno) {
    $steps[] = ['fail', '❌ MySQL connection failed: ' . $mysqli->connect_error];
    $fatal = true;
} else {
    $steps[] = ['ok', '✅ MySQL connection successful (MySQLi)'];
    $mysqli->set_charset('utf8mb4');
}

// ── STEP 2: Create database ────────────────────────────────────
if (!$fatal) {
    $sql = "CREATE DATABASE IF NOT EXISTS `".DB_NAME."` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
    if (!$mysqli->query($sql)) {
        $steps[] = ['fail', '❌ Could not create database: ' . $mysqli->error];
        $fatal = true;
    } else {
        $steps[] = ['ok', '✅ Database <code>'.DB_NAME.'</code> ready'];
    }
}

// ── STEP 3: Select the database ────────────────────────────────
if (!$fatal) {
    if (!$mysqli->select_db(DB_NAME)) {
        $steps[] = ['fail', '❌ Could not select database: ' . $mysqli->error];
        $fatal = true;
    } else {
        $steps[] = ['ok', '✅ Using database <code>'.DB_NAME.'</code>'];
    }
}

// ── STEP 4: Disable FK checks so tables can be created in any order ──
if (!$fatal) {
    $mysqli->query('SET FOREIGN_KEY_CHECKS = 0');
    $mysqli->query('SET SQL_MODE = ""');
    $steps[] = ['info', 'ℹ️ Foreign key checks disabled for import'];
}

// ── STEP 5: Execute each CREATE TABLE directly in PHP ─────────
// (Bypasses all SQL-file parsing issues entirely)
if (!$fatal) {

    $tables = [

        'organizations' => "CREATE TABLE IF NOT EXISTS `organizations` (
          `id`            INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`          CHAR(36)     NOT NULL,
          `name`          VARCHAR(150) NOT NULL,
          `slug`          VARCHAR(100) NOT NULL,
          `email`         VARCHAR(150) NOT NULL,
          `phone`         VARCHAR(30)  DEFAULT NULL,
          `address`       TEXT         DEFAULT NULL,
          `logo`          VARCHAR(255) DEFAULT NULL,
          `plan`          ENUM('basic','school','enterprise','government') NOT NULL DEFAULT 'basic',
          `timezone`      VARCHAR(60)  NOT NULL DEFAULT 'Africa/Accra',
          `country`       VARCHAR(80)  DEFAULT 'Ghana',
          `max_employees` INT UNSIGNED NOT NULL DEFAULT 50,
          `is_active`     TINYINT(1)   NOT NULL DEFAULT 1,
          `trial_ends_at` DATETIME     DEFAULT NULL,
          `settings`      JSON         DEFAULT NULL,
          `created_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_org_uuid` (`uuid`),
          UNIQUE KEY `uq_org_slug` (`slug`),
          KEY `idx_org_active` (`is_active`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'branches' => "CREATE TABLE IF NOT EXISTS `branches` (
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'departments' => "CREATE TABLE IF NOT EXISTS `departments` (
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
          CONSTRAINT `fk_dept_org`    FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_dept_branch` FOREIGN KEY (`branch_id`)       REFERENCES `branches`(`id`)      ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'shifts' => "CREATE TABLE IF NOT EXISTS `shifts` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`            CHAR(36)     NOT NULL,
          `organization_id` INT UNSIGNED NOT NULL,
          `name`            VARCHAR(100) NOT NULL,
          `start_time`      TIME         NOT NULL,
          `end_time`        TIME         NOT NULL,
          `grace_period`    SMALLINT UNSIGNED NOT NULL DEFAULT 15,
          `early_departure` SMALLINT UNSIGNED NOT NULL DEFAULT 30,
          `is_overnight`    TINYINT(1)   NOT NULL DEFAULT 0,
          `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_shift_uuid` (`uuid`),
          KEY `idx_shift_org` (`organization_id`),
          CONSTRAINT `fk_shift_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'users' => "CREATE TABLE IF NOT EXISTS `users` (
          `id`                     INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`                   CHAR(36)     NOT NULL,
          `organization_id`        INT UNSIGNED NOT NULL,
          `email`                  VARCHAR(150) NOT NULL,
          `password`               VARCHAR(255) NOT NULL,
          `role`                   ENUM('super_admin','org_admin','hr_manager','supervisor','employee') NOT NULL DEFAULT 'employee',
          `is_active`              TINYINT(1)   NOT NULL DEFAULT 1,
          `is_verified`            TINYINT(1)   NOT NULL DEFAULT 0,
          `must_reset_password`    TINYINT(1)   NOT NULL DEFAULT 0,
          `two_fa_enabled`         TINYINT(1)   NOT NULL DEFAULT 0,
          `two_fa_secret`          VARCHAR(64)  DEFAULT NULL,
          `last_login_at`          DATETIME     DEFAULT NULL,
          `last_login_ip`          VARCHAR(45)  DEFAULT NULL,
          `password_reset_token`   VARCHAR(100) DEFAULT NULL,
          `password_reset_expires` DATETIME     DEFAULT NULL,
          `email_verify_token`     VARCHAR(100) DEFAULT NULL,
          `created_at`             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_user_uuid` (`uuid`),
          UNIQUE KEY `uq_user_email_org` (`email`,`organization_id`),
          KEY `idx_user_org` (`organization_id`),
          KEY `idx_user_role` (`role`),
          CONSTRAINT `fk_user_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'employees' => "CREATE TABLE IF NOT EXISTS `employees` (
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
          `face_data`       TEXT         DEFAULT NULL,
          `face_descriptor` JSON         DEFAULT NULL,
          `face_registered` TINYINT(1)   NOT NULL DEFAULT 0,
          `gender`          ENUM('male','female','other') DEFAULT NULL,
          `date_of_birth`   DATE         DEFAULT NULL,
          `date_hired`      DATE         DEFAULT NULL,
          `employment_type` ENUM('full_time','part_time','contract','intern') NOT NULL DEFAULT 'full_time',
          `can_remote`      TINYINT(1)   NOT NULL DEFAULT 0,
          `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
          `notes`           TEXT         DEFAULT NULL,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_emp_uuid` (`uuid`),
          UNIQUE KEY `uq_emp_staff_org` (`staff_id`,`organization_id`),
          KEY `idx_emp_user`   (`user_id`),
          KEY `idx_emp_org`    (`organization_id`),
          KEY `idx_emp_branch` (`branch_id`),
          KEY `idx_emp_dept`   (`department_id`),
          KEY `idx_emp_shift`  (`shift_id`),
          KEY `idx_emp_active` (`is_active`),
          CONSTRAINT `fk_emp_user`   FOREIGN KEY (`user_id`)         REFERENCES `users`(`id`)         ON DELETE CASCADE,
          CONSTRAINT `fk_emp_org`    FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_emp_branch` FOREIGN KEY (`branch_id`)       REFERENCES `branches`(`id`)      ON DELETE SET NULL,
          CONSTRAINT `fk_emp_dept`   FOREIGN KEY (`department_id`)   REFERENCES `departments`(`id`)   ON DELETE SET NULL,
          CONSTRAINT `fk_emp_shift`  FOREIGN KEY (`shift_id`)        REFERENCES `shifts`(`id`)        ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'geofence_locations' => "CREATE TABLE IF NOT EXISTS `geofence_locations` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`            CHAR(36)     NOT NULL,
          `organization_id` INT UNSIGNED NOT NULL,
          `branch_id`       INT UNSIGNED DEFAULT NULL,
          `name`            VARCHAR(120) NOT NULL,
          `type`            ENUM('radius','polygon') NOT NULL DEFAULT 'radius',
          `latitude`        DECIMAL(10,8) DEFAULT NULL,
          `longitude`       DECIMAL(11,8) DEFAULT NULL,
          `radius`          INT UNSIGNED  DEFAULT 100,
          `polygon_coords`  JSON          DEFAULT NULL,
          `is_active`       TINYINT(1)   NOT NULL DEFAULT 1,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_geo_uuid` (`uuid`),
          KEY `idx_geo_org`    (`organization_id`),
          KEY `idx_geo_branch` (`branch_id`),
          CONSTRAINT `fk_geo_org`    FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_geo_branch` FOREIGN KEY (`branch_id`)       REFERENCES `branches`(`id`)      ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'attendance_logs' => "CREATE TABLE IF NOT EXISTS `attendance_logs` (
          `id`                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`               CHAR(36)     NOT NULL,
          `organization_id`    INT UNSIGNED NOT NULL,
          `employee_id`        INT UNSIGNED NOT NULL,
          `shift_id`           INT UNSIGNED DEFAULT NULL,
          `date`               DATE         NOT NULL,
          `check_in`           DATETIME     DEFAULT NULL,
          `check_out`          DATETIME     DEFAULT NULL,
          `check_in_lat`       DECIMAL(10,8) DEFAULT NULL,
          `check_in_lng`       DECIMAL(11,8) DEFAULT NULL,
          `check_out_lat`      DECIMAL(10,8) DEFAULT NULL,
          `check_out_lng`      DECIMAL(11,8) DEFAULT NULL,
          `check_in_photo`     VARCHAR(255)  DEFAULT NULL,
          `check_out_photo`    VARCHAR(255)  DEFAULT NULL,
          `check_in_device`    VARCHAR(100)  DEFAULT NULL,
          `check_out_device`   VARCHAR(100)  DEFAULT NULL,
          `status`             ENUM('present','absent','late','half_day','on_leave','holiday','remote') NOT NULL DEFAULT 'absent',
          `is_late`            TINYINT(1)   NOT NULL DEFAULT 0,
          `is_early_departure` TINYINT(1)   NOT NULL DEFAULT 0,
          `is_remote`          TINYINT(1)   NOT NULL DEFAULT 0,
          `is_geofence_valid`  TINYINT(1)   DEFAULT NULL,
          `face_confidence`    DECIMAL(5,4) DEFAULT NULL,
          `work_hours`         DECIMAL(5,2) DEFAULT NULL,
          `overtime_hours`     DECIMAL(5,2) NOT NULL DEFAULT 0.00,
          `notes`              TEXT         DEFAULT NULL,
          `verified_by`        INT UNSIGNED DEFAULT NULL,
          `created_at`         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_att_uuid` (`uuid`),
          UNIQUE KEY `uq_att_emp_date` (`employee_id`,`date`),
          KEY `idx_att_org`           (`organization_id`),
          KEY `idx_att_date`          (`date`),
          KEY `idx_att_status`        (`status`),
          KEY `idx_att_emp_date_range`(`employee_id`,`date`),
          CONSTRAINT `fk_att_org`   FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_att_emp`   FOREIGN KEY (`employee_id`)     REFERENCES `employees`(`id`)     ON DELETE CASCADE,
          CONSTRAINT `fk_att_shift` FOREIGN KEY (`shift_id`)        REFERENCES `shifts`(`id`)        ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'leave_requests' => "CREATE TABLE IF NOT EXISTS `leave_requests` (
          `id`                     INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`                   CHAR(36)     NOT NULL,
          `organization_id`        INT UNSIGNED NOT NULL,
          `employee_id`            INT UNSIGNED NOT NULL,
          `supervisor_id`          INT UNSIGNED DEFAULT NULL,
          `leave_type`             ENUM('annual','sick','maternity','paternity','emergency','unpaid','other') NOT NULL,
          `start_date`             DATE         NOT NULL,
          `end_date`               DATE         NOT NULL,
          `days`                   TINYINT UNSIGNED NOT NULL DEFAULT 1,
          `reason`                 TEXT         NOT NULL,
          `status`                 ENUM('pending','pending_supervisor','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
          `reviewed_by`            INT UNSIGNED DEFAULT NULL,
          `reviewed_at`            DATETIME     DEFAULT NULL,
          `review_note`            TEXT         DEFAULT NULL,
          `supervisor_reviewed_by` INT UNSIGNED DEFAULT NULL,
          `supervisor_reviewed_at` DATETIME     DEFAULT NULL,
          `supervisor_note`        TEXT         DEFAULT NULL,
          `attachment`             VARCHAR(255) DEFAULT NULL,
          `created_at`             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_leave_uuid` (`uuid`),
          KEY `idx_leave_emp`    (`employee_id`),
          KEY `idx_leave_org`    (`organization_id`),
          KEY `idx_leave_status` (`status`),
          KEY `idx_leave_dates`  (`start_date`,`end_date`),
          CONSTRAINT `fk_leave_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_leave_emp` FOREIGN KEY (`employee_id`)     REFERENCES `employees`(`id`)     ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'leave_balances' => "CREATE TABLE IF NOT EXISTS `leave_balances` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `employee_id`     INT UNSIGNED NOT NULL,
          `organization_id` INT UNSIGNED NOT NULL,
          `year`            YEAR         NOT NULL,
          `annual_total`    TINYINT UNSIGNED NOT NULL DEFAULT 21,
          `annual_used`     TINYINT UNSIGNED NOT NULL DEFAULT 0,
          `sick_total`      TINYINT UNSIGNED NOT NULL DEFAULT 10,
          `sick_used`       TINYINT UNSIGNED NOT NULL DEFAULT 0,
          `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_balance_emp_year` (`employee_id`,`year`),
          KEY `idx_balance_org` (`organization_id`),
          CONSTRAINT `fk_balance_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'employee_shifts' => "CREATE TABLE IF NOT EXISTS `employee_shifts` (
          `id`             INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `employee_id`    INT UNSIGNED NOT NULL,
          `shift_id`       INT UNSIGNED NOT NULL,
          `day_of_week`    TINYINT UNSIGNED NOT NULL,
          `effective_from` DATE NOT NULL,
          `effective_to`   DATE DEFAULT NULL,
          PRIMARY KEY (`id`),
          KEY `idx_empshift_emp`   (`employee_id`),
          KEY `idx_empshift_shift` (`shift_id`),
          CONSTRAINT `fk_empshift_emp`   FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_empshift_shift` FOREIGN KEY (`shift_id`)    REFERENCES `shifts`(`id`)    ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'employee_transfers' => "CREATE TABLE IF NOT EXISTS `employee_transfers` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `employee_id`     INT UNSIGNED NOT NULL,
          `organization_id` INT UNSIGNED NOT NULL,
          `from_branch_id`  INT UNSIGNED DEFAULT NULL,
          `to_branch_id`    INT UNSIGNED NOT NULL,
          `effective_date`  DATE         NOT NULL,
          `reason`          TEXT         DEFAULT NULL,
          `transferred_by`  INT UNSIGNED NOT NULL,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          KEY `idx_transfer_emp` (`employee_id`),
          KEY `idx_transfer_org` (`organization_id`),
          CONSTRAINT `fk_transfer_emp`  FOREIGN KEY (`employee_id`)    REFERENCES `employees`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_transfer_org`  FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_transfer_from` FOREIGN KEY (`from_branch_id`) REFERENCES `branches`(`id`) ON DELETE SET NULL,
          CONSTRAINT `fk_transfer_to`   FOREIGN KEY (`to_branch_id`)   REFERENCES `branches`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'attendance_corrections' => "CREATE TABLE IF NOT EXISTS `attendance_corrections` (
          `id`                   INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`                 CHAR(36)     NOT NULL,
          `organization_id`      INT UNSIGNED NOT NULL,
          `employee_id`          INT UNSIGNED NOT NULL,
          `attendance_id`        INT UNSIGNED DEFAULT NULL,
          `correction_date`      DATE         NOT NULL,
          `requested_check_in`   DATETIME     DEFAULT NULL,
          `requested_check_out`  DATETIME     DEFAULT NULL,
          `reason`               TEXT         NOT NULL,
          `status`               ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
          `reviewed_by`          INT UNSIGNED DEFAULT NULL,
          `reviewed_at`          DATETIME     DEFAULT NULL,
          `review_note`          TEXT         DEFAULT NULL,
          `created_at`           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          `updated_at`           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_corr_uuid` (`uuid`),
          KEY `idx_corr_emp`    (`employee_id`),
          KEY `idx_corr_org`    (`organization_id`),
          KEY `idx_corr_status` (`status`),
          CONSTRAINT `fk_corr_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_corr_emp` FOREIGN KEY (`employee_id`)     REFERENCES `employees`(`id`)     ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'employee_documents' => "CREATE TABLE IF NOT EXISTS `employee_documents` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`            CHAR(36)     NOT NULL,
          `organization_id` INT UNSIGNED NOT NULL,
          `employee_id`     INT UNSIGNED NOT NULL,
          `document_type`   ENUM('contract','national_id','passport','certificate','performance_review','medical','other') NOT NULL DEFAULT 'other',
          `title`           VARCHAR(200) NOT NULL,
          `file_path`       VARCHAR(300) NOT NULL,
          `file_name`       VARCHAR(255) NOT NULL,
          `file_size`       INT UNSIGNED NOT NULL,
          `mime_type`       VARCHAR(100) NOT NULL,
          `expires_at`      DATE         DEFAULT NULL,
          `notes`           TEXT         DEFAULT NULL,
          `uploaded_by`     INT UNSIGNED NOT NULL,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_doc_uuid` (`uuid`),
          KEY `idx_doc_emp`     (`employee_id`),
          KEY `idx_doc_org`     (`organization_id`),
          KEY `idx_doc_expires` (`expires_at`),
          CONSTRAINT `fk_doc_org`  FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
          CONSTRAINT `fk_doc_emp`  FOREIGN KEY (`employee_id`)     REFERENCES `employees`(`id`)     ON DELETE CASCADE,
          CONSTRAINT `fk_doc_user` FOREIGN KEY (`uploaded_by`)     REFERENCES `users`(`id`)         ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'notifications' => "CREATE TABLE IF NOT EXISTS `notifications` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `uuid`            CHAR(36)     NOT NULL,
          `organization_id` INT UNSIGNED NOT NULL,
          `user_id`         INT UNSIGNED NOT NULL,
          `type`            VARCHAR(60)  NOT NULL,
          `title`           VARCHAR(200) NOT NULL,
          `message`         TEXT         NOT NULL,
          `data`            JSON         DEFAULT NULL,
          `is_read`         TINYINT(1)   NOT NULL DEFAULT 0,
          `read_at`         DATETIME     DEFAULT NULL,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uq_notif_uuid` (`uuid`),
          KEY `idx_notif_user` (`user_id`),
          KEY `idx_notif_org`  (`organization_id`),
          KEY `idx_notif_read` (`is_read`),
          CONSTRAINT `fk_notif_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'audit_logs' => "CREATE TABLE IF NOT EXISTS `audit_logs` (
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
          KEY `idx_audit_org`   (`organization_id`),
          KEY `idx_audit_user`  (`user_id`),
          KEY `idx_audit_model` (`model`,`model_id`),
          KEY `idx_audit_date`  (`created_at`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'refresh_tokens' => "CREATE TABLE IF NOT EXISTS `refresh_tokens` (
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
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

        'holidays' => "CREATE TABLE IF NOT EXISTS `holidays` (
          `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
          `organization_id` INT UNSIGNED NOT NULL,
          `name`            VARCHAR(120) NOT NULL,
          `date`            DATE         NOT NULL,
          `is_recurring`    TINYINT(1)   NOT NULL DEFAULT 0,
          `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          KEY `idx_holiday_org`  (`organization_id`),
          KEY `idx_holiday_date` (`date`),
          CONSTRAINT `fk_holiday_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
    ];

    $created = 0;
    foreach ($tables as $name => $ddl) {
        if ($mysqli->query($ddl)) {
            $steps[] = ['ok', "✅ Table <code>$name</code> — ready"];
            $created++;
        } else {
            $steps[] = ['fail', "❌ Table <code>$name</code> failed: " . $mysqli->error];
            $fatal = true;
        }
    }
    $steps[] = ['info', "ℹ️ $created / " . count($tables) . " tables processed"];
}

// ── STEP 5b: Migrate existing installs — add missing columns ──
// ALTER TABLE ... ADD COLUMN IF NOT EXISTS is safe to run on every setup
// visit: it's a no-op when the column already exists (MariaDB 10.0.2+).
if (!$fatal) {
    $migrations = [
        // users: forced password-reset flag (used by AuthMiddleware)
        "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `must_reset_password` TINYINT(1) NOT NULL DEFAULT 0 AFTER `is_verified`",

        // employees: biometric descriptor storage (used by EmployeeController::registerFace)
        "ALTER TABLE `employees` ADD COLUMN IF NOT EXISTS `face_descriptor` JSON DEFAULT NULL AFTER `face_data`",

        // leave_requests: multi-level approval columns
        "ALTER TABLE `leave_requests` ADD COLUMN IF NOT EXISTS `supervisor_id`          INT UNSIGNED DEFAULT NULL AFTER `employee_id`",
        "ALTER TABLE `leave_requests` ADD COLUMN IF NOT EXISTS `supervisor_reviewed_by` INT UNSIGNED DEFAULT NULL AFTER `review_note`",
        "ALTER TABLE `leave_requests` ADD COLUMN IF NOT EXISTS `supervisor_reviewed_at` DATETIME     DEFAULT NULL AFTER `supervisor_reviewed_by`",
        "ALTER TABLE `leave_requests` ADD COLUMN IF NOT EXISTS `supervisor_note`        TEXT         DEFAULT NULL AFTER `supervisor_reviewed_at`",
        // Expand the status enum to include the new pending_supervisor value
        "ALTER TABLE `leave_requests` MODIFY COLUMN `status` ENUM('pending','pending_supervisor','approved','rejected','cancelled') NOT NULL DEFAULT 'pending'",
    ];

    $migrated = 0;
    foreach ($migrations as $sql) {
        if ($mysqli->query($sql)) {
            $migrated++;
        } else {
            // Non-fatal: log the error but continue (column may have a different definition)
            $steps[] = ['warn', '⚠️ Migration skipped: ' . $mysqli->error . ' <code>' . htmlspecialchars(substr($sql, 0, 80)) . '…</code>'];
        }
    }
    $steps[] = ['ok', "✅ Schema migrations: $migrated / " . count($migrations) . " applied"];
}

// ── STEP 6: Re-enable FK checks ────────────────────────────────
if (!$fatal) {
    $mysqli->query('SET FOREIGN_KEY_CHECKS = 1');
}

// ── STEP 7: Seed default org + admin ──────────────────────────
if (!$fatal) {
    // Generate a FRESH hash every time setup runs — no hardcoded strings
    $adminEmail    = 'admin@smartattend.com';
    $adminPassword = 'Password@123';
    $freshHash     = password_hash($adminPassword, PASSWORD_BCRYPT, ['cost' => 10]);

    // --- Organization ---
    $orgRow = $mysqli->query("SELECT id FROM `organizations` WHERE slug='kabtech-demo' LIMIT 1")->fetch_assoc();

    if (!$orgRow) {
        $q = "INSERT INTO `organizations`
                (`uuid`,`name`,`slug`,`email`,`plan`,`timezone`,`is_active`)
              VALUES (UUID(),'KabTech Demo','kabtech-demo','$adminEmail','enterprise','Africa/Accra',1)";
        $mysqli->query($q);
        $orgId = $mysqli->insert_id;
        $steps[] = ['ok', '✅ Organization seeded'];
    } else {
        $orgId = $orgRow['id'];
        $steps[] = ['info', 'ℹ️ Organization already exists (id=' . $orgId . ')'];
    }

    // --- Admin user: INSERT or UPDATE password ---
    $userRow = $mysqli->query("SELECT id FROM `users` WHERE email='$adminEmail' LIMIT 1")->fetch_assoc();

    if (!$userRow) {
        $q = "INSERT INTO `users`
                (`uuid`,`organization_id`,`email`,`password`,`role`,`is_active`,`is_verified`)
              VALUES (UUID(),$orgId,'$adminEmail','$freshHash','super_admin',1,1)";
        if ($mysqli->query($q)) {
            $steps[] = ['ok', "✅ Admin account created with fresh password hash"];
        } else {
            $steps[] = ['warn', '⚠️ Could not create admin user: ' . $mysqli->error];
        }
    } else {
        // Always reset the password so it's guaranteed correct
        $uid = $userRow['id'];
        $mysqli->query("UPDATE `users` SET `password`='$freshHash', `is_active`=1, `is_verified`=1 WHERE id=$uid");
        $steps[] = ['ok', "✅ Admin password reset to fresh hash (id=$uid)"];
    }

    $steps[] = ['info', "ℹ️ Login: <strong>$adminEmail</strong> / <strong>$adminPassword</strong>"];
}

// ── STEP 8: Final verification ─────────────────────────────────
if (!$fatal) {
    $allTables = [];
    $res = $mysqli->query("SHOW TABLES");
    while ($r = $res->fetch_row()) $allTables[] = $r[0];

    $required = ['organizations','branches','departments','shifts','users',
                 'employees','attendance_logs','geofence_locations',
                 'leave_requests','leave_balances','employee_shifts',
                 'employee_transfers','attendance_corrections','employee_documents',
                 'notifications','audit_logs','refresh_tokens','holidays'];
    $missing  = array_diff($required, $allTables);

    if (empty($missing)) {
        $steps[] = ['ok', '✅ All <strong>' . count($allTables) . '</strong> tables verified successfully'];
    } else {
        foreach ($missing as $t) {
            $steps[] = ['fail', "❌ Missing table: <code>$t</code>"];
            $fatal = true;
        }
    }
}

$mysqli->close();

// ── Render ─────────────────────────────────────────────────────
foreach ($steps as [$cls, $msg]) {
    echo "<div class='step $cls'><span>$msg</span></div>\n";
}
?>

<?php if ($fatal): ?>
  <div class="divider"></div>
  <div class="step fail">🛑 Setup could not complete. Fix the errors above and refresh this page.</div>
<?php else: ?>
  <div class="cred">
    <h3>🔐 Default Login Credentials</h3>
    <table>
      <tr><td>URL</td><td><strong>http://localhost/Attendance</strong></td></tr>
      <tr><td>Email</td><td><strong>admin@smartattend.com</strong></td></tr>
      <tr><td>Password</td><td><strong>Password@123</strong></td></tr>
      <tr><td>Role</td><td><strong>super_admin</strong></td></tr>
    </table>
  </div>
  <a href="/Attendance/public/index.html" class="btn">🎉 Launch SmartAttend</a>
  <div class="divider"></div>
  <div class="step warn">🔒 Delete <code>database/setup.php</code> after going to production.</div>
<?php endif; ?>

</div>
</body>
</html>
