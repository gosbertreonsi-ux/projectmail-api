# ProjectMail — Unified Launch Candidate (RC1)

**One repository, one Docker Compose stack, one launch runbook.**

This is an internal transactional email release candidate for E-Shop, LeeHub and AskDocs, **not a public commercial email service**. Production DNS, a domain, VPS, live inbox tests, and security sign-off are not available in the repository; launch is blocked until they pass.

## Combined source and deployment

All prior merged phases are already in main: email and OTP APIs, encrypted Postgres queue, MFA and role-based customer console, per-account sender/domain restrictions, rate quotas, suppression, HMAC MTA events, durable sanitized Postfix journal, monitoring, and private self-hosted SMTP driver.

This release adds:
- A production Docker image containing the full SQL schema.
- Guarded, checksum-tracked, advisory-locked ProjectMail-only migrations.
- Maintenance-only Compose jobs for DNS/configuration preflight and private SMTP/TLS AUTH verification.
- One Linux launch controller with preflight, migration approval, gated startup and status.
- CI configuration, tests and a single go/no-go procedure.

The Compose API explicitly disables commercial sending, customer console and MTA event intake. Do not override these for the initial internal pilot.

## Infrastructure prerequisites — manual tasks

1. Buy or use an owned sending domain with DNS access. Avoid overwriting other mail MX/SPF records; use a dedicated transactional subdomain if necessary.
2. Have a Linux VPS with static public IPv4, CONFIRMED permitted outbound TCP/25 and inbound TCP/25, and provider-controlled PTR. No public database/4004/587 ports.
3. DNS: mailhost A -> server IPv4; PTR -> same mailhost; API hostname A -> IPv4; receiving MX -> mailhost; one SPF TXT authorizing the IP; server-generated 2048-bit DKIM TXT; DMARC TXT (start monitoring with p=none).
4. Configure a secure Docker Mailserver SMTP user whose email exactly matches MAIL_FROM_EMAIL, TLS certificate fullchain and private key, postmaster/bounce inbox, DKIM signing and SMTP AUTH with STARTTLS.
5. Patch the VPS, configure firewall/SSH keys and backups, certificate renewal/reload, disk and queue alerting, abuse contact and delivery monitoring.

## VPS deployment

Clone the repository (approved release branch or merged main) on your own VPS.

~~~bash
cp deploy/selfhost/stack.env.example deploy/selfhost/stack.env
chmod 600 deploy/selfhost/stack.env
openssl rand -hex 32        # independent PostgreSQL password
openssl rand -hex 32        # independent SMTP password
openssl rand -base64 32     # 32-byte message encryption key
openssl rand -hex 32        # separate OTP pepper
~~~

Edit the PRIVATE stack.env with real MAIL_DOMAIN, MAIL_HOSTNAME, PROJECTMAIL_API_HOST, PUBLIC_SMTP_IPV4, MAIL_FROM_EMAIL, MAIL_DKIM_SELECTOR and strong keys. Keep this file out of Git. Add valid certificates at deploy/selfhost/certs/fullchain.pem and privkey.pem; ensure auto-renewal and reload work. Provision Docker Mailserver's real sender account and publish the generated DKIM key before the preflight. Do not publish a fabricated DKIM value.

~~~bash
# Fail-closed configuration and live DNS validation:
bash deploy/selfhost/launch.sh preflight

# After encrypted backup and test restore:
bash deploy/selfhost/launch.sh migrate

# SMTP verification and start of the private internal API + Caddy:
bash deploy/selfhost/launch.sh start

bash deploy/selfhost/launch.sh status
~~~

The migration operator must type MIGRATE PROJECTMAIL. Schema 001–009 must pass under advisory lock. The startup verifies mail certificate validity, SMTP AUTH/STARTTLS, schema ledger count and DNS before starting the public HTTPS API. Neither user creation nor paid plans are automatically activated.

## Real launch gates — no bypass

1. Confirm outward port 25 works with a genuine remote recipient MX. Validate source IP and forward-confirmed reverse DNS.
2. Send disposable OTP emails to real Gmail and Outlook inboxes. Inspect Authentication-Results for spf=pass, dkim=pass and dmarc=pass. Sender From and envelope Return-Path must align. Record rejection/spam and retries honestly.
3. Prove unauthenticated public SMTP relay is rejected. Verify HTTPS, HSTS, SMTP STARTTLS and valid certificate hostnames.
4. Verify received OTP, invalid/expired/replayed OTP, suppression, tenant isolation, quotas, key revocation and queue crash/UNKNOWN reconciliation. Never automatically resend an UNKNOWN message.
5. Test accepted, deferred and permanent-bounce mail with authenticated evidence. Local SMTP submission does not prove remote inbox placement.
6. Verify mail queue alerts, certificate renewal, backup RESTORE, disk limits and secure MTA logs.
7. After several days of clean internal tests, enable E-Shop's backend-only ProjectMail credentials and HTTPS URL gradually; do NOT change the E-Shop OTP signing secret or its database. Keep rollback available.

## Backup example

~~~bash
mkdir -p backups
chmod 700 backups
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml exec -T db \
  pg_dump -U projectmail -d projectmail --format=custom > backups/projectmail-$(date -u +%Y%m%dT%H%M%SZ).dump
~~~

Encrypt offsite copies and test restoration into a SEPARATE database. Also back up DMS mail-data/mail-state/mail-config and TLS keys securely. Restrict backup filesystem access.

## Commercial customer launch is NOT approved

Do not sell the service or set PROJECTMAIL_ALLOW_EXTERNAL_SENDING=true until ALL are operational: tenant-specific DKIM and Return-Path alignment, domain ownership rechecks, resilient inbound RFC3464 DSN and authenticated ARF complaint ingestion, Postfix-level anti-spoofing, stable producer-side logging across rotations, verified customer invitations and MFA recovery, account abuse reviews, billing, quotas, contact/support and legal policies, independent security review, incident response, reputation monitoring and restore exercises.

The durable current Postfix journal is based on trusted outgoing SMTP logs, NOT complete inbound DSN/complaint capture. A remote 250 is next-hop acceptance, not proof of inbox placement.

References:
- https://support.google.com/mail/answer/81126
- https://docker-mailserver.github.io/docker-mailserver/v15.1/config/environment/
- https://docker-mailserver.github.io/docker-mailserver/latest/config/security/ssl/
- https://www.rfc-editor.org/rfc/rfc3464.html
