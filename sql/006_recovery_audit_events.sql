-- 006: Recovery, invitations and delivery feedback foundations.
-- Additive; apply ONLY to an isolated ProjectMail PostgreSQL database.
BEGIN;
CREATE TABLE IF NOT EXISTS mail_console_recovery_codes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES mail_console_users(id) ON DELETE RESTRICT,
 code_hash char(64) NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 used_at timestamptz
);
CREATE INDEX IF NOT EXISTS mail_recovery_codes_user_unused_idx
 ON mail_console_recovery_codes(user_id) WHERE used_at IS NULL;
CREATE TABLE IF NOT EXISTS mail_account_invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
 email text NOT NULL CHECK(email=lower(email)),
 role text NOT NULL CHECK(role IN ('owner','admin','developer','billing','viewer')),
 token_hash char(64) NOT NULL UNIQUE,
 invited_by uuid NOT NULL REFERENCES mail_console_users(id) ON DELETE RESTRICT,
 expires_at timestamptz NOT NULL,
 accepted_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(expires_at>created_at)
);
CREATE INDEX IF NOT EXISTS mail_account_invitations_lookup_idx
 ON mail_account_invitations(account_id,email,expires_at) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mail_account_invitations_one_pending_idx
 ON mail_account_invitations(account_id,email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
-- Do not treat a local Postfix submission as a remote delivery.
ALTER TABLE mail_delivery_events
 ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'projectmail_queue',
 ADD COLUMN IF NOT EXISTS provider_event_key text;
CREATE UNIQUE INDEX IF NOT EXISTS mail_delivery_events_provider_event_key_idx
 ON mail_delivery_events(provider_event_key) WHERE provider_event_key IS NOT NULL;
COMMIT;
