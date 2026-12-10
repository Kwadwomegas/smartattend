-- ============================================================
-- SmartAttend — Face clock-in anti-fraud. Idempotent.
--   face_verifications   every ACCEPTED app/QR face scan: the live
--                        descriptor + photo hash, so a replayed scan
--                        (same descriptor or same photo) is refused.
--   attendance_logs.*_client_id  per-install id sent by the app, to
--                        spot one phone clocking in several people.
-- ============================================================

CREATE TABLE IF NOT EXISTS face_verifications (
  id                BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id   INT UNSIGNED NOT NULL,
  employee_id       INT UNSIGNED NOT NULL,
  attendance_log_id INT UNSIGNED NULL,
  kind              ENUM('check_in','check_out','qr') NOT NULL,
  descriptor        TEXT NOT NULL,
  photo_sha256      CHAR(64) NULL,
  similarity        DECIMAL(5,4) NULL,
  photo_similarity  DECIMAL(5,4) NULL,
  client_id         VARCHAR(64) NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_fv_emp (employee_id, created_at),
  KEY idx_fv_photo (organization_id, photo_sha256),
  KEY idx_fv_client (organization_id, client_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE attendance_logs
  ADD COLUMN IF NOT EXISTS check_in_client_id  VARCHAR(64) NULL AFTER check_in_device_id,
  ADD COLUMN IF NOT EXISTS check_out_client_id VARCHAR(64) NULL AFTER check_out_device_id;
