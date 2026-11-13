-- 004: Operator-created ProjectMail console identities and revocable sessions.
-- ADDITIVE, ProjectMail database only. No public signup.
BEGIN;
CREATE TABLE IF NOT EXISTS mail_console_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email=lower(email)),
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mail_account_members
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES mail_console_users(id);
CREATE INDEX IF NOT EXISTS mail_account_members_user_idx
  ON mail_account_members(user_id,account_id);

CREATE TABLE IF NOT EXISTS mail_console_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash char(64) NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES mail_console_users(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT session_valid_expiry CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS mail_console_sessions_valid_idx
  ON mail_console_sessions(user_id,account_id,expires_at) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS mail_console_login_attempts (
  bucket_hash char(64) PRIMARY KEY,
  attempts int NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz
);
COMMIT;
