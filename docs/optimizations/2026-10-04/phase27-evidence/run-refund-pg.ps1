param([string]$Name, [string]$TestFile = 'tests/integration/refund-order-projection-postgres.test.ts', [string]$Pattern = '', [switch]$Baseline)
$ErrorActionPreference = 'Stop'
$repo = 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt'
$stage = Split-Path -Parent $MyInvocation.MyCommand.Path
$database = 'phase27_' + [Guid]::NewGuid().ToString('N')
$container = 'ido-designer-flow-20260924'
$arguments = @('node_modules/vitest/vitest.mjs', 'run', $TestFile, '--reporter=verbose')
if ($Pattern) { $arguments += @('-t', $Pattern) }
$started = Get-Date; $code = -1; $created = $false
$fixture = Join-Path $repo 'tests/fixtures/refund-order-projection.ts'
$original = [IO.File]::ReadAllText($fixture)
$temporary = @()
try {
  Set-Location -LiteralPath $repo
  if ($Baseline) {
    $text = $original
    foreach ($module in @('after-sales-repository','alipay-refund-business-repository','wechatpay-refund-business-repository','commerce-repository','payment-repository')) {
      $relative = 'server/storage/postgres/' + $module + '.ts'
      $path = Join-Path $repo ('server/storage/postgres/.phase27-baseline-' + $module + '.ts')
      $lines = git show ('e93c619bbe883083fcc0d4555bd63631791e2779:' + $relative)
      if ($LASTEXITCODE -ne 0) { throw 'Unable to read exact baseline' }
      [IO.File]::WriteAllText($path, ($lines -join "`n") + "`n")
      $temporary += $path
      $text = $text.Replace('/' + $module + '.ts', '/.phase27-baseline-' + $module + '.ts')
    }
    [IO.File]::WriteAllText($fixture, $text)
  }
  docker exec $container createdb -U agent_app_test $database
  if ($LASTEXITCODE -ne 0) { throw 'Synthetic database creation failed' }; $created = $true
  $testUrl = 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/' + $database
  $env:AFTER_SALES_TEST_DATABASE_URL=$testUrl; $env:TEST_DATABASE_URL=$testUrl; $env:PAYMENT_TEST_DATABASE_URL=$testUrl; $env:PHYSICAL_D_DATABASE_URL=$testUrl
  $env:NODE_ENV='test'; $env:SKIP_LOCAL_ENV_FILE='true'; $env:AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED='false'
  & node @arguments 2>&1 | Tee-Object -FilePath (Join-Path $stage ($Name + '.log'))
  $code = $LASTEXITCODE
} finally {
  if ($Baseline) { [IO.File]::WriteAllText($fixture, $original) }
  foreach ($path in $temporary) { Remove-Item -LiteralPath $path }
  if ($created) { docker exec $container dropdb -U agent_app_test --force $database; $cleanupCode = $LASTEXITCODE } else { $cleanupCode = $null }
  [ordered]@{kind='execution_metadata'; command=@('node')+$arguments; cwd=$repo; baseline=$Baseline.IsPresent; baselineCommit='e93c619bbe883083fcc0d4555bd63631791e2779'; exitCode=$code; elapsedSeconds=((Get-Date)-$started).TotalSeconds; rawLog=($Name+'.log'); syntheticDatabase=$database; databaseDropped=($cleanupCode -eq 0)} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $stage ($Name+'.json')) -Encoding utf8
}
exit $code
