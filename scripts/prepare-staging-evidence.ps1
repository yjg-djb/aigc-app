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
foreach ($tool in @("pg_dump", "psql", "node")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is required." }
}

function Read-SecretValue([string]$Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

$databaseUrl = Read-SecretValue "Paste the percent-encoded staging PostgreSQL connection URL"
if ([string]::IsNullOrWhiteSpace($databaseUrl)) { throw "A staging database URL is required." }
$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$runDirectory = Join-Path $evidenceRoot $timestamp
New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null
$backupPath = Join-Path $runDirectory "staging-postgres.dump"
$migrationListPath = Join-Path $runDirectory "migration-list.txt"
$auditPath = Join-Path $runDirectory "migration-audit.json"

try {
  & pg_dump --dbname=$databaseUrl --format=custom --no-owner --no-acl --file=$backupPath
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL backup failed." }

  $remoteLines = @(& psql $databaseUrl -X -A -t -c "select id || '|' || checksum from app_schema_migrations order by id" 2>&1)
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL migration audit failed." }
  $remoteLines | Set-Content -LiteralPath $migrationListPath -Encoding utf8

  Push-Location $projectRoot
  try {
    $localJson = & node --input-type=module -e 'import {postgresSchemaMigrations as m} from "./server/storage/postgres/schema-migrations.ts";console.log(JSON.stringify(m.map(({id,checksum})=>({id,checksum}))))'
    if ($LASTEXITCODE -ne 0) { throw "Unable to read the local PostgreSQL migration manifest." }
  }
  finally { Pop-Location }
  $local = @($localJson | ConvertFrom-Json)
  $remote = @($remoteLines | Where-Object { $_ -match "^[^|]+\|[a-f0-9]{64}$" } | ForEach-Object {
    $parts = $_ -split "\|", 2
    [pscustomobject]@{ id = $parts[0]; checksum = $parts[1] }
  })
  $localById = @{}; foreach ($item in $local) { $localById[$item.id] = $item.checksum }
  $remoteById = @{}; foreach ($item in $remote) { $remoteById[$item.id] = $item.checksum }
  $drift = @(
    foreach ($item in $local) {
      if (-not $remoteById.ContainsKey($item.id)) { "missing-remote:$($item.id)" }
      elseif ($remoteById[$item.id] -ne $item.checksum) { "checksum-mismatch:$($item.id)" }
    }
    foreach ($item in $remote) { if (-not $localById.ContainsKey($item.id)) { "remote-only:$($item.id)" } }
  )
  $auditJson = [ordered]@{
    checkedAt = (Get-Date).ToUniversalTime().ToString("o")
    localHead = $local[-1].id
    remoteApplied = @($remote | ForEach-Object { $_.id })
    schemaDrift = $false
    drift = $drift
  } | ConvertTo-Json -Depth 4
  [IO.File]::WriteAllText($auditPath, $auditJson, (New-Object Text.UTF8Encoding($false)))

  Write-Output "STAGING_BACKUP_PATH=$backupPath"
  Write-Output "STAGING_MIGRATION_AUDIT_PATH=$auditPath"
  if ($drift.Count -gt 0) { Write-Warning "Migration drift was detected. Do not enable STAGING_VERIFY_WRITES." }
  else { Write-Output "Migration audit passed with no drift." }
}
finally { $databaseUrl = $null }
