param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory
)

$ErrorActionPreference = "Stop"
$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$evidenceRoot = [IO.Path]::GetFullPath($OutputDirectory)
if ($evidenceRoot.StartsWith($projectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
  throw "Staging backup evidence must be stored outside the repository."
}
if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) {
  throw "Supabase CLI is required."
}

function Read-SecretValue([string]$Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

$databaseUrl = Read-SecretValue "Paste the percent-encoded staging Postgres connection URL"
if ([string]::IsNullOrWhiteSpace($databaseUrl)) { throw "A staging database URL is required." }

$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$runDirectory = Join-Path $evidenceRoot $timestamp
New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null
$schemaPath = Join-Path $runDirectory "schema.sql"
$dataPath = Join-Path $runDirectory "data.sql"
$rolesPath = Join-Path $runDirectory "roles.sql"
$migrationListPath = Join-Path $runDirectory "migration-list.txt"
$schemaDiffPath = Join-Path $runDirectory "schema-diff.sql"
$auditPath = Join-Path $runDirectory "migration-audit.json"
$backupPath = Join-Path $runDirectory "staging-backup.zip"

try {
  & supabase db dump --db-url $databaseUrl --file $schemaPath
  if ($LASTEXITCODE -ne 0) { throw "Supabase schema backup failed." }
  & supabase db dump --db-url $databaseUrl --data-only --use-copy --file $dataPath
  if ($LASTEXITCODE -ne 0) { throw "Supabase data backup failed." }
  & supabase db dump --db-url $databaseUrl --role-only --file $rolesPath
  if ($LASTEXITCODE -ne 0) { throw "Supabase role backup failed." }

  $migrationOutput = @(& supabase migration list --db-url $databaseUrl 2>&1)
  if ($LASTEXITCODE -ne 0) { throw "Supabase migration audit failed." }
  $migrationOutput | Set-Content -LiteralPath $migrationListPath -Encoding utf8

  & supabase db diff --from migrations --to $databaseUrl --output $schemaDiffPath --workdir $projectRoot
  if ($LASTEXITCODE -ne 0) { throw "Supabase schema drift audit failed." }
  $schemaDiff = if (Test-Path -LiteralPath $schemaDiffPath) {
    (Get-Content -LiteralPath $schemaDiffPath -Raw).Trim()
  } else { "" }
  $schemaDrift = -not [string]::IsNullOrWhiteSpace($schemaDiff)

  $localVersions = @(Get-ChildItem (Join-Path $projectRoot "supabase\migrations") -Filter "*.sql" |
    ForEach-Object { ($_.BaseName -split "_", 2)[0] } |
    Sort-Object -Unique)
  $remoteVersions = @($migrationOutput | ForEach-Object {
    $columns = [string]$_ -split "\|"
    if ($columns.Count -ge 2) {
      $remote = $columns[1].Trim()
      if ($remote -match "^\d{14}$") { $remote }
    }
  } | Sort-Object -Unique)
  $drift = @(
    $localVersions | Where-Object { $_ -notin $remoteVersions } | ForEach-Object { "missing-remote:$($_)" }
    $remoteVersions | Where-Object { $_ -notin $localVersions } | ForEach-Object { "remote-only:$($_)" }
    if ($schemaDrift) { "schema-diff" }
  )
  $auditJson = [ordered]@{
    checkedAt = (Get-Date).ToUniversalTime().ToString("o")
    localHead = $localVersions[-1]
    remoteApplied = $remoteVersions
    schemaDiff = $schemaDiffPath
    schemaDrift = $schemaDrift
    drift = $drift
  } | ConvertTo-Json -Depth 4
  [IO.File]::WriteAllText($auditPath, $auditJson, (New-Object Text.UTF8Encoding($false)))

  Compress-Archive -LiteralPath $schemaPath,$dataPath,$rolesPath,$migrationListPath,$schemaDiffPath -DestinationPath $backupPath -Force
  Write-Output "STAGING_BACKUP_PATH=$backupPath"
  Write-Output "STAGING_MIGRATION_AUDIT_PATH=$auditPath"
  if ($drift.Count -gt 0) {
    Write-Warning "Migration drift was detected. Do not enable STAGING_VERIFY_WRITES."
  } else {
    Write-Output "Migration audit passed with no drift."
  }
}
finally {
  $databaseUrl = $null
}
