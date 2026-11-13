# ProjectMail combined Phase 4D + Phase 5 Foundation

Status: **DRAFT**, not deployed. This release combines four related areas so
operator validation is faster. Existing E-Shop OTP generation and /v1 mail API
contracts are unchanged.

## Implemented

### MFA recovery (for operator-provisioned accounts)
- `POST /console/auth/recovery-codes`: requires an MFA-authenticated session,
  matching Origin and session-bound CSRF header, **plus a fresh current TOTP**.
  Ten independent 160-bit random codes returned exactly once; only SHA-256 hashes
  are stored. Generating new codes invalidates all old unused recovery codes.
- `POST /console/auth/mfa/recover`: after the correct password, consume one
  recovery code atomically inside the login challenge transaction. Replays fail.
  All prior sessions for that user are revoked before a new MFA-level session
  is minted. Does **not** reset MFA.
- Recovery-code use and regeneration are written to a tenant-scoped audit log.
- Back up codes offline; do not put them in Git, screenshots, logs or browser
  storage. Recovery codes cannot replace identity proofing for lost MFA.

### Invitations and permissions
- Owner can invite any supported role; admin can invite developer, viewer or
  billing roles; other roles cannot create invites.
- Only invitees with **pre-provisioned, active ProjectMail console identities**
  may receive a token at this stage. No public registration.
- Tokens are random, hashed in PostgreSQL, expire after seven days and can be
  accepted only by a logged-in, MFA-verified member with the exact invited
  email. Accepting an invitation is atomic and single-use.
- The owner/admin initiating an invitation receives the token **once** and
  must share it through an already verified secure channel. Automated invite
  delivery is not enabled.
- Authorization checks are server-side; the dashboard's role visibility is
  not a security boundary.
- Account-scoped invitation audit records, strict Origin/CSRF checks and
  20-invites-per-24-hours account quota.

### Delivery journal and customer activity
- Migration 006 adds an atomic PostgreSQL trigger that records queue
  transitions when messages are created or their status changes.
- `QUEUED` -> queued, `RETRY` -> deferred, `ACCEPTED` -> submitted,
  `FAILED`/`UNKNOWN` -> unknown. These are **internal status events**.
- Submitted means **local SMTP/API acceptance, not verified remote inbox
  delivery**. Do not claim delivered until authenticated remote DSN or
  other trusted delivery evidence is ingested.
- `GET /console/events` returns sanitized tenant-specific events.
- `GET /console/audit` is restricted to owner/admin members.
- No untrusted public API can write delivery status or audit events.

### Dashboard
- Read-only activity and audit displays.
- Authenticated MFA recovery-code generation with one-time secret display.
- Operator-limited invitations to existing users, and invitation acceptance.
- All displayed data uses textContent, never HTML injection or browser token
  storage.

## Test without changing live systems

```powershell
Set-Location "$HOME\Projects\projectmail-api"
git fetch origin
$lab="$HOME\Projects\projectmail-recovery-lab"
if(Test-Path $lab){ throw "Test folder already exists" }
git worktree add --detach $lab origin/feature/recovery-audit-delivery-20261113
Set-Location $lab
npm.cmd ci
if($LASTEXITCODE -ne 0){throw "npm ci failed"}
npm.cmd test
if($LASTEXITCODE -ne 0){throw "unit tests failed"}
npm.cmd run build
if($LASTEXITCODE -ne 0){throw "build failed"}
```

Database integration tests use GitHub Actions' **disposable PostgreSQL**
container. They create sample accounts, verify real MFA and recovery-code
replay rejection, test invitation ownership and single-use acceptance,
and verify per-tenant delivery journal filtering.

**Do not run** the new 006 migration against E-Shop, LeeHub or a running
ProjectMail production database. Use an isolated ProjectMail test database,
backup first, and review the complete migrations 001–006 before migration.

## Still missing for public launch
1. Verified user invite delivery/email ownership for new account members and
   secure password/MFA reset for lost recovery codes (manual review required).
2. RBAC for any future dashboard write operations, auditing of key and domain
   administration, independent session management and credential-stuffing
   protections at reverse proxy.
3. Real Postfix DSN/bounce ingestion and hardened delivery-status mapping.
   The current event journal does NOT prove final inbox delivery.
4. Account-level rate limits, complaint handling, bounce suppressions,
   volume warm-up and customer abuse operations.
5. Domain-specific DKIM, aligned Return-Path and SMTP infrastructure with
   permitted outbound TCP/25 and correct SPF/DMARC/PTR.
6. Independent security review, backup restoration, full integration tests
   on production-equivalent infrastructure and incident response playbook.

Do not enable public signup or PROJECTMAIL_ALLOW_EXTERNAL_SENDING.
Keep PROJECTMAIL_ENABLE_CONSOLE_AUTH disabled on production until the
console security review and domain/TLS deployment are complete.
