# ProjectMail public service launch gates

This is not ready to expose as an unrestricted public transactional email SaaS.
The 002 migration creates a foundation, not a security enforcement system.

## Before offering to external customers
- [ ] Implement human account auth, MFA, RBAC and ownership checks
- [ ] Verify sender domains and enforce exact authorized From domain per project
- [ ] Implement per-domain aligned DKIM signing and bounce/Return-Path setup
- [ ] Validate SPF, DKIM, DMARC, MX/PTR, hostname and TLS
- [ ] Ensure no open relay (unauthenticated SMTP clients rejected)
- [ ] Separate customer secrets, project scoped keys and rate limits
- [ ] Authenticate/sanitize dashboard and webhook events
- [ ] Enforce account suspension and per-recipient suppressions IN the send path
- [ ] Parse Postfix DSNs and process complaints and hard bounces
- [ ] Preserve E-Shop OTP verification state and no secret in frontend
- [ ] Establish regional legal/privacy/abuse policy and verified account onboarding
- [ ] Confirm server provider allows outbound port 25 and PTR changes
- [ ] Validate independent inbox delivery to Gmail/Outlook and DSN handling
- [ ] Configure offsite backups, retention and disaster recovery test
- [ ] Monitor IP blocklists, queue depth, TLS renewal, abuse and complaints

## Safe staged local tests (Windows, no domain/VPS)
1. Keep original ProjectMail + Mailpit running; never reuse E-Shop DB for this schema.
2. In a separate worktree checkout this branch, run `npm ci && npm test && npm run build`.
3. On a dedicated ProjectMail test Postgres copy, run `npm run db:migrate`; verify
   existing projects have account_id of projectmail-internal.
4. Create DNS record for a domain you control:
   `npm run domain:add -- projectmail-internal yourdomain.tld`
   This prints an ownership TXT token once (not an API credential).
5. Publish the DNS TXT, run `npm run domain:verify -- projectmail-internal yourdomain.tld`.
6. Do NOT enable external customer credentials: enforcement/UI unfinished.
7. Separately validate docker-mailserver sandbox with authenticated TLS and rejected
   unauthenticated relay, then real deliverability on an approved VPS.
