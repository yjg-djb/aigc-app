param(
  [string]$NetworkId = "",
  [int]$ApiPort = 8877,
  [switch]$KeepRunning
)

$ErrorActionPreference = "Stop"
$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$runtimeRoot = Join-Path (Split-Path -Parent $projectRoot) "aigc-app-runtime-logs"
$runDirectory = Join-Path $runtimeRoot ("local-supabase-" + [DateTimeOffset]::UtcNow.ToString("yyyyMMddTHHmmssZ"))
$apiProcess = $null
$createdUsers = @()
$adminHeaders = $null
$apiUrl = ""

function Invoke-SupabaseCapture([string[]]$Arguments) {
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = @(& supabase @Arguments 2>&1)
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousPreference
  }
  return @{
    ExitCode = $exitCode
    Output = $output
  }
}

function Read-StatusEnvironment {
  $values = @{}
  $result = Invoke-SupabaseCapture @("status", "-o", "env")
  if ($result.ExitCode -ne 0) { return $null }
  foreach ($line in $result.Output) {
    if ($line -match '^([A-Z0-9_]+)=(.*)$') {
      $values[$matches[1]] = $matches[2].Trim().Trim('"')
    }
  }
  return $values
}

function Invoke-LocalAdmin([string]$Method, [string]$Path, $Body = $null) {
  $arguments = @{
    Uri = "$apiUrl/auth/v1/admin$Path"
    Method = $Method
    Headers = $adminHeaders
    TimeoutSec = 10
  }
  if ($null -ne $Body) {
    $arguments.ContentType = "application/json"
    $arguments.Body = $Body | ConvertTo-Json -Depth 5 -Compress
  }
  return Invoke-RestMethod @arguments
}

if (Get-NetTCPConnection -State Listen -LocalPort $ApiPort -ErrorAction SilentlyContinue) {
  throw "API port $ApiPort is already in use."
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw "Docker is required." }
if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) { throw "Supabase CLI is required." }

New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null

try {
  $status = Read-StatusEnvironment
  if (-not $status) {
    $startArguments = @("start")
    if ($NetworkId) { $startArguments += @("--network-id", $NetworkId) }
    $startResult = Invoke-SupabaseCapture $startArguments
    if ($startResult.ExitCode -ne 0) { throw "Local Supabase failed to start." }
    $status = Read-StatusEnvironment
  }
  if (-not $status) { throw "Local Supabase status is unavailable." }

  $resetArguments = @("db", "reset", "--local", "--no-seed")
  if ($NetworkId) { $resetArguments += @("--network-id", $NetworkId) }
  $resetResult = Invoke-SupabaseCapture $resetArguments
  if ($resetResult.ExitCode -ne 0) { throw "Local migration reset failed." }
  $lintResult = Invoke-SupabaseCapture @("db", "lint", "--local", "--level", "error")
  if ($lintResult.ExitCode -ne 0) { throw "Local database lint failed." }

  $schemaDiffPath = Join-Path $runDirectory "schema-diff.sql"
  $diffArguments = @("db", "diff", "--local", "--output", $schemaDiffPath)
  if ($NetworkId) { $diffArguments += @("--network-id", $NetworkId) }
  $diffResult = Invoke-SupabaseCapture $diffArguments
  if ($diffResult.ExitCode -ne 0) { throw "Local schema drift check failed." }
  $schemaDrift = (Test-Path -LiteralPath $schemaDiffPath) -and (Get-Item -LiteralPath $schemaDiffPath).Length -gt 0
  if ($schemaDrift) { throw "Local schema drift was detected. See $schemaDiffPath." }

  $backupPath = Join-Path $runDirectory "local-backup.sql"
  $dumpResult = Invoke-SupabaseCapture @("db", "dump", "--local", "--file", $backupPath)
  if ($dumpResult.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $backupPath)) {
    throw "Local database backup failed."
  }

  $localVersions = @(Get-ChildItem (Join-Path $projectRoot "supabase\migrations") -Filter "*.sql" |
    ForEach-Object { ($_.BaseName -split "_", 2)[0] } |
    Sort-Object -Unique)
  $migrationResult = Invoke-SupabaseCapture @("migration", "list", "--local")
  if ($migrationResult.ExitCode -ne 0) { throw "Local migration audit failed." }
  $migrationOutput = $migrationResult.Output
  $appliedVersions = @($migrationOutput | ForEach-Object {
    $columns = [string]$_ -split "\|"
    if ($columns.Count -ge 2) {
      $applied = $columns[1].Trim()
      if ($applied -match "^\d{12,14}$") { $applied }
    }
  } | Sort-Object -Unique)
  $drift = @(
    $localVersions | Where-Object { $_ -notin $appliedVersions } | ForEach-Object { "missing-local:$($_)" }
    $appliedVersions | Where-Object { $_ -notin $localVersions } | ForEach-Object { "unexpected-local:$($_)" }
  )
  if ($drift.Count -gt 0) { throw "Local migration version drift was detected." }
  $auditPath = Join-Path $runDirectory "migration-audit.json"
  $auditJson = [ordered]@{
    checkedAt = [DateTimeOffset]::UtcNow.ToString("o")
    localHead = $localVersions[-1]
    remoteApplied = $appliedVersions
    schemaDiff = $schemaDiffPath
    schemaDrift = $false
    drift = @()
  } | ConvertTo-Json -Depth 4
  [IO.File]::WriteAllText($auditPath, $auditJson, (New-Object Text.UTF8Encoding($false)))

  $status = Read-StatusEnvironment
  $apiUrl = $status.API_URL
  $publishableKey = if ($status.PUBLISHABLE_KEY) { $status.PUBLISHABLE_KEY } else { $status.ANON_KEY }
  $secretKey = if ($status.SECRET_KEY) { $status.SECRET_KEY } else { $status.SERVICE_ROLE_KEY }
  if (-not $apiUrl -or -not $publishableKey -or -not $secretKey) {
    throw "Local Supabase did not expose the required API keys."
  }
  $adminHeaders = @{ apikey = $secretKey; Authorization = "Bearer $secretKey" }

  $runId = [guid]::NewGuid().ToString("N").Substring(0, 12)
  $password = "Local-$runId-Aa1!"
  $accounts = [ordered]@{
    buyerA = @{ email = "buyer-a-$runId@example.test"; password = $password; role = "buyer" }
    buyerB = @{ email = "buyer-b-$runId@example.test"; password = $password; role = "buyer" }
    merchant = @{ email = "merchant-$runId@example.test"; password = $password; role = "merchant" }
    admin = @{ email = "admin-$runId@example.test"; password = $password; role = "admin" }
  }
  foreach ($account in $accounts.Values) {
    $user = Invoke-LocalAdmin "Post" "/users" @{
      email = $account.email
      password = $account.password
      email_confirm = $true
      app_metadata = @{ role = $account.role }
    }
    $createdUsers += $user.id
  }

  $env:APP_RUNTIME_MODE = "staging"
  $env:API_PORT = "$ApiPort"
  $env:APP_ORIGIN = "http://127.0.0.1:5173"
  $env:SUPABASE_URL = $apiUrl
  $env:SUPABASE_SECRET_KEY = $secretKey
  $env:IMAGE_AI_PROVIDER = "doubao"
  $env:DOUBAO_API_KEY = "local-verifier-no-external-calls"
  $env:STAGING_API_BASE_URL = "http://127.0.0.1:$ApiPort"
  $env:STAGING_SUPABASE_URL = $apiUrl
  $env:STAGING_SUPABASE_PUBLISHABLE_KEY = $publishableKey
  $env:STAGING_SECRET_ROTATED_AT = [DateTimeOffset]::UtcNow.ToString("o")
  $env:STAGING_VERIFY_WRITES = "true"
  $env:STAGING_BACKUP_PATH = $backupPath
  $env:STAGING_MIGRATION_AUDIT_PATH = $auditPath
  $env:STAGING_BUYER_A_EMAIL = $accounts.buyerA.email
  $env:STAGING_BUYER_A_PASSWORD = $accounts.buyerA.password
  $env:STAGING_BUYER_B_EMAIL = $accounts.buyerB.email
  $env:STAGING_BUYER_B_PASSWORD = $accounts.buyerB.password
  $env:STAGING_MERCHANT_EMAIL = $accounts.merchant.email
  $env:STAGING_MERCHANT_PASSWORD = $accounts.merchant.password
  $env:STAGING_ADMIN_EMAIL = $accounts.admin.email
  $env:STAGING_ADMIN_PASSWORD = $accounts.admin.password

  $apiOut = Join-Path $runDirectory "api.out.log"
  $apiErr = Join-Path $runDirectory "api.err.log"
  $apiProcess = Start-Process -FilePath (Get-Command node).Source -ArgumentList @("server/index.mjs") `
    -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $apiOut `
    -RedirectStandardError $apiErr -PassThru
  $health = $null
  for ($attempt = 0; $attempt -lt 80; $attempt++) {
    try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/api/health" -TimeoutSec 2 } catch { }
    if ($health) { break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $health) { throw "Local API did not become healthy. See $runDirectory." }

  & node (Join-Path $projectRoot "scripts\verify-staging.mjs")
  if ($LASTEXITCODE -ne 0) { throw "Local real-account acceptance failed. See $runDirectory." }
  Write-Output "PASS local Supabase migrations, RLS, four-account isolation, roles, catalog, and pending-order acceptance"
  Write-Output "Evidence: $runDirectory"
}
finally {
  if ($apiProcess -and -not $apiProcess.HasExited) { Stop-Process -Id $apiProcess.Id -Force }
  if ($adminHeaders -and $apiUrl) {
    foreach ($userId in $createdUsers) {
      try { Invoke-LocalAdmin "Delete" "/users/$userId" | Out-Null } catch { }
    }
  }
  if (-not $KeepRunning) {
    Invoke-SupabaseCapture @("stop", "--no-backup") | Out-Null
  }
}
