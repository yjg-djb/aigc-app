import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadManagementWeb } from "../management/web-assets.mjs";
import { computeSourceTreeDigest, verifyServerImportClosure } from "./build-manifest.mjs";

const BUNDLE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(BUNDLE_DIR, "../..");

function isBinaryAsset(filePath) {
  return /\.(?:png|jpe?g|webp|gif|ico|woff2?|ttf|otf|pdf|mp4|mov|zip|gz)$/iu.test(filePath);
}

function sha256File(absPath, label, { rawBytes = false } = {}) {
  if (!existsSync(absPath)) {
    throw new Error(`MANIFEST_FILE_MISSING: ${label}`);
  }
  const st = lstatSync(absPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`MANIFEST_FILE_INVALID: ${label}`);
  }
  const raw = readFileSync(absPath);
  const bytes = rawBytes || isBinaryAsset(absPath)
    ? raw
    : Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
  return createHash("sha256").update(bytes).digest("hex");
}

function assertSha256(absPath, expected, label, options) {
  const actual = sha256File(absPath, label, options);
  if (actual !== expected) {
    throw new Error(`MANIFEST_SHA256_MISMATCH: ${label} expected=${expected} actual=${actual}`);
  }
}

function resolveEntry(rel, bundleDir, repoRoot) {
  const staged = join(bundleDir, rel);
  if (existsSync(staged)) return staged;
  return resolve(repoRoot, rel);
}

function parseArgs(argv) {
  let manifestPath = join(BUNDLE_DIR, "manifest.json");
  let repoRoot = DEFAULT_REPO_ROOT;
  let webDir = null;
  let requireWebDir = false;
  let skipHistoricalCheck = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--manifest" && argv[i + 1]) {
      manifestPath = resolve(argv[++i]);
    } else if (arg === "--repo-root" && argv[i + 1]) {
      repoRoot = resolve(argv[++i]);
    } else if (arg === "--web-dir" && argv[i + 1]) {
      webDir = resolve(argv[++i]);
    } else if (arg === "--require-web-dir") {
      requireWebDir = true;
    } else if (arg === "--skip-historical-check") {
      skipHistoricalCheck = true;
    } else {
      throw new Error(`UNKNOWN_ARGUMENT: ${arg}`);
    }
  }
  return { manifestPath, repoRoot, webDir, requireWebDir, skipHistoricalCheck };
}

function invokeLocalHandler(handler, path) {
  return new Promise((resolveResponse) => {
    const headers = {};
    let statusCode = 0;
    const chunks = [];
    const req = { method: "GET", url: path };
    const res = {
      setHeader(name, value) {
        headers[String(name).toLowerCase()] = value;
      },
      writeHead(code, extra = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(extra)) headers[k.toLowerCase()] = v;
      },
      end(body) {
        if (body !== undefined) chunks.push(Buffer.isBuffer(body) ? body : Buffer.from(body));
        resolveResponse({ statusCode, headers, bytes: Buffer.concat(chunks) });
      },
    };
    const handled = handler(req, res);
    if (!handled) resolveResponse({ statusCode: 0, headers, bytes: Buffer.alloc(0) });
  });
}

export async function verifyReleaseManifest({
  manifestPath = join(BUNDLE_DIR, "manifest.json"),
  repoRoot = DEFAULT_REPO_ROOT,
  webDir = null,
  requireWebDir = false,
  skipHistoricalCheck = false,
} = {}) {
  const bundleDir = dirname(manifestPath);
  const manifestSha256 = sha256File(manifestPath, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.format !== "ido-release-manifest-v2") {
    throw new Error("MANIFEST_SCHEMA_INVALID: unexpected format");
  }

  for (const [name, expected] of Object.entries(manifest.bundleFiles ?? {})) {
    assertSha256(join(bundleDir, name), expected, `bundle:${name}`);
  }
  for (const entry of manifest.sqlUpgradeOrder ?? []) {
    assertSha256(resolveEntry(entry.path, bundleDir, repoRoot), entry.sha256, `sql-upgrade:${entry.path}`);
  }
  for (const entry of manifest.sqlRollbackFiles ?? []) {
    assertSha256(resolveEntry(entry.path, bundleDir, repoRoot), entry.sha256, `sql-rollback:${entry.path}`);
  }
  const serverFiles = Object.keys(manifest.files ?? {});
  for (const [rel, expected] of Object.entries(manifest.files ?? {})) {
    assertSha256(resolveEntry(rel, bundleDir, repoRoot), expected, `file:${rel}`);
  }

  verifyServerImportClosure(serverFiles, repoRoot);

  const expectedDigest = computeSourceTreeDigest({
    files: manifest.files,
    sqlUpgradeOrder: manifest.sqlUpgradeOrder,
    sqlRollbackFiles: manifest.sqlRollbackFiles,
    bundleFiles: manifest.bundleFiles,
    managementWeb: manifest.managementWeb,
  });
  if (manifest.sourceTreeDigest !== expectedDigest) {
    throw new Error(`MANIFEST_DIGEST_MISMATCH: expected=${expectedDigest} actual=${manifest.sourceTreeDigest}`);
  }

  const gatewayText = readFileSync(join(bundleDir, "remote-edge.independent.mjs"), "utf8");
  const webManifestSha = manifest.managementWeb?.manifestSha256;
  if (!webManifestSha || !gatewayText.includes(`"/candidate-management-web","${webManifestSha}"`)) {
    throw new Error("WEB_MANIFEST_PIN_MISMATCH: remote-edge.independent.mjs does not pin managementWeb.manifestSha256");
  }

  if (!skipHistoricalCheck && manifest.previousRelease) {
    assertSha256(
      resolve(repoRoot, manifest.previousRelease.manifestPath),
      manifest.previousRelease.manifestSha256,
      `historical:${manifest.previousRelease.manifestPath}`,
    );
    assertSha256(
      resolve(repoRoot, manifest.previousRelease.gatewayPath),
      manifest.previousRelease.gatewaySha256,
      `historical:${manifest.previousRelease.gatewayPath}`,
    );
  }

  const candidateWebDir = webDir
    ?? (existsSync(join(bundleDir, "management-web"))
      ? join(bundleDir, "management-web")
      : existsSync(resolve(repoRoot, ".tmp/management-web-20261210"))
        ? resolve(repoRoot, ".tmp/management-web-20261210")
        : null);

  let webAssetsChecked = 0;
  let webIndexBytes = 0;
  let webSampleAssetPath = null;
  if (candidateWebDir) {
    assertSha256(
      join(candidateWebDir, "management-web-manifest.json"),
      webManifestSha,
      "management-web/management-web-manifest.json",
      { rawBytes: true },
    );
    for (const [rel, expected] of Object.entries(manifest.managementWeb.files ?? {})) {
      assertSha256(join(candidateWebDir, rel), expected, `management-web/${rel}`, { rawBytes: true });
      webAssetsChecked += 1;
    }
    const handler = await loadManagementWeb(candidateWebDir, webManifestSha, manifest.managementWeb.origin);
    const indexRes = await invokeLocalHandler(handler, "/manage/index.html");
    if (indexRes.statusCode !== 200 || indexRes.bytes.length === 0) {
      throw new Error(`WEB_HANDLER_INDEX_FAILED: status=${indexRes.statusCode}`);
    }
    webIndexBytes = indexRes.bytes.length;
    const firstJs = Object.keys(manifest.managementWeb.files ?? {}).find((p) => p.endsWith(".js"));
    if (firstJs) {
      const assetRes = await invokeLocalHandler(handler, `/manage/${firstJs}`);
      if (assetRes.statusCode !== 200 || assetRes.bytes.length === 0) {
        throw new Error(`WEB_HANDLER_ASSET_FAILED: path=${firstJs} status=${assetRes.statusCode}`);
      }
      webSampleAssetPath = `/manage/${firstJs}`;
    }
  } else if (requireWebDir) {
    throw new Error("MANIFEST_FILE_MISSING: management-web directory required but not provided");
  }

  return {
    ok: true,
    releaseId: manifest.releaseId,
    manifestSha256,
    sourceTreeDigest: manifest.sourceTreeDigest,
    bundleFilesChecked: Object.keys(manifest.bundleFiles ?? {}).length,
    sqlUpgradeChecked: (manifest.sqlUpgradeOrder ?? []).length,
    sqlRollbackChecked: (manifest.sqlRollbackFiles ?? []).length,
    serverFilesChecked: serverFiles.length,
    webDirVerified: Boolean(candidateWebDir),
    webAssetsChecked,
    webIndexBytes,
    webSampleAssetPath,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  verifyReleaseManifest(args)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
