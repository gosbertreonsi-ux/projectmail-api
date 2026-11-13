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
-- Journal queue state transitions atomically with the message status.
-- 'submitted' means transport accepted the email; NOT recipient inbox delivery.
CREATE OR REPLACE FUNCTION projectmail_log_queue_transition() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE event_kind text;
DECLARE owner_id uuid;
BEGIN
  IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
  event_kind:=CASE NEW.status
    WHEN 'QUEUED' THEN 'queued'
    WHEN 'RETRY' THEN 'deferred'
    WHEN 'ACCEPTED' THEN 'submitted'
    WHEN 'UNKNOWN' THEN 'unknown'
    WHEN 'FAILED' THEN 'unknown'
    ELSE NULL END;
  IF event_kind IS NULL THEN RETURN NEW; END IF;
  SELECT p.account_id INTO owner_id FROM mail_projects p WHERE p.id=NEW.project_id;
  IF owner_id IS NOT NULL THEN
    INSERT INTO mail_delivery_events(account_id,message_id,kind,source)
    VALUES(owner_id,NEW.id,event_kind,'projectmail_queue');
  END IF;
  RETURN NEW;
END
$fn$;
DO $do$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger
   WHERE tgname='projectmail_queue_status_events'
     AND tgrelid='mail_messages'::regclass) THEN
   CREATE TRIGGER projectmail_queue_status_events
   AFTER INSERT OR UPDATE OF status ON mail_messages
   FOR EACH ROW EXECUTE FUNCTION projectmail_log_queue_transition();
 END IF;
END
$do$;
COMMIT;
