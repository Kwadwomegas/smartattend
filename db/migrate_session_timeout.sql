-- ============================================================
-- SmartAttend — Session Idle-Timeout Support
-- ------------------------------------------------------------
-- Adds server-side tracking of last genuine user activity so idle
-- sessions can be rejected even if a caller bypasses the browser
-- entirely (e.g. a stolen bearer token replayed directly against
-- the API). Updated only by POST /auth/heartbeat, which the client
-- sends while it observes real DOM activity (mouse/keyboard/touch/
-- scroll) — never by ordinary background API traffic.
-- ============================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_activity_at DATETIME NULL DEFAULT NULL AFTER last_login_ip;
