# ProjectMail API

Transactional email and one-time codes for multiple applications.

**Live API pilot** · [Health](https://projectmail-api-l0ug.onrender.com/health) · [Database readiness](https://projectmail-api-l0ug.onrender.com/ready)

[Sign in to the hosted console](https://projectmail-api-l0ug.onrender.com/console) · Owner access requires an authenticator.

[Local setup and API guide](docs/PROJECTMAIL_GUIDE.md) · [Deployment](docs/UNIFIED_LAUNCH_RUNBOOK.md) · [Screenshots](screenshots/)

## Console

Chromium captures of the RC2 console using sample API responses.

### 1. Sign in

![Sign in](screenshots/01-sign-in.png)

### 2. Workspace overview

![Workspace overview](screenshots/02-overview.png)

### 3. Templates and OTP

![Templates and OTP](screenshots/03-templates.png)

### 4. Message history

![Message history](screenshots/04-messages.png)

### 5. Analytics

![Analytics](screenshots/05-analytics.png)

### 6. Account settings

![Account settings](screenshots/06-settings.png)

## Project structure

```text
projectmail-api/
  .github/workflows/
  deploy/selfhost/
  docs/
  examples/
  screenshots/
  scripts/
  sql/
  src/
    scripts/
    sdk/
    server.ts
    console-ui.ts
    queue.ts
    providers.ts
  tests/
    integration/
  compose.yaml
  package.json
  render.yaml
  tsconfig.json
```

## System architecture

```mermaid
flowchart TD
    Apps["Application backends"] --> API["Project API"]
    API --> Gate["Sender checks, quotas and idempotency"]
    Gate --> Mail["Templates and email OTP"]
    Mail --> DB[("PostgreSQL · encrypted message queue")]
    UI["Console"] --> Auth["Password, MFA and account roles"]
    Auth --> DB
    DB --> Worker["Queue worker"]
    Worker --> Local["Mailpit · development"]
    Worker --> SMTP["SMTP relay"]
    Worker --> Brevo["Brevo HTTPS"]
    Worker -->|Status and retries| DB
    MTA["Postfix logs"] --> Events["Signed delivery events"]
    Events --> DB
    DB --> Reports["History, usage and audit"]
    Reports --> UI
```
