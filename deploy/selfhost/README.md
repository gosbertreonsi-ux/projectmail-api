# ProjectMail self-hosted SMTP — VPS release guide

**Status: staging template only, not production-qualified or deployed.** Replaces Brevo with our own outbound SMTP server, but still needs hosting, a domain and deliverability operations. Existing Mailpit/local 'smtp' driver is unchanged. The original E-Shop backend and Neon database are untouched.

## Architecture

E-Shop/LeeHub/AskDocs backend -> HTTPS ProjectMail (Caddy) -> Node API / encrypted PostgreSQL queue -> SMTP AUTH + STARTTLS on private Docker port 587 -> Docker Mailserver (Postfix + OpenDKIM + local mailbox) -> recipient MX over outbound port 25.

Postfix accepts delivery-status notifications on inbound port 25. ProjectMail's ACCEPTED means local Postfix submission, NOT final recipient delivery. Do not switch E-Shop to this until external delivery, bounce, and open-relay tests pass.

## Prerequisites

1. Own a domain with editable DNS, such as example.com (all names below are placeholders).
2. VPS with static public IPv4, *confirmed* outbound TCP/25 allowed and inbound TCP/25 permitted, configurable PTR / reverse DNS. Do NOT use Render/DigitalOcean free infrastructure for direct SMTP delivery.
3. Prefer >=4 GB RAM, 2 CPU, 40 GB disk Linux VPS, Docker Engine + Compose, automatic security updates, restricted SSH/firewall and backups.
4. Real ACME certificate with full chain and key for mail.example.com. Using DNS-01 ACME is recommended for renewal without disabling Caddy. Install PEM at deploy/selfhost/certs/fullchain.pem and privkey.pem, with the private key protected. Certificate hostname must match SMTP_TLS_SERVERNAME.

## DNS — replace domain/IP placeholders; do not overwrite existing SPF or MX

| Type | Host | Value |
|---|---|---|
| A | mail.example.com | VPS_PUBLIC_IPV4 |
| A | api-mail.example.com | VPS_PUBLIC_IPV4 |
| PTR (provider reverse DNS) | VPS_PUBLIC_IPV4 | mail.example.com |
| MX | example.com | 10 mail.example.com. |
| TXT SPF | example.com | v=spf1 ip4:VPS_PUBLIC_IPV4 -all |
| TXT DKIM | mail._domainkey.example.com | exact 2048-bit public selector from generated DMS DKIM key |
| TXT DMARC | _dmarc.example.com | v=DMARC1; p=none; rua=mailto:dmarc@example.com |

Make sure mail.example.com resolves to the same IP returned by reverse DNS. Publish no AAAA records until IPv6 outbound, firewall and PTR are configured. If example.com already has legitimate email service, use a dedicated sending subdomain and keep SPF/DKIM/DMARC aligned; never blindly replace existing DNS records. Change DMARC from p=none only after monitoring passes.

## Linux VPS staging commands

```bash
git clone git@github.com:gosbertreonsi-ux/projectmail-api.git
cd projectmail-api
cp deploy/selfhost/stack.env.example deploy/selfhost/stack.env
chmod 600 deploy/selfhost/stack.env
openssl rand -hex 32       # independently generate PG_PASSWORD
openssl rand -hex 32       # independently generate SMTP_PASSWORD
openssl rand -base64 32    # MAIL_ENCRYPTION_KEY_BASE64
openssl rand -hex 32       # OTP_PEPPER, DISTINCT from encryption key
# Edit stack.env in a secure editor and fill actual domain/sender/secret values.
# Obtain the real mail server certificate BEFORE starting Docker Mailserver.
mkdir -p deploy/selfhost/certs
# Put fullchain.pem and privkey.pem here; both ignored by Git.
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml up -d db mailserver
# Replace the placeholder address with MAIL_FROM_EMAIL in stack.env:
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml exec mailserver setup email add no-reply@example.com
# Enter the exact SMTP_PASSWORD from stack.env interactively (do NOT enter it into shell command history).
# Create postmaster and DMARC reporting mailboxes/aliases, plus inspect them for DSNs.
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml exec mailserver setup config dkim
# Publish generated DKIM TXT from deploy/selfhost/data/mail-config/opendkim/keys/example.com/mail.txt
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml up -d --force-recreate mailserver
# Apply ONLY the separate ProjectMail schema, never any E-Shop SQL:
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml exec -T db psql -U projectmail -d projectmail < sql/001_schema.sql
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml up -d --build api caddy
```

The Compose template publishes ONLY port 25 for inbound mail and ports 80/443 for HTTPS. No public port 587, 993, 4004 or 5432. Configure your firewall AND Docker port bindings; Docker can bypass naive UFW rules. Password account creation and DKIM signing require user validation, not automated assumptions.

**Key provisioning:** The selfhost DB starts with NO project API keys. Run the existing `npm run project:add -- eshop "E-Shop"` tool from a trusted maintenance environment with the selfhost database (or build a one-shot maintenance container). Store the output safely; keys from the separate Neon/local database do not transfer automatically. The new API key goes ONLY in E-Shop backend env, never React/Vite/browser code.

**Test from the VPS:**
```bash
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml ps
docker compose --env-file deploy/selfhost/stack.env -f deploy/selfhost/compose.yaml exec mailserver postqueue -p
dig +short mail.example.com A
dig +short -x VPS_PUBLIC_IPV4
dig +short TXT example.com
dig +short TXT mail._domainkey.example.com
dig +short TXT _dmarc.example.com
curl -fsS https://api-mail.example.com/ready
```

Also inspect the STARTTLS certificate (with host name verification) from the private Docker network, confirm SMTP AUTH is required, test an unauthenticated relay attempt is rejected, then send disposable test OTPs to Gmail and Outlook. Verify `spf=pass`, `dkim=pass`, `dmarc=pass` in received headers, watch Postfix queue / DSNs, and warm IP volume gradually. Configure independent backups and restore tests.

**E-Shop cutover only when complete:**
```dotenv
EMAIL_PROVIDER=projectmail
MAIL_API_URL=https://api-mail.example.com
MAIL_API_KEY=<new private E-Shop ProjectMail key>
```
Do not change E-Shop OTP_PEPPER or database URL.

## Release blockers before production at scale

- [ ] Approved VPS and allowed outbound port 25; healthy DNS/PTR and a good reputation/IP not blacklisted
- [ ] SMTP AUTH + verified STARTTLS, 2048-bit DKIM, SPF/DMARC alignment and independent no-open-relay tests
- [ ] Renewal automation for both Caddy API TLS and SMTP server certificate
- [ ] Durable offsite PostgreSQL/mail-spool backups with restoration drill
- [ ] Postmaster and bounce inbox collection/handling: this kit does NOT yet automate bounce/complaint suppression or infer recipient delivery
- [ ] Alerting for disk, SMTP 4xx/5xx, retries, deferred queue, abuse, rate limits and unexpected volume
- [ ] E-Shop rollback and fail-closed tests, independent external Gmail and Outlook inbox delivery

## Estimated monthly costs (Nov 2026, verify before ordering)

An OVHcloud 2026 VPS-1 was listed by OVHcloud at EUR 6.49/mo for monthly billing before VAT; region/promotion may differ. Typical .com domain renewal can be approximately USD 12–20/year, backups about USD 1–5/mo. Plan roughly USD 10–25/mo overall for the small-volume MVP, plus your own maintenance time. Self-hosting email is NOT free at reliable public Internet scale.

## References
- OVHcloud port-25 policy: https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/vps-faq
- Google requirements: https://support.google.com/mail/answer/81126
- Postfix relay restrictions: https://www.postfix.org/SMTPD_ACCESS_README.html
- DMS docs matching pinned release: https://docker-mailserver.github.io/docker-mailserver/v15.1/config/environment/
- DMS DKIM: https://docker-mailserver.github.io/docker-mailserver/v15.1/config/best-practices/dkim_dmarc_spf/
