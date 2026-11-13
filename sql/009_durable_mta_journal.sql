-- 009: Crash-recoverable, sanitized Postfix evidence journal.
-- This is ProjectMail-only, additive, and independent of application databases.
BEGIN;
CREATE TABLE IF NOT EXISTS mail_mta_evidence (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agent_id text NOT NULL,
  source_id text NOT NULL,
  source_seq bigint NOT NULL CHECK(source_seq >= 0),
  queue_id text NOT NULL,
  entry_hash char(64) NOT NULL,
  entry_kind text NOT NULL CHECK(entry_kind IN ('cleanup','remote')),
  smtp_message_id text,
  smtp_result text CHECK(smtp_result IN ('sent','deferred','bounced')),
  diagnostic_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 100),
  retry_at timestamptz NOT NULL DEFAULT now(),
  needs_review boolean NOT NULL DEFAULT false,
  last_error_code text,
  CONSTRAINT evidence_kind_fields CHECK (
    (entry_kind='cleanup' AND smtp_message_id IS NOT NULL AND smtp_result IS NULL)
    OR (entry_kind='remote' AND smtp_message_id IS NULL AND smtp_result IS NOT NULL)
  ),
  UNIQUE (agent_id,source_id,source_seq)
);
CREATE INDEX IF NOT EXISTS mail_mta_evidence_unprocessed_idx
 ON mail_mta_evidence(retry_at,id)
 WHERE processed_at IS NULL AND needs_review=false;
CREATE TABLE IF NOT EXISTS mail_mta_queue_links (
  agent_id text NOT NULL,
  source_id text NOT NULL,
  queue_id text NOT NULL,
  source_seq bigint NOT NULL CHECK(source_seq >= 0),
  smtp_message_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id,source_id,queue_id)
);
-- Monitoring uses sanitized metadata. Raw log lines, addresses and mail bodies
-- are NEVER written to this journal.
COMMIT;
