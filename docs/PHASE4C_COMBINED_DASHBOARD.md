# ProjectMail combined Phase 4C: MFA + read-only customer dashboard

Status: DRAFT. Not deployed; never enable external self-service yet.

## Implemented in this branch
- Six-digit TOTP (RFC 6238), 30-second steps with one-step drift.
- Password-verification challenge expires after five minutes; password alone never issues a console session.
- First login enrolls a user into TOTP through an operator-created identity.
- Independent CONSOLE_MFA_ENCRYPTION_KEY_BASE64 encrypts TOTP seeds; old mail queue secret must NOT be reused.
- Atomic OTP counter replay prevention, challenge attempt limits and per-email MFA throttling across challenges.
- HttpOnly SameSite=Strict session cookie; Secure and __Host- prefix in production.
- Logout protected by session-bound CSRF token and strict request Origin check.
- Read-only /console UI with strict CSP; /console/me, /console/projects, /console/domains and /console/summary are account-scoped.
- Existing E-Shop /v1 email/OTP transport unchanged; external sending still gated OFF.

## Operator testing on Windows PowerShell 5.1
~~~powershell
Set-Location "$HOME\Projects\projectmail-api"
git fetch origin
$lab = "$HOME\Projects\projectmail-combo-lab"
if (Test-Path $lab) { throw "Lab folder exists; do not overwrite" }
git worktree add --detach $lab origin/feature/console-mfa-dashboard-20261113
Set-Location $lab
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw "Install failed" }
npm.cmd test
if ($LASTEXITCODE -ne 0) { throw "Tests failed" }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }
~~~

Do NOT apply migrations to E-Shop, LeeHub, or an active ProjectMail database.
Create a separate disposable ProjectMail test database; review schema 001–005
and run npm run db:migrate ONLY there. Create an initial console owner using
npm run console:user:add, with CONSOLE_INITIAL_PASSWORD entered securely.
Configure a dedicated 32-byte MFA encryption secret in the test environment,
set PROJECTMAIL_ENABLE_CONSOLE_AUTH=true,
CONSOLE_PUBLIC_ORIGIN=http://127.0.0.1:4009 and PORT=4009,
then open http://127.0.0.1:4009/console.

## Before public beta
- Integration test actual DB transactions for concurrent OTP replay, two accounts,
  session revocation, suspended memberships, Origin/CSRF checks, and lockouts.
- Add MFA recovery/backup codes and verified owner recovery process.
- Add IP-based login throttles, alerting, audit history, secure password-reset
  and verified invitation flow before self-service customer signup.
- Implement role-gated administrative mutations; dashboard currently read-only.
- Domain-specific DKIM, TLS, bounce/complaint suppression, and deliverability
  requirements before any third-party SMTP service is activated.
- Use HTTPS and verified exact console origin in production.
