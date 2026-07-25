$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $projectRoot ".env.local"

function Read-SecretValue([string]$Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

Write-Host "Doubao Ark key: https://console.volcengine.com/ark"
Write-Host "OpenAI key: https://platform.openai.com/api-keys"
Write-Host "Supabase project keys: Dashboard > Project Settings > API Keys"
Write-Host "Values are stored only in .env.local, which is excluded from Git."
Write-Host ""

$provider = (Read-Host "Image provider (doubao/openai, default: doubao)").Trim().ToLowerInvariant()
if ([string]::IsNullOrWhiteSpace($provider)) { $provider = "doubao" }
if ($provider -notin @("doubao", "openai")) { throw "Image provider must be doubao or openai." }

$doubaoKey = ""
$openAiKey = ""
if ($provider -eq "doubao") {
  $doubaoKey = Read-SecretValue "Paste DOUBAO_API_KEY"
  if ([string]::IsNullOrWhiteSpace($doubaoKey)) { throw "DOUBAO_API_KEY cannot be empty." }
}
else {
  $openAiKey = Read-SecretValue "Paste OPENAI_API_KEY"
  if ([string]::IsNullOrWhiteSpace($openAiKey)) { throw "OPENAI_API_KEY cannot be empty." }
}
$supabaseUrl = (Read-Host "Paste SUPABASE_URL (https://your-project.supabase.co)").Trim().TrimEnd("/")
$supabaseSecret = Read-SecretValue "Paste SUPABASE_SECRET_KEY (server-side secret key)"

if ($supabaseUrl -notmatch '^https://[a-z0-9-]+\.supabase\.co$') { throw "SUPABASE_URL format is invalid." }
if ([string]::IsNullOrWhiteSpace($supabaseSecret)) { throw "SUPABASE_SECRET_KEY cannot be empty." }

@"
# Server-only secrets. Never rename these to VITE_* variables.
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

SUPABASE_URL=$supabaseUrl
SUPABASE_SECRET_KEY=$supabaseSecret
AI_ASSET_BUCKET=ai-assets
PRODUCT_ASSET_BUCKET=product-assets

API_PORT=8787
APP_ORIGIN=http://localhost:5173
API_RATE_LIMIT_WINDOW_MS=60000
API_RATE_LIMIT_MAX=180
API_WRITE_RATE_LIMIT_MAX=60
API_RATE_LIMIT_MAX_KEYS=10000
TRUST_PROXY_HOPS=0
API_SHUTDOWN_TIMEOUT_MS=30000
"@ | Set-Content -LiteralPath $envPath -Encoding utf8

Write-Host ""
Write-Host "Credentials saved securely to .env.local. Restart the API server to apply them."
