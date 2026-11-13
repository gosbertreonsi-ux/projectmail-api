-- 005: MFA challenge and browser-session upgrade, ProjectMail database ONLY.
-- Existing bearer sessions cannot access v2 console: require mfa_verified_at.
BEGIN;
ALTER TABLE mail_console_users
  ADD COLUMN IF NOT EXISTS totp_secret_ciphertext text,
  ADD COLUMN IF NOT EXISTS totp_pending_ciphertext text,
  ADD COLUMN IF NOT EXISTS totp_pending_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS totp_last_counter bigint NOT NULL DEFAULT -1;
ALTER TABLE mail_console_sessions
  ADD COLUMN IF NOT EXISTS mfa_verified_at timestamptz;
CREATE TABLE IF NOT EXISTS mail_console_login_challenges (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES mail_console_users(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT login_challenge_ttl CHECK(expires_at>created_at)
);
CREATE INDEX IF NOT EXISTS mail_console_login_challenges_expiry_idx
 ON mail_console_login_challenges(expires_at);
COMMIT;
