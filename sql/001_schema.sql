-- Additive, separate database. DO NOT run against existing E-Shop schemas.
CREATE TABLE IF NOT EXISTS mail_projects (
  id uuid PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  display_name text NOT NULL,
  api_key_hash char(64) UNIQUE NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mail_messages (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mail_projects(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  request_digest char(64) NOT NULL,
  recipient_hash char(64) NOT NULL,
  recipient_mask text NOT NULL,
  template text NOT NULL,
  encrypted_payload text,
  challenge_id uuid,
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','PROCESSING','RETRY','ACCEPTED','FAILED','UNKNOWN')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  provider_id text,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS mail_messages_pending_idx ON mail_messages (next_attempt_at, created_at) WHERE status IN ('QUEUED','RETRY');
CREATE INDEX IF NOT EXISTS mail_messages_project_date_idx ON mail_messages (project_id, created_at DESC);
CREATE TABLE IF NOT EXISTS mail_otp_challenges (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES mail_projects(id) ON DELETE RESTRICT,
  email_hash char(64) NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('email_verification','password_reset')),
  code_hash char(64) NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  invalidated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_otp_project_email_idx ON mail_otp_challenges (project_id, email_hash, purpose, created_at DESC);
