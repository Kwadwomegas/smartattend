-- ============================================================
-- SmartAttend — Leave Entitlement Management
-- Adds a Casual leave entitlement (kept alongside Emergency) and
-- registers the 'casual' leave type. Maternity/Paternity/Other
-- remain uncapped (usage tracked only).
-- ============================================================

ALTER TABLE leave_balances
  ADD COLUMN casual_total TINYINT UNSIGNED NOT NULL DEFAULT 7 AFTER emergency_used,
  ADD COLUMN casual_used  TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER casual_total;

ALTER TABLE leave_requests
  MODIFY COLUMN leave_type
  ENUM('annual','sick','casual','maternity','paternity','emergency','unpaid','other')
  NOT NULL DEFAULT 'annual';
