# ProjectMail RC2 consolidated release

This release consolidates PRs #13–18 and adds a final validation workflow. It is an internal candidate, not a live commercial service.

## What is included

- Owner console correction and browser syntax regression.
- Consistent local PostgreSQL/Mailpit defaults and reproducible installs.
- Conservative provider retries, ambiguous-send handling and fenced queue writes.
- Account/project-scoped history with status filters and masked recipients.
- OTP lifetime, expiry cleanup, replay tests and API hardening.
- Hosted Render/Neon pilot configuration, exact migration checks and a separate self-hosted runbook.
- Loopback SMTP end-to-end integration test and Windows validation procedure.

## Validate locally later (PowerShell 5.1)

From the existing repository, first review uncommitted changes and fetch the tested release. Never reset or overwrite a working .env. Use a clean worktree if needed. Run the following only when ready to test:

    powershell.exe -NoProfile -File scripts/validate-release.ps1

That installs from the lockfile, runs unit tests and builds without connecting to an existing database. For the full isolated integration suite, after Docker Desktop works:

    powershell.exe -NoProfile -File scripts/validate-release.ps1 -Integration

The script starts a unique disposable PostgreSQL 17 container on a dynamically allocated loopback port. It uses new test keys, ignores the existing .env, runs migrations and integration tests, then stops only its own container. It does not start or stop your existing services. Integration HTTP ports must be free. Do not run multiple integration suites simultaneously. The script does not send real internet email.

## Release acceptance gates

- GitHub test-and-build and integration jobs pass before package-release runs.
- Download the ProjectMail-RC2 artifact from the successful run; verify SHA256SUMS.txt and COMMIT.txt against the intended commit. The artifact expires after 14 days.
- Local unit/build/integration validation passes on the user's PC.
- Existing local database is backed up and restored to a separate database before any migration.
- Local Mailpit test and MFA console smoke are completed before reconnecting applications.
- For hosted pilot: explicit approval, verified sender, dedicated TLS database and actual Gmail/Outlook inbox tests.
- For independent SMTP: DNS/PTR/SPF/DKIM/DMARC, allowed port 25, TLS, relay protection, backups and monitored operation.
- Public commercial sending stays disabled. Full inbound DSN/complaint ingestion, commercial abuse controls, billing and independent security review remain outside RC2.

## Local configuration

API: http://127.0.0.1:4004/health and /ready. Mailpit dashboard: http://127.0.0.1:8125. Local SMTP: 1125. PostgreSQL: 5547. Preserve old encryption keys and API credentials. Local application cutover must be tested one project at a time, with rollback available.

See also [Hosted pilot](HOSTED_PILOT_RUNBOOK.md) and [Independent SMTP launch](UNIFIED_LAUNCH_RUNBOOK.md). No GitHub workflow deploys or provisions live infrastructure.
