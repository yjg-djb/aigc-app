import { createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import assert from "node:assert/strict";

const manifest = JSON.parse(await readFile("source-files.json", "utf8"));
assert.equal(process.version, "v24.19.0");
assert.equal(process.platform, "linux");
assert.equal(process.arch, "x64");
assert.equal(process.getuid(), 1000);
assert.equal(process.env.APP_RELEASE_SHA, manifest.sourceCommit);
assert.ok(manifest.files.length > 0);
assert.equal(process.env.APP_SCHEMA_VERSION, manifest.schema);
for (const file of manifest.files) {
  assert.ok((await lstat(file.path)).isFile());
  const bytes = await readFile(file.path);
  assert.equal(bytes.length, file.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256);
}
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
const policy = JSON.parse(await readFile("runtime-dependency-policy.json", "utf8"));
let dependencies = 0;
for (const [path, item] of Object.entries(lock.packages)) {
  if (!path) continue;
  assert.ok(path.startsWith("node_modules/") && !path.split("/").includes(".."));
  const installed = JSON.parse(await readFile(`${path}/package.json`, "utf8"));
  assert.equal(installed.version, item.version);
  const approved = policy.packages.find(entry => entry.name === installed.name);
  assert.equal(approved?.version, item.version);
  assert.equal(approved?.deprecated, false);
  assert.equal(item.hasInstallScript === true, false);
  dependencies += 1;
}
assert.equal(dependencies, policy.packages.length);
let nativeCandidateImportsVerified = false;
if (manifest.schema === "0102_ai_private_storage_identity_candidate") {
  // Build-time native Node smoke, without opening a pool/listener or applying migrations.
  const { privateOperationsRuntimeMigrations } = await import("./server/candidates/private-operations-runtime.ts");
  const { startPrivateOperationsCandidate } = await import("./server/candidates/private-operations-entry.mjs");
  assert.equal(privateOperationsRuntimeMigrations.at(-1).id, manifest.schema);
  assert.equal(typeof startPrivateOperationsCandidate, "function");
  nativeCandidateImportsVerified = true;
}
console.log(JSON.stringify({ nodeVersion: process.version, platform: "linux/amd64", uid: process.getuid(),
  sourceCommit: manifest.sourceCommit, archiveSha256: manifest.archiveSha256, sourceFilesVerified: manifest.files.length,
  lockedDependenciesVerified: dependencies, dependencyInstallScriptsEnabled: false, nativeCandidateImportsVerified }));
