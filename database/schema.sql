CREATE TYPE alert_severity AS ENUM ('critical', 'high', 'medium');
CREATE TYPE alert_status AS ENUM ('needs_review', 'investigating', 'resolved', 'dismissed');

CREATE TABLE accounts (
  id UUID PRIMARY KEY,
  external_ref TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  country_code CHAR(2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE transactions (
  id UUID PRIMARY KEY,
  source_account_id UUID NOT NULL REFERENCES accounts(id),
  destination_account_id UUID NOT NULL REFERENCES accounts(id),
  amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_event_id TEXT NOT NULL UNIQUE
);

CREATE INDEX transactions_source_occurred_idx
  ON transactions (source_account_id, occurred_at DESC);
CREATE INDEX transactions_destination_occurred_idx
  ON transactions (destination_account_id, occurred_at DESC);

CREATE TABLE alerts (
  id UUID PRIMARY KEY,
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

CREATE INDEX alerts_status_detected_idx ON alerts (status, detected_at DESC);

CREATE TABLE alert_transactions (
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  PRIMARY KEY (alert_id, transaction_id)
);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_entity_idx
  ON audit_events (entity_type, entity_id, occurred_at DESC);
