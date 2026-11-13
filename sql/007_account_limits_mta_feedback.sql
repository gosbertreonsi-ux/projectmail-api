-- 007: Per-account sending guardrails + trusted MTA feedback attribution.
-- ProjectMail database only. Never apply to E-Shop or other application schemas.
BEGIN;
CREATE TABLE IF NOT EXISTS mail_account_sending_policies (
  account_id uuid PRIMARY KEY REFERENCES mail_accounts(id) ON DELETE RESTRICT,
  hourly_limit integer NOT NULL DEFAULT 20 CHECK(hourly_limit BETWEEN 1 AND 10000),
  daily_limit integer NOT NULL DEFAULT 100 CHECK(daily_limit BETWEEN 1 AND 100000),
  paused boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO mail_account_sending_policies(account_id,hourly_limit,daily_limit)
SELECT id,CASE WHEN status='internal' THEN 1000 ELSE 20 END,
          CASE WHEN status='internal' THEN 10000 ELSE 100 END
FROM mail_accounts
ON CONFLICT (account_id) DO NOTHING;
CREATE INDEX IF NOT EXISTS mail_messages_account_quota_idx
 ON mail_messages(created_at,project_id);
-- Imported feedback is a carefully verified operator operation, not a public endpoint.
-- mail_delivery_events.provider_event_key is unique (migration 006).
-- Existing mail_messages.recipient_hash binds a feedback report to the original recipient.
COMMIT;
