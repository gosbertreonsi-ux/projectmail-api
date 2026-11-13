# Windows PowerShell 5.1; start after Docker Desktop is running.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path ".env")) { Copy-Item .env.example .env; Write-Host "Edit .env with TWO independent random secrets before continuing."; exit 1 }
docker compose up -d
if ($LASTEXITCODE -ne 0) { throw "Docker compose failed" }
npm.cmd install
if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
npm.cmd run test
if ($LASTEXITCODE -ne 0) { throw "Tests failed" }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }
npm.cmd run db:migrate
if ($LASTEXITCODE -ne 0) { throw "Migration failed" }
Write-Host "Starting ProjectMail API at http://localhost:4004" -ForegroundColor Green
npm.cmd run dev
