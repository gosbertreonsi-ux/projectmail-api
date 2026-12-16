# ProjectMail hosted internal pilot — Render + dedicated PostgreSQL

Status: deployment configuration only. Do not provision or switch any existing application until local validation, a backup/restore test and explicit operator approval.

## Hosting choice

The optional root render.yaml uses the existing production Dockerfile on Render's free web service with automatic deployments off, and an existing dedicated PostgreSQL database (e.g. a Neon database named projectmail or projectmail_pilot). It creates no database. Use the HTTPS Brevo adapter with a verified sender for this pilot. Render free instances sleep and block outgoing SMTP on 25/465/587. Do not use free hosting for latency-critical production OTP delivery until reliability has been established. The independent SMTP option remains in the self-hosted launch runbook and requires a suitable VPS, DNS, PTR, TLS and real delivery tests. A Gmail API adapter is not included; Gmail SMTP is not a workaround for the free Render port restriction. Receiving test emails in Gmail does not require a Gmail sending adapter.

## Private configuration and preflight

Set the Blueprint's five sync:false variables privately: DATABASE_URL, BREVO_API_KEY, MAIL_FROM_EMAIL, MAIL_ENCRYPTION_KEY_BASE64 and OTP_PEPPER. Preserve existing encryption and OTP secrets for any existing database; never rotate them casually. Use independent random secrets for a NEW isolated database.

Set NODE_ENV=production, MAIL_DRIVER=brevo, PROJECTMAIL_HOSTED_PILOT=true and the four PROJECTMAIL flags shown in render.yaml to false. A hosted database connection URL must use sslmode=verify-full. Do not disable TLS validation. Never put credentials in Git or in screenshots. Use a direct (non-pooler) connection for maintenance because migrations use a session-level advisory lock. Use a dedicated restricted runtime role where possible.

From a trusted maintenance checkout with the isolated pilot environment configured:
- npm ci
- npm run launch:unit
- npm run hosted:preflight
- Take an encrypted backup and verify restore to a separate database.
- Run the existing migration CLI using the dedicated direct URL, with PROJECTMAIL_MIGRATION_APPROVED=true only in that one-shot process. Remove the approval flag afterwards; set it to false for the hosted environment.
- npm run hosted:preflight -- --db (read-only ledger check).

Never migrate an unrelated application database. Production startup fails closed on missing or modified migration ledger entries, and /ready returns 503 when the ledger cannot be verified. /health is only liveness. No migration runs automatically.

## Manual deployment and rollback

After approval, import render.yaml as a Blueprint in the intended Render workspace and enter the private values. Confirm the free compute selection and manual deploy behavior. Deploy only a commit with passing CI; verify /health and /ready. Check unauthorized requests return 401. Use a separate pilot project API key to send a welcome and OTP to your own Gmail and Outlook inboxes, verify the codes, inspect authentication headers and record results. Never assume ACCEPTED means inbox delivery.

Keep existing apps' mail settings unchanged until all pilot tests pass. Roll back to the previous known-good image and backend settings if errors arise; do not roll back SQL blindly or resend UNKNOWN messages automatically. Commercial sending, console and MTA intake remain disabled for this pilot.

References: https://render.com/docs/blueprint-spec ; https://render.com/docs/free ; https://render.com/docs/health-checks
