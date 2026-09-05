# Compatibility entry: Node owns child environments and only its own disposable resources.
$ErrorActionPreference = "Stop"
$verificationScript = Join-Path $PSScriptRoot "verify-postgres-isolated.ts"
& node $verificationScript --run @args
exit $LASTEXITCODE
