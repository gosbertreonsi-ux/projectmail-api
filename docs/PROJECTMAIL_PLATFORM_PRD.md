# ProjectMail Platform: Multi-Tenant Transactional Email Service
Version: 0.2 design draft. Status: NOT an operational public email service.
Owner: ProjectMail. Source: this repository.

## Product goal
Provide an independently operated outbound transactional email platform for the owner's
applications (E-Shop, LeeHub, AskDocs, Trading Pulse) and, after independent security and
deliverability acceptance, approved third-party developers and businesses.

**Independent mail transport** means SMTP delivery through a self-operated Postfix/DKIM
instance and direct recipient MX connections, not Brevo/Gmail/SES. Hosting, domain
registration, internet connectivity, public IP, certificates and physical infrastructure
still have costs and may involve suppliers. Do not claim free or guaranteed inbox placement.

## Service boundary
- Customer apps connect over authenticated HTTPS to ProjectMail API. Browser clients never
  receive project API credentials.
- ProjectMail owns templates, queuing, transport adapter, signing configuration, routing,
  rate limits, delivery-status aggregation, and developer-facing API.
- Existing E-Shop owns its OTP generation, validation and account state; ProjectMail only
  transports E-Shop's OTP via /v1/messages. Do not use /v1/otp/issue for E-Shop.
- Docker Mailserver (Postfix/OpenDKIM etc.) handles SMTP submission, remote MX delivery,
  TLS and DSNs. Do not reimplement an SMTP engine in JavaScript.
- Customer domain setup must prove control of domain by TXT record before a sender can
  become active. Unique domain cannot belong to multiple customers simultaneously.
- Marketing, full hosted inboxes, IMAP, newsletters, drag-and-drop builders and public
  unmoderated signups are deliberately OUT of v1.

## Accounts and authentication
One account can own many projects. Each project has independently scoped, rotatable API
keys. A future account portal uses secure authentication, MFA, RBAC with owner/admin/
developer/billing/viewer, verified invitations, password resets and audit logs.
No public customer signup or project key issuance until authentication, account approval
and abuse controls are implemented. Existing project keys retain current functionality;
they are backfilled into the internal account by the additive 002 migration.

## Multi-tenant data model
- mail_accounts: internal, pending_review, approved, suspended
- mail_account_members: planned membership metadata (NOT a login/auth subsystem yet)
- mail_projects.account_id: associates existing project with an account
- mail_sender_domains: verified domain ownership metadata; doesn't yet enforce From
- mail_suppressions: hashed blocked recipients (not yet checked by sending path)
- mail_delivery_events: future sanitized SMTP/DSN feedback
- mail_audit_events: future account administration audit
Existing mail_messages encrypted payload, mail_otp_challenges and per-project auth remain.

**Important:** Phase 1 migration/verification are control-plane foundation only. The
runtime currently uses one global MAIL_FROM_EMAIL. DO NOT create external customer
accounts or make senders self-service until account/domain authorization, per-customer
DKIM and bounce routing, suppression enforcement, suspension and quota checks are
implemented and tested end-to-end.

## Product features by milestone
M0 (already implemented): private per-project API keys, OTP templates, encrypted queue,
idempotency, retry rules, Mailpit tests, existing E-Shop bridge.
M1 (this PR): additive account ownership model, DNS TXT ownership verification utility,
operator-only domain registration/verification, schema tests; safe draft-only release.
M2 (next): securely authenticated portal, key scopes/rotation, domain/sender enforcement
in /v1/messages and /v1/otp/issue, account suspension, per-account & per-project quotas,
suppression enforcement, cross-tenant isolation tests.
M3: outbound own MTA with controlled sender domain DKIM, bounce subdomain Return-Path,
SPF, DMARC, PTR, TLS, IPv4 reputation and SMTP rate limits; private test to real inboxes.
M4: DSN/bounce parsing and event lifecycle, complaint processing, suppression,
reconciliation of UNKNOWN, logs, alerts, backups/restore tests, Webhooks with signatures.
M5: private beta for approved external businesses, terms of service, abuse desk,
privacy/data retention, manual billing, support, service-level targets.
M6: scaled infrastructure (worker separation, domain/IP pools, failover, paid plans,
invoice and tax integrations); marketing only after one-click unsubscribe and opt-in.

## Customer experience (not implemented yet)
1. Apply for an approved account; complete email verification and abuse review.
2. Create project, get a project-specific secret with scoped access.
3. Add domain -> publish DNS TXT -> verify ownership.
4. Generate DKIM key/selector and choose bounce subdomain; publish SPF/DMARC and MX
   for bounce subdomain; ensure DNS checks and domain is permitted to send.
5. Submit transactional message to ProjectMail API.
6. Read queue/submission/delivery events. Queue accepted != recipient delivered != inbox placement.
7. Monitor usage, bounce, complaint, suppression and invoice.

## DNS and transport prerequisites
Own publicly delegable sending domain and a stable IPv4 with forward-confirmed reverse
DNS. VPS must permit outbound port 25 to other MTAs and inbound SMTP for DSNs if used.
Validate actual regional provider policy before purchase; no assumption that a free VPS
allows direct MX. Use a DNS TXT for ownership and separate DKIM per customer; mail_from /
Return-Path must align appropriately, or rely on aligned DKIM for DMARC. Do not require
customers to replace the main MX record if they already receive mail elsewhere; prefer
a delegated bounce subdomain. Delay IPv6 until outbound rDNS/TLS/reputation are ready.

## Operational abuse protection & compliance
- No anonymous send, arbitrary spoofed From, open relay, unsafe unverified domains,
  unlimited free credits or unrestricted trial SMTP credentials.
- Manual business approval initially, strict sending budgets and recipient throttles,
  automated anomaly alarms, emergency suspend and key revoke, domain reputation controls.
- Reject hard-bounced, unsubscribed or complaining recipients; separate transactional
  vs marketing classes and require consent/unsubscribe for marketing.
- Minimize retention of recipients/message bodies, avoid plaintext OTP and secrets in logs,
  encrypt queue payloads, rotate credentials with controlled plans and back up securely.
- Document abuse@ and postmaster@ handling, abuse and privacy policies, provider acceptable
  use, applicable privacy laws/taxes and customer data processing terms.
- Prevent tenants from accessing or querying other tenants' projects/messages/events.
- Preserve safe retry semantics: network uncertainty -> UNKNOWN, do not silently double-send.

## Delivery status definitions
QUEUED: internal database accepted request.
SUBMITTED: local authenticated SMTP server accepted message.
DEFERRED: MTA has not completed remote handoff.
DELIVERED: remote receiving MTA accepted message (not necessarily user inbox).
BOUNCED: rejected by remote/DSN.
COMPLAINT: confirmed feedback event.
UNKNOWN: cannot safely establish an outcome.
Current database uses QUEUED, PROCESSING, RETRY, ACCEPTED, FAILED, UNKNOWN;
an event pipeline must normalize before exposing more granular public statuses.

## MVP release gates
- Zero critical auth, impersonation, cross-tenant and open-relay vulnerabilities.
- E-Shop buyer/seller OTP flows unchanged; regression suite passes.
- Public signup blocked until verified identity, domain, quotas and sender enforcement.
- Operational DNS/PTR/SPF/DKIM/DMARC and recipient header checks pass to Gmail+Outlook.
- Bounce and complaint ingestion, suppression, key compromise drill and support workflow ready.
- Backups restored successfully; throttled cold IP warming; 4xx/5xx and queue alerts enabled.
- Pilot with own apps first, then 3-5 manually approved customers.

## Economics
Software components are open source; operation is not cost-free. Budget:
VPS with outbound TCP/25 plus static public IP; domain renewal; backups;
monitoring/storage; security maintenance; support/abuse handling.
Small proof-of-concept may be approximately $10–30/month excluding engineering time,
and a customer-grade service will cost more as IPs, storage, reputation and support grow.
Validate provider region, SMTP port policies and current quotes BEFORE purchase.

## Sources for current sender rules
Google: https://support.google.com/mail/answer/81126
Yahoo: https://senders.yahooinc.com/best-practices/
Microsoft: https://support.microsoft.com/en-us/outlook/fix-ndr-error-550-5-7-515-in-outlook-com
Docker Mailserver: https://docker-mailserver.github.io/docker-mailserver/latest/
