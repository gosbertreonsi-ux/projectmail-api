# ProjectMail API — one shared email service for all your applications

**Unified launch candidate (RC2) — internal transactional email API with optional private self-hosted SMTP.**

For the current deployment procedure and production gates, see [Unified Launch Runbook](UNIFIED_LAUNCH_RUNBOOK.md). Public customer sending is disabled by default; live production delivery is not yet certified.

## System architecture

```mermaid
flowchart LR
    Apps[Application backends] --> API[ProjectMail API]
    Console[MFA operator console] --> API
    API --> DB[(PostgreSQL)]
    DB --> Worker[Queue worker]
    Worker --> SMTP[SMTP / Mailpit]
    Worker --> HTTPS[Brevo HTTPS]
```

## Message request flow

```mermaid
flowchart TD
    R[Authenticated message request] --> V[Validate project, quota and idempotency]
    V --> Q[Encrypt and enqueue]
    Q --> W[Worker claims message]
    W --> P[Delivery provider]
    P -->|Accepted| A[ACCEPTED]
    P -->|Explicit temporary rejection| T[Bounded retry]
    P -->|Ambiguous outcome| U[UNKNOWN / reconcile]
    P -->|Permanent rejection| F[Failure]
```

## Repository navigation

- [src/sdk/projectmail.ts](../src/sdk/projectmail.ts) — integration SDK.
- [examples/](../examples/) — application integration examples.
- [docs/](./) — release and operational runbooks.
- [scripts/](../scripts/) — local startup and validation tooling.

## Local endpoints

Default Compose ports · [Console](http://127.0.0.1:4004/console) · [Health](http://127.0.0.1:4004/health) · [Readiness](http://127.0.0.1:4004/ready) · [Mailpit](http://127.0.0.1:8125)

Use the exact console origin configured in `CONSOLE_PUBLIC_ORIGIN`. Sign-in requires a provisioned console account and an authenticator.

## What you get

- One independent Node.js + TypeScript service; PostgreSQL tables isolated from E-Shop.
- A separate random, revocable project API key for each app (`eshop`, `leehub`, `askdocs`, `trading-pulse`, etc.). Only SHA-256 hashes of API keys are stored.
- Server-to-server `POST /v1/messages` with built-in templates (`otp_code`, `welcome`, `order_created`, `delivery_update`, `custom_text`).
- Postgres-backed queue with retry for explicit rate limits and SMTP temporary rejections, **UNKNOWN** for ambiguous provider/network outcomes. No blind retry after a network timeout.
- AES-256-GCM encryption of queued message bodies; ciphertext removed once provider accepts/rejects conclusively or outcome is ambiguous.
- OTP issue/verify with 8 digits, 10-min expiry, max 5 attempts, 60s issue cooldown and max 3 issues per 15 minutes per recipient/project; keyed HMAC hashes only (never plaintext OTP in logs or tables).
- Read-only per-project message/status endpoints and stats, without exposing email bodies.
- Pluggable outgoing drivers: SMTP to **Mailpit** locally, **Brevo HTTPS API** for hosted deployments, or authenticated private **self-hosted SMTP** using verified STARTTLS.
- MFA-gated operator/customer console, scoped account roles, sender/domain authorization, account quotas and suppression, signed MTA events, durable sanitized journal, and monitoring.
- SDK and integration examples; secrets stay on each app's backend.

## What it does NOT yet do

This is an internal release candidate, not a production-certified public email platform. Domain ownership checks, operator console, and trusted outbound MTA feedback are implemented; real DNS/DKIM configuration, complete inbound DSN/complaint ingestion, per-tenant DKIM and Return-Path alignment, inbox hosting, commercial billing and independent deliverability validation are still outstanding. `ACCEPTED` means the upstream provider accepted an email, **not** that it was delivered. Use an approved sender/domain to send to external inboxes. Running your own direct-to-Gmail SMTP requires a suitable server/IP, PTR, SPF/DKIM/DMARC, reputation handling and operations. Free Render blocks SMTP ports 25/465/587, so the hosted adapter uses HTTPS.

## Release validation before local startup

Use [RC2 release checklist](RC2_RELEASE_CHECKLIST.md). The new Windows validation script performs dependency installation, unit tests and build by default, and can optionally run integration tests against a new disposable PostgreSQL container. It does not use existing databases or keys. GitHub publishes the commit-stamped, SHA-256-checksummed release ZIP only after both CI jobs pass.

## Quick start — Windows PowerShell 5.1

Requirements: Node.js 22+, Docker Desktop, PostgreSQL via Docker (or a separate Neon branch/database). Never point this at E-Shop's current database.

```powershell
Set-Location "$HOME\Projects\projectmail-api"
# For a new checkout only; never replace an existing .env.
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Generate two DIFFERENT random secrets and paste into .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# The first goes to MAIL_ENCRYPTION_KEY_BASE64, second to OTP_PEPPER.
notepad .env
docker compose up -d
npm.cmd ci
npm.cmd test
npm.cmd run build
# Confirm DATABASE_URL points to the dedicated local ProjectMail database first.
npm.cmd run db:migrate
# Create only projects that do not already exist; keep existing API keys.
npm.cmd run project:add -- eshop "E-Shop"
npm.cmd run project:add -- leehub "LeeHub Media"
npm.cmd run project:add -- askdocs "AskDocs"
npm.cmd run dev
```

One new API key will be printed **once** for each project. Store each in only that project's BACKEND environment (e.g. `MAIL_API_KEY`); keep it out of Git, browser JavaScript and logs. If compromised, rotate a project's key immediately with `npm run project:rotate -- eshop` on a trusted machine connected to the dedicated mail database. The previous key stops working.

Open **http://localhost:4004/health** and **http://localhost:8125** (Mailpit inbox). The local Compose SMTP port is **1125**, and PostgreSQL is **5547**. Existing local `.env` files must be checked manually; do not overwrite stable secrets. If you use a different SMTP server, explicitly set its port.

If using the prepared `scripts/start-local.ps1`, configure `.env` before running it.

## Simple message via PowerShell 5.1

```powershell
# Set YOUR key in the local terminal, never paste it into source control.
$env:MAIL_API_KEY = Read-Host "Paste E-Shop project API key"
$headers = @{ Authorization = "Bearer $env:MAIL_API_KEY"; 'Idempotency-Key' = "eshop-welcome-test-001" }
$body = @{ to = "your-own-inbox@example.com"; template = "welcome"; data = @{ appName = "E-Shop" } } | ConvertTo-Json -Depth 5
$result = Invoke-RestMethod -Method Post -Uri 'http://localhost:4004/v1/messages' -ContentType 'application/json' -Headers $headers -Body $body
$result
# Email appears in local Mailpit; server responds QUEUED first.
Invoke-RestMethod -Uri ("http://localhost:4004/v1/messages/" + $result.messageId) -Headers @{Authorization="Bearer $env:MAIL_API_KEY"}
```

## API reference

All `/v1/*` routes require `Authorization: Bearer pmk_...` and are **server-to-server**. All write operations that can send an email require a unique `Idempotency-Key` header. Do not use that key for multiple different payloads.

| Route | Body / purpose | Result |
| --- | --- | --- |
| `GET /health` | Public liveness | `{ok:true}` |
| `GET /ready` | PostgreSQL readiness | `{ready:true}` |
| `GET /v1/project` | Who am I? | Project slug/name |
| `GET /v1/templates` | Built-in template names | List |
| `POST /v1/messages` | `{to,template,data}` | `202` message id; status initially QUEUED |
| `GET /v1/messages` | Optional `status`, `limit` (1–100), `offset` (0–10000) | Project-scoped masked history, `nextOffset` |
| `GET /v1/messages/:id` | Status of own project's message only | Status, masked recipient, attempt count |
| `GET /v1/stats` | Own project's message counts | Status counts |
| `POST /v1/otp/issue` | `{email,appName,purpose}` | Challenge id, expiry, message id, never the OTP |
| `POST /v1/otp/verify` | `{email,challengeId,purpose,code}` | `{verified:true/false}` |

The MFA console includes a message history panel with project/status filtering and manual refresh. Its account-scoped `GET /console/messages` endpoint also accepts `projectId`; a different account’s projects return no rows. History never includes message bodies, OTPs, API keys or recipient hashes. Offset pages reflect live data and may shift when new messages arrive.

Valid OTP purposes: `email_verification`, `password_reset`. A repeated OTP issue request with the same idempotency key reports the original message status and remaining challenge lifetime (zero if expired, invalidated, consumed or attempts exhausted); it does not issue a fresh code. The queue discards unsent managed OTPs that are no longer valid, while application-owned OTP templates remain under the originating application’s control. A successful verification is a **one-time event**. The consuming app must update **its own** user verification flag after `verified:true` — the service cannot edit E-Shop or AskDocs users by itself.

### Important integration rule for existing E-Shop

E-Shop already creates its own OTP challenge and verifies it internally. **Do not also call `/v1/otp/issue` for the same registration.** Keep E-Shop as the OTP authority and use `POST /v1/messages` with `template=otp_code` to replace its SMTP sender, as shown in `examples/eshop-email-sender.ts`. For a new project such as AskDocs, you may let ProjectMail own OTP issue/verify end-to-end.

## Operational safeguards / limitations

- Each project is isolated by its own API key and `project_id` in every lookup.
- Queue messages do not contain plaintext OTPs in the database; decryption uses a separate backend-only 32-byte key. **Do not rotate that key while messages are pending.** Back up the key securely.
- A provider `429` or explicit SMTP `4xx` temporary rejection gets bounded retries. HTTP `5xx`, timeouts, conflicting requests and interrupted sends become `UNKNOWN` (no blind retry). HTTP `201` indicates acceptance even if the response body cannot be read. Manual provider reconciliation is needed to resolve it.
- Postgres row-lock claiming supports concurrency. Completion writes are fenced by processing status and attempt number so a late worker cannot overwrite a recovered message. Uncertain sends still require operator reconciliation.
- Message limits (per minute and per day, plus recipient hourly quotas) are enforced per project inside a database transaction. This is not a fully audited abuse-prevention, deliverability or compliance system.
- Do not use for bulk promotional mail or marketing lists without unsubscribe/consent/suppression infrastructure.
- Free Render apps sleep. Keep the built-in worker with the HTTP service for previews; evaluate a reliable paid worker before production. Provider limits still apply.

## Brevo HTTPS delivery (hosted, instead of SMTP)

See [Hosted internal pilot runbook](HOSTED_PILOT_RUNBOOK.md) and the optional `render.yaml` Blueprint. No resources are created automatically by committing this file. Production startup and `/ready` verify the exact SQL migration ledger; migrations are always an explicit maintenance action.

Create a Brevo account, register/verify the sender or domain, create a private transactional API key. Then set the server's environment:

```dotenv
NODE_ENV=production
MAIL_DRIVER=brevo
BREVO_API_KEY=...PRIVATE...
MAIL_FROM_EMAIL=verified-sender@yourdomain.example
MAIL_FROM_NAME=ProjectMail
MAIL_ENCRYPTION_KEY_BASE64=...same stable secret...
OTP_PEPPER=...other stable secret...
DATABASE_URL=...dedicated ProjectMail Postgres database...
PORT=10000
```

Render build: `npm install && npm run build`; start: `npm start`. Before deploying, run `npm run db:migrate` against the **dedicated mail database** from your trusted workstation. Never migrate E-Shop's own database with this service's SQL. The provider's response `201` means accepted, not delivered. HTTPS is supported by Render free services; the free tier is not production-grade.

## Integration with other apps

Configure the **backend** of each project with:

```dotenv
MAIL_API_URL=http://localhost:4004
MAIL_API_KEY=pmk_<that project's unique key>
```

For hosted deployments, use the HTTPS ProjectMail service URL. Copy `src/sdk/projectmail.ts` or publish it privately as an npm package. See `examples/eshop-email-sender.ts` and `examples/other-projects.ts`. Frontend browsers **never** receive the ProjectMail key.

## Security / release checklist

- [ ] Separate mail database, with restricted database user, private backups, connection TLS when hosted
- [ ] Different random API key for each project, stored only on backend
- [ ] Independent stable 32-byte queue encryption key and OTP pepper
- [ ] Brevo sender verified and real inbox delivery tested, including failure cases
- [ ] Check 401 for wrong key, 400 for malformed inputs, 409 for reused idempotency key, and throttling
- [ ] Test OTP expiry, wrong attempts, replay and concurrent requests against PostgreSQL
- [ ] Verify retry policy, lease recovery and UNKNOWN reconciliation
- [ ] Validate MFA console, key rotation and suppression; finish inbound DSN/complaint ingestion, retention and production operational review
- [ ] Security testing and production worker reliability review before real user traffic
