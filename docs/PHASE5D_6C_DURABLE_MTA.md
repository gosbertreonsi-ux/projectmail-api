# ProjectMail Phase 5D + 6C — Durable MTA journal and operator monitoring

**Draft; NOT merged, deployed or approved for public customer delivery.**

## Scope
1. Migration 009 adds a PostgreSQL evidence journal, immutable source sequence
   deduplication, evidence identity hashes and persisted Postfix queue-ID links.
   No raw logs, email addresses, OTPs or message bodies are saved.
2. Private signed POST /internal/mta/logs reuses agent HMAC authentication,
   five-minute timestamp validity, nonce replay protection and full raw-body
   signing. HTTP 202 with durable=true is returned only after the entire
   sanitized batch has committed to the database.
3. A worker atomically correlates cleanup queue IDs with ProjectMail RFC
   Message-IDs and verifies prior SMTP submission. It creates remote-accepted,
   delayed or 5.x.x hard-bounce events and account-scoped suppressions through
   existing trusted event code. Unmatched results retry with backoff; after
   twelve attempts they become operator review cases, not guessed deliveries.
4. A staging-only Linux append-only local log-file reader tracks its source
   identity, file inode and byte offset in a crash-recoverable cursor. It uses
   fsync and atomic rename, and advances only after a durable journal ACK.
   Repeated source records are idempotent and conflicting ones are rejected.
5. Operator-only health CLI and internal owner/admin console monitor provide
   backlog, manual-review cases, ambiguous submissions and aggregated results.
6. The public Caddy proxy continues to block /internal/*; no new public
   ingress ports are opened. External sending and customer signup remain OFF.

## Staging environment on a trusted MTA host
~~~dotenv
PROJECTMAIL_DURABLE_LOG_READER_ENABLED=true
PROJECTMAIL_MTA_AGENT_ID=postfix-internal
PROJECTMAIL_MTA_SHARED_SECRET=INDEPENDENT_PRIVATE_64_HEX_SECRET
PROJECTMAIL_MTA_LOG_FILE=/var/log/projectmail/outbound-postfix.log
PROJECTMAIL_MTA_CHECKPOINT_FILE=/var/lib/projectmail/mta-log-cursor.json
PROJECTMAIL_MTA_INGEST_URL=http://api:4004/internal/mta/logs
~~~
On the PRIVATE ProjectMail server, the same agent name/secret and
PROJECTMAIL_MTA_EVENTS_ENABLED=true are required. On a trusted operator
shell, set PROJECTMAIL_OPERATOR_HEALTH_ENABLED=true, then run
npm run mta:health to print JSON and return a nonzero exit code when
the review queue, prolonged backlog or ambiguous message statuses require
attention.

The source log MUST be append-only and accessible only to trusted local
processes. Rotated/truncated files are rejected: do not delete or
rotate the file without a supervised replay/cursor recovery process.
A production system must integrate a spool-aware journal or durable
syslog forwarding with robust rotation/restart recovery. The lab reader
cannot guarantee producer-side delivery for missing/deleted source lines.

## Windows PowerShell code checks (safe, no live DB write)
~~~powershell
Set-Location "$HOME\Projects\projectmail-api"
git fetch origin
$lab="$HOME\Projects\projectmail-durable-lab"
if(Test-Path $lab){throw "Lab folder exists; avoid overwriting"}
git worktree add --detach $lab origin/feature/durable-mta-journal-monitoring-20261113
Set-Location $lab
npm.cmd ci
if($LASTEXITCODE -ne 0){throw "Install failed"}
npm.cmd test
if($LASTEXITCODE -ne 0){throw "Tests failed"}
npm.cmd run build
if($LASTEXITCODE -ne 0){throw "Build failed"}
~~~

GitHub integration CI runs against a disposable PostgreSQL service.
Never run migration 009 against E-Shop, LeeHub, or active ProjectMail
production data before a backup, test migration, and explicit review.

## Critical release limitations
- Postfix status=sent indicates NEXT-HOP SMTP acceptance, not inbox arrival.
- Inbound RFC 3464 DSNs, late NDRs, complaint/ARF feedback and VERP
  sender-specific Return-Path correlation are NOT yet implemented.
- DSN messages can be forged; untrusted inbound reports must not trigger
  customer suppressions. The journal only ingests trusted outgoing MTA logs.
- No exactly-once delivery guarantee; only evidence processing is idempotent.
- The staging reader cannot handle automatic file rotation or power failure
  between the upstream log producer and file persistence. Recovery procedures
  and durable producer-side spooling are required for public service.
- VPS, domain, PTR, SPF/DKIM/DMARC, outbound TCP/25 permission, DNS, TLS,
  backups, abuse handling and external deliverability are still outstanding.

RFC 3464: https://www.rfc-editor.org/rfc/rfc3464.html
