# Phase 4B — ProjectMail console authentication foundation

Status: **DRAFT / NOT DEPLOYED.** This is the backend for manually provisioned
customers. Do not advertise public signup, publish a dashboard, or enable
unrestricted sending.

## Protections implemented
- Per-user random-salt scrypt password hashing using the built-in Node.js crypto.
- Minimum 16 characters and maximum 256 UTF-8 bytes for initial passwords.
- Operator creates users for approved account only, with account role.
- Email+password+accountSlug login, generic 401 on invalid user/password/access.
- Persistent, per-email failed-attempt throttle, locked for 15 minutes on 5th
  request; recovery/forgot-password process is **not implemented**.
- 32-byte random opaque bearer sessions stored as SHA-256 token hashes in DB.
  Sessions expire after 12 hours and can be explicitly revoked by logout.
- Session auth re-reads user.is_active, membership and account approval on EVERY
  protected request; suspended accounts and removed members immediately lose access.
- Read-only `/console/me` and `/console/projects`, scoped to the session's account.
- No cookies; hence no browser CSRF path in this phase. NEVER store session token
  in localStorage; future UI must use an HttpOnly Secure SameSite cookie with
  CSRF defense OR an in-memory short-lived token strategy.
- Console disabled by default unless PROJECTMAIL_ENABLE_CONSOLE_AUTH=true.

## API
POST /console/auth/login
```json
{"email":"operator@your-domain.tld","password":"<private-password>","accountSlug":"projectmail-internal"}
```
Returns token once. This must run behind verified HTTPS in public environments.
POST /console/auth/logout: require Authorization: Bearer pcs_...
GET /console/me: require same token.
GET /console/projects: require same token; only own account projects.
No public register, MFA, password reset, or token browser storage in this phase.

## Windows test setup — not against the existing E-Shop DB
```powershell
Set-Location "$HOME\Projects\projectmail-api"
git fetch origin
$lab="$HOME\Projects\projectmail-console-auth-lab"
git worktree add --detach $lab origin/feature/console-auth-foundation-20261113
Set-Location $lab
npm.cmd ci
npm.cmd test
npm.cmd run build
```
Do not run `db:migrate` against E-Shop/LeeHub. This PR requires migration
004 on an isolated ProjectMail **test** database. Take a backup first if using
any ProjectMail database with existing queue activity.

Operator provisioning (only after migration, trusted machine, no passwords in
command line, log or Git):
```powershell
$pw=Read-Host "Initial console password (16+ characters)" -AsSecureString
$bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($pw)
try {
  $env:CONSOLE_INITIAL_PASSWORD=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  npm.cmd run console:user:add -- projectmail-internal operator@your-domain.tld owner
} finally {
  Remove-Item Env:CONSOLE_INITIAL_PASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
```
Then set `PROJECTMAIL_ENABLE_CONSOLE_AUTH=true` **only in the private
test ProjectMail server**, not Render/E-Shop. Start on a separate unused port
and confirm invalid credentials fail, valid login returns a token, account-
scoped projects exclude other accounts, logout invalidates token.

## Public deployment blockers
- MFA (TOTP or WebAuthn) required for console users before public pilot.
- Secure HTTPS-only browser session transport (HttpOnly cookie + CSRF) and
  a protected customer dashboard (not in this PR).
- Trusted recovery/password reset, email ownership verification and session
  revocation after credential changes.
- IP/device rate limits, leak/credential-stuffing defenses, audit logging and
  controlled login throttle alerts.
- Secure role management/admin approval, reviewed invitations and identity
  proofing; public signup is not available.
- Automated database integration tests for sessions, lockouts, suspended
  accounts and multi-account isolation.
- Sender domain signing, bounce/complaint management, external deliverability
  and abuse controls remain required before selling email service.

The pre-existing E-Shop OTP flow uses /v1 endpoints and is unchanged.
