# ProjectMail Phase 5B + 6 — Trusted SMTP Feedback and Account Controls

**Draft; NOT deployed.** The feedback importer is operator-controlled, **not automatic remote DSN processing** and not proof of inbox placement.

## Implemented
- Trust boundary: ProjectMail operator inspects authentic Postfix/MTA bounce evidence, correlates the original ProjectMail message UUID and creates a sanitized JSON evidence file. The CLI accepts no untrusted public HTTP traffic.
- Idempotent feedback events: hard_bounce, soft_bounce, complaint. Reused event IDs across different messages/statuses are rejected.
- Hard bounce/complaint blocks the *original* keyed recipient hash within the owning account. Soft bounce adds an event but does not suppress.
- Only already submitted or ambiguous (ACCEPTED/UNKNOWN) messages may receive trusted external feedback. Queued-but-never-sent messages are rejected.
- Atomic feedback import and suppression. Imported events are tagged trusted_mta_manual; existing queue events remain separately sourced.
- Account-wide hourly and daily limits under account row locks, across multiple projects. Internal accounts backfilled with 1000/hour and 10000/day; other accounts default to 20/hour and 100/day.
- Operators can pause, resume and change account limits with auditable CLI commands. Paused accounts cannot enqueue or be claimed by queue worker.
- Existing per-project quotas, verified sender-domain restrictions and tenant isolation continue to apply.

## Trusted MTA file format
Use only after independently validating the actual MTA evidence, never from arbitrary internet input. The UUID must match the original ProjectMail mail_messages row, not an SMTP queue number. Example values are fictitious.

~~~json
{"events":[{"eventId":"postfix-dsn-unique-event-20261113-001","messageId":"e875a772-25dc-4578-8e0a-e4177ea1e2c3","kind":"hard_bounce","diagnosticCode":"5.1.1"}]}
~~~

Import privately with a dedicated ProjectMail DB operator account (not E-Shop):

~~~powershell
$env:PROJECTMAIL_FEEDBACK_IMPORT_ENABLED="true"
npm.cmd run feedback:import -- "C:\private\verified-mta-feedback.json"
Remove-Item Env:PROJECTMAIL_FEEDBACK_IMPORT_ENABLED
~~~

Production CLI additionally requires a distinct production approval flag.
A malicious public webhook is *not* an authenticated source. Do not set
these flags on a public API container.

## Account operations — private operator shell only

~~~powershell
$env:PROJECTMAIL_OPERATOR_CHANGE_ENABLED="true"
npm.cmd run account:policy -- example-customer pause
npm.cmd run account:policy -- example-customer limits 10 50
npm.cmd run account:policy -- example-customer resume
Remove-Item Env:PROJECTMAIL_OPERATOR_CHANGE_ENABLED
~~~

Internal account policy changes require separate explicit operator approval. No customer-facing control has been enabled.

## Windows source validation

~~~powershell
Set-Location "$HOME\Projects\projectmail-api"
git fetch origin
$lab="$HOME\Projects\projectmail-feedback-lab"
if (Test-Path $lab) { throw "Lab directory already exists" }
git worktree add --detach $lab origin/feature/trusted-mta-feedback-quotas-20261113
Set-Location $lab
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw "Install failed" }
npm.cmd test
if ($LASTEXITCODE -ne 0) { throw "Unit tests failed" }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }
~~~

Database integration uses a disposable Postgres container on GitHub Actions.
Do not migrate an E-Shop or live ProjectMail database. Review and back up
the separate ProjectMail database before any staged 007 migration.

## Public launch blockers
1. SMTP-compatible Linux VPS, static public IP, permitted outbound 25, PTR, SPF, DKIM, DMARC and genuine external delivery checks.
2. Authenticated automatic DSN/FBL ingest and reliable message-ID/VERP correlation. The current importer is a **manually verified staging path only**, not production-grade automated feedback.
3. Bounce and complaint sender-provider coverage, IP reputation, controlled warming, abuse monitoring and continuous alerts.
4. Account identity verification and invitations, billing, support, customer operations, secure recovery and independent security review.
5. No inbox delivery claim until independently verified; local SMTP acceptance means only **submitted**.

Keep external sending and public signup disabled by default.
