param(
  [string]$OutputDirectory
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
if (-not $OutputDirectory) {
  $OutputDirectory = Join-Path $repoRoot "outputs"
}
$outputRoot = [System.IO.Path]::GetFullPath($OutputDirectory)

Push-Location $repoRoot
try {
  $status = (& git status --porcelain=v1) -join "`n"
  if ($LASTEXITCODE -ne 0) { throw "Unable to read Git status." }
  if ($status.Trim()) { throw "The worktree must be clean before packaging staging." }

  $head = (& git rev-parse HEAD).Trim()
  if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') { throw "Unable to resolve the release commit." }
  $branch = (& git branch --show-current).Trim()
  $shortSha = $head.Substring(0, 12)
  $archiveName = "app-gateway-staging-$shortSha.tar.gz"
  $archivePath = Join-Path $outputRoot $archiveName
  $checksumPath = "$archivePath.sha256"
  $manifestPath = Join-Path $outputRoot "app-gateway-staging-$shortSha.manifest.json"

  foreach ($target in @($archivePath,$checksumPath,$manifestPath)) {
    if (Test-Path -LiteralPath $target) { throw "Refusing to overwrite existing artifact: $target" }
  }
  New-Item -ItemType Directory -Force -Path $outputRoot | Out-Null

  & node scripts/check-app-gateway-runtime-lock.mjs
  if ($LASTEXITCODE -ne 0) { throw "App gateway runtime dependency lock check failed." }

  $includePaths = @("ops/staging/app-gateway","server","tests/contract")
  $tracked = @(& git ls-tree -r --name-only $head -- $includePaths)
  if ($LASTEXITCODE -ne 0 -or $tracked.Count -eq 0) { throw "The release file set is empty." }
  $suspicious = @($tracked | Where-Object {
    $_ -match '(?i)(^|/)(node_modules|\.git|outputs)(/|$)' -or
    $_ -match '(?i)(\.log|\.pem|\.key|\.p12|\.pfx)$' -or
    ($_ -match '(?i)\.env($|\.)' -and $_ -notmatch '(?i)\.env\.example$')
  })
  if ($suspicious.Count -gt 0) {
    throw "Release contains forbidden paths: $($suspicious -join ', ')"
  }

  & git archive --format=tar.gz "--output=$archivePath" $head -- $includePaths
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $archivePath)) { throw "Git archive failed." }

  $entries = @(& tar -tzf $archivePath)
  if ($LASTEXITCODE -ne 0 -or $entries.Count -eq 0) { throw "Unable to inspect the generated archive." }
  $forbiddenEntries = @($entries | Where-Object {
    $_ -match '(?i)(^|/)(apps/mobile|node_modules|\.git|outputs)(/|$)' -or
    $_ -match '(?i)(\.log|\.pem|\.key|\.p12|\.pfx)$' -or
    ($_ -match '(?i)\.env($|\.)' -and $_ -notmatch '(?i)\.env\.example$')
  })
  if ($forbiddenEntries.Count -gt 0) { throw "Generated archive contains forbidden entries." }

  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $archivePath).Hash.ToLowerInvariant()
  [System.IO.File]::WriteAllText($checksumPath, "$hash  $archiveName`n", [System.Text.UTF8Encoding]::new($false))
  $manifest = [ordered]@{
    schemaVersion = 1
    commit = $head
    branch = $branch
    archive = $archiveName
    sha256 = $hash
    bytes = (Get-Item -LiteralPath $archivePath).Length
    trackedFileCount = $tracked.Count
    archivedEntryCount = $entries.Count
    includes = $includePaths
    excludes = @("apps/mobile","node_modules",".git","outputs","populated env files","logs","keys and certificates")
    gates = [ordered]@{
      production = "untouched"
      eas = "not-run"
      payment = "disabled"
      push = "disabled"
      aiEngineEnabled = $false
      aiRealUserTrafficAllowed = $false
    }
  }
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 5) + "`n", [System.Text.UTF8Encoding]::new($false))

  Write-Output "archive=$archivePath"
  Write-Output "manifest=$manifestPath"
  Write-Output "checksum=$checksumPath"
  Write-Output "sha256=$hash"
  Write-Output "bytes=$($manifest.bytes)"
  Write-Output "tracked_files=$($tracked.Count)"
  Write-Output "archived_entries=$($entries.Count)"
} finally {
  Pop-Location
}
