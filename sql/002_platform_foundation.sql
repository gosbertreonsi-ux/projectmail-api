-- 002: Multi-customer foundation. ADDITIVE. ProjectMail database ONLY.
-- Safe for existing ProjectMail installations; NEVER run on E-Shop / LeeHub DB.
BEGIN;
CREATE TABLE IF NOT EXISTS mail_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z][a-z0-9-]{1,39}$'),
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('internal','pending_review','approved','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz
);
-- Existing projects are all owned by one internal account; no API key rotation.
INSERT INTO mail_accounts(slug,display_name,status,approved_at)
VALUES ('projectmail-internal','ProjectMail internal applications','internal',now())
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE mail_projects
  ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES mail_accounts(id);
UPDATE mail_projects
  SET account_id=(SELECT id FROM mail_accounts WHERE slug='projectmail-internal')
  WHERE account_id IS NULL;
CREATE INDEX IF NOT EXISTS mail_projects_account_idx ON mail_projects(account_id);

CREATE TABLE IF NOT EXISTS mail_account_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','admin','developer','billing','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(account_id,email)
);
-- Membership records are not an authentication system; add secure login before self-service.
CREATE TABLE IF NOT EXISTS mail_sender_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  domain text NOT NULL UNIQUE,
  verification_token_hash char(64) NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','suspended')),
  verification_requested_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_sender_domains_account_idx
  ON mail_sender_domains(account_id,status);

CREATE TABLE IF NOT EXISTS mail_suppressions (
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  recipient_hash char(64) NOT NULL,
  reason text NOT NULL CHECK (reason IN ('hard_bounce','complaint','unsubscribe','manual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,recipient_hash)
);
-- Event table is a destination for the future SMTP bounce/DSN ingestion worker.
-- Do not infer DELIVERED from Postfix queue acceptance alone.
CREATE TABLE IF NOT EXISTS mail_delivery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  message_id uuid REFERENCES mail_messages(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN
    ('queued','submitted','deferred','delivered','hard_bounce','soft_bounce','complaint','unknown')),
  diagnostic_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_delivery_events_account_date_idx
  ON mail_delivery_events(account_id,created_at DESC);
CREATE INDEX IF NOT EXISTS mail_delivery_events_message_idx
  ON mail_delivery_events(message_id);

CREATE TABLE IF NOT EXISTS mail_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  action text NOT NULL,
  actor_reference text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_audit_events_account_date_idx
  ON mail_audit_events(account_id,created_at DESC);
COMMIT;
