param(
  [int]$ExpectedApiPid = 0,
  [int]$ExpectedFrontendPid = 0
)

$ErrorActionPreference = "Stop"
$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$envPath = Join-Path $projectRoot ".env.local"
$runtimeLogRoot = Join-Path (Split-Path -Parent $projectRoot) "aigc-app-runtime-logs"

if (-not (Test-Path -LiteralPath $envPath)) { throw ".env.local is required." }
if (-not [string]::IsNullOrWhiteSpace((& git -C $projectRoot status --porcelain))) {
  throw "The Git worktree must be clean before restarting staging."
}
& git -C $projectRoot check-ignore --quiet .env.local
if ($LASTEXITCODE -ne 0) { throw ".env.local must be ignored by Git." }

$rotationLine = Get-Content -LiteralPath $envPath | Where-Object { $_ -match '^STAGING_SECRET_ROTATED_AT=' } | Select-Object -Last 1
if (-not $rotationLine) { throw "STAGING_SECRET_ROTATED_AT is missing; rotate exposed credentials first." }
$rotationValue = ($rotationLine -split '=', 2)[1].Trim().Trim('"').Trim("'")
$rotationTimestamp = [DateTimeOffset]::MinValue
if (-not [DateTimeOffset]::TryParse($rotationValue, [ref]$rotationTimestamp)) { throw "STAGING_SECRET_ROTATED_AT is invalid." }
$rotationAge = [DateTimeOffset]::UtcNow - $rotationTimestamp.ToUniversalTime()
if ($rotationAge.TotalMinutes -lt -5 -or $rotationAge.TotalDays -gt 30) { throw "Credential rotation confirmation must be from the last 30 days." }

function Get-PortProcess([int]$Port) {
  $connection = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $connection) { return $null }
  return Get-CimInstance Win32_Process -Filter "ProcessId=$($connection.OwningProcess)"
}

function Confirm-ExistingProcess([int]$Port, [int]$ExpectedPid, [string]$Kind) {
  $process = Get-PortProcess $Port
  if (-not $process) { return $null }
  if ($ExpectedPid -le 0 -or $process.ProcessId -ne $ExpectedPid) {
    throw "Port $Port is owned by PID $($process.ProcessId). Re-run with -Expected${Kind}Pid $($process.ProcessId) after verifying it."
  }
  if ($process.Name -notmatch '^node(\.exe)?$') { throw "Port $Port is not owned by Node.js." }
  if ($Kind -eq "Frontend" -and $process.CommandLine -notlike "*$projectRoot*") {
    throw "The frontend process command does not reference the expected repository."
  }
  if ($Kind -eq "Api" -and $process.CommandLine -notmatch 'server[\\/]index\.mjs') {
    throw "The API process command is not server/index.mjs."
  }
  return $process
}

$apiProcess = Confirm-ExistingProcess 8787 $ExpectedApiPid "Api"
$frontendProcess = Confirm-ExistingProcess 5173 $ExpectedFrontendPid "Frontend"
$commit = (& git -C $projectRoot rev-parse HEAD).Trim()

New-Item -ItemType Directory -Path $runtimeLogRoot -Force | Out-Null
$timestamp = [DateTimeOffset]::UtcNow.ToString("yyyyMMddTHHmmssZ")
$apiOut = Join-Path $runtimeLogRoot "api-$timestamp.out.log"
$apiErr = Join-Path $runtimeLogRoot "api-$timestamp.err.log"
$frontendOut = Join-Path $runtimeLogRoot "frontend-$timestamp.out.log"
$frontendErr = Join-Path $runtimeLogRoot "frontend-$timestamp.err.log"

if ($apiProcess) { Stop-Process -Id $apiProcess.ProcessId }
if ($frontendProcess) { Stop-Process -Id $frontendProcess.ProcessId }

for ($attempt = 0; $attempt -lt 40; $attempt++) {
  if (-not (Get-PortProcess 8787) -and -not (Get-PortProcess 5173)) { break }
  Start-Sleep -Milliseconds 250
}
if ((Get-PortProcess 8787) -or (Get-PortProcess 5173)) { throw "Existing staging ports did not stop cleanly." }

Start-Process -FilePath "pnpm.cmd" -ArgumentList @("api") -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $apiOut -RedirectStandardError $apiErr | Out-Null
Start-Process -FilePath "pnpm.cmd" -ArgumentList @("dev:staging", "--", "--host", "127.0.0.1", "--port", "5173") -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $frontendOut -RedirectStandardError $frontendErr | Out-Null

$health = $null
$frontendStatus = $null
for ($attempt = 0; $attempt -lt 60; $attempt++) {
  if (-not $health) {
    try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:8787/api/health" -TimeoutSec 2 } catch { }
  }
  if (-not $frontendStatus) {
    try { $frontendStatus = (Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:5173" -TimeoutSec 2).StatusCode } catch { }
  }
  if ($health -and $frontendStatus -eq 200) { break }
  Start-Sleep -Milliseconds 250
}

if (-not $health -or $frontendStatus -ne 200) { throw "Staging did not become healthy. Inspect $runtimeLogRoot." }
if ($health.runtimeMode -ne "staging") { throw "API restarted in the wrong runtime mode." }
if ($health.configured.postgres -ne $true -or $health.postgres.reachable -ne $true) { throw "API restarted without a reachable PostgreSQL business database." }
if ($health.configured.doubao -ne $true -or $health.imageProvider -ne "doubao") { throw "API restarted without the configured Doubao image provider." }
if ($health.paymentConfigured -ne $false) { throw "API payment boundary is not explicitly unconfigured." }

$liveApi = Get-PortProcess 8787
$liveFrontend = Get-PortProcess 5173
[ordered]@{
  commit = $commit
  startedAt = [DateTimeOffset]::UtcNow.ToString("o")
  apiPid = $liveApi.ProcessId
  frontendPid = $liveFrontend.ProcessId
  runtimeMode = $health.runtimeMode
  postgresConfigured = $health.configured.postgres
  postgresReachable = $health.postgres.reachable
  doubaoConfigured = $health.configured.doubao
  imageProvider = $health.imageProvider
  paymentConfigured = $health.paymentConfigured
  apiHealth = 200
  frontendHealth = $frontendStatus
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtimeLogRoot "current-staging-runtime.json") -Encoding utf8

Write-Output "Staging restarted at commit $commit"
Write-Output "API PID=$($liveApi.ProcessId) HTTP=200 runtimeMode=staging paymentConfigured=false"
Write-Output "Frontend PID=$($liveFrontend.ProcessId) HTTP=200"
