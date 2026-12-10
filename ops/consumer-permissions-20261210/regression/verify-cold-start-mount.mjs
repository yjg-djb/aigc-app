import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createSign, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { fileURLToPath } from "node:url";
import { verifyReleaseManifest } from "../verify-manifest.mjs";
import { loadManagementWeb } from "../../management/web-assets.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const BUNDLE_DIR = resolve(SCRIPT_DIR, "..");
const REPO_ROOT = resolve(BUNDLE_DIR, "../..");
const MANIFEST_PATH = join(BUNDLE_DIR, "manifest.json");
const MANIFEST = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));

const PG_CONTAINER = process.env.PG16_CONTAINER || "ido-pg16-verify";
const PG_ADMIN_USER = process.env.PG16_ADMIN_USER || "postgres";
const PG_ADMIN_PASS = process.env.PG16_ADMIN_PASSWORD || "postgres";
const PG_ROLE_PASS = process.env.PG16_ROLE_PASSWORD || "";
const PG_DB = process.env.PG16_VERIFY_DB || "ido_verify_20261210";
const WEB_DIR = resolve(REPO_ROOT, process.env.MANAGEMENT_WEB_DIR || ".tmp/management-web-20261210");
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function managementAccountId(domain, issuer, subject) {
  const bytes = createHash("sha256")
    .update(JSON.stringify(["ido-account-domain-v1", domain, issuer.replace(/\/+$/u, ""), subject]))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function resolvePython() {
  for (const candidate of [PYTHON_BIN, "python3", "python"]) {
    try {
      const out = execFileSync(candidate, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      if (/Python 3\./u.test(out)) return candidate;
    } catch {
      // try next candidate
    }
  }
  throw new Error("PYTHON3_NOT_FOUND: set PYTHON_BIN or add Python 3 to PATH");
}

function makeBaseCompose(networkName, dbHost, apiDbName, restrictedDbName, jwksPort, hmacKey, credsDir) {
  const baseImg = `${MANIFEST.baseImage.repository}:${MANIFEST.baseImage.tag}`;
  const consumerIssuer = `http://host.docker.internal:${jwksPort}/consumer`;
  const storeIssuer = `http://host.docker.internal:${jwksPort}/store`;
  const platformIssuer = `http://host.docker.internal:${jwksPort}/platform`;
  const jwksUrl = `http://host.docker.internal:${jwksPort}/certs`;

  const commonNode = {
    image: baseImg,
    networks: [networkName],
    extra_hosts: ["host.docker.internal:host-gateway"],
  };

  return {
    services: {
      api: {
        ...commonNode,
        command: ["node", "server/api/app-api.mjs"],
        ports: ["0:8787"],
        environment: {
          NODE_ENV: "production",
          APP_RUNTIME_MODE: "staging",
          APP_ENV: "staging",
          API_PORT: "8787",
          API_HOST: "0.0.0.0",
          APP_ORIGIN: "https://staging.fcztcx.com",
          DATABASE_URL: `postgresql://${PG_ADMIN_USER}:${encodeURIComponent(PG_ADMIN_PASS)}@${dbHost}:5432/${apiDbName}`,
          APP_SCHEMA_VERSION: "0123_management_account_domains",
          AGENT_APP_MEDIA_ORIGIN: "https://staging.fcztcx.com",
          AGENT_APP_MEDIA_PATH_PREFIX: "/mobile-candidate/app-api",
          AI_OPERATIONS_ENABLED: "false",
          AI_INLINE_WORKER: "false",
          OBSERVABILITY_INLINE_WORKER: "false",
          PAYMENT_QUERY_INLINE_WORKER: "false",
          COMMERCE_MAINTENANCE_INLINE_WORKER: "false",
          CROWDFUNDING_ENABLED: "false",
          MANAGEMENT_SUPERVISION_ENABLED: "true",
          MANAGEMENT_ACCOUNTS_ENABLED: "true",
          MERCHANT_AUTO_REFUND_MAX_YUAN: "2000",
          TRUST_ID_HMAC_KEY: hmacKey,
          TRUST_ID_HMAC_KEY_VERSION: "v1",
          OIDC_ISSUER_URL: consumerIssuer,
          OIDC_AUDIENCE: "ido-web",
          OIDC_CLIENT_ID: "ido-web",
          OIDC_JWKS_URL: jwksUrl,
          STORE_OIDC_ISSUER_URL: storeIssuer,
          STORE_OIDC_AUDIENCE: "ido-store-api",
          STORE_OIDC_CLIENT_ID: "ido-store-web",
          STORE_OIDC_JWKS_URL: jwksUrl,
          PLATFORM_OIDC_ISSUER_URL: platformIssuer,
          PLATFORM_OIDC_AUDIENCE: "ido-platform-api",
          PLATFORM_OIDC_CLIENT_ID: "ido-platform-web",
          PLATFORM_OIDC_JWKS_URL: jwksUrl,
        },
      },
      "management-book": {
        ...commonNode,
        command: [
          "sh",
          "-c",
          "mkdir -p /tmp/ido-private /tmp/ido-sock && chmod 700 /tmp/ido-private /tmp/ido-sock && cp /tmp/ro-creds/management-read.url /tmp/ido-private/management-read.url && cp /tmp/ro-creds/management-operations.url /tmp/ido-private/management-operations.url && chmod 600 /tmp/ido-private/*.url && exec node server/management-book.mjs",
        ],
        environment: {
          NODE_ENV: "production",
          MANAGEMENT_READ_DATABASE: restrictedDbName,
          MANAGEMENT_READ_DB_ROLE: "ido_management_reader",
          MANAGEMENT_READ_DATABASE_URL_FILE: "/tmp/ido-private/management-read.url",
          MANAGEMENT_READ_SOCKET: "/tmp/ido-sock/management.sock",
          TRUST_ID_HMAC_KEY: hmacKey,
          TRUST_ID_HMAC_KEY_VERSION: "v1",
          MERCHANT_AUTO_REFUND_MAX_YUAN: "2000",
          OIDC_ISSUER_URL: consumerIssuer,
          OIDC_AUDIENCE: "ido-web",
          OIDC_CLIENT_ID: "ido-web",
          OIDC_JWKS_URL: jwksUrl,
          STORE_OIDC_ISSUER_URL: storeIssuer,
          STORE_OIDC_AUDIENCE: "ido-store-api",
          STORE_OIDC_CLIENT_ID: "ido-store-web",
          STORE_OIDC_JWKS_URL: jwksUrl,
          PLATFORM_OIDC_ISSUER_URL: platformIssuer,
          PLATFORM_OIDC_AUDIENCE: "ido-platform-api",
          PLATFORM_OIDC_CLIENT_ID: "ido-platform-web",
          PLATFORM_OIDC_JWKS_URL: jwksUrl,
        },
        volumes: [
          { type: "bind", source: credsDir, target: "/tmp/ro-creds", read_only: true },
        ],
      },
      "agent-scheduler": { ...commonNode, command: ["sleep", "infinity"] },
      accounting: { ...commonNode, command: ["sleep", "infinity"] },
      "native-auth": { ...commonNode, command: ["sleep", "infinity"] },
      "commerce-maintenance": { ...commonNode, command: ["sleep", "infinity"] },
      "crowdfunding-settler": { ...commonNode, command: ["sleep", "infinity"] },
      "deletion-worker": { ...commonNode, command: ["sleep", "infinity"] },
      edge: { ...commonNode, command: ["sleep", "infinity"] },
    },
    networks: {
      [networkName]: { external: true },
    },
  };
}

function createJwksAndTokens() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const kid = "verify-cold-start-key-1";
  const jwksPayload = JSON.stringify({ keys: [{ ...jwk, kid, use: "sig", alg: "RS256" }] });

  const signJwt = (claims) => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const data = `${header}.${body}`;
    const sig = createSign("RSA-SHA256").update(data).sign(privateKey).toString("base64url");
    return `${data}.${sig}`;
  };

  return { jwksPayload, signJwt };
}

function runExpectFail(cmd, args, label) {
  try {
    execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    const stderr = String(err.stderr || err.message || "").trim();
    const lines = stderr.split(/\r?\n/u).filter(Boolean);
    return { blocked: true, exitCode: err.status ?? 1, reason: lines.at(-1) || "NON_ZERO_EXIT" };
  }
  throw new Error(`EXPECTED_FAILURE_BUT_PASSED: ${label}`);
}

async function waitForHttp(url, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`HTTP_WAIT_TIMEOUT: ${url} (${lastError})`);
}

function httpsGetOverSni(port, path, hostHeader = "staging.fcztcx.com") {
  return new Promise((resolveReq, rejectReq) => {
    const socket = tlsConnect(
      { host: "127.0.0.1", port, servername: hostHeader, rejectUnauthorized: false },
      () => {
        socket.write(`GET ${path} HTTP/1.1\r\nHost: ${hostHeader}\r\nConnection: close\r\n\r\n`);
      },
    );
    const chunks = [];
    socket.on("data", (c) => chunks.push(c));
    socket.on("error", rejectReq);
    socket.on("end", () => {
      const raw = Buffer.concat(chunks);
      const sep = raw.indexOf("\r\n\r\n");
      if (sep < 0) return rejectReq(new Error("INVALID_HTTP_RESPONSE"));
      const headText = raw.subarray(0, sep).toString("utf8");
      const body = raw.subarray(sep + 4);
      const lines = headText.split("\r\n");
      const status = Number((lines[0] || "").split(" ")[1] || 0);
      const headers = {};
      for (const line of lines.slice(1)) {
        const idx = line.indexOf(":");
        if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      }
      resolveReq({ status, headers, body });
    });
  });
}

function runPsql(dbName, sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", PG_CONTAINER, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", PG_ADMIN_USER, "-d", dbName],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 20 * 1024 * 1024 },
  );
}

async function main() {
  const python = resolvePython();
  const workDir = mkdtempSync(join(tmpdir(), "ido-cold-start-20261210-"));
  const composeProject = `ido-cs-${randomBytes(4).toString("hex")}`;
  const dockerNet = `ido-net-${randomBytes(4).toString("hex")}`;
  const edgeContainer = `ido-edge-${randomBytes(4).toString("hex")}`;
  let jwksServer = null;
  let edgeProc = null;
  let composeStarted = false;
  let pgAttached = false;
  let recoveryDbCreated = false;
  const apiColdStartDb = `${PG_DB}_coldstart_api`;
  const recoveryDb = `${PG_DB}_recovery_drill`;
  const rollbackCloneDb = `${PG_DB}_sql_rollback_drill`;
  const report = { ok: false, checks: {} };

  try {
    // 1. Verify base image digest matches manifest.json
    const baseImageRef = `${MANIFEST.baseImage.repository}:${MANIFEST.baseImage.tag}`;
    const localDigest = execFileSync("docker", ["image", "inspect", baseImageRef, "--format", "{{.Id}}"], {
      encoding: "utf8",
    }).trim();
    assert.equal(localDigest, MANIFEST.baseImage.digest, "Local base image digest must match manifest.json");
    report.checks.baseImage = { ref: baseImageRef, digest: localDigest };

    // 2. Verify clean manifest + web assets
    const verifyRes = await verifyReleaseManifest({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, webDir: WEB_DIR, requireWebDir: true });
    assert.equal(verifyRes.ok, true);
    report.checks.manifestVerify = verifyRes;

    // 3. Tamper & Missing-File Rejection Drills (isolated temp copies; repo untouched!)
    const synthBasePath = join(workDir, "base-tamper.json");
    writeFileSync(synthBasePath, JSON.stringify({
      services: {
        api: { environment: { AGENT_APP_MEDIA_ORIGIN: "https://staging.fcztcx.com", AGENT_APP_MEDIA_PATH_PREFIX: "/mobile-candidate/app-api", AI_OPERATIONS_ENABLED: "false" } },
        "management-book": {}, "agent-scheduler": {}, accounting: {}, "native-auth": {}, "commerce-maintenance": {}, "crowdfunding-settler": {}, "deletion-worker": {}, edge: {},
      },
    }), "utf8");

    // 3a. Tampered SHA-256 on a server file
    const tamperDir = join(workDir, "tamper-sha");
    cpSync(BUNDLE_DIR, tamperDir, { recursive: true, filter: (src) => !src.endsWith("regression") });
    const tamperManifest = JSON.parse(readFileSync(join(tamperDir, "manifest.json"), "utf8"));
    const targetKey = "server/api/routes/trust-governance-routes.ts";
    tamperManifest.files[targetKey] = `${tamperManifest.files[targetKey].slice(0, 63)}${tamperManifest.files[targetKey].endsWith("0") ? "1" : "0"}`;
    writeFileSync(join(tamperDir, "manifest.json"), JSON.stringify(tamperManifest, null, 2), "utf8");
    const tamperVerifyFail = runExpectFail(process.execPath, [join(BUNDLE_DIR, "verify-manifest.mjs"), "--manifest", join(tamperDir, "manifest.json"), "--repo-root", REPO_ROOT, "--web-dir", WEB_DIR], "tampered-sha verify");
    const tamperComposeOut = join(workDir, "tamper-out.json");
    const tamperComposeFail = runExpectFail(python, ["-B", join(tamperDir, "release-compose.py"), synthBasePath, tamperComposeOut, "--repo-root", REPO_ROOT, "--web-dir", WEB_DIR], "tampered-sha compose");
    assert.equal(existsSync(tamperComposeOut), false);
    assert.match(tamperVerifyFail.reason, /MANIFEST_SHA256_MISMATCH/u);
    assert.match(tamperComposeFail.reason, /MANIFEST_SHA256_MISMATCH/u);

    // 3b. Missing server file
    const missingDir = join(workDir, "missing-file");
    cpSync(BUNDLE_DIR, missingDir, { recursive: true, filter: (src) => !src.endsWith("regression") });
    const missingManifest = JSON.parse(readFileSync(join(missingDir, "manifest.json"), "utf8"));
    missingManifest.files["server/api/routes/nonexistent-tamper-check.ts"] = "a".repeat(64);
    writeFileSync(join(missingDir, "manifest.json"), JSON.stringify(missingManifest, null, 2), "utf8");
    const missingVerifyFail = runExpectFail(process.execPath, [join(BUNDLE_DIR, "verify-manifest.mjs"), "--manifest", join(missingDir, "manifest.json"), "--repo-root", REPO_ROOT, "--web-dir", WEB_DIR], "missing-file verify");
    const missingComposeFail = runExpectFail(python, ["-B", join(missingDir, "release-compose.py"), synthBasePath, join(workDir, "missing-out.json"), "--repo-root", REPO_ROOT, "--web-dir", WEB_DIR], "missing-file compose");
    assert.match(missingVerifyFail.reason, /MANIFEST_FILE_MISSING/u);
    assert.match(missingComposeFail.reason, /MANIFEST_FILE_MISSING/u);

    // 3c. Tampered management-web static asset
    const badWebDir = join(workDir, "bad-web");
    cpSync(WEB_DIR, badWebDir, { recursive: true });
    writeFileSync(join(badWebDir, "index.html"), `${readFileSync(join(badWebDir, "index.html"), "utf8")}\n<!-- tampered -->`, "utf8");
    const badWebVerifyFail = runExpectFail(process.execPath, [join(BUNDLE_DIR, "verify-manifest.mjs"), "--manifest", MANIFEST_PATH, "--repo-root", REPO_ROOT, "--web-dir", badWebDir], "tampered-web verify");
    let loaderRejected = "";
    try {
      await loadManagementWeb(badWebDir, MANIFEST.managementWeb.manifestSha256, MANIFEST.managementWeb.origin);
    } catch (err) {
      loaderRejected = err instanceof Error ? err.message : String(err);
    }
    assert.equal(loaderRejected, "WEB_FILE_MISMATCH");
    report.checks.tamperDrills = {
      tamperedServerSha: { verify: tamperVerifyFail.reason, compose: tamperComposeFail.reason },
      missingServerFile: { verify: missingVerifyFail.reason, compose: missingComposeFail.reason },
      tamperedWebAsset: { verify: badWebVerifyFail.reason, loadManagementWeb: loaderRejected },
    };
    console.log("  [PASS] Tamper & missing-file rejection drills (3/3 blocked)");

    // 4. Start ephemeral local RS256 JWKS server for authenticated HTTP checks
    const { jwksPayload, signJwt } = createJwksAndTokens();
    jwksServer = createServer((req, res) => {
      if (req.url === "/certs") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(jwksPayload);
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise((r) => jwksServer.listen(0, "0.0.0.0", r));
    const jwksPort = jwksServer.address().port;

    // 5. Connect PG16 container onto isolated Docker network & create fresh DB for ordinary cold-start api
    execFileSync("docker", ["network", "create", dockerNet], { stdio: "ignore" });
    execFileSync("docker", ["network", "connect", dockerNet, PG_CONTAINER], { stdio: "ignore" });
    pgAttached = true;

    runPsql("postgres", `
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${apiColdStartDb}' AND pid <> pg_backend_pid();
      DROP DATABASE IF EXISTS ${apiColdStartDb};
      CREATE DATABASE ${apiColdStartDb};
    `);
    recoveryDbCreated = true;

    const consumerIssuer = `http://host.docker.internal:${jwksPort}/consumer`;
    const storeIssuer = `http://host.docker.internal:${jwksPort}/store`;
    const platformIssuer = `http://host.docker.internal:${jwksPort}/platform`;
    const nowSec = Math.floor(Date.now() / 1000);
    const consumerId = randomUUID();
    const consumerSub = consumerId;
    const storeSub = `cs-store-${randomUUID().slice(0, 8)}`;
    const platformSub = `cs-platform-${randomUUID().slice(0, 8)}`;
    const storeAccountId = managementAccountId("store", storeIssuer, storeSub);
    const platformAccountId = managementAccountId("platform", platformIssuer, platformSub);
    const storeId = randomUUID(), catId = randomUUID(), prodId = randomUUID(), varId = randomUUID(), pvId = randomUUID();
    const ordId = randomUUID(), fulId = randomUUID();

    const consumerJwt = signJwt({ sub: consumerSub, iss: consumerIssuer, aud: "ido-web", azp: "ido-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, name: "冷启动买家" });
    const storeJwt = signJwt({ sub: storeSub, iss: storeIssuer, aud: "ido-store-api", azp: "ido-store-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动店主" });
    const platformJwt = signJwt({ sub: platformSub, iss: platformIssuer, aud: "ido-platform-api", azp: "ido-platform-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动超管" });

    // 6. Render Compose override via ops/consumer-permissions-20261210/release-compose.py and cold-start api + management-book on OLD base image!
    const credsDir = join(workDir, "creds");
    mkdirSync(credsDir, { recursive: true });
    const mgmtReadUrlPath = join(credsDir, "management-read.url");
    const mgmtOpsUrlPath = join(credsDir, "management-operations.url");
    const rolePwd = PG_ROLE_PASS || PG_ADMIN_PASS;
    writeFileSync(mgmtReadUrlPath, `postgresql://ido_management_reader:${encodeURIComponent(rolePwd)}@${PG_CONTAINER}:5432/${PG_DB}`, "utf8");
    writeFileSync(mgmtOpsUrlPath, `postgresql://ido_management_operations:${encodeURIComponent(rolePwd)}@${PG_CONTAINER}:5432/${PG_DB}`, "utf8");

    const hmacKey = `synthetic-cold-start-hmac-${randomBytes(16).toString("hex")}`;
    const baseComposePath = join(workDir, "compose.base.json");
    const overrideComposePath = join(workDir, "compose.override.json");
    writeFileSync(baseComposePath, JSON.stringify(makeBaseCompose(dockerNet, PG_CONTAINER, apiColdStartDb, PG_DB, jwksPort, hmacKey, credsDir), null, 2), "utf8");

    execFileSync(python, ["-B", join(BUNDLE_DIR, "release-compose.py"), baseComposePath, overrideComposePath, "--repo-root", REPO_ROOT, "--web-dir", WEB_DIR], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const rendered = JSON.parse(readFileSync(overrideComposePath, "utf8"));
    assert.equal(rendered.services.api.volumes.length, Object.keys(MANIFEST.files).length);

    assert.equal(rendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DB_ROLE, "ido_management_operations");
    assert.equal(rendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE, "/run/ido-private/management-operations.url");

    // Replace production host tmpfs path on management-book with container-local 0600 file path for cross-OS rehearsal
    rendered.services["management-book"].volumes = rendered.services["management-book"].volumes.filter(
      (v) => v.target !== "/run/ido-private/management-operations.url",
    );
    rendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE = "/tmp/ido-private/management-operations.url";
    writeFileSync(overrideComposePath, JSON.stringify(rendered, null, 2), "utf8");

    execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "up", "-d", "api"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    composeStarted = true;

    const portOut = execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "port", "api", "8787"], {
      encoding: "utf8",
    }).trim();
    const apiPort = Number(portOut.split(":").pop());
    const apiBase = `http://127.0.0.1:${apiPort}`;

    // Wait for health & check readiness (api cold-starts migrations + 4 overlays from empty DB!)
    let healthRes;
    try {
      healthRes = await waitForHttp(`${apiBase}/api/health`);
    } catch (err) {
      const apiLogs = execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "logs", "api"], { encoding: "utf8" });
      throw new Error(`${err instanceof Error ? err.message : String(err)}\n--- api container logs ---\n${apiLogs}`, { cause: err });
    }
    assert.equal(healthRes.status, 200);
    const readyRes = await fetch(`${apiBase}/api/health/ready`);
    const readyJson = await readyRes.json();
    assert.equal(readyRes.status, 200, `Readiness failed: ${JSON.stringify(readyJson)}`);
    assert.equal(readyJson.status, "ready");
    console.log(`  [PASS] Cold-started api on old base image (${apiBase}) -> /api/health=200, /api/health/ready=200 (ready)`);

    // Seed synthetic OIDC principals & fixtures into apiColdStartDb + PG_DB (for recovery assertion)
    for (const targetDb of [apiColdStartDb, PG_DB]) {
      runPsql(targetDb, `
        INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES
          ('${consumerId}','${consumerSub}','${consumerIssuer}','consumer','冷启动买家','active'),
          ('${storeAccountId}','${storeSub}','${storeIssuer}','store','冷启动店主','active'),
          ('${platformAccountId}','${platformSub}','${platformIssuer}','platform','冷启动超管','active')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.account_roles(user_id,role,active,source) VALUES
          ('${consumerId}','consumer',true,'cold-start'),
          ('${storeAccountId}','merchant',true,'cold-start'),
          ('${platformAccountId}','admin',true,'cold-start')
        ON CONFLICT DO NOTHING;
        INSERT INTO public.stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) VALUES
          ('${storeId}','${storeAccountId}','冷启动测试店','cs-${storeId.slice(0, 8)}','merchant','active',now()+interval '180 days')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id,status) VALUES
          ('${storeAccountId}','store','${storeSub}','${storeIssuer}','冷启动店主','${storeId}','active'),
          ('${platformAccountId}','platform','${platformSub}','${platformIssuer}','冷启动超管',NULL,'active')
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES
          ('${platformAccountId}','super_admin','active','${platformAccountId}','cold-start')
        ON CONFLICT DO NOTHING;
        INSERT INTO public.product_categories(id,name,slug,allows_products,status) VALUES ('${catId}','冷启动类目','cs-cat-${catId.slice(0, 8)}',true,'active') ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.products(id,store_id,category_id,sku,name,category,base_price,price_version,status,brand_rights_current,ip_rights_current) VALUES
          ('${prodId}','${storeId}','${catId}','CS-SKU-1','冷启动卫衣','冷启动类目',199,'${pvId}','active',true,true)
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.product_variants(id,product_id,name,sku,price,price_version,stock) VALUES
          ('${varId}','${prodId}','默认','CS-V-1',199,'${pvId}',20)
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at) VALUES
          ('${ordId}','OD-CS-${ordId.slice(0, 6)}','${consumerId}','shipped','paid',199,199,'CNY','${randomUUID()}',repeat('a',64),now())
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal) VALUES
          ('${fulId}','${ordId}','${storeId}','冷启动测试店','shipped',199)
        ON CONFLICT (id) DO NOTHING;
      `);
    }

    // Probe representative authenticated routes across all 5 required areas
    const callApi = async (method, path, token, extraHeaders = {}, body = undefined) => {
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...extraHeaders,
        },
        body,
      });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    };

    const rnGet = await callApi("GET", "/api/account/trust", consumerJwt);
    assert.equal(rnGet.status, 200, `trust GET failed: ${JSON.stringify(rnGet)}`);
    assert.equal(rnGet.json.identity.level, "L1");
    assert.equal(rnGet.json.ai_quota.monthly_limit, 10);

    const rnConsentBlock = await callApi("POST", "/api/account/real-name/files", consumerJwt, { "content-type": "image/png" }, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(rnConsentBlock.status, 400);
    assert.equal(rnConsentBlock.json.code, "REAL_NAME_CONSENT_REQUIRED");

    const linkCheck = await callApi("GET", `/api/account/product-links/eligibility?product_ids=${prodId}`, consumerJwt);
    assert.equal(linkCheck.status, 200, `linkability failed: ${JSON.stringify(linkCheck)}`);
    assert.equal(linkCheck.json.items[0].can_link, false);

    const stagedList = await callApi("GET", `/api/after-sales/fulfillments/${fulId}/staged-evidence`, consumerJwt);
    assert.equal(stagedList.status, 200, `staged-evidence failed: ${JSON.stringify(stagedList)}`);
    assert.deepEqual(stagedList.json, []);

    const asList = await callApi("GET", "/api/after-sales", consumerJwt);
    assert.equal(asList.status, 200);

    const storeAuths = await callApi("GET", "/api/merchant/store/product-links/authorizations?limit=10", storeJwt, { "x-ido-identity-scope": "store" });
    assert.equal(storeAuths.status, 200, `store product-links failed: ${JSON.stringify(storeAuths)}`);
    assert.equal(storeAuths.json.has_more, false);

    const storeDash = await callApi("GET", "/api/merchant/overview", storeJwt, { "x-ido-identity-scope": "store" });
    assert.equal(storeDash.status, 200, `store overview failed: ${JSON.stringify(storeDash)}`);

    const platDash = await callApi("GET", "/api/admin/overview", platformJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(platDash.status, 200, `platform overview failed: ${JSON.stringify(platDash)}`);

    const platRn = await callApi("GET", "/api/admin/trust/real-name-verifications?status=all", platformJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(platRn.status, 200, `platform trust real-name failed: ${JSON.stringify(platRn)}`);

    report.checks.coldStartApiRoutes = {
      health: healthRes.status,
      ready: { status: readyRes.status, state: readyJson.status },
      realNameGet: { status: rnGet.status, level: rnGet.json.identity.level, monthlyLimit: rnGet.json.ai_quota.monthly_limit },
      realNameConsentBlock: { status: rnConsentBlock.status, code: rnConsentBlock.json.code },
      productLinkability: { status: linkCheck.status, canLink: linkCheck.json.items[0].can_link },
      afterSaleStagedEvidence: { status: stagedList.status, count: stagedList.json.length },
      afterSalesList: { status: asList.status },
      storeProductLinks: { status: storeAuths.status, hasMore: storeAuths.json.has_more },
      storeDashboard: { status: storeDash.status },
      platformDashboard: { status: platDash.status },
      platformRealNameQueue: { status: platRn.status },
    };
    console.log("  [PASS] Representative routes verified live on cold-started old base image (real-name, product-link, after-sales, store, platform)");

    // 7. Cold-start management-book on old base image (verifies restricted reader + operations startup self-check if PG_ROLE_PASS provided)
    if (PG_ROLE_PASS) {
      execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "up", "-d", "management-book"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      let mbReady = false;
      for (let i = 0; i < 30; i += 1) {
        const logs = execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "logs", "management-book"], { encoding: "utf8" });
        if (logs.includes("MANAGEMENT_BOOK_STARTED")) { mbReady = true; break; }
        if (logs.includes("MANAGEMENT_BOOK_START_FAILED")) throw new Error(`MANAGEMENT_BOOK_START_FAILED:\n${logs}`);
        await new Promise((r) => setTimeout(r, 300));
      }
      assert.equal(mbReady, true, "management-book did not report MANAGEMENT_BOOK_STARTED");
      report.checks.coldStartManagementBook = { started: true, roles: ["ido_management_reader", "ido_management_operations"] };
      console.log("  [PASS] Cold-started management-book on old base image (MANAGEMENT_BOOK_STARTED with restricted reader+operations)");
    }

    // 8. Cold-start edge gateway on old base image & read /manage/ static assets over TLS!
    const certTag = randomBytes(4).toString("hex");
    const certBundleRaw = execFileSync(
      "docker",
      [
        "exec",
        PG_CONTAINER,
        "sh",
        "-c",
        `openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/edge-${certTag}.key -out /tmp/edge-${certTag}.crt -days 1 -subj /CN=staging.fcztcx.com 2>/dev/null && cat /tmp/edge-${certTag}.key && echo '---CERT-SPLIT---' && cat /tmp/edge-${certTag}.crt && rm -f /tmp/edge-${certTag}.key /tmp/edge-${certTag}.crt`,
      ],
      { encoding: "utf8" },
    );
    const [certKeyPem, certPem] = certBundleRaw.split("---CERT-SPLIT---").map((s) => s.trim() + "\n");
    const edgeStdin = JSON.stringify({
      id: "34bcd68236c945dcaa6c181b1d505867",
      origin: "https://staging.fcztcx.com",
      key: certKeyPem,
      certificate: certPem,
    });
    edgeProc = spawn("docker", [
      "run", "--rm", "-i", "--name", edgeContainer,
      "-p", "0:8443",
      "-v", `${join(BUNDLE_DIR, "remote-edge.independent.mjs")}:/candidate-edge.mjs:ro`,
      "-v", `${WEB_DIR}:/candidate-management-web:ro`,
      baseImageRef, "node", "/candidate-edge.mjs",
    ], { stdio: ["pipe", "pipe", "pipe"] });
    edgeProc.stdin.write(edgeStdin);
    edgeProc.stdin.end();
    await new Promise((resolveReady, rejectReady) => {
      let buf = "";
      const timer = setTimeout(() => rejectReady(new Error(`EDGE_START_TIMEOUT: ${buf}`)), 15000);
      edgeProc.stdout.on("data", (d) => {
        buf += d.toString("utf8");
        if (buf.includes("CANDIDATE_EDGE_READY")) { clearTimeout(timer); resolveReady(); }
      });
      edgeProc.stderr.on("data", (d) => { buf += d.toString("utf8"); });
      edgeProc.once("exit", (code) => { clearTimeout(timer); rejectReady(new Error(`EDGE_EXITED_${code}: ${buf}`)); });
    });
    const edgePortOut = execFileSync("docker", ["port", edgeContainer, "8443/tcp"], { encoding: "utf8" }).trim().split(/\r?\n/u)[0];
    const edgePort = Number(edgePortOut.split(":").pop());
    const idxRes = await httpsGetOverSni(edgePort, "/manage/index.html");
    assert.equal(idxRes.status, 200);
    assert.equal(sha256(idxRes.body), MANIFEST.managementWeb.files["index.html"]);
    const storeSpaRes = await httpsGetOverSni(edgePort, "/manage/store");
    assert.equal(storeSpaRes.status, 200);
    const platSpaRes = await httpsGetOverSni(edgePort, "/manage/platform");
    assert.equal(platSpaRes.status, 200);
    const sampleJs = Object.keys(MANIFEST.managementWeb.files).find((k) => k.endsWith(".js"));
    const jsRes = await httpsGetOverSni(edgePort, `/manage/${sampleJs}`);
    assert.equal(jsRes.status, 200);
    assert.equal(sha256(jsRes.body), MANIFEST.managementWeb.files[sampleJs]);
    report.checks.coldStartEdgeWeb = {
      indexStatus: idxRes.status,
      indexBytes: idxRes.body.length,
      storeSpaStatus: storeSpaRes.status,
      platformSpaStatus: platSpaRes.status,
      sampleAsset: `/manage/${sampleJs}`,
      sampleAssetStatus: jsRes.status,
      sampleAssetShaMatchesManifest: true,
    };
    console.log(`  [PASS] Cold-started edge on old base image -> /manage/index.html (200), /manage/store (200), /manage/platform (200), /manage/${sampleJs} (200, SHA-256 matched)`);

    // 9. Isolated Environment Recovery Drill (Service rollback to 20261207 + DB backup/restore + SQL view rollback)
    // 9a. Service rollback: render historical 20261207 compose override cleanly (without modifying historical 20261207 scripts)
    const histDir = resolve(REPO_ROOT, "ops/consumer-permissions-20261207");
    const histOut = join(workDir, "rollback-20261207-compose.json");
    execFileSync(
      python,
      [
        "-B",
        "-c",
        "import sys, runpy; sys.path.insert(0, sys.argv[1]); sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')",
        histDir,
        join(histDir, "release-compose.py"),
        synthBasePath,
        histOut,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const histRendered = JSON.parse(readFileSync(histOut, "utf8"));
    assert.ok(histRendered.services.api.volumes.length > 0);

    // 9b. DB backup & isolated pg_restore + SQL rollback view teardown drill
    const dumpBytes = execFileSync("docker", ["exec", PG_CONTAINER, "pg_dump", "-U", PG_ADMIN_USER, "-Fc", PG_DB], {
      maxBuffer: 100 * 1024 * 1024,
    });
    runPsql("postgres", `
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${recoveryDb}', '${rollbackCloneDb}') AND pid <> pg_backend_pid();
      DROP DATABASE IF EXISTS ${recoveryDb};
      DROP DATABASE IF EXISTS ${rollbackCloneDb};
      CREATE DATABASE ${recoveryDb};
      CREATE DATABASE ${rollbackCloneDb};
    `);
    recoveryDbCreated = true;
    execFileSync("docker", ["exec", "-i", PG_CONTAINER, "pg_restore", "-U", PG_ADMIN_USER, "-d", recoveryDb, "--no-owner", "--no-privileges"], {
      input: dumpBytes,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 100 * 1024 * 1024,
    });
    execFileSync("docker", ["exec", "-i", PG_CONTAINER, "pg_restore", "-U", PG_ADMIN_USER, "-d", rollbackCloneDb], {
      input: dumpBytes,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 100 * 1024 * 1024,
    });
    const restoredCount = runPsql(recoveryDb, "SELECT count(*) FROM public.stores WHERE id = '" + storeId + "';").trim();
    assert.ok(restoredCount.includes("1"), `Expected restored store row in ${recoveryDb}, got ${restoredCount}`);
    // Execute rollback-management-book-reads.sql on rollbackCloneDb to verify clean view teardown
    const rollbackSql = readFileSync(resolve(REPO_ROOT, "ops/consumer-web-runtime-20261206/rollback-management-book-reads.sql"), "utf8");
    execFileSync(
      "docker",
      [
        "exec", "-i", PG_CONTAINER, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
        "-v", `expected_db=${rollbackCloneDb}`,
        "-v", "management_role=ido_management_reader",
        "-U", PG_ADMIN_USER, "-d", rollbackCloneDb,
      ],
      {
        input: rollbackSql,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const viewGone = runPsql(rollbackCloneDb, "SELECT to_regclass('ido_platform_book.order_after_sale_summaries') IS NULL AS gone;").trim();
    assert.ok(viewGone.includes("t"), `Expected order_after_sale_summaries dropped after rollback SQL, got ${viewGone}`);
    report.checks.recoveryDrill = {
      serviceRollbackCompose20261207: { rendered: true, apiMounts: histRendered.services.api.volumes.length },
      pgDumpBytes: dumpBytes.length,
      pgRestoreVerified: true,
      rollbackManagementBookViewsVerified: true,
    };
    console.log(`  [PASS] Isolated recovery drill (20261207 compose rollback + pg_dump/pg_restore ${dumpBytes.length} bytes + rollback-management-book-reads.sql)`);

    report.ok = true;
    console.log("\n=== COLD-START MOUNT & RECOVERY DRILL SUMMARY ===");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (edgeProc) {
      try { execFileSync("docker", ["rm", "-f", edgeContainer], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (composeStarted) {
      try {
        execFileSync("docker", ["compose", "-p", composeProject, "down", "-v", "--remove-orphans"], { stdio: "ignore" });
      } catch { /* ignore */ }
    }
    if (pgAttached) {
      try { execFileSync("docker", ["network", "disconnect", "-f", dockerNet, PG_CONTAINER], { stdio: "ignore" }); } catch { /* ignore */ }
      try { execFileSync("docker", ["network", "rm", dockerNet], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (recoveryDbCreated) {
      try {
        runPsql("postgres", `
          SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${apiColdStartDb}', '${recoveryDb}', '${rollbackCloneDb}') AND pid <> pg_backend_pid();
          DROP DATABASE IF EXISTS ${apiColdStartDb};
          DROP DATABASE IF EXISTS ${recoveryDb};
          DROP DATABASE IF EXISTS ${rollbackCloneDb};
        `);
      } catch { /* ignore */ }
    }
    if (jwksServer) {
      await new Promise((r) => jwksServer.close(() => r()));
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("\n[COLD-START MOUNT VERIFICATION FAILED]\n", err);
  process.exit(1);
});
