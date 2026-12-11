import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createSign, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
const PG_ROLE_PASS = process.env.PG16_ROLE_PASSWORD || "VerifyRolePass_20261210_Local";
const PG_DB = process.env.PG16_VERIFY_DB || "ido_verify_20261210";
const WEB_DIR = resolve(REPO_ROOT, process.env.MANAGEMENT_WEB_DIR || ".tmp/management-web-20261210");
const PRE_UPGRADE_DUMP = resolve(REPO_ROOT, process.env.PRE_UPGRADE_DUMP_PATH || ".tmp/pre-upgrade-1a3a8b14a.dump");
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";

const HISTORICAL_20261207_PINNED = Object.freeze({
  archiveFileName: "ido-permissions-b746f48dbb09c095.zip",
  archiveSha256: "b746f48dbb09c0957e9b019545aedb7230f23eefc7d717e9dd77ab47efe8008b",
  gatewaySha256: "7c8eb2073db7d92af487ebdea93e7ae82183e56bc24b86e6b83a258dccc5ad21",
  manifestSha256: "eb1d511976cd34d4453f5c063249852274d3ae01244e3328cf6ccb7e65f29c39",
  webManifestSha256: "9f7be1742c95c4fe8dc6f584db6859735e170f7c5cce364c20dd190ad0ed3cb6",
  indexHtmlSha256: "7d374e44b045f1d2105b2ca5c539210c1446b5a2415dc580028c1f83f090f63f",
  staticFileCount: 58,
  managementOrigin: "https://staging.fcztcx.com",
});

const S3_DUMMY = Object.freeze({
  endpoint: "https://s3.verify.invalid/",
  region: "cn-shenzhen",
  bucket: "ido-verify-private",
  expectedOwner: "123456789012",
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function computeS3StorageIdentity(endpoint) {
  const canonical = JSON.stringify([
    "ai-private-s3-v1",
    new URL(endpoint).origin,
    S3_DUMMY.region,
    S3_DUMMY.bucket,
    S3_DUMMY.expectedOwner,
    "path-style",
    "ai-private-results/{userId}/{generationId}/{sha256}.{extension}",
  ]);
  return `s3-v1:${sha256(canonical)}`;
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

function generateTlsCertViaPgContainer() {
  const tag = randomBytes(4).toString("hex");
  const script = [
    `cat <<'EOF' > /tmp/san-${tag}.cnf`,
    "[req]",
    "distinguished_name=dn",
    "x509_extensions=v3_req",
    "prompt=no",
    "[dn]",
    "CN=staging.fcztcx.com",
    "[v3_req]",
    "basicConstraints=CA:TRUE",
    "subjectAltName=DNS:staging.fcztcx.com,DNS:mock-oidc-s3,DNS:host.docker.internal,IP:127.0.0.1",
    "EOF",
    `openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/tls-${tag}.key -out /tmp/tls-${tag}.crt -days 1 -config /tmp/san-${tag}.cnf 2>/dev/null`,
    `cat /tmp/tls-${tag}.key && echo '---CERT-SPLIT---' && cat /tmp/tls-${tag}.crt`,
    `rm -f /tmp/san-${tag}.cnf /tmp/tls-${tag}.key /tmp/tls-${tag}.crt`,
  ].join("\n");
  const raw = execFileSync("docker", ["exec", PG_CONTAINER, "sh", "-c", script], { encoding: "utf8" });
  const [keyPem, certPem] = raw.split("---CERT-SPLIT---").map((s) => s.trim() + "\n");
  return { keyPem, certPem };
}

function writeSyntheticRuntimeFixtures(credsDir, targetDb, releaseSha, submissionScope, certPem) {
  mkdirSync(credsDir, { recursive: true });
  writeFileSync(join(credsDir, "jwks-ca.crt"), certPem, "utf8");
  writeFileSync(
    join(credsDir, "management-read.url"),
    `postgresql://ido_management_reader:${encodeURIComponent(PG_ROLE_PASS)}@${PG_CONTAINER}:5432/${targetDb}`,
    "utf8",
  );
  writeFileSync(
    join(credsDir, "management-operations.url"),
    `postgresql://ido_management_operations:${encodeURIComponent(PG_ROLE_PASS)}@${PG_CONTAINER}:5432/${targetDb}`,
    "utf8",
  );

  // Synthetic external-accounting IPC token (zero real credentials or payment private keys)
  const paymentToken = randomBytes(36).toString("base64url");
  writeFileSync(join(credsDir, "payment.token"), `${paymentToken}\n`, "utf8");
  writeFileSync(
    join(credsDir, "accounting-stub.mjs"),
    `import { chmodSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
const sock = "/tmp/ido-sock/payment.sock";
const token = ${JSON.stringify(paymentToken)};
const payload = JSON.stringify({ workerReady: true, release: ${JSON.stringify(releaseSha)}, database: ${JSON.stringify(targetDb)}, role: "ido_alipay_accounting" });
try { unlinkSync(sock); } catch {}
const srv = createServer((req, res) => {
  if (req.headers["x-ido-accounting-channel"] !== token) { res.writeHead(403).end(); return; }
  if (req.method === "GET" && req.url === "/ready") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(payload);
    return;
  }
  res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ code: "PAYMENT_STUB" }));
});
srv.listen(sock, () => { chmodSync(sock, 0o660); console.log("ACCOUNTING_STUB_READY"); });
`,
    "utf8",
  );

  const edgeContract = JSON.stringify({
    format: "ido-designer-edge-contract-v1",
    sourceCommit: releaseSha,
    submissionScope,
    schema: "0149_ai_experience_admission",
    api: { host: "0.0.0.0", port: 8787, publishedPorts: [] },
    edge: { host: "127.0.0.1", port: 18443, admission: "required" },
  });
  writeFileSync(join(credsDir, "designer-edge-contract.json"), edgeContract, "utf8");
  return { edgeContract, edgeContractSha256: sha256(Buffer.from(edgeContract, "utf8")) };
}

function makeRestrictedBaseCompose({
  networkName,
  dbHost,
  targetDb,
  mockOrigin,
  hmacKey,
  credsDir,
  sockVolName,
  releaseSha,
  submissionScope,
  edgeContractSha256,
  publishApiPort = false,
  extraServerVolumes = [],
}) {
  const baseImg = `${MANIFEST.baseImage.repository}:${MANIFEST.baseImage.tag}`;
  const consumerIssuer = `${mockOrigin}/consumer`;
  const storeIssuer = `${mockOrigin}/store`;
  const platformIssuer = `${mockOrigin}/platform`;
  const jwksUrl = `${mockOrigin}/certs`;
  const webDbUrl = `postgresql://ido_consumer_web:${encodeURIComponent(PG_ROLE_PASS)}@${dbHost}:5432/${targetDb}`;
  const s3Endpoint = `${mockOrigin}/`;
  const storageIdentity = computeS3StorageIdentity(s3Endpoint);

  const commonNode = {
    image: baseImg,
    networks: [networkName],
  };

  return {
    services: {
      api: {
        ...commonNode,
        command: [
          "sh",
          "-c",
          [
            "mkdir -p /tmp/ido-private && chmod 700 /tmp/ido-private",
            "cp /tmp/ro-creds/payment.token /tmp/ido-private/payment.token",
            "chmod 600 /tmp/ido-private/payment.token",
            "exec node server/candidates/agent-app-api-entry.mjs",
          ].join(" && "),
        ],
        ...(publishApiPort ? { ports: ["0:8787"] } : {}),
        environment: {
          NODE_ENV: "production",
          NODE_EXTRA_CA_CERTS: "/tmp/ro-creds/jwks-ca.crt",
          APP_RUNTIME_MODE: "staging",
          APP_ENV: "staging",
          SKIP_LOCAL_ENV_FILE: "true",
          APP_RELEASE_SHA: releaseSha,
          APP_SCHEMA_VERSION: "0149_ai_experience_admission",
          API_HOST: "0.0.0.0",
          API_PORT: "8787",
          APP_ORIGIN: "https://staging.fcztcx.com",
          DATABASE_URL: webDbUrl,
          WEB_CONSUMER_IDENTITY_SYNC: "restricted-v1",
          MANAGEMENT_READ_SOCKET: "/tmp/ido-sock/management.sock",
          MANAGEMENT_SUPERVISION_ENABLED: "true",
          MANAGEMENT_ACCOUNTS_ENABLED: "true",
          AGENT_APP_MEDIA_ORIGIN: "https://staging.fcztcx.com",
          AGENT_APP_MEDIA_PATH_PREFIX: "/mobile-candidate/app-api",
          CANDIDATE_AGENT_APP_API_ENABLED: "local-acceptance-only",
          CANDIDATE_AGENT_APP_ENABLED: "local-acceptance-only",
          CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED: "local-acceptance-only",
          CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: "display-products-0149",
          CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE: "staging-edge-0149",
          CANDIDATE_DESIGNER_ORDERS_ENABLED: "local-acceptance-only",
          CANDIDATE_DESIGNER_ORDER_API_ENABLED: "local-acceptance-only",
          CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: "alipay-edge-acceptance",
          CANDIDATE_PRIVATE_OPERATIONS_SCOPE: submissionScope,
          DESIGNER_DEPLOYMENT_CONTRACT_PATH: "/tmp/ido-sock/designer-edge-contract.json",
          DESIGNER_DEPLOYMENT_CONTRACT_SHA256: edgeContractSha256,
          PAYMENT_RUNTIME_MODE: "external",
          PAYMENT_RUNTIME_DATABASE: targetDb,
          PAYMENT_RUNTIME_DB_ROLE: "ido_alipay_accounting",
          PAYMENT_RUNTIME_SOCKET: "/tmp/ido-sock/payment.sock",
          PAYMENT_RUNTIME_TOKEN_FILE: "/tmp/ido-private/payment.token",
          AGENT_APP_DESIGNER_ENABLED: "true",
          AGENT_APP_TRY_ON_ENABLED: "true",
          AGENT_APP_HELD_ADJUDICATION_ENABLED: "true",
          AGENT_APP_TRY_ON_V2_ENABLED: "true",
          DISPLAY_PRODUCTS_ENABLED: "true",
          VEHICLE_DISPLAY_ENABLED: "true",
          CREATIVE_MATERIALS_ENABLED: "true",
          DESIGNER_ORDERS_DATABASE_URL: webDbUrl,
          DESIGNER_ORDERS_IDENTITY_DOMAIN: "consumer",
          DESIGNER_ORDERS_OIDC_ISSUER_URL: consumerIssuer,
          DESIGNER_ORDERS_OIDC_AUDIENCE: "ido-web",
          DESIGNER_ORDERS_OIDC_JWKS_URL: jwksUrl,
          DESIGNER_ORDERS_STORAGE_PROVIDER: "s3",
          DESIGNER_ORDERS_S3_ENDPOINT: s3Endpoint,
          DESIGNER_ORDERS_S3_REGION: S3_DUMMY.region,
          DESIGNER_ORDERS_S3_BUCKET: S3_DUMMY.bucket,
          DESIGNER_ORDERS_S3_EXPECTED_OWNER: S3_DUMMY.expectedOwner,
          DESIGNER_ORDERS_S3_TIMEOUT_MS: "5000",
          DESIGNER_ORDERS_S3_ACCESS_KEY_ID: "SYNTHVERIFYACCESSKEY1",
          DESIGNER_ORDERS_S3_SECRET_ACCESS_KEY: "SynthVerifySecretKey0123456789abcdef",
          DESIGNER_ORDERS_STORAGE_IDENTITY: storageIdentity,
          AGENT_APP_STORAGE_IDENTITY: storageIdentity,
          AI_OPERATIONS_ENABLED: "false",
          AI_ENGINE_ENABLED: "false",
          AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false",
          AI_INLINE_WORKER: "false",
          OBSERVABILITY_INLINE_WORKER: "false",
          PAYMENT_QUERY_INLINE_WORKER: "false",
          REFUND_COMMAND_INLINE_WORKER: "false",
          COMMERCE_MAINTENANCE_INLINE_WORKER: "false",
          CROWDFUNDING_ENABLED: "false",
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
        volumes: [
          { type: "bind", source: credsDir, target: "/tmp/ro-creds", read_only: true },
          { type: "volume", source: sockVolName, target: "/tmp/ido-sock" },
          ...extraServerVolumes,
        ],
      },
      "management-book": {
        ...commonNode,
        command: [
          "sh",
          "-c",
          "mkdir -p /tmp/ido-private && chmod 700 /tmp/ido-private && cp /tmp/ro-creds/management-read.url /tmp/ido-private/management-read.url && cp /tmp/ro-creds/management-operations.url /tmp/ido-private/management-operations.url && chmod 600 /tmp/ido-private/*.url && exec node server/management-book.mjs",
        ],
        environment: {
          NODE_ENV: "production",
          NODE_EXTRA_CA_CERTS: "/tmp/ro-creds/jwks-ca.crt",
          MANAGEMENT_READ_DATABASE: targetDb,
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
          { type: "volume", source: sockVolName, target: "/tmp/ido-sock" },
          ...extraServerVolumes,
        ],
      },
      "agent-scheduler": { ...commonNode, command: ["sleep", "infinity"] },
      accounting: {
        ...commonNode,
        command: ["node", "/tmp/ro-creds/accounting-stub.mjs"],
        volumes: [
          { type: "bind", source: credsDir, target: "/tmp/ro-creds", read_only: true },
          { type: "volume", source: sockVolName, target: "/tmp/ido-sock" },
        ],
      },
      "native-auth": { ...commonNode, command: ["sleep", "infinity"] },
      "commerce-maintenance": { ...commonNode, command: ["sleep", "infinity"] },
      "crowdfunding-settler": { ...commonNode, command: ["sleep", "infinity"] },
      "deletion-worker": { ...commonNode, command: ["sleep", "infinity"] },
      edge: { ...commonNode, command: ["sleep", "infinity"] },
    },
    volumes: {
      [sockVolName]: { external: true },
    },
    networks: {
      [networkName]: { external: true },
    },
  };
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

function httpsRequestOverSni(port, method, path, extraHeaders = {}, body = undefined, hostHeader = "staging.fcztcx.com") {
  const bodyBuf = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(body);
  return new Promise((resolveReq, rejectReq) => {
    const socket = tlsConnect(
      { host: "127.0.0.1", port, servername: hostHeader, rejectUnauthorized: false },
      () => {
        const hdrs = [
          `${method} ${path} HTTP/1.1`,
          `Host: ${hostHeader}`,
          "Connection: close",
          ...(bodyBuf ? [`Content-Length: ${bodyBuf.length}`] : []),
          ...Object.entries(extraHeaders).map(([k, v]) => `${k}: ${v}`),
          "",
          "",
        ].join("\r\n");
        socket.write(hdrs);
        if (bodyBuf && bodyBuf.length > 0) socket.write(bodyBuf);
      },
    );
    const chunks = [];
    socket.on("data", (c) => chunks.push(c));
    socket.on("error", rejectReq);
    socket.on("end", () => {
      const raw = Buffer.concat(chunks);
      const sep = raw.indexOf("\r\n\r\n");
      if (sep < 0) return rejectReq(new Error(`INVALID_HTTP_RESPONSE: ${raw.toString("utf8").slice(0, 200)}`));
      const headText = raw.subarray(0, sep).toString("utf8");
      const respBody = raw.subarray(sep + 4);
      const lines = headText.split("\r\n");
      const status = Number((lines[0] || "").split(" ")[1] || 0);
      const headers = {};
      for (const line of lines.slice(1)) {
        const idx = line.indexOf(":");
        if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      }
      resolveReq({ status, headers, body: respBody });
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

async function waitForManagementBook(composeProject, baseComposePath, overrideComposePath) {
  for (let i = 0; i < 40; i += 1) {
    const logs = execFileSync(
      "docker",
      ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "logs", "management-book"],
      { encoding: "utf8" },
    );
    if (logs.includes("MANAGEMENT_BOOK_STARTED")) return;
    if (logs.includes("MANAGEMENT_BOOK_START_FAILED")) throw new Error(`MANAGEMENT_BOOK_START_FAILED:\n${logs}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  const logs = execFileSync(
    "docker",
    ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "logs", "management-book"],
    { encoding: "utf8" },
  );
  throw new Error(`MANAGEMENT_BOOK_START_TIMEOUT:\n${logs}`);
}

function parseCliHistoricalArchive(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--historical-archive" || arg === "--historical-zip") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`HISTORICAL_ARCHIVE_ARG_MISSING: ${arg} requires a file or directory path`);
      }
      return next;
    }
    if (arg.startsWith("--historical-archive=")) return arg.slice("--historical-archive=".length);
    if (arg.startsWith("--historical-zip=")) return arg.slice("--historical-zip=".length);
  }
  return process.env.HISTORICAL_20261207_ARCHIVE || process.env.HISTORICAL_20261207_ZIP || null;
}

function findArchiveByDigestInDir(rootDir, expectedSha256, maxDepth = 4, depth = 0) {
  if (!existsSync(rootDir) || depth > maxDepth) return null;
  for (const name of readdirSync(rootDir).sort()) {
    const abs = join(rootDir, name);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      const found = findArchiveByDigestInDir(abs, expectedSha256, maxDepth, depth + 1);
      if (found) return found;
    } else if (st.isFile() && name.toLowerCase().endsWith(".zip")) {
      const digest = sha256(readFileSync(abs));
      if (digest === expectedSha256) return abs;
    }
  }
  return null;
}

function verifyHistoricalArchiveBytes(bytes, label = "historical archive") {
  const actualSha256 = sha256(bytes);
  if (actualSha256 !== HISTORICAL_20261207_PINNED.archiveSha256) {
    throw new Error(
      `HISTORICAL_ARCHIVE_SHA256_MISMATCH (${label}): expected=${HISTORICAL_20261207_PINNED.archiveSha256} actual=${actualSha256}`,
    );
  }
  return actualSha256;
}

function resolveAuthenticHistoricalArchive(argv) {
  const explicit = parseCliHistoricalArchive(argv);
  const candidates = explicit
    ? [resolve(process.cwd(), explicit)]
    : [resolve(REPO_ROOT, ".tmp", HISTORICAL_20261207_PINNED.archiveFileName)];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) {
      if (explicit) {
        throw new Error(`HISTORICAL_ARCHIVE_NOT_FOUND: path does not exist (${candidate})`);
      }
      continue;
    }
    const st = lstatSync(candidate);
    if (st.isDirectory()) {
      const found = findArchiveByDigestInDir(candidate, HISTORICAL_20261207_PINNED.archiveSha256);
      if (!found) {
        throw new Error(
          `HISTORICAL_ARCHIVE_NOT_FOUND: no ZIP matching SHA-256 ${HISTORICAL_20261207_PINNED.archiveSha256} found under directory`,
        );
      }
      const bytes = readFileSync(found);
      return { path: found, sha256: verifyHistoricalArchiveBytes(bytes, HISTORICAL_20261207_PINNED.archiveFileName), bytes: bytes.length };
    }
    if (st.isFile()) {
      const bytes = readFileSync(candidate);
      return { path: candidate, sha256: verifyHistoricalArchiveBytes(bytes, HISTORICAL_20261207_PINNED.archiveFileName), bytes: bytes.length };
    }
  }

  throw new Error(
    `HISTORICAL_ARCHIVE_REQUIRED: supply authentic ${HISTORICAL_20261207_PINNED.archiveFileName} `
    + `(SHA-256 ${HISTORICAL_20261207_PINNED.archiveSha256}) via --historical-archive <path> `
    + `or HISTORICAL_20261207_ARCHIVE=<path> (or place it at .tmp/${HISTORICAL_20261207_PINNED.archiveFileName})`,
  );
}

function extractHistoricalZipSafe(python, zipPath, destDir) {
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  const pyExtract = [
    "import os, sys, zipfile",
    "zpath, outdir = sys.argv[1], os.path.abspath(sys.argv[2])",
    "with zipfile.ZipFile(zpath, 'r') as zf:",
    "  for info in zf.infolist():",
    "    name = info.filename.replace('\\\\', '/')",
    "    if name.startswith('/') or '..' in name.split('/'):",
    "      raise SystemExit('ZIP_PATH_TRAVERSAL:' + name)",
    "    if (info.external_attr >> 16) & 0o170000 == 0o120000:",
    "      raise SystemExit('ZIP_SYMLINK_FORBIDDEN:' + name)",
    "    target = os.path.abspath(os.path.join(outdir, name))",
    "    if target != outdir and not target.startswith(outdir + os.sep):",
    "      raise SystemExit('ZIP_TARGET_ESCAPE:' + name)",
    "    if info.is_dir():",
    "      os.makedirs(target, exist_ok=True)",
    "    else:",
    "      os.makedirs(os.path.dirname(target), exist_ok=True)",
    "      with zf.open(info, 'r') as src, open(target, 'wb') as dst:",
    "        dst.write(src.read())",
  ].join("\n");
  execFileSync(python, ["-B", "-c", pyExtract, zipPath, destDir], { stdio: ["ignore", "pipe", "pipe"] });
}

async function main() {
  const python = resolvePython();
  const historicalArchive = resolveAuthenticHistoricalArchive(process.argv.slice(2));
  // Fail-closed self-check: tampered ZIP bytes MUST always fail verification
  assert.throws(
    () => verifyHistoricalArchiveBytes(Buffer.from("tampered-historical-archive"), "tamper-self-check"),
    /HISTORICAL_ARCHIVE_SHA256_MISMATCH/u,
  );
  const workDir = mkdtempSync(join(tmpdir(), "ido-cold-start-20261210-"));
  const archiveDir = resolve(REPO_ROOT, `.tmp/rb-1a3a8b14a-${randomBytes(4).toString("hex")}`);
  const composeProject = `ido-cs-${randomBytes(4).toString("hex")}`;
  const rollbackProject = `ido-rb-${randomBytes(4).toString("hex")}`;
  const dockerNet = `ido-net-${randomBytes(4).toString("hex")}`;
  const edgeContainer = `ido-edge-${randomBytes(4).toString("hex")}`;
  const rbEdgeContainer = `ido-rb-edge-${randomBytes(4).toString("hex")}`;
  const mockContainer = `ido-mock-${randomBytes(4).toString("hex")}`;
  const mainSockVol = `${composeProject}_sock`;
  const rbSockVol = `${rollbackProject}_sock`;
  const createdSockVols = [];
  const prepareSocketVolume = (volName, imageRef, contractJson) => {
    execFileSync("docker", ["volume", "create", volName], { stdio: "ignore" });
    createdSockVols.push(volName);
    execFileSync("docker", [
      "run", "--rm", "-i", "-u", "0", "-v", `${volName}:/tmp/ido-sock`, imageRef,
      "sh", "-c", "chown 1000:1000 /tmp/ido-sock && chmod 700 /tmp/ido-sock && cat > /tmp/ido-sock/designer-edge-contract.json && chown 0:0 /tmp/ido-sock/designer-edge-contract.json && chmod 444 /tmp/ido-sock/designer-edge-contract.json",
    ], {
      input: contractJson,
      stdio: ["pipe", "pipe", "pipe"],
    });
  };
  let mockStarted = false;
  let edgeProc = null;
  let rbEdgeProc = null;
  let composeStarted = false;
  let rollbackComposeStarted = false;
  let pgAttached = false;
  let extraDbsCreated = false;
  const rollbackPreUpgradeDb = `${PG_DB}_rollback_1a3a8b14a`;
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

    // 2. Verify clean manifest + web assets (and assert LF-only 772-byte index.html!)
    const verifyRes = await verifyReleaseManifest({ manifestPath: MANIFEST_PATH, repoRoot: REPO_ROOT, webDir: WEB_DIR, requireWebDir: true });
    assert.equal(verifyRes.ok, true);
    const builtIndexBytes = readFileSync(join(WEB_DIR, "index.html"));
    assert.equal(builtIndexBytes.includes(0x0d), false, "index.html MUST be LF-only (zero CR bytes) across LF & CRLF checkouts");
    assert.equal(builtIndexBytes.length, 772, `Expected canonical 772-byte LF index.html, got ${builtIndexBytes.length}`);
    const newGatewayLfSha256 = sha256(Buffer.from(readFileSync(join(BUNDLE_DIR, "remote-edge.independent.mjs"), "utf8").replace(/\r\n/g, "\n"), "utf8"));
    report.checks.manifestVerify = {
      ...verifyRes,
      newManifestSha256: sha256(Buffer.from(readFileSync(MANIFEST_PATH, "utf8").replace(/\r\n/g, "\n"), "utf8")),
      newGatewaySha256: newGatewayLfSha256,
      newWebManifestSha256: MANIFEST.managementWeb.manifestSha256,
      newIndexHtmlSha256: sha256(builtIndexBytes),
      indexHasZeroCr: true,
    };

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

    // 4. Create isolated Docker network, attach PG16, and start in-network HTTPS RS256 JWKS + S3 preflight server (no host firewall dependency!)
    execFileSync("docker", ["network", "create", dockerNet], { stdio: "ignore" });
    execFileSync("docker", ["network", "connect", dockerNet, PG_CONTAINER], { stdio: "ignore" });
    pgAttached = true;

    const { keyPem: tlsKeyPem, certPem: tlsCertPem } = generateTlsCertViaPgContainer();
    const { jwksPayload, signJwt } = createJwksAndTokens();
    const mockDir = join(workDir, "mock-oidc-s3");
    mkdirSync(mockDir, { recursive: true });
    writeFileSync(join(mockDir, "tls.key"), tlsKeyPem, "utf8");
    writeFileSync(join(mockDir, "tls.crt"), tlsCertPem, "utf8");
    writeFileSync(join(mockDir, "jwks.json"), jwksPayload, "utf8");
    writeFileSync(
      join(mockDir, "server.mjs"),
      `import { readFileSync } from "node:fs";
import { createServer } from "node:https";
const key = readFileSync("/mock/tls.key");
const cert = readFileSync("/mock/tls.crt");
const jwks = readFileSync("/mock/jwks.json", "utf8");
const bucket = ${JSON.stringify(S3_DUMMY.bucket)};
const expectedOwner = ${JSON.stringify(S3_DUMMY.expectedOwner)};
createServer({ key, cert }, (req, res) => {
  const url = new URL(req.url || "/", "https://mock-oidc-s3:8443");
  console.log("REQ", req.method, req.url, "owner=" + String(req.headers["x-amz-expected-bucket-owner"] || ""));
  if (url.pathname === "/certs") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(jwks);
    return;
  }
  if (url.pathname.replace(/\\/+$/u, "") === "/" + bucket) {
    if (String(req.headers["x-amz-expected-bucket-owner"] || "") !== expectedOwner) {
      res.writeHead(403, { "content-type": "application/xml" });
      res.end("<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>");
      return;
    }
    if (url.searchParams.has("publicAccessBlock")) {
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<PublicAccessBlockConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><BlockPublicAcls>true</BlockPublicAcls><IgnorePublicAcls>true</IgnorePublicAcls><BlockPublicPolicy>true</BlockPublicPolicy><RestrictPublicBuckets>true</RestrictPublicBuckets></PublicAccessBlockConfiguration>');
      return;
    }
    if (url.searchParams.has("ownershipControls")) {
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<OwnershipControls xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Rule><ObjectOwnership>BucketOwnerEnforced</ObjectOwnership></Rule></OwnershipControls>');
      return;
    }
    if (url.searchParams.has("policyStatus")) {
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<PolicyStatus xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsPublic>false</IsPublic></PolicyStatus>');
      return;
    }
    if (url.searchParams.has("versioning")) {
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/>');
      return;
    }
  }
  res.writeHead(404).end();
}).listen(8443, "0.0.0.0", () => console.log("MOCK_OIDC_S3_READY"));
`,
      "utf8",
    );
    execFileSync("docker", [
      "run", "-d", "--name", mockContainer,
      "--network", dockerNet, "--network-alias", "mock-oidc-s3",
      "-v", `${mockDir}:/mock:ro`,
      baseImageRef, "node", "/mock/server.mjs",
    ], { stdio: ["ignore", "pipe", "pipe"] });
    mockStarted = true;
    const mockDeadline = Date.now() + 10000;
    while (Date.now() < mockDeadline) {
      const mlogs = execFileSync("docker", ["logs", mockContainer], { encoding: "utf8" });
      if (mlogs.includes("MOCK_OIDC_S3_READY")) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    const mockOrigin = "https://mock-oidc-s3:8443";
    const consumerIssuer = `${mockOrigin}/consumer`;
    const storeIssuer = `${mockOrigin}/store`;
    const platformIssuer = `${mockOrigin}/platform`;
    const nowSec = Math.floor(Date.now() / 1000);
    const consumerId = randomUUID();
    const consumerSub = consumerId;
    const storeSub = `cs-store-${randomUUID().slice(0, 8)}`;
    const platSuperSub = `cs-plat-super-${randomUUID().slice(0, 8)}`;
    const platAudSub = `cs-plat-aud-${randomUUID().slice(0, 8)}`;
    const platFinSub = `cs-plat-fin-${randomUUID().slice(0, 8)}`;
    const platOrdSub = `cs-plat-ord-${randomUUID().slice(0, 8)}`;
    const platMerchRevSub = `cs-plat-mrev-${randomUUID().slice(0, 8)}`;

    const storeAccountId = managementAccountId("store", storeIssuer, storeSub);
    const platSuperId = managementAccountId("platform", platformIssuer, platSuperSub);
    const platAudId = managementAccountId("platform", platformIssuer, platAudSub);
    const platFinId = managementAccountId("platform", platformIssuer, platFinSub);
    const platOrdId = managementAccountId("platform", platformIssuer, platOrdSub);
    const platMerchRevId = managementAccountId("platform", platformIssuer, platMerchRevSub);

    const storeId = randomUUID(), catId = randomUUID(), prodId = randomUUID(), varId = randomUUID(), pvId = randomUUID();
    const ordId = randomUUID(), fulId = randomUUID(), asCaseId = randomUUID(), asEvId = randomUUID();

    const consumerJwt = signJwt({ sub: consumerSub, iss: consumerIssuer, aud: "ido-web", azp: "ido-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, name: "受限冷启动买家" });
    const storeJwt = signJwt({ sub: storeSub, iss: storeIssuer, aud: "ido-store-api", azp: "ido-store-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "受限冷启动店主" });
    const platSuperJwt = signJwt({ sub: platSuperSub, iss: platformIssuer, aud: "ido-platform-api", azp: "ido-platform-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动超管" });
    const platAudJwt = signJwt({ sub: platAudSub, iss: platformIssuer, aud: "ido-platform-api", azp: "ido-platform-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动审计岗" });
    const platFinJwt = signJwt({ sub: platFinSub, iss: platformIssuer, aud: "ido-platform-api", azp: "ido-platform-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动财务岗" });
    const platOrdJwt = signJwt({ sub: platOrdSub, iss: platformIssuer, aud: "ido-platform-api", azp: "ido-platform-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动订单岗" });
    const platMerchRevJwt = signJwt({ sub: platMerchRevSub, iss: platformIssuer, aud: "ido-platform-api", azp: "ido-platform-web", iat: nowSec, auth_time: nowSec, exp: nowSec + 3600, aal: "aal2", name: "冷启动商审岗" });

    const seedCommonActorsSql = `
      INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES
        ('${consumerId}','${consumerSub}','${consumerIssuer}','consumer','受限冷启动买家','active'),
        ('${storeAccountId}','${storeSub}','${storeIssuer}','store','受限冷启动店主','active'),
        ('${platSuperId}','${platSuperSub}','${platformIssuer}','platform','冷启动超管','active'),
        ('${platAudId}','${platAudSub}','${platformIssuer}','platform','冷启动审计岗','active'),
        ('${platFinId}','${platFinSub}','${platformIssuer}','platform','冷启动财务岗','active'),
        ('${platOrdId}','${platOrdSub}','${platformIssuer}','platform','冷启动订单岗','active'),
        ('${platMerchRevId}','${platMerchRevSub}','${platformIssuer}','platform','冷启动商审岗','active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.account_roles(user_id,role,active,source) VALUES
        ('${consumerId}','consumer',true,'cold-start'),
        ('${storeAccountId}','merchant',true,'cold-start'),
        ('${platSuperId}','admin',true,'cold-start'),
        ('${platAudId}','admin',true,'cold-start'),
        ('${platFinId}','admin',true,'cold-start'),
        ('${platOrdId}','admin',true,'cold-start'),
        ('${platMerchRevId}','admin',true,'cold-start')
      ON CONFLICT DO NOTHING;
      INSERT INTO public.stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) VALUES
        ('${storeId}','${storeAccountId}','冷启动受限店','cs-${storeId.slice(0, 8)}','merchant','active',now()+interval '180 days')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id,status) VALUES
        ('${storeAccountId}','store','${storeSub}','${storeIssuer}','受限冷启动店主','${storeId}','active'),
        ('${platSuperId}','platform','${platSuperSub}','${platformIssuer}','冷启动超管',NULL,'active'),
        ('${platAudId}','platform','${platAudSub}','${platformIssuer}','冷启动审计岗',NULL,'active'),
        ('${platFinId}','platform','${platFinSub}','${platformIssuer}','冷启动财务岗',NULL,'active'),
        ('${platOrdId}','platform','${platOrdSub}','${platformIssuer}','冷启动订单岗',NULL,'active'),
        ('${platMerchRevId}','platform','${platMerchRevSub}','${platformIssuer}','冷启动商审岗',NULL,'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES
        ('${platSuperId}','super_admin','active','${platSuperId}','cold-start'),
        ('${platAudId}','auditor','active','${platSuperId}','cold-start'),
        ('${platFinId}','finance_operator','active','${platSuperId}','cold-start'),
        ('${platOrdId}','order_operator','active','${platSuperId}','cold-start'),
        ('${platMerchRevId}','merchant_reviewer','active','${platSuperId}','cold-start')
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
        ('${fulId}','${ordId}','${storeId}','冷启动受限店','shipped',199)
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount) VALUES
        ('${asCaseId}','AS-CS-${asCaseId.slice(0, 6)}','${ordId}','${fulId}','${consumerId}','${storeId}','refund_only','pending_platform','quality_issue','全链路受限测试售后单',199)
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.after_sale_evidence(id,request_id,owner_id,file_name,content_type,byte_length,sha256,bytes,source_event_key) VALUES
        ('${asEvId}','${asCaseId}','${consumerId}','proof.png','image/png',20,'${"a".repeat(64)}',decode('89504e470d0a1a0a0000000d4948445201020304','hex'),'cs-ev:${asEvId}')
      ON CONFLICT (id) DO NOTHING;
      SELECT ido_finance_runtime.materialize_completed_sales();
    `;
    runPsql(PG_DB, seedCommonActorsSql);

    // 6. Render Compose override via ops/consumer-permissions-20261210/release-compose.py and cold-start REAL restricted management-book + restricted api (ido_consumer_web) + edge!
    const credsDir = join(workDir, "creds");
    const releaseSha = MANIFEST.shippedSqlBaseline;
    const submissionScope = "a".repeat(64);
    const { edgeContract, edgeContractSha256 } = writeSyntheticRuntimeFixtures(credsDir, PG_DB, releaseSha, submissionScope, tlsCertPem);
    const hmacKey = `synthetic-cold-start-hmac-${randomBytes(16).toString("hex")}`;
    const baseComposePath = join(workDir, "compose.base.json");
    const overrideComposePath = join(workDir, "compose.override.json");
    writeFileSync(
      baseComposePath,
      JSON.stringify(
        makeRestrictedBaseCompose({
          networkName: dockerNet,
          dbHost: PG_CONTAINER,
          targetDb: PG_DB,
          mockOrigin,
          hmacKey,
          credsDir,
          sockVolName: mainSockVol,
          releaseSha,
          submissionScope,
          edgeContractSha256,
        }),
        null,
        2,
      ),
      "utf8",
    );

    execFileSync(python, ["-B", join(BUNDLE_DIR, "release-compose.py"), baseComposePath, overrideComposePath, "--repo-root", REPO_ROOT, "--web-dir", WEB_DIR], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const rendered = JSON.parse(readFileSync(overrideComposePath, "utf8"));
    assert.equal(rendered.services.api.volumes.length, Object.keys(MANIFEST.files).length);
    assert.equal(rendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DB_ROLE, "ido_management_operations");
    assert.equal(rendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE, "/run/ido-private/management-operations.url");

    // Rebind container-local 0600 credential path on management-book for cross-OS rehearsal
    rendered.services["management-book"].volumes = rendered.services["management-book"].volumes.filter(
      (v) => v.target !== "/run/ido-private/management-operations.url",
    );
    rendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE = "/tmp/ido-private/management-operations.url";
    writeFileSync(overrideComposePath, JSON.stringify(rendered, null, 2), "utf8");

    // Start management-book + external accounting stub FIRST so /tmp/ido-sock/*.sock are ready, then start restricted api (ido_consumer_web)
    prepareSocketVolume(mainSockVol, baseImageRef, edgeContract);
    execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "up", "-d", "management-book", "accounting"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    composeStarted = true;
    await waitForManagementBook(composeProject, baseComposePath, overrideComposePath);
    console.log("  [PASS] Cold-started management-book on old base image (ido_management_reader + ido_management_operations -> /tmp/ido-sock/management.sock)");

    execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "up", "-d", "api"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    // Launch REAL edge gateway on the same Docker network so edge proxies /mobile-candidate/app-api/api/* -> http://api:8787!
    const executionId = "34bcd68236c945dcaa6c181b1d505867";
    const openJson = `${JSON.stringify({ executionId, format: "ido-ai-admission-v1", open: true })}\n`;
    const edgeStdin = JSON.stringify({
      id: executionId,
      origin: "https://staging.fcztcx.com",
      key: tlsKeyPem,
      certificate: tlsCertPem,
    });
    edgeProc = spawn("docker", [
      "run", "--rm", "-i", "-u", "0", "--name", edgeContainer,
      "--network", dockerNet,
      "-p", "0:8443",
      "-e", `IDO_EDGE_ADMISSION_EXECUTION_ID=${executionId}`,
      "-v", `${join(BUNDLE_DIR, "remote-edge.independent.mjs")}:/candidate-edge.mjs:ro`,
      "-v", `${WEB_DIR}:/candidate-management-web:ro`,
      baseImageRef, "sh", "-c",
      `mkdir -p /candidate-admission && chmod 755 /candidate-admission && printf '%s' '${openJson}' > /candidate-admission/open.json && chmod 444 /candidate-admission/open.json && exec node /candidate-edge.mjs`,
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

    // Wait for restricted api health THROUGH edge TLS -> http://api:8787
    let edgeHealth;
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      try {
        edgeHealth = await httpsRequestOverSni(edgePort, "GET", "/mobile-candidate/app-api/api/health");
        if (edgeHealth.status === 200) break;
      } catch { /* retry */ }
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!edgeHealth || edgeHealth.status !== 200) {
      const apiLogs = execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "logs", "api"], { encoding: "utf8" });
      const mockLogs = execFileSync("docker", ["logs", mockContainer], { encoding: "utf8" });
      throw new Error(`EDGE_TO_RESTRICTED_API_HEALTH_FAILED (status=${edgeHealth?.status}):\n${apiLogs}\n---MOCK---\n${mockLogs}`);
    }
    let edgeReady;
    let readyJson;
    const readyDeadline = Date.now() + 10000;
    while (Date.now() < readyDeadline) {
      edgeReady = await httpsRequestOverSni(edgePort, "GET", "/mobile-candidate/app-api/api/health/ready");
      readyJson = JSON.parse(edgeReady.body.toString("utf8"));
      if (edgeReady.status === 200 && readyJson.status === "ready") break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!edgeReady || edgeReady.status !== 200) {
      const apiLogs = execFileSync("docker", ["compose", "-p", composeProject, "-f", baseComposePath, "-f", overrideComposePath, "logs", "api"], { encoding: "utf8" });
      throw new Error(`RESTRICTED_READINESS_FAILED (status=${edgeReady?.status}): ${JSON.stringify(readyJson)}\n${apiLogs}`);
    }
    assert.equal(readyJson.status, "ready");
    console.log(`  [PASS] Full restricted chain ready: edge(:${edgePort} TLS) -> restricted api(ido_consumer_web) -> management-book(ido_management_reader+operations)`);

    // 7. Send ALL business routes THROUGH edge (TLS+SNI) -> restricted api (ido_consumer_web) -> management-book!
    const callViaEdge = async (method, apiPath, token, extraHeaders = {}, body = undefined) => {
      const resp = await httpsRequestOverSni(
        edgePort,
        method,
        `/mobile-candidate/app-api${apiPath}`,
        {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...extraHeaders,
        },
        body,
      );
      const text = resp.body.toString("utf8");
      let json;
      try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
      return { status: resp.status, json };
    };

    // Consumer routes (served directly by restricted api under ido_consumer_web)
    const rnGet = await callViaEdge("GET", "/api/account/trust", consumerJwt);
    assert.equal(rnGet.status, 200, `trust GET failed: ${JSON.stringify(rnGet)}`);
    assert.equal(rnGet.json.identity.level, "L1");
    assert.equal(rnGet.json.ai_quota.monthly_limit, 10);

    const rnConsentBlock = await callViaEdge("POST", "/api/account/real-name/files", consumerJwt, { "Content-Type": "image/png" }, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(rnConsentBlock.status, 400);
    assert.equal(rnConsentBlock.json.code, "REAL_NAME_CONSENT_REQUIRED");

    const linkCheck = await callViaEdge("GET", `/api/account/product-links/eligibility?product_ids=${prodId}`, consumerJwt);
    assert.equal(linkCheck.status, 200, `linkability failed: ${JSON.stringify(linkCheck)}`);
    assert.equal(linkCheck.json.items[0].can_link, false);

    const stagedList = await callViaEdge("GET", `/api/after-sales/fulfillments/${fulId}/staged-evidence`, consumerJwt);
    assert.equal(stagedList.status, 200, `staged-evidence failed: ${JSON.stringify(stagedList)}`);
    assert.deepEqual(stagedList.json, []);

    const asList = await callViaEdge("GET", "/api/after-sales", consumerJwt);
    assert.equal(asList.status, 200);

    // Store routes (proxied by restricted api over Unix socket to management-book!)
    const storeDash = await callViaEdge("GET", "/api/merchant/overview", storeJwt, { "x-ido-identity-scope": "store" });
    assert.equal(storeDash.status, 200, `store overview failed: ${JSON.stringify(storeDash)}`);

    const storeAuths = await callViaEdge("GET", "/api/merchant/store/product-links/authorizations?limit=10", storeJwt, { "x-ido-identity-scope": "store" });
    assert.equal(storeAuths.status, 200, `store product-links failed: ${JSON.stringify(storeAuths)}`);
    assert.equal(storeAuths.json.has_more, false);

    const storeAsList = await callViaEdge("GET", "/api/merchant/after-sales", storeJwt, { "x-ido-identity-scope": "store" });
    assert.equal(storeAsList.status, 200, `store after-sales failed: ${JSON.stringify(storeAsList)}`);

    // Platform REAL BUILT-IN ROLE LOGINS (proxied by restricted api over Unix socket to management-book!)
    const platDash = await callViaEdge("GET", "/api/admin/overview", platSuperJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(platDash.status, 200, `platform overview failed: ${JSON.stringify(platDash)}`);

    const platRn = await callViaEdge("GET", "/api/admin/trust/real-name-verifications?status=all", platSuperJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(platRn.status, 200, `platform trust real-name failed: ${JSON.stringify(platRn)}`);

    const platCleanup = await callViaEdge("POST", "/api/admin/trust/orphan-files/cleanup", platSuperJwt, { "x-ido-identity-scope": "platform", "Content-Type": "application/json" }, JSON.stringify({ older_than_hours: 24 }));
    assert.equal(platCleanup.status, 200, `platform orphan cleanup failed: ${JSON.stringify(platCleanup)}`);
    assert.equal(platCleanup.json.older_than_hours, 24);
    assert.equal(typeof platCleanup.json.removed_count, "number");

    // Item 08: REAL auditor login -> reads after-sale list, detail & evidence (200), DENIED write action (403)!
    const audAsList = await callViaEdge("GET", "/api/admin/after-sales", platAudJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(audAsList.status, 200, `auditor after-sales list failed: ${JSON.stringify(audAsList)}`);
    assert.ok((audAsList.json.items || []).some((x) => x.id === asCaseId), "auditor must see after-sale case in list");
    const audAsDetail = await callViaEdge("GET", `/api/admin/after-sales/${asCaseId}`, platAudJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(audAsDetail.status, 200, `auditor after-sales detail failed: ${JSON.stringify(audAsDetail)}`);
    const audAsEvidence = await callViaEdge("GET", `/api/admin/after-sales/${asCaseId}/evidence`, platAudJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(audAsEvidence.status, 200, `auditor after-sales evidence failed: ${JSON.stringify(audAsEvidence)}`);
    assert.equal(audAsEvidence.json.length, 1);
    const audActionKey = randomUUID();
    const audAsWriteDeny = await callViaEdge(
      "POST",
      `/api/admin/after-sales/${asCaseId}/actions`,
      platAudJwt,
      { "x-ido-identity-scope": "platform", "Content-Type": "application/json", "Idempotency-Key": audActionKey },
      JSON.stringify({ action: "approve", note: "审计岗越权审批测试", approved_amount: 199, idempotency_key: audActionKey }),
    );
    assert.equal(audAsWriteDeny.status, 403, `auditor MUST be rejected 403 on after-sale action, got ${JSON.stringify(audAsWriteDeny)}`);

    // Item 08: REAL finance_operator login (100% aligned with PLATFORM_PERMISSIONS & refund-inventory-authorization) -> reads settlement batches (200), DENIED after-sales list/detail/evidence/write (403)!
    const finBatches = await callViaEdge("GET", "/api/admin/settlement-batches", platFinJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(finBatches.status, 200, `finance_operator settlement-batches failed: ${JSON.stringify(finBatches)}`);
    const finAsListDeny = await callViaEdge("GET", "/api/admin/after-sales", platFinJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(finAsListDeny.status, 403, `finance_operator MUST be rejected 403 on after-sales list, got ${JSON.stringify(finAsListDeny)}`);
    const finAsDetailDeny = await callViaEdge("GET", `/api/admin/after-sales/${asCaseId}`, platFinJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(finAsDetailDeny.status, 403, `finance_operator MUST be rejected 403 on after-sales detail, got ${JSON.stringify(finAsDetailDeny)}`);
    const finAsEvidenceDeny = await callViaEdge("GET", `/api/admin/after-sales/${asCaseId}/evidence`, platFinJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(finAsEvidenceDeny.status, 403, `finance_operator MUST be rejected 403 on after-sales evidence, got ${JSON.stringify(finAsEvidenceDeny)}`);
    const finActionKey = randomUUID();
    const finAsWriteDeny = await callViaEdge(
      "POST",
      `/api/admin/after-sales/${asCaseId}/actions`,
      platFinJwt,
      { "x-ido-identity-scope": "platform", "Content-Type": "application/json", "Idempotency-Key": finActionKey },
      JSON.stringify({ action: "approve", note: "财务岗越权审批测试", approved_amount: 199, idempotency_key: finActionKey }),
    );
    assert.equal(finAsWriteDeny.status, 403, `finance_operator MUST be rejected 403 on after-sale action, got ${JSON.stringify(finAsWriteDeny)}`);

    // Item 08: REAL order_operator login -> reads orders (200) and after-sales (200)
    const ordOrders = await callViaEdge("GET", "/api/admin/orders", platOrdJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(ordOrders.status, 200, `order_operator orders failed: ${JSON.stringify(ordOrders)}`);
    const ordAsList = await callViaEdge("GET", "/api/admin/after-sales", platOrdJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(ordAsList.status, 200, `order_operator after-sales failed: ${JSON.stringify(ordAsList)}`);

    // Item 08: REAL merchant_reviewer login -> DENIED after-sales list (403) & evidence (403)!
    const mrevAsDeny = await callViaEdge("GET", "/api/admin/after-sales", platMerchRevJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(mrevAsDeny.status, 403, `merchant_reviewer MUST be rejected 403 on after-sales list, got ${JSON.stringify(mrevAsDeny)}`);
    const mrevEvDeny = await callViaEdge("GET", `/api/admin/after-sales/${asCaseId}/evidence`, platMerchRevJwt, { "x-ido-identity-scope": "platform" });
    assert.equal(mrevEvDeny.status, 403, `merchant_reviewer MUST be rejected 403 on after-sales evidence, got ${JSON.stringify(mrevEvDeny)}`);

    // Static management web assets over edge TLS
    const idxRes = await httpsRequestOverSni(edgePort, "GET", "/manage/index.html");
    assert.equal(idxRes.status, 200);
    assert.equal(idxRes.body.length, 772);
    assert.equal(sha256(idxRes.body), MANIFEST.managementWeb.files["index.html"]);
    const storeSpaRes = await httpsRequestOverSni(edgePort, "GET", "/manage/store");
    assert.equal(storeSpaRes.status, 200);
    const platSpaRes = await httpsRequestOverSni(edgePort, "GET", "/manage/platform");
    assert.equal(platSpaRes.status, 200);
    const sampleJs = Object.keys(MANIFEST.managementWeb.files).find((k) => k.endsWith(".js"));
    const jsRes = await httpsRequestOverSni(edgePort, "GET", `/manage/${sampleJs}`);
    assert.equal(jsRes.status, 200);
    assert.equal(sha256(jsRes.body), MANIFEST.managementWeb.files[sampleJs]);

    report.checks.restrictedFullChain = {
      serviceDbRoles: {
        api: "ido_consumer_web (WEB_CONSUMER_IDENTITY_SYNC=restricted-v1, rolsuper=false, rolbypassrls=false)",
        "management-book": "ido_management_reader + ido_management_operations (rolsuper=false, rolbypassrls=false)",
        edge: "TLS+SNI gateway -> http://api:8787 -> /tmp/ido-sock/management.sock",
      },
      health: edgeHealth.status,
      ready: { status: edgeReady.status, state: readyJson.status },
      consumer: {
        realNameGet: { status: rnGet.status, level: rnGet.json.identity.level, monthlyLimit: rnGet.json.ai_quota.monthly_limit },
        realNameConsentBlock: { status: rnConsentBlock.status, code: rnConsentBlock.json.code },
        productLinkability: { status: linkCheck.status, canLink: linkCheck.json.items[0].can_link },
        afterSaleStagedEvidence: { status: stagedList.status, count: stagedList.json.length },
        afterSalesList: { status: asList.status },
      },
      store: {
        overview: storeDash.status,
        productLinkAuthorizations: { status: storeAuths.status, hasMore: storeAuths.json.has_more },
        afterSalesList: storeAsList.status,
      },
      platformBuiltInRoles: {
        super_admin: { overview: platDash.status, realNameQueue: platRn.status, orphanCleanup: { status: platCleanup.status, removedCount: platCleanup.json.removed_count } },
        auditor: { afterSalesList: audAsList.status, afterSalesDetail: audAsDetail.status, afterSalesEvidence: { status: audAsEvidence.status, count: audAsEvidence.json.length }, afterSalesActionWrite: audAsWriteDeny.status },
        order_operator: { ordersList: ordOrders.status, afterSalesList: ordAsList.status },
        finance_operator: { settlementBatches: finBatches.status, afterSalesList: finAsListDeny.status, afterSalesDetail: finAsDetailDeny.status, afterSalesEvidence: finAsEvidenceDeny.status, afterSalesActionWrite: finAsWriteDeny.status },
        merchant_reviewer: { afterSalesList: mrevAsDeny.status, afterSalesEvidence: mrevEvDeny.status },
      },
      edgeStaticWeb: {
        indexStatus: idxRes.status,
        indexBytes: idxRes.body.length,
        storeSpaStatus: storeSpaRes.status,
        platformSpaStatus: platSpaRes.status,
        sampleAsset: `/manage/${sampleJs}`,
        sampleAssetStatus: jsRes.status,
        sampleAssetShaMatchesManifest: true,
      },
    };
    console.log("  [PASS] Full restricted chain (edge -> restricted api -> management-book) verified across consumer, store & 5 real platform roles + static web");

    // 8. REAL Archived 1a3a8b14a Rollback Drill (extract complete git archive 1a3a8b14a + restore pre-upgrade pg_dump + boot old service + call old endpoints!)
    assert.ok(existsSync(PRE_UPGRADE_DUMP), `PRE_UPGRADE_DUMP missing at ${PRE_UPGRADE_DUMP}; run verify-pg16-upgrade-and-rbac.mts --keep-db first`);
    const preDumpBytes = readFileSync(PRE_UPGRADE_DUMP);
    const upgradedDumpBytes = execFileSync("docker", ["exec", PG_CONTAINER, "pg_dump", "-U", PG_ADMIN_USER, "-Fc", PG_DB], {
      maxBuffer: 100 * 1024 * 1024,
    });
    runPsql("postgres", `
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${rollbackPreUpgradeDb}', '${rollbackCloneDb}') AND pid <> pg_backend_pid();
      DROP DATABASE IF EXISTS ${rollbackPreUpgradeDb};
      DROP DATABASE IF EXISTS ${rollbackCloneDb};
      CREATE DATABASE ${rollbackPreUpgradeDb};
      CREATE DATABASE ${rollbackCloneDb};
    `);
    extraDbsCreated = true;

    execFileSync("docker", ["exec", "-i", PG_CONTAINER, "pg_restore", "-U", PG_ADMIN_USER, "-d", rollbackPreUpgradeDb], {
      input: preDumpBytes,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 100 * 1024 * 1024,
    });
    execFileSync("docker", ["exec", "-i", PG_CONTAINER, "pg_restore", "-U", PG_ADMIN_USER, "-d", rollbackCloneDb], {
      input: upgradedDumpBytes,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 100 * 1024 * 1024,
    });
    // 8.1 Tear down candidate 20261210 edge & services FIRST (matching README Section 6 Step 1) before bringing up historical 20261207 stack
    if (edgeProc) {
      execFileSync("docker", ["rm", "-f", edgeContainer], { stdio: "ignore" });
      edgeProc = null;
    }
    if (composeStarted) {
      execFileSync("docker", ["compose", "-p", composeProject, "down", "-v", "--remove-orphans"], { stdio: "ignore" });
      composeStarted = false;
    }

    const noTrustInRollbackDb = runPsql(rollbackPreUpgradeDb, "SELECT to_regnamespace('ido_trust') IS NULL AS pre_upgrade;").trim();
    assert.ok(noTrustInRollbackDb.includes("t"), `Expected pre-upgrade DB without ido_trust, got ${noTrustInRollbackDb}`);
    const EXPECTED_HISTORICAL_DELETION_MANIFEST = "e82d18c6b975095f4163ee5aa4dd94fcb71084ef53875551bd1582b5899c5d57";
    const runPsqlScalar = (dbName, sql) =>
      execFileSync(
        "docker",
        ["exec", "-i", PG_CONTAINER, "psql", "-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1", "-U", PG_ADMIN_USER, "-d", dbName],
        { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
      ).trim();
    const restoredDelManifest = runPsqlScalar(rollbackPreUpgradeDb, "SELECT manifest FROM account_deletion_runtime.binding;");
    assert.equal(
      restoredDelManifest,
      EXPECTED_HISTORICAL_DELETION_MANIFEST,
      `Restored pre-upgrade dump must carry genuine 1a3a8b14a deletion manifest (${EXPECTED_HISTORICAL_DELETION_MANIFEST}), got ${restoredDelManifest}`,
    );
    const restoredEraseHasTrust = runPsqlScalar(
      rollbackPreUpgradeDb,
      "SELECT pg_get_functiondef('account_deletion_runtime.erase(uuid,uuid)'::regprocedure) LIKE '%trust_private_files%';",
    );
    assert.equal(restoredEraseHasTrust, "f", `Restored pre-upgrade erase() must NOT contain candidate trust_private_files cleanup, got ${restoredEraseHasTrust}`);

    // Seed consumer + store + platform super_admin actors into restored pre-upgrade 1a3a8b14a DB
    runPsql(rollbackPreUpgradeDb, `
      INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES
        ('${consumerId}','${consumerSub}','${consumerIssuer}','consumer','回滚买家','active'),
        ('${storeAccountId}','${storeSub}','${storeIssuer}','store','回滚店主','active'),
        ('${platSuperId}','${platSuperSub}','${platformIssuer}','platform','回滚超管','active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.account_roles(user_id,role,active,source) VALUES
        ('${consumerId}','consumer',true,'rollback'),
        ('${storeAccountId}','merchant',true,'rollback'),
        ('${platSuperId}','admin',true,'rollback')
      ON CONFLICT DO NOTHING;
      INSERT INTO public.stores(id,owner_id,name,slug,store_type,status) VALUES
        ('${storeId}','${storeAccountId}','回滚测试店','rb-${storeId.slice(0, 8)}','merchant','active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id,status) VALUES
        ('${storeAccountId}','store','${storeSub}','${storeIssuer}','回滚店主','${storeId}','active'),
        ('${platSuperId}','platform','${platSuperSub}','${platformIssuer}','回滚超管',NULL,'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES
        ('${platSuperId}','super_admin','active','${platSuperId}','rollback')
      ON CONFLICT DO NOTHING;
    `);

    // 8.2 Extract genuine archived 1a3a8b14a server overlays & verify authentic 20261207 delivery ZIP (ZERO gateway rewriting!)
    const archiveTarPath = join(workDir, "archive-1a3a8b14a.tar");
    rmSync(archiveDir, { recursive: true, force: true });
    mkdirSync(archiveDir, { recursive: true });
    execFileSync(
      "git",
      [
        "-c", "core.autocrlf=false", "-C", REPO_ROOT, "archive", "--format=tar", "-o", archiveTarPath, MANIFEST.shippedSqlBaseline, "--",
        "server", "ops/consumer-permissions-20261207", "ops/consumer-web-runtime-20261206",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    execFileSync(python, ["-B", "-c", "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')", archiveTarPath, archiveDir], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const zipExtractDir = join(workDir, "authentic-20261207-zip");
    extractHistoricalZipSafe(python, historicalArchive.path, zipExtractDir);

    const oldBundleDir = join(archiveDir, "ops/consumer-permissions-20261207");
    const oldManifestBytes = readFileSync(join(oldBundleDir, "manifest.json"));
    const oldManifestSha256 = sha256(oldManifestBytes);
    const zipManifestSha256 = sha256(readFileSync(join(zipExtractDir, "manifest.json")));
    assert.equal(oldManifestSha256, HISTORICAL_20261207_PINNED.manifestSha256, "Historical 20261207 manifest.json SHA-256 mismatch");
    assert.equal(zipManifestSha256, HISTORICAL_20261207_PINNED.manifestSha256, "ZIP 20261207 manifest.json SHA-256 mismatch");
    const oldManifest = JSON.parse(oldManifestBytes.toString("utf8"));

    const originalOldGatewayPath = join(oldBundleDir, "remote-edge.independent.mjs");
    const originalOldGatewayBytes = readFileSync(originalOldGatewayPath);
    const originalOldGatewaySha256 = sha256(originalOldGatewayBytes);
    const zipGatewaySha256 = sha256(readFileSync(join(zipExtractDir, "remote-edge.independent.mjs")));
    assert.equal(
      originalOldGatewaySha256,
      HISTORICAL_20261207_PINNED.gatewaySha256,
      `Historical git-archived gateway bytes mismatch: expected ${HISTORICAL_20261207_PINNED.gatewaySha256} got ${originalOldGatewaySha256}`,
    );
    assert.equal(
      zipGatewaySha256,
      HISTORICAL_20261207_PINNED.gatewaySha256,
      `Authentic ZIP gateway bytes mismatch: expected ${HISTORICAL_20261207_PINNED.gatewaySha256} got ${zipGatewaySha256}`,
    );
    const originalOldGatewayText = originalOldGatewayBytes.toString("utf8");
    const old20261207ServerKeys = Object.keys(oldManifest.files).filter((rel) => rel.startsWith("server/")).sort();
    const old20261207ServerDigestHash = createHash("sha256");
    for (const rel of old20261207ServerKeys) {
      const src = join(archiveDir, rel);
      const dst = join(oldBundleDir, rel);
      mkdirSync(dirname(dst), { recursive: true });
      cpSync(src, dst);
      old20261207ServerDigestHash.update(`${rel}:${sha256(readFileSync(dst))}\n`);
    }
    const old20261207ServerOverlayDigest = old20261207ServerDigestHash.digest("hex");

    // Identify the 54 historical 1a3a8b14a server overlays outside 20261207/manifest.json (preserved in base-compose on Shenzhen)
    const old20261207Set = new Set(old20261207ServerKeys);
    const diff1a3aServer = execFileSync(
      "git",
      ["-C", REPO_ROOT, "diff", "--name-only", MANIFEST.baseline, MANIFEST.shippedSqlBaseline, "--", "server/"],
      { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
    ).split(/\r?\n/u).map((s) => s.trim()).filter((s) => s && !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(s) && !old20261207Set.has(s)).sort();
    const historicalBaseOverlayHash = createHash("sha256");
    const historicalBaseServerVolumes = [];
    for (const rel of diff1a3aServer) {
      const abs = join(archiveDir, rel);
      if (!existsSync(abs)) continue;
      historicalBaseOverlayHash.update(`${rel}:${sha256(readFileSync(abs))}\n`);
      historicalBaseServerVolumes.push({ type: "bind", source: abs, target: `/app/${rel}`, read_only: true });
    }
    const historicalBaseOverlayDigest = historicalBaseOverlayHash.digest("hex");

    // 8.3 Mount authentic delivered management-web from ido-permissions-b746f48dbb09c095.zip & FAIL CLOSED on any mismatch!
    const oldWebDir = join(oldBundleDir, "management-web");
    rmSync(oldWebDir, { recursive: true, force: true });
    cpSync(join(zipExtractDir, "management-web"), oldWebDir, { recursive: true });
    const originalPinMatch = originalOldGatewayText.match(/await q\("\/candidate-management-web","([a-f0-9]{64})","https:\/\/staging\.fcztcx\.com"\)/u);
    assert.ok(originalPinMatch, "Historical 20261207 gateway must contain management-web pin");
    const originalGatewayWebPin = originalPinMatch[1];
    assert.equal(originalGatewayWebPin, HISTORICAL_20261207_PINNED.webManifestSha256, "Historical gateway pin must match pinned 9f7be174...");

    const oldWebManifestBytes = readFileSync(join(oldWebDir, "management-web-manifest.json"));
    const oldWebManifestSha256 = sha256(oldWebManifestBytes);
    assert.equal(
      oldWebManifestSha256,
      originalGatewayWebPin,
      `HISTORICAL_WEB_MANIFEST_MISMATCH: expected ${originalGatewayWebPin} got ${oldWebManifestSha256} (gateway is NEVER rewritten)`,
    );
    const oldWebManifest = JSON.parse(oldWebManifestBytes.toString("utf8"));
    const oldIndexBytes = readFileSync(join(oldWebDir, "index.html"));
    const oldIndexSha256 = sha256(oldIndexBytes);
    assert.equal(oldIndexBytes.includes(0x0d), false, "Authentic historical index.html must have zero CR bytes");
    assert.equal(oldIndexSha256, HISTORICAL_20261207_PINNED.indexHtmlSha256, "Authentic historical index.html SHA-256 mismatch");
    await loadManagementWeb(oldWebDir, originalGatewayWebPin, HISTORICAL_20261207_PINNED.managementOrigin);
    assert.equal(oldWebManifest.files.length, HISTORICAL_20261207_PINNED.staticFileCount, `Expected ${HISTORICAL_20261207_PINNED.staticFileCount} historical static files`);
    const oldWeb = {
      webManifest: oldWebManifest,
      webManifestSha256: oldWebManifestSha256,
      indexSha256: oldIndexSha256,
      fileCount: oldWebManifest.files.length,
    };

    // 8.3b Negative fail-closed drill: tampered historical static manifest MUST be rejected by BOTH loadManagementWeb AND the unmodified 7c8eb207... gateway container!
    const tamperedOldWebDir = join(workDir, "tampered-historical-web");
    cpSync(oldWebDir, tamperedOldWebDir, { recursive: true });
    writeFileSync(join(tamperedOldWebDir, "management-web-manifest.json"), `${oldWebManifestBytes.toString("utf8")}\n`, "utf8");
    await assert.rejects(
      loadManagementWeb(tamperedOldWebDir, originalGatewayWebPin, HISTORICAL_20261207_PINNED.managementOrigin),
      /WEB_MANIFEST_MISMATCH/u,
    );
    const mismatchExit = await new Promise((resolveExit) => {
      const probe = spawn("docker", [
        "run", "--rm", "-i", "-u", "0",
        "-e", `IDO_EDGE_ADMISSION_EXECUTION_ID=${executionId}`,
        "-v", `${originalOldGatewayPath}:/candidate-edge.mjs:ro`,
        "-v", `${tamperedOldWebDir}:/candidate-management-web:ro`,
        baseImageRef, "sh", "-c",
        `mkdir -p /candidate-admission && chmod 755 /candidate-admission && printf '%s' '${openJson}' > /candidate-admission/open.json && chmod 444 /candidate-admission/open.json && exec node /candidate-edge.mjs`,
      ], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      probe.stdout.on("data", (d) => { out += d.toString("utf8"); });
      probe.stderr.on("data", (d) => { out += d.toString("utf8"); });
      probe.stdin.write(edgeStdin);
      probe.stdin.end();
      probe.once("exit", (code) => resolveExit({ code, out }));
    });
    assert.notEqual(mismatchExit.code, 0, "Unmodified historical gateway MUST fail closed (non-zero exit) on mismatched static manifest");
    assert.match(mismatchExit.out, /MANAGEMENT_EDGE_START_FAILED|WEB_MANIFEST_MISMATCH/u, `Expected fail-closed startup failure from unmodified historical gateway, got: ${mismatchExit.out}`);
    assert.equal(mismatchExit.out.includes("CANDIDATE_EDGE_READY"), false, "Unmodified historical gateway must not become ready on mismatched static manifest");

    // 8.4 Render historical override via archived 1a3a8b14a ops/consumer-permissions-20261207/release-compose.py (KEEPING all 71 per-file server mounts & unmodified edge mounts verbatim!)
    const rbCredsDir = join(workDir, "rb-creds");
    const { edgeContract: rbContract, edgeContractSha256: rbContractSha } = writeSyntheticRuntimeFixtures(rbCredsDir, rollbackPreUpgradeDb, releaseSha, submissionScope, tlsCertPem);
    const rbBasePath = join(workDir, "rb-compose.base.json");
    const rbOverridePath = join(workDir, "rb-compose.override.json");
    writeFileSync(
      rbBasePath,
      JSON.stringify(
        makeRestrictedBaseCompose({
          networkName: dockerNet,
          dbHost: PG_CONTAINER,
          targetDb: rollbackPreUpgradeDb,
          mockOrigin,
          hmacKey,
          credsDir: rbCredsDir,
          sockVolName: rbSockVol,
          releaseSha,
          submissionScope,
          edgeContractSha256: rbContractSha,
          extraServerVolumes: historicalBaseServerVolumes,
        }),
        null,
        2,
      ),
      "utf8",
    );

    execFileSync(
      python,
      [
        "-B",
        "-c",
        "import sys, runpy; sys.path.insert(0, sys.argv[1]); sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')",
        oldBundleDir,
        join(oldBundleDir, "release-compose.py"),
        rbBasePath,
        rbOverridePath,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const rbRendered = JSON.parse(readFileSync(rbOverridePath, "utf8"));
    const rbRenderedOverlayMounts = rbRendered.services.api.volumes.length;
    assert.equal(rbRenderedOverlayMounts, old20261207ServerKeys.length, `Expected archived release-compose.py to preserve all ${old20261207ServerKeys.length} per-file server mounts`);
    const rbEdgeScriptVol = rbRendered.services.edge.volumes.find((v) => v.target === "/candidate-edge.mjs");
    const rbEdgeWebVol = rbRendered.services.edge.volumes.find((v) => v.target === "/candidate-management-web");
    assert.ok(rbEdgeScriptVol && rbEdgeWebVol, "Archived 20261207 release-compose.py must emit both /candidate-edge.mjs and /candidate-management-web mounts");
    // Only remap container-local 0600 credential path on management-book; keep ALL 71 per-file server mounts & edge mounts untouched!
    rbRendered.services["management-book"].volumes = rbRendered.services["management-book"].volumes.filter(
      (v) => v.target !== "/run/ido-private/management-operations.url",
    );
    rbRendered.services["management-book"].environment.MANAGEMENT_OPERATIONS_DATABASE_URL_FILE = "/tmp/ido-private/management-operations.url";
    writeFileSync(rbOverridePath, JSON.stringify(rbRendered, null, 2), "utf8");

    prepareSocketVolume(rbSockVol, baseImageRef, rbContract);
    execFileSync("docker", ["compose", "-p", rollbackProject, "-f", rbBasePath, "-f", rbOverridePath, "up", "-d", "management-book", "accounting"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    rollbackComposeStarted = true;
    await waitForManagementBook(rollbackProject, rbBasePath, rbOverridePath);
    execFileSync("docker", ["compose", "-p", rollbackProject, "-f", rbBasePath, "-f", rbOverridePath, "up", "-d", "api"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    // 8.5 Start UNMODIFIED historical 20261207 edge TLS gateway using the exact mounts emitted by 20261207/release-compose.py!
    const launchedOldGatewaySha256 = sha256(readFileSync(rbEdgeScriptVol.source));
    assert.equal(
      launchedOldGatewaySha256,
      HISTORICAL_20261207_PINNED.gatewaySha256,
      `Mounted historical gateway MUST remain unmodified (${HISTORICAL_20261207_PINNED.gatewaySha256}), got ${launchedOldGatewaySha256}`,
    );
    rbEdgeProc = spawn("docker", [
      "run", "--rm", "-i", "-u", "0", "--name", rbEdgeContainer,
      "--network", dockerNet,
      "-p", "0:8443",
      "-e", `IDO_EDGE_ADMISSION_EXECUTION_ID=${executionId}`,
      "-v", `${rbEdgeScriptVol.source}:/candidate-edge.mjs:ro`,
      "-v", `${rbEdgeWebVol.source}:/candidate-management-web:ro`,
      baseImageRef, "sh", "-c",
      `mkdir -p /candidate-admission && chmod 755 /candidate-admission && printf '%s' '${openJson}' > /candidate-admission/open.json && chmod 444 /candidate-admission/open.json && exec node /candidate-edge.mjs`,
    ], { stdio: ["pipe", "pipe", "pipe"] });
    rbEdgeProc.stdin.write(edgeStdin);
    rbEdgeProc.stdin.end();
    await new Promise((resolveReady, rejectReady) => {
      let buf = "";
      const timer = setTimeout(() => rejectReady(new Error(`RB_EDGE_START_TIMEOUT: ${buf}`)), 15000);
      rbEdgeProc.stdout.on("data", (d) => {
        buf += d.toString("utf8");
        if (buf.includes("CANDIDATE_EDGE_READY")) { clearTimeout(timer); resolveReady(); }
      });
      rbEdgeProc.stderr.on("data", (d) => { buf += d.toString("utf8"); });
      rbEdgeProc.once("exit", (code) => { clearTimeout(timer); rejectReady(new Error(`RB_EDGE_EXITED_${code}: ${buf}`)); });
    });
    const rbEdgePortOut = execFileSync("docker", ["port", rbEdgeContainer, "8443/tcp"], { encoding: "utf8" }).trim().split(/\r?\n/u)[0];
    const rbEdgePort = Number(rbEdgePortOut.split(":").pop());

    // 8.6 Verify historical Store Console, Platform Console, JS chunks, AND business routes THROUGH historical 20261207 TLS edge!
    const rbIndexRes = await httpsRequestOverSni(rbEdgePort, "GET", "/manage/index.html");
    assert.equal(rbIndexRes.status, 200);
    assert.equal(sha256(rbIndexRes.body), oldWeb.indexSha256);
    const rbStoreSpaRes = await httpsRequestOverSni(rbEdgePort, "GET", "/manage/store");
    assert.equal(rbStoreSpaRes.status, 200);
    assert.equal(sha256(rbStoreSpaRes.body), oldWeb.indexSha256);
    const rbPlatformSpaRes = await httpsRequestOverSni(rbEdgePort, "GET", "/manage/platform");
    assert.equal(rbPlatformSpaRes.status, 200);
    assert.equal(sha256(rbPlatformSpaRes.body), oldWeb.indexSha256);

    const oldJsSamples = [
      oldWeb.webManifest.files.find((f) => /^assets\/management-[A-Za-z0-9_-]+\.js$/u.test(f.path)),
      oldWeb.webManifest.files.find((f) => /^assets\/StoreProfile-[A-Za-z0-9_-]+\.js$/u.test(f.path)),
      oldWeb.webManifest.files.find((f) => /^assets\/PlatformAdminCenterPage-[A-Za-z0-9_-]+\.js$/u.test(f.path)),
    ].filter(Boolean);
    assert.equal(oldJsSamples.length, 3, "Expected historical entry, Store Console, and Platform Console JS chunks");
    const verifiedOldAssets = [];
    for (const sample of oldJsSamples) {
      const assetRes = await httpsRequestOverSni(rbEdgePort, "GET", `/manage/${sample.path}`);
      assert.equal(assetRes.status, 200, `Historical JS asset ${sample.path} failed with ${assetRes.status}`);
      assert.equal(sha256(assetRes.body), sample.sha256, `Historical JS asset ${sample.path} SHA-256 mismatch`);
      verifiedOldAssets.push({ path: `/manage/${sample.path}`, bytes: sample.bytes, sha256: sample.sha256 });
    }

    let rbHealth;
    const rbHealthDeadline = Date.now() + 25000;
    while (Date.now() < rbHealthDeadline) {
      try {
        rbHealth = await httpsRequestOverSni(rbEdgePort, "GET", "/mobile-candidate/app-api/api/health");
        if (rbHealth.status === 200) break;
      } catch { /* retry */ }
      await new Promise((r) => setTimeout(r, 400));
    }
    assert.equal(rbHealth?.status, 200, `Rolled-back health via historical edge failed: ${rbHealth?.status}`);
    let rbReadyRes;
    let rbReadyJson;
    const rbReadyDeadline = Date.now() + 10000;
    while (Date.now() < rbReadyDeadline) {
      rbReadyRes = await httpsRequestOverSni(rbEdgePort, "GET", "/mobile-candidate/app-api/api/health/ready");
      rbReadyJson = JSON.parse(rbReadyRes.body.toString("utf8"));
      if (rbReadyRes.status === 200 && rbReadyJson.status === "ready") break;
      await new Promise((r) => setTimeout(r, 300));
    }
    assert.equal(rbReadyRes.status, 200, `Rolled-back 1a3a8b14a readiness via historical edge failed: ${JSON.stringify(rbReadyJson)}`);
    assert.equal(rbReadyJson.status, "ready");
    const rbConsumerAs = await httpsRequestOverSni(rbEdgePort, "GET", "/mobile-candidate/app-api/api/after-sales", { Authorization: `Bearer ${consumerJwt}` });
    assert.equal(rbConsumerAs.status, 200, `Rolled-back 1a3a8b14a consumer /api/after-sales via edge failed: ${rbConsumerAs.status}`);
    const rbStoreDash = await httpsRequestOverSni(rbEdgePort, "GET", "/mobile-candidate/app-api/api/merchant/overview", { Authorization: `Bearer ${storeJwt}`, "x-ido-identity-scope": "store" });
    assert.equal(rbStoreDash.status, 200, `Rolled-back 1a3a8b14a store /api/merchant/overview via edge failed: ${rbStoreDash.status}`);
    const rbPlatformDash = await httpsRequestOverSni(rbEdgePort, "GET", "/mobile-candidate/app-api/api/admin/overview", { Authorization: `Bearer ${platSuperJwt}`, "x-ido-identity-scope": "platform" });
    assert.equal(rbPlatformDash.status, 200, `Rolled-back 1a3a8b14a platform /api/admin/overview via edge failed: ${rbPlatformDash.status}`);

    // Also execute rollback-management-book-reads.sql on rollbackCloneDb to verify clean view teardown
    const rollbackSql = readFileSync(resolve(REPO_ROOT, "ops/consumer-web-runtime-20261206/rollback-management-book-reads.sql"), "utf8");
    execFileSync(
      "docker",
      [
        "exec", "-i", PG_CONTAINER, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
        "-v", `expected_db=${rollbackCloneDb}`,
        "-v", "management_role=ido_management_reader",
        "-U", PG_ADMIN_USER, "-d", rollbackCloneDb,
      ],
      { input: rollbackSql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
    const viewGone = runPsql(rollbackCloneDb, "SELECT to_regclass('ido_platform_book.order_after_sale_summaries') IS NULL AS gone;").trim();
    assert.ok(viewGone.includes("t"), `Expected order_after_sale_summaries dropped after rollback SQL, got ${viewGone}`);

    report.checks.recoveryDrill = {
      archivedBundleCommit: MANIFEST.shippedSqlBaseline,
      preUpgradeDumpBytes: preDumpBytes.length,
      preUpgradeDbRestoredWithoutIdoTrust: true,
      restoredDeletionManifest: restoredDelManifest,
      restoredEraseHasTrust: false,
      authenticHistoricalArchive: {
        fileName: HISTORICAL_20261207_PINNED.archiveFileName,
        sha256: historicalArchive.sha256,
        bytes: historicalArchive.bytes,
        tamperedArchiveFailClosedVerified: true,
        tamperedWebManifestContainerFailClosedVerified: true,
      },
      historicalOverlays: {
        old20261207ManifestSha256: oldManifestSha256,
        originalOldGatewaySha256,
        launchedOldGatewaySha256,
        gatewayUnmodified: launchedOldGatewaySha256 === originalOldGatewaySha256 && launchedOldGatewaySha256 === HISTORICAL_20261207_PINNED.gatewaySha256,
        originalGatewayWebPin,
        baseLayerOverlayFiles: historicalBaseServerVolumes.length,
        baseLayerOverlayDigest: historicalBaseOverlayDigest,
        rendered20261207PerFileMounts: rbRenderedOverlayMounts,
        rendered20261207ServerDigest: old20261207ServerOverlayDigest,
        wholeServerTreeReplaced: false,
      },
      historicalEdgeStaticWeb: {
        webManifestSha256: oldWeb.webManifestSha256,
        fileCount: oldWeb.fileCount,
        indexHtmlSha256: oldWeb.indexSha256,
        manageIndexStatus: rbIndexRes.status,
        manageStoreStatus: rbStoreSpaRes.status,
        managePlatformStatus: rbPlatformSpaRes.status,
        verifiedJsAssets: verifiedOldAssets,
      },
      rolledBackServiceViaHistoricalEdge: {
        apiRole: "ido_consumer_web",
        managementBookRoles: ["ido_management_reader", "ido_management_operations"],
        health: rbHealth.status,
        ready: rbReadyJson.status,
        consumerAfterSales: rbConsumerAs.status,
        storeOverview: rbStoreDash.status,
        platformOverview: rbPlatformDash.status,
      },
      rollbackManagementBookViewsVerified: true,
    };
    console.log(`  [PASS] Authentic unmodified-gateway 1a3a8b14a + 20261207 TLS edge rollback drill (ZIP=${historicalArchive.sha256.slice(0, 12)}..., unmodified gateway=${launchedOldGatewaySha256.slice(0, 12)}..., ${oldWeb.fileCount} static files, restored deletion_manifest=${restoredDelManifest.slice(0, 12)}..., ${historicalBaseServerVolumes.length} base + ${rbRenderedOverlayMounts} per-file mounts, /manage/store & /manage/platform & 3 JS chunks verified, health=200, ready=ready, /api/after-sales=200, /api/merchant/overview=200, /api/admin/overview=200)`);

    report.ok = true;
    console.log("\n=== COLD-START MOUNT & RECOVERY DRILL SUMMARY ===");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (rbEdgeProc) {
      try { execFileSync("docker", ["rm", "-f", rbEdgeContainer], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (edgeProc) {
      try { execFileSync("docker", ["rm", "-f", edgeContainer], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (rollbackComposeStarted) {
      try {
        execFileSync("docker", ["compose", "-p", rollbackProject, "down", "-v", "--remove-orphans"], { stdio: "ignore" });
      } catch { /* ignore */ }
    }
    if (composeStarted) {
      try {
        execFileSync("docker", ["compose", "-p", composeProject, "down", "-v", "--remove-orphans"], { stdio: "ignore" });
      } catch { /* ignore */ }
    }
    for (const v of createdSockVols) {
      try { execFileSync("docker", ["volume", "rm", "-f", v], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (mockStarted) {
      try { execFileSync("docker", ["rm", "-f", mockContainer], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (pgAttached) {
      try { execFileSync("docker", ["network", "disconnect", "-f", dockerNet, PG_CONTAINER], { stdio: "ignore" }); } catch { /* ignore */ }
      try { execFileSync("docker", ["network", "rm", dockerNet], { stdio: "ignore" }); } catch { /* ignore */ }
    }
    if (extraDbsCreated) {
      try {
        runPsql("postgres", `
          SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${rollbackPreUpgradeDb}', '${rollbackCloneDb}') AND pid <> pg_backend_pid();
          DROP DATABASE IF EXISTS ${rollbackPreUpgradeDb};
          DROP DATABASE IF EXISTS ${rollbackCloneDb};
        `);
      } catch { /* ignore */ }
    }
    rmSync(archiveDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("\n[COLD-START MOUNT VERIFICATION FAILED]\n", err);
  process.exit(1);
});
