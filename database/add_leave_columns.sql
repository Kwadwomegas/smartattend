-- Add emergency and unpaid leave tracking columns to leave_balances
-- Run once: mysql -u root smartattend < database/add_leave_columns.sql

ALTER TABLE leave_balances
    ADD COLUMN `emergency_total` TINYINT UNSIGNED NOT NULL DEFAULT 5 AFTER `sick_used`,
    ADD COLUMN `emergency_used`  TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `emergency_total`,
    ADD COLUMN `unpaid_used`     TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `emergency_used`;
