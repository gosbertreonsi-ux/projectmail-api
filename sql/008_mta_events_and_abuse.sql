-- 008: Signed MTA-agent intake replay control and anti-abuse recipient caps.
-- Apply ONLY to isolated ProjectMail database after reviewing migrations 001-007.
BEGIN;
CREATE TABLE IF NOT EXISTS mail_mta_ingest_requests (
  nonce_hash char(64) PRIMARY KEY,
  agent_id text NOT NULL,
  events_count integer NOT NULL CHECK(events_count BETWEEN 1 AND 50),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_mta_ingest_received_idx ON mail_mta_ingest_requests(received_at);
ALTER TABLE mail_account_sending_policies
  ADD COLUMN IF NOT EXISTS recipient_hourly_limit integer NOT NULL DEFAULT 10
    CHECK(recipient_hourly_limit BETWEEN 1 AND 1000);
-- Existing policies retain conservative per-recipient cap, including internal apps.
COMMIT;
