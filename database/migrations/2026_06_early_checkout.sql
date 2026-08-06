-- ============================================================
-- Migration: Early Clock-Out Approval
-- Staff may only clock out after the org's min_checkout_time (default 16:00).
-- To clock out earlier they submit a request that HR/Admin must approve.
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS `early_checkout_requests` (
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
