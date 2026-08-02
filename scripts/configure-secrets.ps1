$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $projectRoot ".env.local"

function Read-SecretValue([string]$Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

Write-Host "This configures PostgreSQL, Keycloak/OIDC and S3-compatible storage."
Write-Host "Server secrets are stored only in the Git-ignored .env.local file."
Write-Host ""

$provider = (Read-Host "Image provider (doubao/openai, default: doubao)").Trim().ToLowerInvariant()
if ([string]::IsNullOrWhiteSpace($provider)) { $provider = "doubao" }
if ($provider -notin @("doubao", "openai")) { throw "Image provider must be doubao or openai." }
$doubaoKey = ""
$openAiKey = ""
if ($provider -eq "doubao") { $doubaoKey = Read-SecretValue "Paste DOUBAO_API_KEY" }
else { $openAiKey = Read-SecretValue "Paste OPENAI_API_KEY" }

$databaseUrl = (Read-Host "DATABASE_URL (default: local Docker PostgreSQL)").Trim()
if ([string]::IsNullOrWhiteSpace($databaseUrl)) { $databaseUrl = "postgresql://aigc_app:aigc_app_local_only@127.0.0.1:55435/aigc_app" }
$oidcBaseUrl = (Read-Host "Keycloak base URL (default: http://127.0.0.1:8080)").Trim().TrimEnd("/")
if ([string]::IsNullOrWhiteSpace($oidcBaseUrl)) { $oidcBaseUrl = "http://127.0.0.1:8080" }
$oidcRealm = (Read-Host "Keycloak realm (default: ido)").Trim()
if ([string]::IsNullOrWhiteSpace($oidcRealm)) { $oidcRealm = "ido" }
$s3Endpoint = (Read-Host "S3 endpoint (default: http://127.0.0.1:8333)").Trim().TrimEnd("/")
if ([string]::IsNullOrWhiteSpace($s3Endpoint)) { $s3Endpoint = "http://127.0.0.1:8333" }
$s3AccessKey = (Read-Host "S3 access key (default: ido-local-access)").Trim()
if ([string]::IsNullOrWhiteSpace($s3AccessKey)) { $s3AccessKey = "ido-local-access" }
$s3SecretKey = Read-SecretValue "S3 secret key (leave empty for the local-only default)"
if ([string]::IsNullOrWhiteSpace($s3SecretKey)) { $s3SecretKey = "ido-local-secret-change-me" }

@"
# Server-only secrets. Never rename these to VITE_* variables.
APP_RUNTIME_MODE=development
VITE_APP_RUNTIME_MODE=development

DATABASE_URL=$databaseUrl
OIDC_ISSUER_URL=$oidcBaseUrl/realms/$oidcRealm
OIDC_AUDIENCE=ido-web
OIDC_VERIFIER_CLIENT_ID=ido-staging-verifier
VITE_OIDC_URL=$oidcBaseUrl
VITE_OIDC_REALM=$oidcRealm
VITE_OIDC_CLIENT_ID=ido-web

S3_ENDPOINT=$s3Endpoint
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=$s3AccessKey
S3_SECRET_ACCESS_KEY=$s3SecretKey
S3_FORCE_PATH_STYLE=true
S3_PUBLIC_BASE_URL=$s3Endpoint/product-assets
PRODUCT_ASSET_BUCKET=product-assets
PRIVATE_ASSET_BUCKET=ai-assets

IMAGE_AI_PROVIDER=$provider
DOUBAO_API_KEY=$doubaoKey
DOUBAO_RESPONSES_ENDPOINT=https://ark.cn-beijing.volces.com/api/v3/responses
DOUBAO_TEXT_MODEL=doubao-seed-2-1-pro-260628
DOUBAO_IMAGE_ENDPOINT=https://ark.cn-beijing.volces.com/api/v3/images/generations
DOUBAO_IMAGE_MODEL=doubao-seedream-5-0-pro-260628
DOUBAO_IMAGE_SIZE=2K
DOUBAO_IMAGE_WATERMARK=false
OPENAI_API_KEY=$openAiKey
OPENAI_IMAGE_MODEL=gpt-image-2
OPENAI_IMAGE_QUALITY=low

API_PORT=8787
APP_ORIGIN=http://localhost:5173
VITE_API_BASE_URL=http://127.0.0.1:8787
"@ | Set-Content -LiteralPath $envPath -Encoding utf8

Write-Host "Configuration saved to .env.local. Restart the API and frontend to apply it."
