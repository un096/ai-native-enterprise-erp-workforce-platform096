-- Core ERP schema: teams, users (JWT + RBAC), leave balances and leave requests.
-- Compatible with MySQL 8, TiDB Cloud and Aiven for MySQL (every table has a
-- primary key, which Aiven requires via sql_require_primary_key).

CREATE TABLE IF NOT EXISTS teams (
  id                  INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name                VARCHAR(100)  NOT NULL,
  -- Minimum share of the team that must stay available on any working day.
  min_available_ratio DECIMAL(3,2)  NOT NULL DEFAULT 0.50,
  created_at          TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_teams_name (name)
);

CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name          VARCHAR(120)  NOT NULL,
  email         VARCHAR(191)  NOT NULL,
  password_hash VARCHAR(255)  NOT NULL,
  role          ENUM('employee','manager','admin') NOT NULL DEFAULT 'employee',
  team_id       INT UNSIGNED  NULL,
  is_active     TINYINT(1)    NOT NULL DEFAULT 1,
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_team (team_id, is_active),
  CONSTRAINT fk_users_team FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS leave_balances (
  id             INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id        INT UNSIGNED  NOT NULL,
  leave_type     ENUM('sick','casual','earned','unpaid') NOT NULL,
  year           SMALLINT      NOT NULL,
  allocated_days DECIMAL(5,1)  NOT NULL DEFAULT 0,
  used_days      DECIMAL(5,1)  NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_balance (user_id, leave_type, year),
  CONSTRAINT fk_balance_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS leaves (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED  NOT NULL,
  leave_type    ENUM('sick','casual','earned','unpaid') NOT NULL,
  start_date    DATE          NOT NULL,
  end_date      DATE          NOT NULL,
  working_days  DECIMAL(5,1)  NOT NULL,
  reason        VARCHAR(500)  NULL,
  urgency       ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
  status        ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  source        ENUM('manual','ai_assistant') NOT NULL DEFAULT 'manual',
  -- Links a submitted leave back to the AI request that drafted it.
  ai_request_id CHAR(36)      NULL,
  reviewed_by   INT UNSIGNED  NULL,
  reviewed_at   TIMESTAMP     NULL,
  review_note   VARCHAR(500)  NULL,
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_leaves_user_dates (user_id, start_date, end_date),
  KEY idx_leaves_status_dates (status, start_date, end_date),
  KEY idx_leaves_ai_request (ai_request_id),
  CONSTRAINT fk_leaves_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_leaves_reviewer FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL
);
