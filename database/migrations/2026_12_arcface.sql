-- ============================================================
-- SmartAttend — ArcFace face recognition. Idempotent.
--   employees.face_embedding   512-D ArcFace template (JSON), computed on the
--                              server from the registration photos. Replaces
--                              face_descriptor (old 128-D face-api.js model,
--                              kept only so nothing is lost; no longer read).
--   face_verifications.kind    + 'presence' (random presence checks)
--                              + 'enrol'    (registration photos, so they can
--                                            never be replayed as a clock-in)
-- Run cron/migrate_face_arcface.php afterwards to carry staff over.
-- ============================================================

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS face_embedding   TEXT NULL AFTER face_descriptor,
  ADD COLUMN IF NOT EXISTS face_model       VARCHAR(20) NULL AFTER face_embedding,
  ADD COLUMN IF NOT EXISTS face_enrolled_at DATETIME NULL AFTER face_model;

ALTER TABLE face_verifications
  MODIFY COLUMN kind ENUM('check_in','check_out','qr','presence','enrol') NOT NULL;
