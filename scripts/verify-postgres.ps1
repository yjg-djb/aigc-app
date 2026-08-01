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
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/postgres-runtime.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL runtime contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/public-catalog-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/account-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL account contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/merchant-catalog-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL merchant catalog contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/product-governance-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL product governance contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/ai-generation-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL AI generation contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/commerce-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL commerce contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/content-community-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL content community contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/after-sales-settlement-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL after-sales and settlement contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/platform-governance-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL platform governance contract tests failed" }
  pnpm exec vitest run --pool=threads --maxWorkers=1 tests/integration/observability-postgres.test.ts
  if ($LASTEXITCODE -ne 0) { throw "PostgreSQL observability contract tests failed" }

  $env:DATABASE_URL = $env:TEST_DATABASE_URL
  $env:SKIP_LOCAL_ENV_FILE = "true"
  $env:DOUBAO_API_KEY = " "
  $env:OPENAI_API_KEY = " "
  pnpm worker:once
  if ($LASTEXITCODE -ne 0) { throw "Standalone AI worker smoke test failed" }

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
  $categories = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/product-categories" -TimeoutSec 2
  if ($categories.items.Count -lt 1 -or $categories.items[0].id -ne "30000000-0000-4000-8000-000000000001") {
    throw "PostgreSQL category endpoint contract failed"
  }
  $products = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/products" -TimeoutSec 2
  if ($products.items.Count -lt 1 -or -not ($products.items.id -contains "40000000-0000-4000-8000-000000000001")) {
    throw "PostgreSQL product endpoint contract failed"
  }
  $detail = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/products/40000000-0000-4000-8000-000000000001/detail?reviewLimit=1" -TimeoutSec 2
  if ($detail.reviews.total -ne 2 -or -not $detail.reviews.next_cursor) {
    throw "PostgreSQL product detail endpoint contract failed"
  }
  $search = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/search?q=%E6%98%9F%E7%8E%AF&type=all&limit=2" -TimeoutSec 2
  if ($search.items.Count -ne 2 -or -not $search.next_cursor) {
    throw "PostgreSQL discovery search endpoint contract failed"
  }
  $market = Invoke-RestMethod -Uri "http://127.0.0.1:18787/api/market/experience?limit=10" -TimeoutSec 2
  if ($market.fallback -or $market.items.Count -ne 1) {
    throw "PostgreSQL market experience endpoint contract failed"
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
