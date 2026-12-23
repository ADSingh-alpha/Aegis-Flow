-- Aegis Flow: Initial PostgreSQL Schema Migration (001)
-- Replaces the starter prototype schema in database/schema.sql with full
-- persistence for identity, accounts, idempotent transactions, explainable
-- risk assessments, alerts, casework, and append-only audit events.

CREATE TYPE user_role AS ENUM ('admin', 'analyst', 'viewer');
CREATE TYPE account_status AS ENUM ('active', 'monitored', 'simulated_hold', 'closed');
CREATE TYPE risk_level AS ENUM ('low', 'medium', 'high', 'critical');
CREATE TYPE alert_severity AS ENUM ('low', 'medium', 'high', 'critical');
CREATE TYPE alert_status AS ENUM ('needs_review', 'investigating', 'resolved', 'dismissed');
CREATE TYPE case_status AS ENUM ('open', 'in_review', 'closed');
CREATE TYPE case_disposition AS ENUM (
  'confirmed_suspicious',
  'false_positive',
  'inconclusive',
  'escalated'
);

CREATE TABLE users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email) AND length(btrim(email)) > 3),
  display_name TEXT NOT NULL CHECK (length(btrim(display_name)) > 0),
  password_hash TEXT NOT NULL CHECK (length(password_hash) > 0),
  role user_role NOT NULL DEFAULT 'viewer',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX users_role_active_idx ON users (role, active);

CREATE TABLE accounts (
  id UUID PRIMARY KEY,
  external_ref TEXT NOT NULL UNIQUE CHECK (length(btrim(external_ref)) > 0),
  institution_ref TEXT NOT NULL DEFAULT 'INTERNAL' CHECK (length(btrim(institution_ref)) > 0),
  display_name TEXT NOT NULL CHECK (length(btrim(display_name)) > 0),
  country_code CHAR(2),
  status account_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX accounts_status_idx ON accounts (status);
CREATE INDEX accounts_institution_idx ON accounts (institution_ref);

CREATE TABLE transactions (
  id UUID PRIMARY KEY,
  source_ref TEXT NOT NULL UNIQUE CHECK (length(btrim(source_ref)) > 0),
  sender_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  receiver_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL CHECK (currency = upper(currency) AND length(btrim(currency)) = 3),
  channel TEXT NOT NULL DEFAULT 'api' CHECK (length(btrim(channel)) > 0),
  occurred_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (sender_id <> receiver_id)
);

CREATE INDEX transactions_sender_occurred_idx
  ON transactions (sender_id, occurred_at DESC);
CREATE INDEX transactions_receiver_occurred_idx
  ON transactions (receiver_id, occurred_at DESC);
CREATE INDEX transactions_occurred_idx
  ON transactions (occurred_at DESC);

CREATE TABLE risk_assessments (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  trigger_transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  score SMALLINT NOT NULL CHECK (score BETWEEN 0 AND 100),
  level risk_level NOT NULL,
  rule_version TEXT NOT NULL CHECK (length(btrim(rule_version)) > 0),
  signals JSONB NOT NULL DEFAULT '{}'::jsonb,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX risk_assessments_account_assessed_idx
  ON risk_assessments (account_id, assessed_at DESC);
CREATE INDEX risk_assessments_level_assessed_idx
  ON risk_assessments (level, assessed_at DESC);

CREATE TABLE alerts (
  id UUID PRIMARY KEY,
  alert_code TEXT UNIQUE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  assessment_id UUID NOT NULL REFERENCES risk_assessments(id) ON DELETE RESTRICT,
  severity alert_severity NOT NULL,
  status alert_status NOT NULL DEFAULT 'needs_review',
  pattern_code TEXT NOT NULL CHECK (length(btrim(pattern_code)) > 0),
  associated_amount NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (associated_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency = upper(currency) AND length(btrim(currency)) = 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX alerts_status_created_idx ON alerts (status, created_at DESC);
CREATE INDEX alerts_severity_created_idx ON alerts (severity, created_at DESC);
CREATE INDEX alerts_account_created_idx ON alerts (account_id, created_at DESC);

CREATE TABLE alert_transactions (
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  PRIMARY KEY (alert_id, transaction_id)
);

CREATE TABLE cases (
  id UUID PRIMARY KEY,
  alert_id UUID NOT NULL UNIQUE REFERENCES alerts(id) ON DELETE RESTRICT,
  assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status case_status NOT NULL DEFAULT 'open',
  disposition case_disposition,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  CHECK (status <> 'closed' OR (closed_at IS NOT NULL AND disposition IS NOT NULL))
);

CREATE INDEX cases_assignee_status_idx ON cases (assignee_id, status);
CREATE INDEX cases_status_created_idx ON cases (status, created_at DESC);

CREATE TABLE case_notes (
  id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  note TEXT NOT NULL CHECK (length(btrim(note)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX case_notes_case_created_idx ON case_notes (case_id, created_at ASC);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY,
  actor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  actor_label TEXT NOT NULL DEFAULT 'system' CHECK (length(btrim(actor_label)) > 0),
  action TEXT NOT NULL CHECK (length(btrim(action)) > 0),
  entity TEXT NOT NULL CHECK (length(btrim(entity)) > 0),
  entity_id UUID NOT NULL,
  reason TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_events_entity_idx
  ON audit_events (entity, entity_id, timestamp DESC);
CREATE INDEX audit_events_actor_idx
  ON audit_events (actor_id, timestamp DESC);
CREATE INDEX audit_events_timestamp_idx
  ON audit_events (timestamp DESC);

-- Enforce append-only semantics on audit_events at the database layer.
CREATE OR REPLACE FUNCTION prevent_audit_events_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only and cannot be modified or deleted';
END;
$$;

CREATE TRIGGER audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_events_mutation();
