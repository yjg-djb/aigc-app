param([string]$Name, [string]$Pattern = '')
$ErrorActionPreference = 'Stop'
$repo = 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt'
$stage = Split-Path -Parent $MyInvocation.MyCommand.Path
$database = 'phase26_alipay_' + [Guid]::NewGuid().ToString('N')
$container = 'ido-designer-flow-20260924'
$arguments = @('node_modules/vitest/vitest.mjs', 'run', 'tests/integration/physical-commerce-candidate-postgres.test.ts', '--reporter=verbose')
if ($Pattern) { $arguments += @('-t', $Pattern) }
$started = Get-Date
$code = -1
$created = $false
try {
  docker exec $container createdb -U agent_app_test $database
  if ($LASTEXITCODE -ne 0) { throw 'Synthetic database creation failed' }
  $created = $true
  $env:PHYSICAL_D_DATABASE_URL = 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/' + $database
  $env:NODE_ENV = 'test'
  $env:SKIP_LOCAL_ENV_FILE = 'true'
  $env:AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED = 'false'
  Set-Location -LiteralPath $repo
  & node @arguments 2>&1 | Tee-Object -FilePath (Join-Path $stage ($Name + '.log'))
  $code = $LASTEXITCODE
} finally {
  if ($created) {
    docker exec $container dropdb -U agent_app_test --force $database
    $cleanupCode = $LASTEXITCODE
  } else { $cleanupCode = $null }
  [ordered]@{kind='execution_metadata'; command=@('node')+$arguments; cwd=$repo; exitCode=$code; elapsedSeconds=((Get-Date)-$started).TotalSeconds; rawLog=($Name+'.log'); syntheticDatabase=$database; databaseDropped=($cleanupCode -eq 0)} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $stage ($Name+'.json')) -Encoding utf8
}
exit $code
