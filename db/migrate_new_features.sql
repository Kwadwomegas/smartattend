-- ============================================================
-- SmartAttend — New Features Migration
-- Run once: mysql -u root smartattend < migrate_new_features.sql
-- ============================================================

-- Announcements
CREATE TABLE IF NOT EXISTS announcements (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id  INT UNSIGNED NOT NULL,
  title            VARCHAR(200) NOT NULL,
  body             TEXT NOT NULL,
  priority         ENUM('normal','high','urgent') NOT NULL DEFAULT 'normal',
  target_roles     VARCHAR(255) DEFAULT NULL COMMENT 'JSON array of roles, NULL = all',
  posted_by        INT UNSIGNED NOT NULL,
  expires_at       DATE DEFAULT NULL,
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  created_at       DATETIME NOT NULL DEFAULT current_timestamp(),
  updated_at       DATETIME NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (id),
  KEY org_idx (organization_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Tracks which users have acknowledged an announcement
CREATE TABLE IF NOT EXISTS announcement_reads (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  announcement_id  INT UNSIGNED NOT NULL,
  user_id          INT UNSIGNED NOT NULL,
  read_at          DATETIME NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_read (announcement_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Payslips uploaded by HR for each employee per pay period
CREATE TABLE IF NOT EXISTS payslips (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id  INT UNSIGNED NOT NULL,
  employee_id      INT UNSIGNED NOT NULL,
  period_label     VARCHAR(50) NOT NULL COMMENT 'e.g. June 2026',
  period_start     DATE NOT NULL,
  period_end       DATE NOT NULL,
  file_path        VARCHAR(500) NOT NULL,
  file_name        VARCHAR(255) NOT NULL,
  file_size        INT UNSIGNED DEFAULT NULL,
  uploaded_by      INT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY emp_idx (employee_id),
  KEY org_idx (organization_id),
  KEY period_idx (organization_id, period_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Outgoing webhook endpoints per organization
CREATE TABLE IF NOT EXISTS webhook_configs (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id   INT UNSIGNED NOT NULL,
  name              VARCHAR(100) NOT NULL,
  url               VARCHAR(500) NOT NULL,
  secret            VARCHAR(64)  NOT NULL,
  events            TEXT NOT NULL COMMENT 'JSON array of subscribed event names',
  is_active         TINYINT(1) NOT NULL DEFAULT 1,
  last_triggered_at DATETIME DEFAULT NULL,
  last_status       SMALLINT DEFAULT NULL,
  failure_count     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at        DATETIME NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY org_idx (organization_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Scheduled email report configurations
CREATE TABLE IF NOT EXISTS scheduled_reports (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id  INT UNSIGNED NOT NULL,
  name             VARCHAR(100) NOT NULL,
  report_type      VARCHAR(30)  NOT NULL COMMENT 'daily|late|absentee|overtime|leave',
  frequency        ENUM('daily','weekly','monthly') NOT NULL DEFAULT 'daily',
  day_of_week      TINYINT DEFAULT NULL COMMENT '1=Mon…7=Sun for weekly',
  day_of_month     TINYINT DEFAULT NULL COMMENT '1-28 for monthly',
  send_time        TIME NOT NULL DEFAULT '08:00:00',
  recipients       TEXT NOT NULL COMMENT 'JSON array of email addresses',
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  last_sent_at     DATETIME DEFAULT NULL,
  created_by       INT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  KEY org_idx (organization_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
