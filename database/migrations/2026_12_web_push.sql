-- ============================================================
-- SmartAttend — Web Push (browser notifications). Idempotent.
--   push_subscriptions           one row per browser/device a user turned alerts on
--   presence_checks.notified_at  when the "check is due" push went out
-- Undo: remove the push_subscriptions table, then the idx_pc_due_notify
--       index and notified_at column from presence_checks.
-- ============================================================

CREATE TABLE IF NOT EXISTS `push_subscriptions` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`         INT UNSIGNED NOT NULL,
  `organization_id` INT UNSIGNED NOT NULL,
  `endpoint`        VARCHAR(1000) NOT NULL,          -- push service URL for this browser
  `endpoint_hash`   CHAR(64)     NOT NULL,           -- sha256(endpoint), for the unique key
  `p256dh`          VARCHAR(120) NOT NULL,           -- browser public key (base64url)
  `auth`            VARCHAR(40)  NOT NULL,           -- browser auth secret (base64url)
  `user_agent`      VARCHAR(255) DEFAULT NULL,
  `last_success_at` DATETIME     DEFAULT NULL,
  `failures`        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_push_endpoint` (`endpoint_hash`),
  KEY `idx_push_user` (`user_id`),
  CONSTRAINT `fk_pushsub_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `presence_checks`
  ADD COLUMN IF NOT EXISTS `notified_at` DATETIME NULL DEFAULT NULL AFTER `due_at`,
  ADD INDEX IF NOT EXISTS `idx_pc_due_notify` (`status`, `notified_at`, `scheduled_at`);
