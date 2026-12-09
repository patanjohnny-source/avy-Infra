-- AVY INFRA - Hostinger MySQL Database Schema
-- Automatically created on server startup when MYSQL_* variables are configured,
-- or you can import this file manually in Hostinger phpMyAdmin.

CREATE TABLE IF NOT EXISTS avy_workspaces (
  workspace_key VARCHAR(128) NOT NULL PRIMARY KEY,
  owner_email VARCHAR(190) NOT NULL DEFAULT '',
  owner_name VARCHAR(120) NOT NULL DEFAULT '',
  auth_provider VARCHAR(32) NOT NULL DEFAULT 'local',
  version BIGINT NOT NULL DEFAULT 1,
  snapshot_json LONGTEXT NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_projects (
  workspace_key VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  name VARCHAR(160) NOT NULL,
  location VARCHAR(200) NOT NULL DEFAULT '',
  client_name VARCHAR(160) NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  start_date VARCHAR(32) NOT NULL DEFAULT '',
  finish_date VARCHAR(32) NOT NULL DEFAULT '',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (workspace_key, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_employees (
  workspace_key VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  emp_code VARCHAR(48) NOT NULL,
  full_name VARCHAR(140) NOT NULL,
  role VARCHAR(64) NOT NULL,
  phone VARCHAR(32) NOT NULL DEFAULT '',
  daily_rate DECIMAL(12,2) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  current_project_id VARCHAR(128) NOT NULL DEFAULT '',
  current_tower_id VARCHAR(128) NOT NULL DEFAULT '',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (workspace_key, id),
  KEY idx_emp_code (workspace_key, emp_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_attendance (
  workspace_key VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  att_date VARCHAR(24) NOT NULL,
  employee_id VARCHAR(128) NOT NULL,
  emp_code VARCHAR(48) NOT NULL DEFAULT '',
  employee_name VARCHAR(140) NOT NULL DEFAULT '',
  project_id VARCHAR(128) NOT NULL DEFAULT '',
  tower_id VARCHAR(128) NOT NULL DEFAULT '',
  status VARCHAR(24) NOT NULL,
  in_time VARCHAR(16) NOT NULL DEFAULT '',
  out_time VARCHAR(16) NOT NULL DEFAULT '',
  overtime_hours DECIMAL(6,2) NOT NULL DEFAULT 0,
  daily_wage_earned DECIMAL(12,2) NOT NULL DEFAULT 0,
  overtime_pay_earned DECIMAL(12,2) NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (workspace_key, id),
  KEY idx_att_date (workspace_key, att_date),
  KEY idx_att_emp (workspace_key, employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_advances (
  workspace_key VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  adv_date VARCHAR(24) NOT NULL,
  employee_id VARCHAR(128) NOT NULL,
  emp_code VARCHAR(48) NOT NULL DEFAULT '',
  employee_name VARCHAR(140) NOT NULL DEFAULT '',
  advance_type VARCHAR(48) NOT NULL,
  amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'cash',
  approval_status VARCHAR(32) NOT NULL DEFAULT 'approved',
  notes VARCHAR(400) NOT NULL DEFAULT '',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (workspace_key, id),
  KEY idx_adv_date (workspace_key, adv_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_expenses (
  workspace_key VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  exp_date VARCHAR(24) NOT NULL,
  project_id VARCHAR(128) NOT NULL DEFAULT '',
  tower_id VARCHAR(128) NOT NULL DEFAULT '',
  category VARCHAR(64) NOT NULL,
  description VARCHAR(240) NOT NULL DEFAULT '',
  amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'cash',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (workspace_key, id),
  KEY idx_exp_date (workspace_key, exp_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_settlements (
  workspace_key VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  employee_id VARCHAR(128) NOT NULL,
  emp_code VARCHAR(48) NOT NULL DEFAULT '',
  employee_name VARCHAR(140) NOT NULL DEFAULT '',
  period_start VARCHAR(24) NOT NULL DEFAULT '',
  period_end VARCHAR(24) NOT NULL DEFAULT '',
  net_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
  settled_date VARCHAR(24) NOT NULL DEFAULT '',
  payment_mode VARCHAR(32) NOT NULL DEFAULT 'upi',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (workspace_key, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avy_sync_audit (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workspace_key VARCHAR(128) NOT NULL,
  actor_email VARCHAR(190) NOT NULL DEFAULT '',
  actor_role VARCHAR(32) NOT NULL DEFAULT 'admin',
  event_type VARCHAR(48) NOT NULL,
  summary VARCHAR(300) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_audit_ws (workspace_key, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
