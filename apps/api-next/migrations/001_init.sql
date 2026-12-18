-- Milestone 2: Isolated schema for @aegis-flow/api-next (database: aegis_flow_next)
-- Safe, non-destructive initialization preserving conceptual Aegis Flow relationships.

DO $$
BEGIN
  CREATE TYPE alert_severity AS ENUM ('critical', 'high', 'medium');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE alert_status AS ENUM ('needs_review', 'investigating', 'resolved', 'dismissed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY,
  external_ref TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  country_code CHAR(2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY,
  source_account_id UUID NOT NULL REFERENCES accounts(id),
  destination_account_id UUID NOT NULL REFERENCES accounts(id),
  amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_event_id TEXT NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS transactions_source_occurred_idx
  ON transactions (source_account_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS transactions_destination_occurred_idx
  ON transactions (destination_account_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY,
  alert_code TEXT NOT NULL UNIQUE,
  account_id UUID NOT NULL REFERENCES accounts(id),
  severity alert_severity NOT NULL,
  status alert_status NOT NULL DEFAULT 'needs_review',
  risk_score SMALLINT NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  pattern_code TEXT NOT NULL,
  associated_amount NUMERIC(20, 2) NOT NULL CHECK (associated_amount >= 0),
  currency CHAR(3) NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_to TEXT,
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS alerts_status_detected_idx
  ON alerts (status, detected_at DESC);

CREATE INDEX IF NOT EXISTS alerts_account_id_idx
  ON alerts (account_id);

CREATE TABLE IF NOT EXISTS alert_transactions (
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  PRIMARY KEY (alert_id, transaction_id)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_entity_idx
  ON audit_events (entity_type, entity_id, occurred_at DESC);
