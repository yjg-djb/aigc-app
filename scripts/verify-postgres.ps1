$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$composeFile = Join-Path $repoRoot "docker-compose.postgres.yml"
$previousTestDatabaseUrl = $env:TEST_DATABASE_URL
$apiProcess = $null

Push-Location $repoRoot
try {
  docker compose -f $composeFile up -d --wait postgres
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL test container failed to start" }

  $env:TEST_DATABASE_URL = "postgresql://aigc_app:aigc_app_test_only@127.0.0.1:55434/aigc_app_test"
  pnpm exec vitest run tests/integration/postgres-runtime.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL contract tests failed" }

  $runtimeDirectory = Join-Path $repoRoot ".tmp\postgres-verify"
  New-Item -ItemType Directory -Force -Path $runtimeDirectory | Out-Null
  $env:DATABASE_URL = $env:TEST_DATABASE_URL
  $env:API_PORT = "18787"
  $env:APP_RUNTIME_MODE = "development"
  $env:NODE_ENV = "test"
  # A single space is preserved by Windows child-process inheritance and keeps
  # the local env loader from injecting real service credentials.
  $env:SUPABASE_URL = " "
  $env:SUPABASE_SECRET_KEY = " "
  $env:SUPABASE_SERVICE_ROLE_KEY = " "
  $env:DOUBAO_API_KEY = " "
  $env:OPENAI_API_KEY = " "
  $apiProcess = Start-Process `
    -FilePath (Get-Command node).Source `
    -ArgumentList @("server/index.mjs") `
    -WorkingDirectory $repoRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $runtimeDirectory "api.stdout.log") `
    -RedirectStandardError (Join-Path $runtimeDirectory "api.stderr.log") `
    -PassThru

  $health = $null
  foreach ($attempt in 1..40) {
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/health" -TimeoutSec 2
      break
    } catch {
      if ($apiProcess.HasExited) { break }
      Start-Sleep -Milliseconds 250
    }
  }
  if (-not $health) { throw "TypeScript/PostgreSQL API health probe did not start" }
  if (-not $health.postgres.configured -or -not $health.postgres.reachable) {
    throw "TypeScript/PostgreSQL API health probe is not ready"
  }
  if ($health.postgres.database -ne "aigc_app_test") {
    throw "TypeScript/PostgreSQL API health probe returned the wrong database"
  }
  $readiness = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/health/ready" -TimeoutSec 2
  if (-not $readiness.ok -or $readiness.status -ne "ready") {
    throw "TypeScript/PostgreSQL API readiness probe is not ready"
  }
  if (-not $readiness.postgres.reachable -or $readiness.postgres.database -ne "aigc_app_test") {
    throw "TypeScript/PostgreSQL API readiness probe returned the wrong database"
  }
  Write-Host "PostgreSQL health/readiness probes passed: database=$($health.postgres.database)"
}
finally {
  if ($apiProcess -and -not $apiProcess.HasExited) {
    Stop-Process -Id $apiProcess.Id
    Wait-Process -Id $apiProcess.Id -ErrorAction SilentlyContinue
  }
  if ($null -eq $previousTestDatabaseUrl) {
    Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
  } else {
    $env:TEST_DATABASE_URL = $previousTestDatabaseUrl
  }
  docker compose -f $composeFile down --volumes --remove-orphans
  Pop-Location
}
