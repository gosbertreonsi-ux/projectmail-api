-- 003: Choose one operator-provisioned From address per ProjectMail project.
-- Apply ONLY to the ProjectMail database. No customer has automatic permission to send.
BEGIN;
ALTER TABLE mail_projects ADD COLUMN IF NOT EXISTS sender_email text;
ALTER TABLE mail_messages ADD COLUMN IF NOT EXISTS sender_domain text;
-- Avoid making internal apps reconfigure their existing global From address.
-- External accounts MUST have this field and a verified matching sender domain.
COMMIT;
