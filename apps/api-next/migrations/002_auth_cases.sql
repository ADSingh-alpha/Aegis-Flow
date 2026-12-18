-- Milestone 3: Analyst Authentication, Sessions, and Advisory Case Workflows
-- Appends new tables alongside Milestone 2 schema without modifying 001_init.sql or dropping data.

DO $$
BEGIN
  CREATE TYPE user_role AS ENUM ('analyst', 'reviewer', 'admin');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE case_status AS ENUM ('needs_review', 'investigating', 'resolved', 'dismissed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role user_role NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_active_idx
  ON auth_sessions (user_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS cases (
  id UUID PRIMARY KEY,
  alert_id UUID NOT NULL REFERENCES alerts(id) ON DELETE RESTRICT,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  status case_status NOT NULL DEFAULT 'needs_review',
  disposition TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS cases_status_created_idx
  ON cases (status, created_at DESC);

CREATE INDEX IF NOT EXISTS cases_assigned_status_idx
  ON cases (assigned_to, status);

CREATE INDEX IF NOT EXISTS cases_alert_id_idx
  ON cases (alert_id);

CREATE TABLE IF NOT EXISTS case_notes (
  id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  note TEXT NOT NULL CHECK (length(trim(note)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS case_notes_case_created_idx
  ON case_notes (case_id, created_at ASC);
