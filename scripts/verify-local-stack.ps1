$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$composePath = Join-Path $projectRoot "docker-compose.local.yml"

docker compose -f $composePath up -d --wait
if ($LASTEXITCODE -ne 0) { throw "Local Docker stack failed to start." }

$discovery = Invoke-RestMethod -Uri "http://127.0.0.1:8080/realms/ido/.well-known/openid-configuration" -TimeoutSec 10
if ($discovery.issuer -ne "http://127.0.0.1:8080/realms/ido") { throw "Keycloak issuer is incorrect." }

$mailpit = Invoke-RestMethod -Uri "http://127.0.0.1:8025/api/v1/info" -TimeoutSec 10
if (-not $mailpit.version) { throw "Mailpit did not report a version." }

$database = docker compose -f $composePath exec -T postgres psql -U aigc_app -d aigc_app -Atc "select current_database()"
if ($LASTEXITCODE -ne 0 -or $database.Trim() -ne "aigc_app") { throw "PostgreSQL verification failed." }

$s3Probe = @'
import { ListBucketsCommand,S3Client } from "@aws-sdk/client-s3";
const client=new S3Client({endpoint:"http://127.0.0.1:8333",region:"us-east-1",forcePathStyle:true,credentials:{accessKeyId:"ido-local-access",secretAccessKey:"ido-local-secret-change-me"}});
const result=await client.send(new ListBucketsCommand({}));
const buckets=new Set((result.Buckets||[]).map(item=>item.Name));
if(!buckets.has("product-assets")||!buckets.has("ai-assets"))process.exit(2);
'@
$s3Probe | node --input-type=module -
if ($LASTEXITCODE -ne 0) { throw "SeaweedFS S3 bucket verification failed." }

Write-Host "PASS PostgreSQL"
Write-Host "PASS Keycloak OIDC"
Write-Host "PASS SeaweedFS S3"
Write-Host "PASS Mailpit SMTP capture"
