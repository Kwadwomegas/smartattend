-- ============================================================
-- Migration: Mobile Push Notifications (Expo)
-- Stores device push tokens + marks which notifications were pushed.
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS `push_tokens` (
  `id`              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`         INT UNSIGNED NOT NULL,
  `organization_id` INT UNSIGNED DEFAULT NULL,
  `token`           VARCHAR(255) NOT NULL,
  `platform`        VARCHAR(20)  NOT NULL DEFAULT 'android',
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_push_token` (`token`),
  KEY `idx_push_user` (`user_id`),
  CONSTRAINT `fk_push_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- notifications.pushed: 0 = not yet delivered to device, 1 = push sent.
SET @col := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'pushed');
SET @ddl := IF(@col = 0,
  'ALTER TABLE `notifications` ADD COLUMN `pushed` TINYINT(1) NOT NULL DEFAULT 0 AFTER `is_read`, ADD KEY `idx_notif_pushed` (`pushed`)',
  'SELECT 1');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
