# ProjectMail — one unified self-hosted release workflow

The previous standalone SMTP setup steps are superseded by:

**[Unified Launch Runbook](../../docs/UNIFIED_LAUNCH_RUNBOOK.md)**

Use the root release branch's Docker Compose stack and the guarded Linux
launch controller:

~~~bash
bash deploy/selfhost/launch.sh preflight
bash deploy/selfhost/launch.sh migrate
bash deploy/selfhost/launch.sh start
bash deploy/selfhost/launch.sh status
~~~

The preflight intentionally blocks on fake DNS, non-routable test IPs,
missing DKIM/SPF/DMARC records, TLS certificates and SMTP configuration.
Migration must be approved in an interactive operator shell. Do not run
against E-Shop/LeeHub databases.

**Status**: Internal ProjectMail launch candidate only. This repository
does not include a real owned domain, VPS, DNS or active SMTP server. Do
not enable self-service external customer sending or claim inbox delivery
without all external delivery checks and commercial security/operational gates.
