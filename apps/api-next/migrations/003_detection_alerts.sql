-- Milestone 4: Detection Evidence, Risk Assessments, and Alert Deduplication
-- Appends schema extensions safely without modifying 001_init.sql or 002_auth_cases.sql.

ALTER TABLE alerts
  ADD COLUMN IF NOT EXISTS dedup_key TEXT,
  ADD COLUMN IF NOT EXISTS rule_version TEXT NOT NULL DEFAULT 'v1.0.0',
  ADD COLUMN IF NOT EXISTS risk_category TEXT NOT NULL DEFAULT 'Low Risk',
  ADD COLUMN IF NOT EXISTS triggered_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS signal_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS explanations JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Only one open/active alert per dedup_key; closed (resolved/dismissed) alerts remain historical.
CREATE UNIQUE INDEX IF NOT EXISTS alerts_open_dedup_idx
  ON alerts (dedup_key)
  WHERE dedup_key IS NOT NULL AND status IN ('needs_review', 'investigating');

CREATE INDEX IF NOT EXISTS transactions_occurred_at_idx
  ON transactions (occurred_at DESC);

CREATE TABLE IF NOT EXISTS risk_assessments (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  trigger_transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  risk_score SMALLINT NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  risk_category TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  triggered_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  signal_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  explanations JSONB NOT NULL DEFAULT '[]'::jsonb,
  supporting_transaction_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS risk_assessments_account_assessed_idx
  ON risk_assessments (account_id, assessed_at DESC);
