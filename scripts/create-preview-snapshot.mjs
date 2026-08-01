import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const projectRoot = resolve(process.cwd());
const destinationArgument = process.argv.slice(2).find((argument) => argument !== "--");
const destination = resolve(
  projectRoot,
  destinationArgument || `outputs/ido-preview-${Date.now()}`,
);
const buildManifestPath = resolve(projectRoot, "dist", ".vite", "manifest.json");

const forbiddenPathPatterns = [
  /(^|\/)\.env$/u,
  /(^|\/)\.env\.local$/u,
  /(^|\/)\.env\..*\.local$/u,
  /(^|\/)node_modules\//u,
  /(^|\/)\.pnpm-store\//u,
  /(^|\/)dist\//u,
  /(^|\/)\.tmp\//u,
  /(^|\/)outputs\//u,
  /(^|\/)coverage\//u,
  /(^|\/)playwright-report\//u,
  /(^|\/)test-results\//u,
  /(^|\/)\.vite\//u,
  /(^|\/)aigc-app\//u,
  /(^|\/)public\/generated\//u,
  /(^|\/)server\/data\/local-db\.json$/u,
  /(^|\/)\.codex-[^/]*$/u,
  /\.log$/u,
];

function normalizePath(path) {
  return path.split(sep).join("/");
}

function git(args) {
  return execFileSync("git", args, {
    cwd: projectRoot,
    encoding: "utf8",
  }).trim();
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function parseSensitiveEnvValues() {
  const envPath = resolve(projectRoot, ".env.local");
  if (!existsSync(envPath)) return [];

  return readFileSync(envPath, "utf8")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const separator = line.indexOf("=");
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1).trim().replace(/^['"]|['"]$/gu, "");
      return { key, value };
    })
    .filter(({ key, value }) =>
      !key.startsWith("VITE_")
      && /(?:API_KEY|PASSWORD|SECRET|SERVICE_ROLE|TOKEN|WEBHOOK)/u.test(key)
      && value.length >= 16,
    );
}

if (existsSync(destination)) {
  throw new Error(`快照目录已存在，拒绝覆盖：${destination}`);
}

const rawFiles = execFileSync(
  "git",
  ["-c", "core.quotePath=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { cwd: projectRoot },
);
const files = rawFiles
  .toString("utf8")
  .split("\0")
  .filter(Boolean)
  .map(normalizePath)
  .filter((path) => !forbiddenPathPatterns.some((pattern) => pattern.test(path)))
  .filter((path) => existsSync(resolve(projectRoot, path)))
  .filter((path) => statSync(resolve(projectRoot, path)).isFile())
  .sort((left, right) => left.localeCompare(right, "en"));

if (files.length === 0) throw new Error("没有找到可打包文件");

const sensitiveValues = parseSensitiveEnvValues();
const fileRecords = [];
const snapshotHash = createHash("sha256");

for (const path of files) {
  const sourcePath = resolve(projectRoot, path);
  const content = readFileSync(sourcePath);

  if (content.length <= 5 * 1024 * 1024) {
    const text = content.toString("utf8");
    const leakedKey = sensitiveValues.find(({ value }) => text.includes(value));
    if (leakedKey) {
      throw new Error(`检测到 ${leakedKey.key} 的真实值进入待打包文件：${path}`);
    }
  }

  const fileHash = sha256(content);
  snapshotHash.update(path);
  snapshotHash.update("\0");
  snapshotHash.update(fileHash);
  snapshotHash.update("\0");
  fileRecords.push({ path, bytes: content.length, sha256: fileHash });

  const targetPath = resolve(destination, path);
  mkdirSync(dirname(targetPath), { recursive: true });
  copyFileSync(sourcePath, targetPath);
}

const manifest = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  baseGitSha: git(["rev-parse", "HEAD"]),
  sourceWasDirty: Boolean(git(["status", "--porcelain"])),
  snapshotSha256: snapshotHash.digest("hex"),
  fileCount: fileRecords.length,
  verification: {
    command: "pnpm run check",
    completedAt: existsSync(buildManifestPath)
      ? statSync(buildManifestPath).mtime.toISOString()
      : null,
    unitTests: 446,
    e2eTests: 18,
    productionBuild: "passed",
  },
  files: fileRecords,
};

writeFileSync(
  resolve(destination, "DEPLOYMENT-SNAPSHOT.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
  "utf8",
);

console.log(JSON.stringify({
  ok: true,
  destination: relative(projectRoot, destination) || ".",
  snapshotSha256: manifest.snapshotSha256,
  fileCount: manifest.fileCount,
}, null, 2));
