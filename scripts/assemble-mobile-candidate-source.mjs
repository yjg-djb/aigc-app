import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const execute = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REVIEW_PATH = "ops/mobile-candidate/reviewed-source.json";
const ROLES = Object.freeze({
  "server/bootstrap.mjs": "runtime",
  "server/storage/postgres/database.ts": "runtime",
  "server/storage/postgres/runtime-schema-gate.ts": "runtime",
  "tests/unit/postgres-database-connection.test.ts": "verification",
  "tests/unit/runtime-schema-gate.test.ts": "verification",
});
export const candidateArchivePaths = Object.freeze(["server", "tests/contract",
  "ops/staging/app-gateway/package.runtime.json", "ops/staging/app-gateway/package-lock.runtime.json",
  "ops/staging/app-gateway/runtime-dependency-policy.json"]);
const must = (condition, code) => { if (!condition) throw new Error(code); };
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function validateCandidateReview(review) {
  must(review?.schemaVersion === 1 && /^[a-f0-9]{40}$/u.test(review.baseCommit ?? "")
    && review.scope === "local-reviewed-source-only" && Array.isArray(review.files)
    && review.files.length === Object.keys(ROLES).length, "CANDIDATE_REVIEW_INVALID");
  const seen = new Set();
  for (const file of review.files) {
    must(file && Object.hasOwn(ROLES, file.path) && !seen.has(file.path) && file.role === ROLES[file.path]
      && Number.isSafeInteger(file.bytes) && file.bytes > 0 && /^[a-f0-9]{64}$/u.test(file.sha256 ?? ""), "CANDIDATE_REVIEW_INVALID");
    seen.add(file.path);
  }
  return review;
}

export function validateCandidateArchiveFiles(files) {
  must(files.length > 0 && new Set(files).size === files.length, "CANDIDATE_ARCHIVE_SCOPE_INVALID");
  for (const file of files) {
    must(typeof file === "string" && !file.split("/").some(part => part === ".." || part === "." || !part)
      && !file.includes("\\") && ![...file].some(character => character.charCodeAt(0) < 32)
      && candidateArchivePaths.some((path, index) => file === path || (index < 2 && file.startsWith(`${path}/`)))
      && !/(?:^|\/)(?:node_modules|\.git|outputs)(?:\/|$)|\.(?:log|pem|key|p12|pfx)$/iu.test(file)
      && (!file.startsWith("server/data/") || ["server/data/fashion-products.seed.json", "server/data/products.seed.json"].includes(file))
      && (!/(?:^|\/)\.env(?:$|\.)/iu.test(file) || file.endsWith("/.env.example")), "CANDIDATE_ARCHIVE_SCOPE_INVALID");
  }
}

export function parseCandidateSourceArguments(args) {
  must(args.length <= 1 && (args.length === 0 || args[0] === "--preview" || args[0] === "--assemble"), "CANDIDATE_SOURCE_ARGUMENTS_INVALID");
  return args[0] === "--assemble" ? "assemble" : "preview";
}

// No inherited Git overrides, service credentials, shell interpolation, network transport or credential helper.
function gitEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(?:path|pathext|systemroot|windir|temp|tmp|home|userprofile)$/iu.test(name)));
}
async function git(root, args) {
  return (await execute("git", ["-c", "core.autocrlf=false", "-c", "core.quotepath=false", "-c", "protocol.allow=never",
    "-c", "protocol.file.allow=always", ...args], { cwd: root, env: gitEnvironment(), windowsHide: true,
    timeout: 120000, maxBuffer: 16_777_216, encoding: "buffer" })).stdout;
}
const gitText = async (root, args) => (await git(root, args)).toString("utf8");
const names = bytes => bytes.split("\0").filter(Boolean).sort();
async function ordinaryFile(root, path) {
  const absolute = join(root, path), stat = await lstat(absolute);
  must(stat.isFile() && !stat.isSymbolicLink() && await realpath(absolute) === absolute, "CANDIDATE_SOURCE_FILE_INVALID");
  return readFile(absolute);
}
async function sourceState(root) {
  const head = (await gitText(root, ["rev-parse", "HEAD"])).trim();
  const status = await gitText(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const paths = names(await gitText(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]));
  const digest = createHash("sha256");
  for (const path of paths) digest.update(`${path}\0${sha256(await readFile(join(root, path)))}\n`);
  return { head, status, filesSha256: digest.digest("hex"), indexSha256: sha256(await git(root, ["diff", "--cached", "--binary"])) };
}

export async function assembleCandidateSource(root, mode = "preview") {
  must(mode === "preview" || mode === "assemble", "CANDIDATE_SOURCE_ARGUMENTS_INVALID");
  root = await realpath(root);
  const reviewBytes = await ordinaryFile(root, REVIEW_PATH);
  const review = validateCandidateReview(JSON.parse(reviewBytes.toString("utf8")));
  const before = await sourceState(root);
  must((await gitText(root, ["rev-parse", `${review.baseCommit}^{commit}`])).trim() === review.baseCommit, "CANDIDATE_BASE_INVALID");
  const runtimeChanges = names(await gitText(root, ["diff", "--name-only", "-z", review.baseCommit, "--", ...candidateArchivePaths]));
  const untrackedRuntime = names(await gitText(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...candidateArchivePaths]));
  must(JSON.stringify([...new Set([...runtimeChanges, ...untrackedRuntime])].sort())
    === JSON.stringify(Object.keys(ROLES).filter(path => ROLES[path] === "runtime").sort()), "CANDIDATE_UNREVIEWED_RUNTIME_CHANGE");
  const reviewedBytes = new Map();
  for (const file of review.files) {
    const bytes = await ordinaryFile(root, file.path);
    must(bytes.length === file.bytes && sha256(bytes) === file.sha256, "CANDIDATE_REVIEW_BYTES_CHANGED");
    reviewedBytes.set(file.path, bytes);
  }
  const base = { scope: review.scope, baseCommit: review.baseCommit, reviewSha256: sha256(reviewBytes),
    reviewedFiles: review.files, deploymentReady: false, imageBuilt: false, remoteExecuted: false };
  if (mode === "preview") return { ...base, status: "preview", filesWritten: false };
  const id = randomBytes(16).toString("hex"), parent = join(root, ".tmp", "mobile-candidate-source");
  await mkdir(parent, { recursive: true });
  must(await realpath(parent) === parent, "CANDIDATE_OUTPUT_PATH_INVALID");
  const directory = join(parent, id), candidate = join(directory, "source");
  await mkdir(directory); // Exclusive random directory; never overwrite or recursively remove an existing checkout.
  try {
    await git(root, ["clone", "--shared", "--no-checkout", "--", root, candidate]);
    await git(candidate, ["remote", "remove", "origin"]);
    await git(candidate, ["config", "core.autocrlf", "false"]);
    await git(candidate, ["checkout", "--detach", review.baseCommit]);
    for (const [path, bytes] of reviewedBytes) await writeFile(join(candidate, path), bytes);
    await git(candidate, ["add", "--", ...review.files.map(file => file.path)]);
    const staged = names(await gitText(candidate, ["diff", "--cached", "--name-only", "-z"]));
    must(JSON.stringify(staged) === JSON.stringify(Object.keys(ROLES).sort()), "CANDIDATE_COMMIT_SCOPE_INVALID");
    // These are byte-reviewed copies. Verify Git's actual blobs, including mixed historical line endings.
    for (const file of review.files) must(sha256(await git(candidate, ["show", `:${file.path}`])) === file.sha256, "CANDIDATE_BLOB_BYTES_CHANGED");
    await git(candidate, ["-c", "user.name=Candidate Assembly", "-c", "user.email=candidate-assembly@localhost",
      "-c", "commit.gpgsign=false", "commit", "-m", "Review schema authority and transaction failure handling for isolated candidate"]);
    const commit = (await gitText(candidate, ["rev-parse", "HEAD"])).trim();
    await git(candidate, ["branch", `codex/mobile-candidate-source-${id}`]);
    must(!(await gitText(candidate, ["status", "--porcelain=v1", "--untracked-files=all"])).trim(), "CANDIDATE_CHECKOUT_DIRTY");
    const files = names(await gitText(candidate, ["ls-tree", "-r", "--name-only", "-z", commit, "--", ...candidateArchivePaths]));
    validateCandidateArchiveFiles(files);
    const entries = [];
    for (const path of files) {
      const bytes = await ordinaryFile(candidate, path);
      must(sha256(bytes) === sha256(await git(candidate, ["show", `${commit}:${path}`])), "CANDIDATE_ARCHIVE_BYTES_CHANGED");
      entries.push({ path, bytes: bytes.length, sha256: sha256(bytes) });
    }
    const archive = join(directory, "candidate-runtime-source.tar.gz");
    await git(candidate, ["archive", "--format=tar.gz", `--output=${archive}`, commit, "--", ...candidateArchivePaths]);
    await writeFile(join(directory, "reviewed-source.json"), reviewBytes, { flag: "wx" });
    await writeFile(join(directory, "candidate.patch"), await git(candidate, ["diff", "--binary", review.baseCommit, commit]), { flag: "wx" });
    must(JSON.stringify(await sourceState(root)) === JSON.stringify(before), "CANDIDATE_ORIGINAL_SOURCE_CHANGED");
    const archiveBytes = await readFile(archive);
    const report = { ...base, status: "assembled-unverified", executionId: id, candidateCommit: commit,
      candidateDirectory: relative(root, candidate).replaceAll("\\", "/"), workingTreeDirty: false,
      originalSourceUnchanged: true, archive: { name: "candidate-runtime-source.tar.gz", bytes: archiveBytes.length,
        sha256: sha256(archiveBytes), entries }, dependenciesInstalled: false,
      excludedDeploymentFiles: ["compose.staging.yml", "Dockerfile", "runtime env and credentials"],
      pending: ["exact-archive-byte-verification", "isolated-candidate-regression", "pinned-runtime-image-build", "remote-resources-and-https", "current-mobile-device-acceptance"] };
    await writeFile(join(directory, "assembly.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
    return { ...base, status: report.status, candidateCommit: commit, candidateDirectory: report.candidateDirectory,
      reportPath: join(directory, "assembly.json"), archiveSha256: report.archive.sha256 };
  } catch (cause) {
    await writeFile(join(directory, "FAILED.txt"), "Assembly failed; retain this local directory for review. Do not use as a candidate.\n", { flag: "wx" });
    throw new Error("CANDIDATE_ASSEMBLY_FAILED", { cause });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assembleCandidateSource(ROOT, parseCandidateSourceArguments(process.argv.slice(2)))
    .then(report => console.log(JSON.stringify(report, null, 2)))
    .catch(error => { console.error(/^CANDIDATE_[A-Z_]+$/u.test(error.message) ? error.message : "CANDIDATE_ASSEMBLY_FAILED"); process.exitCode = 1; });
}
