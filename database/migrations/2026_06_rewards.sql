-- ============================================================
-- Migration: Employee Rewards & Recognition
-- Stores granted/approved attendance rewards (computed from the stats engine).
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS `reward_assignments` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid`            CHAR(36)     NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `employee_id`     INT UNSIGNED NOT NULL,
  `category`        VARCHAR(60)  NOT NULL COMMENT 'most_punctual,early_bird,perfect_attendance,best_percentage,longest_streak,employee_of_month,custom',
  `period_type`     ENUM('monthly','quarterly','annual','custom') NOT NULL DEFAULT 'monthly',
  `period_label`    VARCHAR(40)  NOT NULL COMMENT 'e.g. 2026-06, Q2-2026, 2026',
  `from_date`       DATE         NOT NULL,
  `to_date`         DATE         NOT NULL,
  `score`           DECIMAL(6,2) DEFAULT NULL,
  `rank_position`   INT UNSIGNED DEFAULT NULL,
  `title`           VARCHAR(150) DEFAULT NULL COMMENT 'display title / custom award name',
  `notes`           TEXT         DEFAULT NULL,
  `status`          ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  `approved_by`     INT UNSIGNED DEFAULT NULL,
  `approved_at`     DATETIME     DEFAULT NULL,
  `created_by`      INT UNSIGNED DEFAULT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_reward_uuid` (`uuid`),
  -- one auto reward per employee per category per period (custom awards are exempt via NULL-ish label handling)
  UNIQUE KEY `uq_reward_unique` (`organization_id`, `employee_id`, `category`, `period_label`),
  KEY `idx_reward_org` (`organization_id`),
  KEY `idx_reward_emp` (`employee_id`),
  KEY `idx_reward_period` (`period_label`),
  KEY `idx_reward_status` (`status`),
  CONSTRAINT `fk_reward_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_reward_emp` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
