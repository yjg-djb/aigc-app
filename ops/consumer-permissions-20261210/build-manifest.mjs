import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { createManagementIdentityPackage } from "../../scripts/management-identity-package.mjs";
import { evaluateBundleBudget, inspectBundleBudget } from "../../scripts/verify-bundle-budget.mjs";
import { loadManagementWeb } from "../management/web-assets.mjs";

const BUNDLE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(BUNDLE_DIR, "../..");

export const BASE_GIT_COMMIT = "b5edd6091255de3cfbbb83a9aa33061f074932ae";
export const BASE_IMAGE_REPOSITORY = "ido-consumer-release-node";
export const BASE_IMAGE_DIGEST = "sha256:61f674d9d0284df2b97df36eaf2ac6f8186bab308da512a8fca5b3d1ace39a1c";
export const PG16_IMAGE_REPOSITORY = "pgvector/pgvector";
export const PG16_IMAGE_TAG = "pg16";
export const PG16_IMAGE_DIGEST = "sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f";
export const SHIPPED_SQL_BASELINE = "1a3a8b14adc56fae7b5488247819dc134e588a64";

export const PUBLIC_STAGING_CONFIG = Object.freeze({
  managementOrigin: "https://staging.fcztcx.com",
  identityBaseUrl: "https://staging.fcztcx.com/mobile-candidate/auth",
  consumerIssuer: "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867",
});

export const SQL_UPGRADE_ORDER = Object.freeze([
  {
    step: 1,
    path: "ops/consumer-web-runtime-20261206/install-web-read-paths.sql",
    variables: ["expected_db", "web_role"],
    purpose: "Public catalog sellable-variant filter and product_reviews merchant_reply projection",
  },
  {
    step: 2,
    path: "ops/consumer-web-runtime-20261206/install-web-consumer-checkout.sql",
    variables: ["expected_db", "web_role"],
    purpose: "Restricted checkout store qualification, trust risk guards, and buyer cancel_pending",
  },
  {
    step: 3,
    path: "ops/consumer-web-runtime-20261206/install-web-drafts-reviews.sql",
    variables: ["expected_db", "web_role"],
    purpose: "Order review trust risk routing and product-link governance check",
  },
  {
    step: 4,
    path: "ops/consumer-web-runtime-20261206/install-web-crowdfunding.sql",
    variables: ["expected_db", "web_role", "crowdfunding_role"],
    purpose: "Restricted consumer crowdfunding reads and role boundaries",
  },
  {
    step: 5,
    path: "ops/consumer-web-runtime-20261206/install-web-member-messages.sql",
    variables: ["expected_db", "web_role"],
    purpose: "Order and after-sale message context resolution under restricted web role",
  },
  {
    step: 6,
    path: "ops/consumer-web-runtime-20261206/install-finance-materialization.sql",
    variables: ["expected_db", "payment_role"],
    purpose: "Order-independent gross+reversal 4-entry settlement materialization for completed-then-refunded fulfillments",
  },
  {
    step: 7,
    path: "ops/consumer-web-runtime-20261206/install-management-book-reads.sql",
    variables: ["expected_db", "management_role"],
    purpose: "Platform/store book views, strict platform.after_sales.read separation, and minimal order_after_sale_summaries",
  },
  {
    step: 8,
    path: "ops/consumer-permissions-20261207/install.sql",
    variables: ["expected_db", "web_role", "management_role", "operations_role", "operations_verifier"],
    purpose: "ido_trust schema/RLS/RBAC, HMAC key rotation, paginated product-link governance, fail-closed publish_work, and platform ops",
  },
  {
    step: 9,
    path: "ops/consumer-permissions-20261207/after-sale-loop.sql",
    variables: ["expected_db", "web_role", "operations_role", "payment_role"],
    purpose: "Atomic staged after-sale evidence, 8-arg request_refund, fast-refund risk guard, and fail-closed refund thresholds",
  },
  {
    step: 10,
    path: "ops/consumer-permissions-20261207/store-after-sale-reads.sql",
    variables: ["expected_db", "management_role", "operations_role"],
    purpose: "Store/platform after-sale read views with inspection notes and replacement tracking",
  },
  {
    step: 11,
    path: "ops/consumer-web-runtime-20261206/install-designer-funding.sql",
    variables: ["expected_db", "ai_worker_role"],
    purpose: "Free monthly AI quota accounting by daily reservations with Shanghai month boundary and advisory lock",
  },
  {
    step: 12,
    path: "ops/consumer-web-runtime-20261206/install-designer-consumer-dialogue.sql",
    variables: ["expected_db", "web_role"],
    purpose: "Anti-script designer dialogue 15 turns/min rate limit",
  },
  {
    step: 13,
    path: "ops/consumer-permissions-20261210/upgrade-account-deletion-runtime-trust.sql",
    variables: ["expected_db"],
    purpose: "In-place upgrade of isolated account_deletion_runtime.erase and manifest digest to purge trust private files, real-name verifications, creator certifications, and staged after-sale evidence",
  },
]);

export const SQL_ROLLBACK_FILES = Object.freeze([
  {
    path: "ops/consumer-web-runtime-20261206/rollback-management-book-reads.sql",
    purpose: "Drops ido_platform_book/ido_store_book read views including order_after_sale_summaries during isolated SQL rollback",
  },
]);

export const BUNDLE_FILE_NAMES = Object.freeze([
  "cleanup-orphan-trust-files.mjs",
  "compose.permissions.json",
  "management-credential.conf",
  "prepare-management-url.py",
  "public_photo_base.py",
  "release-compose.py",
  "remote-edge.independent.mjs",
  "management-web-manifest.json",
]);

export const REQUIRED_CONFIG_NAMES = Object.freeze({
  api: [
    "DATABASE_URL",
    "WEB_CONSUMER_IDENTITY_SYNC",
    "TRUST_ID_HMAC_KEY",
    "TRUST_ID_HMAC_KEY_VERSION",
    "TRUST_ID_HMAC_PREVIOUS_KEYS",
    "MERCHANT_AUTO_REFUND_MAX_YUAN",
    "MANAGEMENT_SUPERVISION_ENABLED",
    "MANAGEMENT_ACCOUNTS_ENABLED",
    "AGENT_APP_MEDIA_ORIGIN",
    "AGENT_APP_MEDIA_PATH_PREFIX",
    "AI_OPERATIONS_ENABLED",
  ],
  "management-book": [
    "DATABASE_URL",
    "MANAGEMENT_OPERATIONS_DB_ROLE",
    "MANAGEMENT_OPERATIONS_DATABASE_URL_FILE",
    "MANAGEMENT_PRODUCT_PHOTO_BASE",
    "TRUST_ID_HMAC_KEY",
    "TRUST_ID_HMAC_KEY_VERSION",
    "TRUST_ID_HMAC_PREVIOUS_KEYS",
    "MERCHANT_AUTO_REFUND_MAX_YUAN",
    "AI_OPERATIONS_ENABLED",
  ],
  accounting: [
    "DATABASE_URL",
    "MERCHANT_AUTO_REFUND_MAX_YUAN",
    "ALIPAY_DIRECT_REFUND_MAX_YUAN",
  ],
  edge: [
    "IDO_EDGE_ADMISSION_EXECUTION_ID",
  ],
});

function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function isBinaryAsset(filePath) {
  return /\.(?:png|jpe?g|webp|gif|ico|woff2?|ttf|otf|pdf|mp4|mov|zip|gz)$/iu.test(filePath);
}

function readCanonicalBytes(absPath) {
  const raw = readFileSync(absPath);
  if (isBinaryAsset(absPath)) return raw;
  return Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

function sha256File(absPath) {
  return sha256Bytes(readCanonicalBytes(absPath));
}

function git(...args) {
  return execFileSync("git", ["-C", REPO_ROOT, ...args], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  }).trim();
}

function walkFiles(dir, rootDir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    const stat = lstatSync(abs);
    if (stat.isSymbolicLink()) throw new Error(`SYMLINK_REJECTED: ${abs}`);
    if (stat.isDirectory()) {
      if (name === "node_modules" || name === "dist" || name === ".tmp") continue;
      walkFiles(abs, rootDir, out);
      continue;
    }
    out.push(relative(rootDir, abs).replace(/\\/g, "/"));
  }
  return out;
}

function computeWebSourceDigest() {
  const roots = [
    "src",
    "clients",
    "shared",
    "management.html",
    "vite.config.ts",
    "tsconfig.json",
    "package.json",
    "package-lock.json",
    "ops/local/keycloak/ido-store-realm.json",
    "ops/local/keycloak/ido-platform-realm.json",
  ];
  const entries = [];
  for (const rel of roots) {
    const abs = resolve(REPO_ROOT, rel);
    if (!existsSync(abs)) continue;
    const st = lstatSync(abs);
    if (st.isDirectory()) {
      for (const file of walkFiles(abs, REPO_ROOT)) entries.push(file);
    } else {
      entries.push(rel);
    }
  }
  entries.sort();
  const h = createHash("sha256");
  for (const rel of entries) {
    h.update(`${rel}:${sha256File(resolve(REPO_ROOT, rel))}\n`);
  }
  return h.digest("hex");
}

export function collectMountedServerFiles(repoRoot = REPO_ROOT) {
  const diffOut = execFileSync(
    "git",
    ["-C", repoRoot, "diff", "--name-status", BASE_GIT_COMMIT, "--", "server/"],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
  );
  const untrackedOut = execFileSync(
    "git",
    ["-C", repoRoot, "ls-files", "--others", "--exclude-standard", "--", "server/"],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
  );
  const selected = new Set();
  for (const line of diffOut.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const status = parts[0] ?? "";
    const filePath = parts[parts.length - 1] ?? "";
    if (!filePath || status.startsWith("D")) continue;
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(filePath)) continue;
    selected.add(filePath.replace(/\\/g, "/"));
  }
  for (const line of untrackedOut.split(/\r?\n/u)) {
    const filePath = line.trim().replace(/\\/g, "/");
    if (!filePath) continue;
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(filePath)) continue;
    selected.add(filePath);
  }
  return [...selected].sort();
}

export function verifyServerImportClosure(mountedFiles, repoRoot = REPO_ROOT) {
  const baseTreeOut = execFileSync(
    "git",
    ["-C", repoRoot, "ls-tree", "-r", "--name-only", BASE_GIT_COMMIT, "--", "server/", "shared/"],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
  );
  const availableInBase = new Set(baseTreeOut.split(/\r?\n/u).filter(Boolean));
  const mountedSet = new Set(mountedFiles);
  const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  const missing = [];
  for (const relFile of mountedFiles) {
    if (!/\.(?:ts|mts|js|mjs|cjs)$/u.test(relFile)) continue;
    const text = readFileSync(resolve(repoRoot, relFile), "utf8");
    for (const match of text.matchAll(importRe)) {
      const spec = match[1] || match[2];
      if (!spec || !spec.startsWith(".")) continue;
      const target = posix.normalize(posix.join(posix.dirname(relFile), spec));
      const candidates = [target, `${target}.ts`, `${target}.mts`, `${target}.mjs`, `${target}.js`, `${target}/index.ts`];
      const satisfied = candidates.some((c) => mountedSet.has(c) || availableInBase.has(c));
      if (!satisfied) {
        missing.push(`${relFile} -> ${target}`);
      }
    }
  }
  if (missing.length > 0) {
    throw new Error(`SERVER_IMPORT_CLOSURE_INCOMPLETE:\n${missing.join("\n")}`);
  }
}

export function computeSourceTreeDigest({ files, sqlUpgradeOrder, sqlRollbackFiles, bundleFiles, managementWeb }) {
  const h = createHash("sha256");
  for (const [k, v] of Object.entries(bundleFiles).sort(([a], [b]) => a.localeCompare(b))) {
    h.update(`bundle:${k}:${v}\n`);
  }
  for (const item of sqlUpgradeOrder) {
    h.update(`sql-upgrade:${item.step}:${item.path}:${item.sha256}\n`);
  }
  for (const item of sqlRollbackFiles) {
    h.update(`sql-rollback:${item.path}:${item.sha256}\n`);
  }
  for (const [k, v] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    h.update(`file:${k}:${v}\n`);
  }
  h.update(`web-manifest:${managementWeb.manifestSha256}\n`);
  for (const [k, v] of Object.entries(managementWeb.files).sort(([a], [b]) => a.localeCompare(b))) {
    h.update(`web-file:${k}:${v}\n`);
  }
  return h.digest("hex");
}

async function buildManagementWeb(webOutDir, sourceDigest) {
  rmSync(webOutDir, { recursive: true, force: true });
  mkdirSync(webOutDir, { recursive: true });
  const pack = await createManagementIdentityPackage(PUBLIC_STAGING_CONFIG);
  const environment = {
    ...pack.webEnvironment,
    VITE_API_BASE_URL: `${PUBLIC_STAGING_CONFIG.managementOrigin}/mobile-candidate/app-api`,
    VITE_APP_RUNTIME_MODE: "staging",
  };
  const previous = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.startsWith("VITE_") || key === "MANAGEMENT_WEB_BUILD"),
  );
  try {
    for (const key of Object.keys(previous)) delete process.env[key];
    Object.assign(process.env, environment, { MANAGEMENT_WEB_BUILD: "1" });
    await build({
      root: REPO_ROOT,
      mode: "management-staging",
      logLevel: "warn",
      build: { outDir: webOutDir, emptyOutDir: true, sourcemap: false },
    });
  } finally {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("VITE_") || key === "MANAGEMENT_WEB_BUILD") delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
  const budget = inspectBundleBudget(webOutDir);
  const budgetWarnings = evaluateBundleBudget(budget);
  const mgmtHtml = join(webOutDir, "management.html");
  const indexHtml = join(webOutDir, "index.html");
  if (existsSync(mgmtHtml)) {
    const normalizedHtml = readFileSync(mgmtHtml, "utf8").replace(/\r/g, "");
    writeFileSync(indexHtml, normalizedHtml, "utf8");
    rmSync(mgmtHtml);
  }
  const webFiles = [];
  for (const rel of walkFiles(webOutDir, webOutDir)) {
    if (rel === "management-web-manifest.json") continue;
    const bytes = readFileSync(join(webOutDir, rel));
    webFiles.push({ path: rel, bytes: bytes.length, sha256: sha256Bytes(bytes) });
  }
  const webManifest = {
    format: "ido-management-web-v1",
    sourceCommit: sourceDigest,
    origin: PUBLIC_STAGING_CONFIG.managementOrigin,
    basePath: "/manage/",
    environment,
    files: webFiles,
    budget,
    deploymentReady: false,
  };
  const webManifestText = `${JSON.stringify(webManifest, null, 2)}\n`;
  writeFileSync(join(webOutDir, "management-web-manifest.json"), webManifestText, "utf8");
  const webManifestSha256 = sha256Bytes(Buffer.from(webManifestText, "utf8"));
  await loadManagementWeb(webOutDir, webManifestSha256, PUBLIC_STAGING_CONFIG.managementOrigin);
  return { webManifest, webManifestText, webManifestSha256, budgetWarnings };
}

function pinGatewayWebManifest(gatewaySource, webManifestSha256) {
  const re = /(await q\("\/candidate-management-web",")[a-f0-9]{64}(","https:\/\/staging\.fcztcx\.com"\))/u;
  if (!re.test(gatewaySource)) {
    throw new Error("GATEWAY_WEB_MANIFEST_PIN_TARGET_NOT_FOUND");
  }
  return gatewaySource.replace(/\r\n/g, "\n").replace(re, `$1${webManifestSha256}$2`);
}

function parseArgs(argv) {
  let webOut = resolve(REPO_ROOT, ".tmp/management-web-20261210");
  let checkOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--web-out" && argv[i + 1]) {
      webOut = resolve(REPO_ROOT, argv[++i]);
    } else if (arg === "--check") {
      checkOnly = true;
    } else {
      throw new Error(`UNKNOWN_ARGUMENT: ${arg}`);
    }
  }
  return { webOut, checkOnly };
}

async function main() {
  const { webOut, checkOnly } = parseArgs(process.argv.slice(2));
  const webSourceDigest = computeWebSourceDigest();
  const { webManifest, webManifestText, webManifestSha256, budgetWarnings } = await buildManagementWeb(
    webOut,
    webSourceDigest,
  );

  const gatewayPath = join(BUNDLE_DIR, "remote-edge.independent.mjs");
  const pinnedGatewayText = pinGatewayWebManifest(readFileSync(gatewayPath, "utf8"), webManifestSha256);

  if (!checkOnly) {
    writeFileSync(join(BUNDLE_DIR, "management-web-manifest.json"), webManifestText, "utf8");
    writeFileSync(gatewayPath, pinnedGatewayText, "utf8");
  } else {
    const committedWebManifest = readFileSync(join(BUNDLE_DIR, "management-web-manifest.json"), "utf8").replace(/\r\n/g, "\n");
    if (committedWebManifest !== webManifestText) {
      throw new Error("CHECK_FAILED: management-web-manifest.json differs from clean rebuild");
    }
    const committedGateway = readFileSync(gatewayPath, "utf8").replace(/\r\n/g, "\n");
    if (committedGateway !== pinnedGatewayText) {
      throw new Error("CHECK_FAILED: remote-edge.independent.mjs differs from clean rebuild");
    }
  }

  const mountedServerFiles = collectMountedServerFiles(REPO_ROOT);
  verifyServerImportClosure(mountedServerFiles, REPO_ROOT);

  const files = {};
  for (const rel of mountedServerFiles) {
    files[rel] = sha256File(resolve(REPO_ROOT, rel));
  }

  const sqlUpgradeOrder = SQL_UPGRADE_ORDER.map((entry) => ({
    ...entry,
    sha256: sha256File(resolve(REPO_ROOT, entry.path)),
  }));
  const sqlRollbackFiles = SQL_ROLLBACK_FILES.map((entry) => ({
    ...entry,
    sha256: sha256File(resolve(REPO_ROOT, entry.path)),
  }));

  const bundleFiles = {};
  for (const name of BUNDLE_FILE_NAMES) {
    if (name === "remote-edge.independent.mjs") {
      bundleFiles[name] = sha256Bytes(Buffer.from(pinnedGatewayText, "utf8"));
    } else if (name === "management-web-manifest.json") {
      bundleFiles[name] = webManifestSha256;
    } else {
      bundleFiles[name] = sha256File(join(BUNDLE_DIR, name));
    }
  }

  const managementWebFiles = {};
  for (const item of webManifest.files) {
    managementWebFiles[item.path] = item.sha256;
  }
  const managementWeb = {
    origin: PUBLIC_STAGING_CONFIG.managementOrigin,
    basePath: "/manage/",
    sourceDigest: webSourceDigest,
    manifestPath: "ops/consumer-permissions-20261210/management-web-manifest.json",
    manifestSha256: webManifestSha256,
    assetCount: webManifest.files.length,
    files: managementWebFiles,
  };

  const prevManifestRel = "ops/consumer-permissions-20261207/manifest.json";
  const prevGatewayRel = "ops/consumer-permissions-20261207/remote-edge.independent.mjs";
  const prevManifest = JSON.parse(readFileSync(resolve(REPO_ROOT, prevManifestRel), "utf8"));

  const sourceTreeDigest = computeSourceTreeDigest({
    files,
    sqlUpgradeOrder,
    sqlRollbackFiles,
    bundleFiles,
    managementWeb,
  });

  const manifest = {
    format: "ido-release-manifest-v2",
    hashNormalization: "lf-canonical-for-text-raw-for-web-assets",
    releaseId: "consumer-permissions-20261210",
    baseline: BASE_GIT_COMMIT,
    shippedSqlBaseline: SHIPPED_SQL_BASELINE,
    baseImage: {
      repository: BASE_IMAGE_REPOSITORY,
      tag: BASE_GIT_COMMIT,
      digest: BASE_IMAGE_DIGEST,
    },
    pg16Image: {
      repository: PG16_IMAGE_REPOSITORY,
      tag: PG16_IMAGE_TAG,
      digest: PG16_IMAGE_DIGEST,
    },
    previousRelease: {
      manifestPath: prevManifestRel,
      manifestSha256: sha256File(resolve(REPO_ROOT, prevManifestRel)),
      gatewayPath: prevGatewayRel,
      gatewaySha256: sha256File(resolve(REPO_ROOT, prevGatewayRel)),
      webManifestSha256: prevManifest.files["management-web/management-web-manifest.json"],
    },
    sourceTreeDigest,
    requiredConfigNames: REQUIRED_CONFIG_NAMES,
    healthChecks: {
      api: ["GET /api/health", "GET /api/health/ready"],
      "management-book": ["GET /internal/management/health"],
      edge: ["GET /manage/index.html", "GET /mobile-candidate/app-api/api/health"],
    },
    bundleFiles,
    sqlUpgradeOrder,
    sqlRollbackFiles,
    files,
    managementWeb,
  };

  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestPath = join(BUNDLE_DIR, "manifest.json");
  if (checkOnly) {
    const committed = readFileSync(manifestPath, "utf8").replace(/\r\n/g, "\n");
    if (committed !== manifestText) {
      throw new Error("CHECK_FAILED: manifest.json differs from clean rebuild");
    }
  } else {
    writeFileSync(manifestPath, manifestText, "utf8");
  }

  console.log(
    JSON.stringify(
      {
        mode: checkOnly ? "check" : "build",
        releaseId: manifest.releaseId,
        manifestSha256: sha256Bytes(Buffer.from(manifestText, "utf8")),
        sourceTreeDigest,
        gatewaySha256: bundleFiles["remote-edge.independent.mjs"],
        webManifestSha256,
        mountedServerFiles: Object.keys(files).length,
        sqlUpgradeFiles: sqlUpgradeOrder.length,
        webAssetFiles: webManifest.files.length,
        webBudgetWarnings: budgetWarnings,
        headRef: git("rev-parse", "--short", "HEAD"),
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
