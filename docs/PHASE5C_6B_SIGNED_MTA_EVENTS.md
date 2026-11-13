# ProjectMail Phase 5C + 6B — Signed Postfix events and customer usage

**Status: development draft. Not deployed. Do not claim complete DSN or FBL delivery tracking.**

## Delivered in this PR
1. SMTP submissions through selfhosted_smtp and local Mailpit now include a stable
   RFC 5322 Message-ID with ProjectMail UUID: <pm.uuid@verified-sender-domain>.
   The queue supplies its own UUID, never one from the API caller.
2. A **disabled-by-default** POST /internal/mta/events endpoint authenticates
   the raw JSON bytes with a separate HMAC-SHA256 shared secret, exact agent ID,
   UTC seconds timestamp (five-minute tolerance), and random 256-bit nonce.
   Nonces are reserved transactionally in PostgreSQL; replays are rejected.
3. Status events require an exact match of original ProjectMail UUID, SMTP
   Message-ID stored in mail_messages.provider_id and status ACCEPTED. The
   endpoint refuses reattribution, unsubmitted messages and conflicting
   event IDs. Event insertions and hard-bounce/complaint suppressions commit
   atomically. Per-account recipient hashes are reused without reading raw
   recipient addresses or plaintext mail content.
4. A restricted opt-in Postfix syslog parser correlates outbound cleanup
   "message-id" with smtp delivery events using the SAME queue ID.
   Remote SMTP status=sent is mapped to delivered (*remote MTA acceptance,
   NEVER a guarantee of inbox placement*). Permanent 5xx bounced is mapped to
   hard_bounce, deferred to deferred. Local delivery is ignored.
5. Lab bridge on stdin reads **trusted LOCAL** mail log lines and POSTs
   signed normalized events to private ProjectMail /internal/mta/events.
   It stops if the intake rejects a report: no silent "success".
6. Account-level recipient rate cap across projects (default 10/hour), plus
   MFA-protected GET /console/usage?days=7 or 30 and a dashboard summary.
7. Caddy denies public /internal/* requests. Keep the agent on the same
   private Docker network as ProjectMail; do not open another public port.
8. Disposable PostgreSQL tests verify replay protection, invalid signatures,
   SMTP attribution and event de-duplication, tenant suppression, abuse caps
   and account-scoped usage.

## HMAC protocol
Request:
POST /internal/mta/events
Content-Type: application/json
X-PM-MTA-Agent: postfix-internal
X-PM-MTA-Timestamp: unix seconds string
X-PM-MTA-Nonce: 64 lowercase hex characters (fresh 32-byte nonce)
X-PM-MTA-Signature: lowercase hex HMAC-SHA256

The signed data is the UTF-8 prefix:

  projectmail-mta-v1 + newline + timestamp + newline + nonce + newline

followed by the exact raw JSON body bytes (no JSON reserialization).
The secret is independent from OTP_PEPPER, encryption keys and any customer key.
All events in a batch (max 50) are applied atomically and have independent
idempotency event IDs.

Body example (illustrative, NOT a real remote delivery):
~~~json
{
 "events":[{
   "eventId":"postfix-remote-unique-20261113-001",
   "messageId":"ecf3adca-96b6-4231-b029-277d3d4bdb19",
   "smtpMessageId":"<pm.ecf3adca-96b6-4231-b029-277d3d4bdb19@example.org>",
   "kind":"deferred",
   "diagnosticCode":"4.4.1"
 }]
}
~~~

## Operator lab setup: no real public SMTP yet
- Review and run migrations 001–008 ONLY on a disposable ProjectMail Postgres
  database, never E-Shop/LeeHub or running ProjectMail. No migrations are run
  in this PR automatically against a live DB.
- In that lab set:
  PROJECTMAIL_MTA_EVENTS_ENABLED=true
  PROJECTMAIL_MTA_AGENT_ID=postfix-internal
  PROJECTMAIL_MTA_SHARED_SECRET=separate 64-character random hex
  PROJECTMAIL_POSTFIX_LOG_BRIDGE_ENABLED=true
  PROJECTMAIL_MTA_INGEST_URL=http://127.0.0.1:4004/internal/mta/events
- Keep the lab service on loopback. In Docker use
  http://api:4004/internal/mta/events, reachable only on its private bridge.
- To exercise the parser from an operator-trusted LOCAL Postfix stream:
  tail -F /var/log/mail.log | npm run mta:log-bridge
  The log reader MUST be on the trusted MTA host. Read-only system logs must
  NOT be writable by customer accounts. Check actual log filename/format.
- Do not enable any of these flags on live Render or publicly exposed services.

## Known limitations — critical before production
- **This bridge is NOT yet a durable event processor**. Its in-memory queue-ID
  mapping is lost on restart and a failed POST may interrupt ingestion.
  A durable replayable syslog journal/outbox and crash recovery are required.
- It parses trusted outbound Postfix smtp/cleanup logs, NOT inbound RFC 3464
  delivery-status notifications (DSNs), complaint FBL (ARF), remote forwarding
  final disposition or delayed NDRs after a remote 250.
- The parser currently logs only remote smtp status lines and does not
  verify each recipient in a multi-recipient queue. ProjectMail currently
  sends to only one recipient, but future bulk sending MUST revisit this.
- No automatic complaint classification; complaint events need authenticated
  recipient feedback-provider evidence, not text supplied by a customer.
- SMTP response status=sent means the next-hop MTA accepted it; does NOT prove
  final user inbox arrival. Do not sell promised guaranteed delivery.
- One shared secret/agent is a starting point. Before production add key-ID
  rotation, per-agent enrollment, network ACLs/mTLS, sender reputation alerts,
  exact DSN status parsing, durable outbox, periodic replay cleanup and abuse
  monitoring. Never feed untrusted email contents into the MTA log parser.
- Existing ProjectMail encryption, console MFA, and opt-in flags remain
  separate. Public signup and PROJECTMAIL_ALLOW_EXTERNAL_SENDING stay disabled.
- A real VPS with approved TCP/25, static IP, PTR, TLS, SPF/DKIM/DMARC,
  recipient bounce boxes, cert renewal, logging and deliverability tests is
  still necessary for self-hosted outbound mail.

## Safe Windows code checks
~~~powershell
Set-Location "$HOME\Projects\projectmail-api"
git fetch origin
$lab="$HOME\Projects\projectmail-mta-lab"
if(Test-Path $lab){throw "Existing lab folder; avoid overwrite"}
git worktree add --detach $lab origin/feature/signed-mta-events-usage-20261113
Set-Location $lab
npm.cmd ci
if($LASTEXITCODE -ne 0){throw "npm ci failed"}
npm.cmd test
if($LASTEXITCODE -ne 0){throw "Unit tests failed"}
npm.cmd run build
if($LASTEXITCODE -ne 0){throw "Build failed"}
~~~

GitHub CI runs integration tests against its own disposable PostgreSQL service.
Use only test credentials and never paste production SMTP or HMAC secrets in chat.
