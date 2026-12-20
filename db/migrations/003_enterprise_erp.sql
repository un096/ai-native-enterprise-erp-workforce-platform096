-- Enterprise 14-Module ERP Schema (MySQL 8.4 / TiDB / Aiven compatible)
-- Every table has an explicit PRIMARY KEY. All monetary values use BIGINT integer paise/cents.

CREATE TABLE IF NOT EXISTS organizations (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(120) NOT NULL,
  slug        VARCHAR(80)  NOT NULL,
  domain      VARCHAR(120) NULL,
  timezone    VARCHAR(64)  NOT NULL DEFAULT 'Asia/Kolkata',
  currency    VARCHAR(10)  NOT NULL DEFAULT 'INR',
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_org_slug (slug)
);

CREATE TABLE IF NOT EXISTS departments (
  id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED    NOT NULL,
  name          VARCHAR(100)    NOT NULL,
  code          VARCHAR(20)     NOT NULL,
  manager_id    INT UNSIGNED    NULL,
  budget_paise  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dept_org_code (org_id, code),
  CONSTRAINT fk_dept_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

ALTER TABLE users
  MODIFY COLUMN role ENUM('SUPER_ADMIN','HR_ADMIN','FINANCE_ADMIN','MANAGER','EMPLOYEE','SUPPORT_AGENT','admin') NOT NULL DEFAULT 'EMPLOYEE',
  ADD COLUMN org_id INT UNSIGNED NULL AFTER id,
  ADD COLUMN department_id INT UNSIGNED NULL AFTER team_id,
  ADD COLUMN avatar_url VARCHAR(255) NULL AFTER is_active,
  ADD COLUMN last_login_at TIMESTAMP NULL AFTER avatar_url;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED    NOT NULL,
  jti         CHAR(36)        NOT NULL,
  token_hash  VARCHAR(128)    NOT NULL,
  expires_at  DATETIME        NOT NULL,
  revoked_at  DATETIME        NULL,
  created_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_refresh_jti (jti),
  KEY idx_refresh_user (user_id),
  CONSTRAINT fk_refresh_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- Module 2: Employee Directory & Lifecycle
CREATE TABLE IF NOT EXISTS employees (
  id                    INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id               INT UNSIGNED NOT NULL,
  org_id                INT UNSIGNED NOT NULL,
  department_id         INT UNSIGNED NULL,
  employee_code         VARCHAR(32)  NOT NULL,
  job_title             VARCHAR(120) NOT NULL,
  employment_type       ENUM('FULL_TIME','PART_TIME','CONTRACT','INTERN') NOT NULL DEFAULT 'FULL_TIME',
  status                ENUM('ONBOARDING','ACTIVE','NOTICE','OFFBOARDED') NOT NULL DEFAULT 'ACTIVE',
  join_date             DATE         NOT NULL,
  exit_date             DATE         NULL,
  phone                 VARCHAR(32)  NULL,
  location              VARCHAR(120) NULL,
  manager_id            INT UNSIGNED NULL,
  bank_account_masked   VARCHAR(32)  NULL,
  tax_id_masked         VARCHAR(32)  NULL,
  onboarding_checklist  JSON         NULL,
  offboarding_checklist JSON         NULL,
  created_at            TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_emp_user (user_id),
  UNIQUE KEY uq_emp_code (employee_code),
  KEY idx_emp_dept_status (department_id, status),
  CONSTRAINT fk_emp_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_emp_org  FOREIGN KEY (org_id)  REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_emp_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL
);

-- Module 3: Recruitment / ATS
CREATE TABLE IF NOT EXISTS job_requisitions (
  id               INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id           INT UNSIGNED    NOT NULL,
  department_id    INT UNSIGNED    NULL,
  title            VARCHAR(160)    NOT NULL,
  description      TEXT            NOT NULL,
  requirements     TEXT            NULL,
  headcount        SMALLINT        NOT NULL DEFAULT 1,
  location         VARCHAR(120)    NOT NULL DEFAULT 'Remote',
  employment_type  ENUM('FULL_TIME','PART_TIME','CONTRACT','INTERN') NOT NULL DEFAULT 'FULL_TIME',
  salary_min_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  salary_max_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  status           ENUM('OPEN','PAUSED','CLOSED') NOT NULL DEFAULT 'OPEN',
  created_by       INT UNSIGNED    NULL,
  created_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_req_status (status),
  CONSTRAINT fk_req_org  FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_req_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS candidates (
  id                    INT UNSIGNED NOT NULL AUTO_INCREMENT,
  requisition_id        INT UNSIGNED NOT NULL,
  name                  VARCHAR(120) NOT NULL,
  email                 VARCHAR(191) NOT NULL,
  phone                 VARCHAR(32)  NULL,
  resume_text           TEXT         NULL,
  stage                 ENUM('APPLIED','SCREENING','INTERVIEW','OFFER','HIRED','REJECTED') NOT NULL DEFAULT 'APPLIED',
  score                 TINYINT UNSIGNED NULL,
  ai_summary            TEXT         NULL,
  converted_employee_id INT UNSIGNED NULL,
  created_at            TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_cand_req_stage (requisition_id, stage),
  CONSTRAINT fk_cand_req FOREIGN KEY (requisition_id) REFERENCES job_requisitions (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS interviews (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  candidate_id   INT UNSIGNED NOT NULL,
  interviewer_id INT UNSIGNED NULL,
  scheduled_at   DATETIME     NOT NULL,
  mode           ENUM('VIDEO','ONSITE','PHONE') NOT NULL DEFAULT 'VIDEO',
  rating         TINYINT UNSIGNED NULL,
  feedback       TEXT         NULL,
  status         ENUM('SCHEDULED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_int_cand FOREIGN KEY (candidate_id) REFERENCES candidates (id) ON DELETE CASCADE,
  CONSTRAINT fk_int_user FOREIGN KEY (interviewer_id) REFERENCES users (id) ON DELETE SET NULL
);

-- Module 4: Attendance, Shifts & Roster
CREATE TABLE IF NOT EXISTS shifts (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED NOT NULL,
  name          VARCHAR(80)  NOT NULL,
  start_time    TIME         NOT NULL,
  end_time      TIME         NOT NULL,
  grace_minutes SMALLINT     NOT NULL DEFAULT 15,
  work_hours    DECIMAL(4,2) NOT NULL DEFAULT 8.00,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_shift_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS holidays (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id       INT UNSIGNED NOT NULL,
  holiday_date DATE         NOT NULL,
  name         VARCHAR(120) NOT NULL,
  is_optional  TINYINT(1)   NOT NULL DEFAULT 0,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_holiday_org_date (org_id, holiday_date),
  CONSTRAINT fk_hol_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id          INT UNSIGNED    NOT NULL,
  shift_id         INT UNSIGNED    NULL,
  work_date        DATE            NOT NULL,
  clock_in         DATETIME        NULL,
  clock_out        DATETIME        NULL,
  status           ENUM('PRESENT','LATE','HALF_DAY','ABSENT','ON_LEAVE','HOLIDAY') NOT NULL DEFAULT 'PRESENT',
  late_minutes     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  overtime_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  notes            VARCHAR(255)    NULL,
  created_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_att_user_date (user_id, work_date),
  KEY idx_att_date_status (work_date, status),
  CONSTRAINT fk_att_user  FOREIGN KEY (user_id)  REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_att_shift FOREIGN KEY (shift_id) REFERENCES shifts (id) ON DELETE SET NULL
);

-- Module 6: Performance Reviews & OKRs
CREATE TABLE IF NOT EXISTS review_cycles (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id     INT UNSIGNED NOT NULL,
  name       VARCHAR(120) NOT NULL,
  start_date DATE         NOT NULL,
  end_date   DATE         NOT NULL,
  status     ENUM('UPCOMING','ACTIVE','CLOSED') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_rc_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS okrs (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED NOT NULL,
  cycle_id      INT UNSIGNED NULL,
  owner_id      INT UNSIGNED NOT NULL,
  department_id INT UNSIGNED NULL,
  title         VARCHAR(200) NOT NULL,
  key_results   JSON         NOT NULL,
  progress_pct  TINYINT UNSIGNED NOT NULL DEFAULT 0,
  status        ENUM('ON_TRACK','AT_RISK','BEHIND','COMPLETED') NOT NULL DEFAULT 'ON_TRACK',
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_okr_org   FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_okr_cycle FOREIGN KEY (cycle_id) REFERENCES review_cycles (id) ON DELETE SET NULL,
  CONSTRAINT fk_okr_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS performance_reviews (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  cycle_id         INT UNSIGNED NOT NULL,
  employee_id      INT UNSIGNED NOT NULL,
  reviewer_id      INT UNSIGNED NULL,
  self_rating      TINYINT UNSIGNED NULL,
  manager_rating   TINYINT UNSIGNED NULL,
  self_comments    TEXT         NULL,
  manager_comments TEXT         NULL,
  status           ENUM('PENDING_SELF','PENDING_MANAGER','COMPLETED') NOT NULL DEFAULT 'PENDING_SELF',
  updated_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rev_cycle_emp (cycle_id, employee_id),
  CONSTRAINT fk_rev_cycle FOREIGN KEY (cycle_id) REFERENCES review_cycles (id) ON DELETE CASCADE,
  CONSTRAINT fk_rev_emp   FOREIGN KEY (employee_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_rev_mgr   FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE SET NULL
);

-- Module 7: Payroll & Compensation (all amounts in integer paise/cents)
CREATE TABLE IF NOT EXISTS salary_structures (
  id                 INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  employee_id        INT UNSIGNED    NOT NULL,
  base_paise         BIGINT UNSIGNED NOT NULL,
  hra_paise          BIGINT UNSIGNED NOT NULL DEFAULT 0,
  allowances_paise   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  pf_deduction_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tax_deduction_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  effective_from     DATE            NOT NULL,
  updated_at         TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sal_emp (employee_id),
  CONSTRAINT fk_sal_emp FOREIGN KEY (employee_id) REFERENCES employees (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id                     INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id                 INT UNSIGNED    NOT NULL,
  month                  TINYINT         NOT NULL,
  year                   SMALLINT        NOT NULL,
  status                 ENUM('DRAFT','REVIEWED','APPROVED','PAID') NOT NULL DEFAULT 'DRAFT',
  total_gross_paise      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  total_deductions_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  total_net_paise        BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_by             INT UNSIGNED    NULL,
  approved_by            INT UNSIGNED    NULL,
  paid_at                DATETIME        NULL,
  created_at             TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payroll_period (org_id, month, year),
  CONSTRAINT fk_pr_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payroll_items (
  id                          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  payroll_run_id              INT UNSIGNED    NOT NULL,
  employee_id                 INT UNSIGNED    NOT NULL,
  base_paise                  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  hra_paise                   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  allowances_paise            BIGINT UNSIGNED NOT NULL DEFAULT 0,
  overtime_bonus_paise        BIGINT UNSIGNED NOT NULL DEFAULT 0,
  reimbursement_paise         BIGINT UNSIGNED NOT NULL DEFAULT 0,
  pf_deduction_paise          BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tax_deduction_paise         BIGINT UNSIGNED NOT NULL DEFAULT 0,
  unpaid_leave_deduction_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  unpaid_leave_days           DECIMAL(4,1)    NOT NULL DEFAULT 0.0,
  gross_paise                 BIGINT UNSIGNED NOT NULL DEFAULT 0,
  net_paise                   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at                  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pi_run_emp (payroll_run_id, employee_id),
  CONSTRAINT fk_pi_run FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs (id) ON DELETE CASCADE,
  CONSTRAINT fk_pi_emp FOREIGN KEY (employee_id)    REFERENCES employees (id) ON DELETE CASCADE
);

-- Module 8: Expenses & Reimbursements
CREATE TABLE IF NOT EXISTS expenses (
  id               INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id           INT UNSIGNED    NOT NULL,
  user_id          INT UNSIGNED    NOT NULL,
  category         ENUM('TRAVEL','MEALS','SOFTWARE','EQUIPMENT','TRAINING','OTHER') NOT NULL,
  amount_paise     BIGINT UNSIGNED NOT NULL,
  currency         VARCHAR(10)     NOT NULL DEFAULT 'INR',
  expense_date     DATE            NOT NULL,
  merchant         VARCHAR(120)    NOT NULL,
  description      VARCHAR(500)    NULL,
  receipt_url      VARCHAR(255)    NULL,
  policy_cap_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  status           ENUM('SUBMITTED','MANAGER_APPROVED','FINANCE_APPROVED','REJECTED','REIMBURSED') NOT NULL DEFAULT 'SUBMITTED',
  payroll_run_id   INT UNSIGNED    NULL,
  reviewed_by      INT UNSIGNED    NULL,
  review_note      VARCHAR(255)    NULL,
  created_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_exp_user_status (user_id, status),
  CONSTRAINT fk_exp_org  FOREIGN KEY (org_id)  REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_exp_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- Module 10 (placed before PO items FK): Inventory & Assets
CREATE TABLE IF NOT EXISTS inventory_items (
  id               INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id           INT UNSIGNED    NOT NULL,
  sku              VARCHAR(64)     NOT NULL,
  name             VARCHAR(160)    NOT NULL,
  category         VARCHAR(80)     NOT NULL,
  unit             VARCHAR(32)     NOT NULL DEFAULT 'pcs',
  quantity_on_hand INT             NOT NULL DEFAULT 0,
  reorder_level    INT             NOT NULL DEFAULT 10,
  unit_cost_paise  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  location         VARCHAR(120)    NULL,
  updated_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_inv_sku (sku),
  CONSTRAINT fk_inv_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stock_ledger (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  item_id        INT UNSIGNED    NOT NULL,
  change_qty     INT             NOT NULL,
  reason         ENUM('GRN','ISSUE','ADJUSTMENT','RETURN') NOT NULL,
  reference_type VARCHAR(40)     NULL,
  reference_id   INT UNSIGNED    NULL,
  performed_by   INT UNSIGNED    NULL,
  created_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ledger_item (item_id, created_at),
  CONSTRAINT fk_led_item FOREIGN KEY (item_id) REFERENCES inventory_items (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assets (
  id                  INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id              INT UNSIGNED    NOT NULL,
  asset_tag           VARCHAR(64)     NOT NULL,
  name                VARCHAR(160)    NOT NULL,
  category            ENUM('LAPTOP','MONITOR','PHONE','FURNITURE','LICENSE','OTHER') NOT NULL,
  serial_number       VARCHAR(120)    NULL,
  purchase_cost_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  assigned_to         INT UNSIGNED    NULL,
  status              ENUM('AVAILABLE','ASSIGNED','MAINTENANCE','RETIRED','FLAGGED_OFFBOARD') NOT NULL DEFAULT 'AVAILABLE',
  assigned_at         DATETIME        NULL,
  created_at          TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_asset_tag (asset_tag),
  CONSTRAINT fk_asset_org  FOREIGN KEY (org_id)      REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_asset_user FOREIGN KEY (assigned_to) REFERENCES users (id) ON DELETE SET NULL
);

-- Module 9: Procurement & Vendors
CREATE TABLE IF NOT EXISTS vendors (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED NOT NULL,
  name          VARCHAR(160) NOT NULL,
  code          VARCHAR(40)  NOT NULL,
  contact_name  VARCHAR(120) NULL,
  email         VARCHAR(191) NULL,
  phone         VARCHAR(32)  NULL,
  category      VARCHAR(80)  NULL,
  tax_id        VARCHAR(64)  NULL,
  payment_terms VARCHAR(64)  NOT NULL DEFAULT 'Net 30',
  status        ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_vendor_code (org_id, code),
  CONSTRAINT fk_vendor_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED    NOT NULL,
  po_number     VARCHAR(48)     NOT NULL,
  vendor_id     INT UNSIGNED    NOT NULL,
  status        ENUM('DRAFT','APPROVED','ORDERED','RECEIVED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  total_paise   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  expected_date DATE            NULL,
  received_at   DATETIME        NULL,
  notes         VARCHAR(500)    NULL,
  created_by    INT UNSIGNED    NULL,
  approved_by   INT UNSIGNED    NULL,
  created_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_po_number (po_number),
  CONSTRAINT fk_po_org    FOREIGN KEY (org_id)    REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_po_vendor FOREIGN KEY (vendor_id) REFERENCES vendors (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id               INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  po_id            INT UNSIGNED    NOT NULL,
  sku_id           INT UNSIGNED    NULL,
  description      VARCHAR(200)    NOT NULL,
  quantity         INT UNSIGNED    NOT NULL,
  unit_price_paise BIGINT UNSIGNED NOT NULL,
  received_qty     INT UNSIGNED    NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  CONSTRAINT fk_poi_po  FOREIGN KEY (po_id)  REFERENCES purchase_orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_poi_sku FOREIGN KEY (sku_id) REFERENCES inventory_items (id) ON DELETE SET NULL
);

-- Module 11: Projects, Tasks & Timesheets
CREATE TABLE IF NOT EXISTS projects (
  id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED    NOT NULL,
  name          VARCHAR(160)    NOT NULL,
  code          VARCHAR(32)     NOT NULL,
  department_id INT UNSIGNED    NULL,
  manager_id    INT UNSIGNED    NULL,
  status        ENUM('PLANNING','ACTIVE','ON_HOLD','COMPLETED') NOT NULL DEFAULT 'ACTIVE',
  budget_paise  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  spent_paise   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  start_date    DATE            NULL,
  end_date      DATE            NULL,
  created_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_proj_code (org_id, code),
  CONSTRAINT fk_proj_org  FOREIGN KEY (org_id)        REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_proj_dept FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  project_id      INT UNSIGNED NOT NULL,
  title           VARCHAR(200) NOT NULL,
  description     TEXT         NULL,
  assignee_id     INT UNSIGNED NULL,
  priority        ENUM('LOW','MEDIUM','HIGH','URGENT') NOT NULL DEFAULT 'MEDIUM',
  status          ENUM('TODO','IN_PROGRESS','REVIEW','DONE') NOT NULL DEFAULT 'TODO',
  due_date        DATE         NULL,
  estimated_hours DECIMAL(5,1) NOT NULL DEFAULT 4.0,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_task_proj_status (project_id, status),
  CONSTRAINT fk_task_proj FOREIGN KEY (project_id)  REFERENCES projects (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_user FOREIGN KEY (assignee_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS timesheets (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    INT UNSIGNED    NOT NULL,
  project_id INT UNSIGNED    NOT NULL,
  task_id    INT UNSIGNED    NULL,
  work_date  DATE            NOT NULL,
  hours      DECIMAL(4,2)    NOT NULL,
  billable   TINYINT(1)      NOT NULL DEFAULT 1,
  notes      VARCHAR(300)    NULL,
  status     ENUM('DRAFT','SUBMITTED','APPROVED') NOT NULL DEFAULT 'SUBMITTED',
  created_at TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ts_user_date (user_id, work_date),
  CONSTRAINT fk_ts_user FOREIGN KEY (user_id)    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_ts_proj FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
  CONSTRAINT fk_ts_task FOREIGN KEY (task_id)    REFERENCES tasks (id) ON DELETE SET NULL
);

-- Module 12: CRM, Clients & Invoicing
CREATE TABLE IF NOT EXISTS clients (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id       INT UNSIGNED NOT NULL,
  name         VARCHAR(160) NOT NULL,
  industry     VARCHAR(80)  NULL,
  contact_name VARCHAR(120) NULL,
  email        VARCHAR(191) NULL,
  phone        VARCHAR(32)  NULL,
  address      VARCHAR(300) NULL,
  tax_id       VARCHAR(64)  NULL,
  stage        ENUM('LEAD','PROSPECT','ACTIVE','CHURNED') NOT NULL DEFAULT 'ACTIVE',
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_client_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS quotes (
  id           INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id       INT UNSIGNED    NOT NULL,
  client_id    INT UNSIGNED    NOT NULL,
  quote_number VARCHAR(48)     NOT NULL,
  title        VARCHAR(200)    NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tax_paise    BIGINT UNSIGNED NOT NULL DEFAULT 0,
  status       ENUM('DRAFT','SENT','ACCEPTED','DECLINED') NOT NULL DEFAULT 'DRAFT',
  valid_until  DATE            NULL,
  created_at   TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_quote_num (quote_number),
  CONSTRAINT fk_quote_org    FOREIGN KEY (org_id)    REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_quote_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoices (
  id             INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  org_id         INT UNSIGNED    NOT NULL,
  client_id      INT UNSIGNED    NOT NULL,
  invoice_number VARCHAR(48)     NOT NULL,
  issue_date     DATE            NOT NULL,
  due_date       DATE            NOT NULL,
  subtotal_paise BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tax_rate_bps   INT UNSIGNED    NOT NULL DEFAULT 1800,
  tax_paise      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  total_paise    BIGINT UNSIGNED NOT NULL DEFAULT 0,
  paid_paise     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  status         ENUM('DRAFT','SENT','PARTIAL','PAID','OVERDUE','VOID') NOT NULL DEFAULT 'SENT',
  notes          VARCHAR(500)    NULL,
  created_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_inv_num (invoice_number),
  KEY idx_inv_status_due (status, due_date),
  CONSTRAINT fk_invoice_org    FOREIGN KEY (org_id)    REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_invoice_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id               INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  invoice_id       INT UNSIGNED    NOT NULL,
  description      VARCHAR(200)    NOT NULL,
  quantity         INT UNSIGNED    NOT NULL DEFAULT 1,
  unit_price_paise BIGINT UNSIGNED NOT NULL,
  line_total_paise BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_invi_inv FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id           INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  invoice_id   INT UNSIGNED    NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  payment_date DATE            NOT NULL,
  method       ENUM('BANK_TRANSFER','CARD','UPI','CHEQUE') NOT NULL DEFAULT 'BANK_TRANSFER',
  reference    VARCHAR(120)    NULL,
  recorded_by  INT UNSIGNED    NULL,
  created_at   TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_invp_inv FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
);

-- Module 13: Internal Helpdesk Ticketing
CREATE TABLE IF NOT EXISTS tickets (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id        INT UNSIGNED NOT NULL,
  ticket_number VARCHAR(40)  NOT NULL,
  requester_id  INT UNSIGNED NOT NULL,
  assignee_id   INT UNSIGNED NULL,
  category      ENUM('IT','HR','FINANCE','FACILITIES','OTHER') NOT NULL DEFAULT 'IT',
  priority      ENUM('LOW','MEDIUM','HIGH','CRITICAL') NOT NULL DEFAULT 'MEDIUM',
  status        ENUM('OPEN','IN_PROGRESS','WAITING','RESOLVED','CLOSED') NOT NULL DEFAULT 'OPEN',
  subject       VARCHAR(200) NOT NULL,
  description   TEXT         NOT NULL,
  sla_due_at    DATETIME     NOT NULL,
  resolved_at   DATETIME     NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ticket_num (ticket_number),
  KEY idx_ticket_status_sla (status, sla_due_at),
  CONSTRAINT fk_tkt_org  FOREIGN KEY (org_id)       REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_tkt_req  FOREIGN KEY (requester_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_tkt_assg FOREIGN KEY (assignee_id)  REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ticket_id   INT UNSIGNED    NOT NULL,
  author_id   INT UNSIGNED    NOT NULL,
  body        TEXT            NOT NULL,
  is_internal TINYINT(1)      NOT NULL DEFAULT 0,
  created_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT fk_tc_ticket FOREIGN KEY (ticket_id) REFERENCES tickets (id) ON DELETE CASCADE,
  CONSTRAINT fk_tc_author FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE CASCADE
);

-- Module 14: Audit Logs & Notifications
CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  org_id      INT UNSIGNED    NULL,
  user_id     INT UNSIGNED    NULL,
  action      VARCHAR(80)     NOT NULL,
  entity_type VARCHAR(64)     NOT NULL,
  entity_id   VARCHAR(64)     NULL,
  details     JSON            NULL,
  ip_address  VARCHAR(64)     NULL,
  created_at  TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_time (created_at),
  KEY idx_audit_entity (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    INT UNSIGNED    NOT NULL,
  title      VARCHAR(160)    NOT NULL,
  message    VARCHAR(500)    NOT NULL,
  type       ENUM('INFO','SUCCESS','WARNING','ALERT') NOT NULL DEFAULT 'INFO',
  link       VARCHAR(200)    NULL,
  is_read    TINYINT(1)      NOT NULL DEFAULT 0,
  created_at TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_notif_user_read (user_id, is_read),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);
