import { migrationRunner } from '@forge/sql';

// Booleans are TINYINT(1); JSON payloads are TEXT and parsed in code.
const TABLES = [
  [
    'v001_crm_accounts',
    `CREATE TABLE IF NOT EXISTS crm_accounts (
      domain VARCHAR(253) PRIMARY KEY,
      account_id VARCHAR(255),
      name VARCHAR(255),
      account_type VARCHAR(64),
      status VARCHAR(64),
      is_customer TINYINT(1) NOT NULL DEFAULT 0,
      source VARCHAR(32),
      refresh_run VARCHAR(64),
      refreshed_at DATETIME(3)
    )`,
  ],
  [
    'v002_crm_deals',
    `CREATE TABLE IF NOT EXISTS crm_deals (
      deal_id VARCHAR(255) PRIMARY KEY,
      domain VARCHAR(253),
      account_name VARCHAR(255),
      name VARCHAR(255),
      stage VARCHAR(128),
      is_closed TINYINT(1) NOT NULL DEFAULT 0,
      is_won TINYINT(1) NOT NULL DEFAULT 0,
      closed_at DATETIME(3),
      amount DECIMAL(18,2),
      currency VARCHAR(8),
      owner_account_ids TEXT,
      partner_id VARCHAR(64),
      url TEXT,
      amount_source VARCHAR(16),
      last_updated_at DATETIME(3),
      refresh_run VARCHAR(64),
      refreshed_at DATETIME(3),
      INDEX idx_deals_domain (domain)
    )`,
  ],
  [
    'v003_index_meta',
    `CREATE TABLE IF NOT EXISTS index_meta (
      id INT PRIMARY KEY,
      refreshed_at DATETIME(3),
      refreshed_by VARCHAR(128),
      refreshed_by_name VARCHAR(255),
      account_count INT,
      deal_count INT,
      owner_path VARCHAR(32),
      run_id VARCHAR(64),
      run_started_at DATETIME(3),
      pages INT,
      ms_total INT
    )`,
  ],
  [
    'v004_partners',
    `CREATE TABLE IF NOT EXISTS partners (
      partner_id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      org_id VARCHAR(64),
      domain VARCHAR(253),
      is_demo TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME(3),
      INDEX idx_partners_org (org_id)
    )`,
  ],
  [
    'v005_programme_rules',
    `CREATE TABLE IF NOT EXISTS programme_rules (
      id INT PRIMARY KEY,
      rules TEXT NOT NULL,
      updated_by VARCHAR(128),
      updated_at DATETIME(3)
    )`,
  ],
  [
    'v006_registrations',
    `CREATE TABLE IF NOT EXISTS registrations (
      reg_key VARCHAR(64) PRIMARY KEY,
      issue_id VARCHAR(64),
      partner_id VARCHAR(64) NOT NULL,
      reporter_account_id VARCHAR(128),
      domain VARCHAR(253) NOT NULL,
      customer_name VARCHAR(255),
      amount_band VARCHAR(64),
      close_quarter VARCHAR(16),
      note TEXT,
      verdict VARCHAR(32),
      answer_code VARCHAR(32),
      index_age_minutes INT,
      snapshot TEXT,
      status VARCHAR(16) NOT NULL,
      decision VARCHAR(32),
      decision_type VARCHAR(16),
      decision_reason TEXT,
      decided_by VARCHAR(128),
      decided_at DATETIME(3),
      accepted_at DATETIME(3),
      protected_until DATETIME(3),
      extended TINYINT(1) NOT NULL DEFAULT 0,
      extension_reason TEXT,
      reminded_days TEXT,
      deal_id VARCHAR(255),
      owner_account_id VARCHAR(128),
      duplicate_of VARCHAR(64),
      created_at DATETIME(3),
      INDEX idx_reg_domain (domain),
      INDEX idx_reg_partner (partner_id),
      INDEX idx_reg_status (status)
    )`,
  ],
  [
    'v007_audit',
    `CREATE TABLE IF NOT EXISTS audit (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      reg_key VARCHAR(64),
      event VARCHAR(32) NOT NULL,
      verdict VARCHAR(32),
      index_age_minutes INT,
      decision VARCHAR(32),
      actor VARCHAR(128),
      detail TEXT,
      at DATETIME(3) NOT NULL,
      INDEX idx_audit_reg (reg_key)
    )`,
  ],
  [
    'v008_credits',
    `CREATE TABLE IF NOT EXISTS credits (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      reg_key VARCHAR(64) NOT NULL,
      partner_id VARCHAR(64) NOT NULL,
      deal_id VARCHAR(255) NOT NULL,
      close_date DATE,
      amount DECIMAL(18,2),
      currency VARCHAR(8),
      credit_type VARCHAR(16),
      rate DECIMAL(6,4),
      credit DECIMAL(18,2),
      period VARCHAR(8),
      reversal_of BIGINT NOT NULL DEFAULT 0,
      reason TEXT,
      amount_source VARCHAR(16),
      deal_read TEXT,
      created_by VARCHAR(128),
      created_at DATETIME(3),
      UNIQUE KEY uq_credit (reg_key, deal_id, reversal_of),
      INDEX idx_credit_period (period)
    )`,
  ],
  [
    'v009_app_state',
    `CREATE TABLE IF NOT EXISTS app_state (
      k VARCHAR(64) PRIMARY KEY,
      v TEXT,
      updated_at DATETIME(3)
    )`,
  ],
  [
    'v010_graph_probe',
    `CREATE TABLE IF NOT EXISTS graph_probe (
      probe VARCHAR(64) PRIMARY KEY,
      ok TINYINT(1),
      row_count INT,
      ms INT,
      detail TEXT,
      run_by VARCHAR(128),
      at DATETIME(3)
    )`,
  ],
  [
    'v011_mdf_claims',
    `CREATE TABLE IF NOT EXISTS mdf_claims (
      claim_key VARCHAR(64) PRIMARY KEY,
      partner_id VARCHAR(64) NOT NULL,
      activity TEXT,
      amount DECIMAL(18,2),
      currency VARCHAR(8),
      status VARCHAR(16),
      proof_document_id VARCHAR(255),
      proof_text TEXT,
      decided_by VARCHAR(128),
      created_at DATETIME(3),
      INDEX idx_mdf_partner (partner_id)
    )`,
  ],
  [
    'v012_mdf_budgets',
    `CREATE TABLE IF NOT EXISTS mdf_budgets (
      partner_id VARCHAR(64),
      period VARCHAR(8),
      budget DECIMAL(18,2),
      PRIMARY KEY (partner_id, period)
    )`,
  ],
  [
    'v013_overlaps',
    `CREATE TABLE IF NOT EXISTS overlaps (
      partner_id VARCHAR(64),
      domain_hash CHAR(64),
      partner_status VARCHAR(32),
      uploaded_at DATETIME(3),
      PRIMARY KEY (partner_id, domain_hash)
    )`,
  ],
  [
    'v014_feed_deals',
    `CREATE TABLE IF NOT EXISTS feed_deals (
      deal_id VARCHAR(255) PRIMARY KEY,
      amount DECIMAL(18,2),
      currency VARCHAR(8),
      source VARCHAR(16),
      written_at DATETIME(3)
    )`,
  ],
  ['v015_crm_deals_graph_id', 'ALTER TABLE crm_deals ADD COLUMN graph_id VARCHAR(255)'],
  // A deal can be won, lost and won again: each re-credit takes the next generation so the key allows it.
  ['v016_credits_generation', 'ALTER TABLE credits ADD COLUMN generation INT NOT NULL DEFAULT 0'],
  ['v017_credits_key_drop', 'ALTER TABLE credits DROP INDEX uq_credit'],
  ['v018_credits_key_generation', 'ALTER TABLE credits ADD UNIQUE KEY uq_credit_gen (reg_key, deal_id, reversal_of, generation)'],
];

let runner = migrationRunner;
for (const [name, ddl] of TABLES) runner = runner.enqueue(name, ddl);

export const migrations = runner;
export const tableNames = TABLES.map(([name]) => name);
