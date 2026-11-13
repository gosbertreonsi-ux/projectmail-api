# Phase 4A — Tenant sending authorization

**Status: draft. Do not deploy or publish external signup.**
This change enforces the previously added customer-account and verified-domain
records at the ProjectMail API boundary and again when queued messages are claimed.

## What changes
- New project keys are bound to an approved account. Old keys remain assigned
  to the internal account by migration 002.
- Disabled/suspended accounts cannot authenticate or enqueue messages.
- Before enqueue: check active project, approved owner, verified From domain for
  an external customer, and hashed account suppression list.
- Sender address is **operator provisioned per project**, NOT accepted from
  untrusted /v1/messages input.
- Internal E-Shop projects without sender_email keep their original
  MAIL_FROM_EMAIL setting.
- Store sender email only inside encrypted queue payload; sender_domain stored
  in clear to support a safe dispatch gate.
- Queue worker holds jobs for suspended, disabled, suppressed or domain-revoked
  accounts. These held jobs must be reconciled by an operator (they can
  remain in QUEUED/RETRY until the corresponding restriction is resolved).
- External sending is OFF unless PROJECTMAIL_ALLOW_EXTERNAL_SENDING=true.

## Apply only on an isolated ProjectMail test database
Run migrations 001, 002, 003 with `npm run db:migrate` only after backing up
the ProjectMail DB and reviewing that DATABASE_URL is NOT E-Shop/LeeHub.
No changes to existing E-Shop database or OTP challenge policy.

In a separate test checkout:
```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
# Stop here before migrations or actual sending if your DB is shared with any live app.
```

## Operator-only onboarding (trusted machine with ProjectMail DB access)

```powershell
npm.cmd run account:add -- example-customer "Example Customer"
# Review business identity, abuse controls, consent and usage request.
npm.cmd run account:approve -- example-customer
npm.cmd run domain:add -- example-customer customer.example.org
# Customer publishes TXT record. Verify ownership through DNS.
npm.cmd run domain:verify -- example-customer customer.example.org
npm.cmd run project:add -- exampleapp "Example App" example-customer
npm.cmd run sender:set -- exampleapp notifications@customer.example.org
```

All commands above are illustrative. Operator DB access is **not** a
browser login system; these are backend administration tools. Project API keys
must be stored privately and rotated after exposure.

**Do not turn on external sending** until Docker Mailserver is configured
for the customer's DKIM domain, aligned Return-Path, clean public IP,
bounce/complaint collection, sender restrictions at the MTA, and manual abuse
approval. The current selfhosted_smtp transport authenticates with one
server-side SMTP account and may reject or fail signing for arbitrary
customer domains. Code-level From validation is not sufficient for public
deliverability.

## Remaining security gaps
- Dashboard/customer login and MFA; RBAC, account invitation and recovery
- Dedicated project-key scopes/rotation/audit endpoint and tenant ownership
- Per-account quotas and abuse anomaly detection
- SMTP/DSN suppression/complaint ingestion and event normalization
- Per-customer DKIM and bounce-domain setup and verification
- Worker reconciliation when queued jobs are blocked by late suspensions
- Persistent encrypted backups, alerts, external mail delivery testing

Existing local Mailpit testing continues with MAIL_DRIVER=smtp in development.
Do not set PROJECTMAIL_ALLOW_EXTERNAL_SENDING in E-Shop. The flag is only
for the ProjectMail server.
