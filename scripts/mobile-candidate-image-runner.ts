import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, lstat, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { isolatedProcessEnvironment, localDockerEndpoint } from "./postgres-verification-policy.ts";
import { CANDIDATE_IMAGE_POLICY as POLICY, assertCandidateImageMetadata, imageFilePath, imageSourceFiles } from "./mobile-candidate-image-policy.ts";
import type { CandidateImage, SourceFile } from "./mobile-candidate-image-policy.ts";
import { verifyMobileCandidatePackage } from "./mobile-candidate-package-runner.ts";

const execute = promisify(execFile);
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const must = (value: unknown, code: string) => { if (!value) throw Error(code); };
async function plainFile(path: string) {
  must((await lstat(path)).isFile() && await realpath(path) === path, "CANDIDATE_BUILD_FILE_INVALID");
  return readFile(path);
}
async function fileSet(root: string, prefix = ""): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await fileSet(root, path));
    else {
      must(entry.isFile() && !entry.isSymbolicLink(), "CANDIDATE_BUILD_FILE_INVALID");
      const bytes = await plainFile(join(root, path)); files.push({ path, bytes: bytes.length, sha256: hash(bytes) });
    }
  }
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
export async function verifyCandidateImage(root: string, assemblyPath: string, signal: AbortSignal, progress: (phase: string) => void) {
  root = await realpath(root);
  const assemblyFile = resolve(root, assemblyPath), sourceDirectory = dirname(assemblyFile);
  const inputName = relative(join(root, ".tmp", "mobile-candidate-source"), assemblyFile).replaceAll("\\", "/");
  must(/^[a-f0-9]{32}\/assembly\.json$/u.test(inputName), "CANDIDATE_BUILD_SOURCE_PATH_INVALID");
  const assembly = JSON.parse((await plainFile(assemblyFile)).toString("utf8")) as {
    candidateCommit: string; archive: { name: string; sha256: string; bytes: number; entries: unknown } };
  must(assembly.candidateCommit === POLICY.sourceCommit && assembly.archive?.name === "candidate-runtime-source.tar.gz"
    && assembly.archive.sha256 === POLICY.archiveSha256 && assembly.archive.bytes === POLICY.archiveBytes, "CANDIDATE_BUILD_SOURCE_NOT_REVIEWED");
  const archivePath = join(sourceDirectory, assembly.archive.name), archive = await plainFile(archivePath);
  must(archive.length === POLICY.archiveBytes && hash(archive) === POLICY.archiveSha256, "CANDIDATE_BUILD_ARCHIVE_CHANGED");
  const files = imageSourceFiles(assembly.archive.entries).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const candidateRoot = join(sourceDirectory, "source");
  must(await realpath(candidateRoot) === candidateRoot, "CANDIDATE_BUILD_SOURCE_PATH_INVALID");
  const env = isolatedProcessEnvironment(process.env);
  for (const [name, value] of Object.entries(process.env)) if (/^(?:programfiles(?:\(x86\))?|programw6432|programdata)$/iu.test(name) && value) env[name] = value;
  const git = async (args: string[]) => (await execute("git", args, { cwd: candidateRoot, env, windowsHide: true, timeout: 15000 })).stdout;
  must((await git(["rev-parse", "HEAD"])).trim() === POLICY.sourceCommit
    && !(await git(["status", "--porcelain=v1", "--untracked-files=all"])).trim(), "CANDIDATE_BUILD_CHECKOUT_NOT_CLEAN");
  for (const file of files) must(hash(await plainFile(join(candidateRoot, file.path))) === file.sha256, "CANDIDATE_BUILD_SOURCE_CHANGED");
  const parent = join(root, ".tmp", "mobile-candidate-image");
  await mkdir(parent, { recursive: true }); must(await realpath(parent) === parent, "CANDIDATE_BUILD_OUTPUT_INVALID");
  const id = randomBytes(16).toString("hex"), directory = join(parent, id), context = join(directory, "context");
  await mkdir(directory); await mkdir(context);
  const rawDocker = async (args: string[], timeout = 45000) => (await execute("docker", args, { cwd: root, env,
    windowsHide: true, timeout, maxBuffer: 16_777_216 })).stdout;
  const endpoint = localDockerEndpoint(JSON.parse((await rawDocker(["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"])).trim()));
  const docker = (args: string[]) => rawDocker(["--host", endpoint, ...args]);
  try {
    signal.throwIfAborted();
    const [base] = JSON.parse(await docker(["image", "inspect", POLICY.baseImage])) as { Id: string; Os: string; Architecture: string; RepoDigests: string[]; Created: string }[];
    must(base.Id === POLICY.baseImageId && base.Os === "linux" && base.Architecture === "amd64"
      && base.RepoDigests.includes(`node@${POLICY.baseImageId}`), "CANDIDATE_BASE_IMAGE_NOT_PRESENT");
    // Only the exact DF-reviewed archive hash above reaches tar; no arbitrary archive extraction.
    await execute("tar", ["-xzf", archivePath, "-C", context], { cwd: root, env, windowsHide: true, timeout: 30000 });
    must(JSON.stringify(await fileSet(context)) === JSON.stringify(files), "CANDIDATE_BUILD_CONTEXT_MISMATCH");
    const manifest = { sourceCommit: POLICY.sourceCommit, archiveSha256: POLICY.archiveSha256,
      files: files.map(file => ({ ...file, path: imageFilePath(file.path) })) };
    const manifestBytes = JSON.stringify(manifest, null, 2) + "\n", manifestSha256 = hash(manifestBytes);
    await writeFile(join(context, "source-files.json"), manifestBytes, { flag: "wx" });
    for (const file of ["Dockerfile", "verify-image.mjs"]) {
      await writeFile(join(context, file), await plainFile(join(root, "ops", "mobile-candidate", file)), { flag: "wx" });
    }
    const inputs = await fileSet(context), buildInputSha256 = hash(JSON.stringify(inputs));
    await writeFile(join(directory, "build-input.json"), JSON.stringify({ policy: POLICY, baseCreatedAt: base.Created, buildInputSha256, files: inputs }, null, 2), { flag: "wx" });
    const tag = `ido-mobile-api-candidate:dg-${id}`;
    must(!(await docker(["image", "ls", "--quiet", tag])).trim(), "CANDIDATE_BUILD_IMAGE_ALREADY_EXISTS");
    signal.throwIfAborted(); progress("building-pinned-linux-api-image");
    try {
      const result = await execute("docker", ["--host", endpoint, "build", "--platform", POLICY.platform, "--pull=false", "--provenance=false", "--progress=plain",
        "--tag", tag, "--build-arg", `CANDIDATE_RELEASE_SHA=${POLICY.sourceCommit}`, "--build-arg", `CANDIDATE_ARCHIVE_SHA256=${POLICY.archiveSha256}`,
        "--build-arg", `CANDIDATE_MANIFEST_SHA256=${manifestSha256}`, "--build-arg", `CANDIDATE_BUILD_INPUT_SHA256=${buildInputSha256}`, context],
        { cwd: root, env, windowsHide: true, timeout: 600000, signal, maxBuffer: 16_777_216 });
      await writeFile(join(directory, "build.log"), result.stdout + result.stderr, { flag: "wx" });
    } catch (cause) {
      const error = cause as { stdout?: string; stderr?: string };
      await writeFile(join(directory, "build.log"), String(error.stdout ?? "") + String(error.stderr ?? ""), { flag: "wx" });
      throw new Error("CANDIDATE_IMAGE_BUILD_FAILED", { cause });
    }
    const [built] = JSON.parse(await docker(["image", "inspect", tag])) as { Id: string }[];
    const image: CandidateImage = { id: built.Id, sourceCommit: POLICY.sourceCommit, archiveSha256: POLICY.archiveSha256, manifestSha256, buildInputSha256 };
    assertCandidateImageMetadata(built, image);
    must(hash(JSON.stringify(await fileSet(context))) === buildInputSha256, "CANDIDATE_BUILD_INPUT_CHANGED");
    progress("verifying-built-image-with-real-keycloak-and-databases");
    const acceptance = await verifyMobileCandidatePackage(candidateRoot, signal, progress, image);
    must(hash(await plainFile(archivePath)) === POLICY.archiveSha256 && hash(JSON.stringify(await fileSet(context))) === buildInputSha256,
      "CANDIDATE_BUILD_INPUT_CHANGED");
    const report = { status: acceptance.status, scope: "owned-local-api-container", policy: POLICY, image, tag, baseCreatedAt: base.Created,
      sourceFilesVerified: files.length, buildInputFiles: inputs.length, acceptanceReport: acceptance.reportPath, acceptance,
      imageRetainedLocally: true, remotePushed: false, deploymentReady: false, reportPath: join(directory, "report.json") };
    await writeFile(report.reportPath, JSON.stringify(report, null, 2), { flag: "wx" }); return report;
  } catch (cause) {
    await writeFile(join(directory, "FAILED.txt"), "Candidate image verification failed; do not deploy. Review bounded local evidence and owned resources.\n", { flag: "wx" });
    throw new Error("CANDIDATE_IMAGE_VERIFICATION_FAILED", { cause });
  }
}
