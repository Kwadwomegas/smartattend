-- ============================================================
-- SmartAttend — Remove mobile-app push notifications. Idempotent.
-- The mobile apps were retired (2026-12); SmartAttend is web only.
--   push_tokens            Expo push tokens of the mobile app
--   notifications.pushed   "sent to the phone" marker
-- In-app notifications themselves are untouched.
-- Undo: re-run 2026_06_push_notifications.sql.
-- ============================================================

DROP TABLE IF EXISTS push_tokens;

ALTER TABLE notifications
  DROP INDEX IF EXISTS idx_notif_pushed,
  DROP COLUMN IF EXISTS pushed;
