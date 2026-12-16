# Windows PowerShell 5.1. Run in a separate PowerShell process.
[CmdletBinding()]
param([switch]$Integration)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
function Assert-Native([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed (exit $LASTEXITCODE)" }
}
function New-HexSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes)).Replace("-", "").ToLowerInvariant()
}
function New-Base64Secret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($bytes)
}
# Never load the existing .env. All integration credentials are disposable.
$envFile = [System.IO.Path]::GetTempFileName()
$settings = @{
    DOTENV_CONFIG_PATH = $envFile
    DOTENV_CONFIG_OVERRIDE = "false"
    NODE_ENV = "development"
    DATABASE_URL = ""
    MAIL_DRIVER = "smtp"
    MAIL_FROM_EMAIL = "testmail@example.org"
    MAIL_ENCRYPTION_KEY_BASE64 = (New-Base64Secret)
    OTP_PEPPER = (New-HexSecret)
    CONSOLE_MFA_ENCRYPTION_KEY_BASE64 = (New-Base64Secret)
    PROJECTMAIL_HOSTED_PILOT = "false"
    PROJECTMAIL_ALLOW_EXTERNAL_SENDING = "false"
    PROJECTMAIL_ENABLE_CONSOLE_AUTH = "true"
    PROJECTMAIL_MTA_EVENTS_ENABLED = "false"
    PROJECTMAIL_MIGRATION_APPROVED = "false"
    PROJECTMAIL_POSTFIX_LOG_BRIDGE_ENABLED = "false"
    PROJECTMAIL_DURABLE_LOG_READER_ENABLED = "false"
    CONSOLE_PUBLIC_ORIGIN = "http://127.0.0.1:4018"
    PORT = "4018"
    SMTP_HOST = "127.0.0.1"
    SMTP_PORT = "9"
    SMTP_SECURE = "false"
    MAX_PROJECT_MESSAGES_PER_MINUTE = "30"
    MAX_PROJECT_MESSAGES_PER_DAY = "100"
}
$previous = @{}
$container = $null
try {
    foreach ($key in $settings.Keys) {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key,"Process")
        [Environment]::SetEnvironmentVariable($key,$settings[$key],"Process")
    }
    npm.cmd ci
    Assert-Native "Dependency install"
    npm.cmd test
    Assert-Native "Unit tests"
    npm.cmd run build
    Assert-Native "TypeScript build"
    if ($Integration) {
        docker info --format '{{.ServerVersion}}' | Out-Null
        Assert-Native "Docker availability"
        # Refuse if an integration HTTP listener port is already occupied.
        $ports = @()
        Get-ChildItem (Join-Path $PWD "tests/integration") -Filter "*.test.ts" | ForEach-Object {
            $source = Get-Content $_.FullName -Raw
            [regex]::Matches($source,'http://127\.0\.0\.1:(\d+)') | ForEach-Object { $ports += [int]$_.Groups[1].Value }
        }
        foreach ($port in ($ports | Sort-Object -Unique)) {
            $listener = New-Object System.Net.Sockets.TcpListener ([System.Net.IPAddress]::Loopback),$port
            try { $listener.Start() } catch { throw "Integration port $port is occupied; stop the conflicting service first" } finally { $listener.Stop() }
        }
        $password = New-HexSecret
        $name = "projectmail-validation-" + [Guid]::NewGuid().ToString("N")
        $container = docker run --rm -d --name $name -p "127.0.0.1::5432" -e POSTGRES_USER=testmail -e "POSTGRES_PASSWORD=$password" -e POSTGRES_DB=projectmail postgres:17-alpine
        Assert-Native "Disposable PostgreSQL startup"
        if (!$container) { throw "Docker did not return a container ID" }
        $binding = docker port $container 5432/tcp
        Assert-Native "Read disposable port"
        if ($binding -notmatch '^127\.0\.0\.1:(\d+)$') { throw "Unexpected disposable database port binding" }
        $dbPort = $Matches[1]
        $env:DATABASE_URL = "postgresql://testmail:" + $password + "@127.0.0.1:" + $dbPort + "/projectmail"
        $ready = $false
        for ($i = 0; $i -lt 60; $i++) {
            docker exec $container pg_isready -U testmail -d projectmail | Out-Null
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
            Start-Sleep -Seconds 1
        }
        if (!$ready) { throw "Disposable database failed readiness" }
        npm.cmd run db:migrate
        Assert-Native "Disposable schema migration"
        npm.cmd run test:integration
        Assert-Native "Disposable integration tests"
    }
    Write-Host "PASS: requested release validation completed." -ForegroundColor Green
} finally {
    if ($container) {
        docker stop $container | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Warning "Could not stop disposable validation container $container" }
    }
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key,$previous[$key],"Process")
    }
    Remove-Item -LiteralPath $envFile -Force
}
