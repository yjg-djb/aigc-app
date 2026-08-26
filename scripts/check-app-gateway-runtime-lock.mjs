import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const repoRoot = process.cwd();
const runtimePackagePath = resolve(
  repoRoot,
  "ops/staging/app-gateway/package.runtime.json",
);
const runtimeLockPath = resolve(
  repoRoot,
  "ops/staging/app-gateway/package-lock.runtime.json",
);

const policyEvidencePath = resolve(
  repoRoot,
  "ops/staging/app-gateway/runtime-dependency-policy.json",
);

const [runtimePackageSource, runtimeLockSource, policyEvidenceSource] =
  await Promise.all([
    readFile(runtimePackagePath, "utf8"),
    readFile(runtimeLockPath, "utf8"),
    readFile(policyEvidencePath, "utf8"),
  ]);

const runtimePackage = JSON.parse(runtimePackageSource);
const runtimeLock = JSON.parse(runtimeLockSource);
const policyEvidence = JSON.parse(policyEvidenceSource);
const failures = [];

if (runtimeLock.lockfileVersion !== 3) {
  failures.push(`expected npm lockfileVersion 3, got ${runtimeLock.lockfileVersion}`);
}

const rootLock = runtimeLock.packages?.[""];
if (!rootLock) {
  failures.push("runtime lock is missing its root package entry");
} else {
  for (const field of ["name", "version"]) {
    if (rootLock[field] !== runtimePackage[field]) {
      failures.push(
        `runtime lock root ${field} does not match package.runtime.json`,
      );
    }
  }
  if (
    JSON.stringify(rootLock.dependencies ?? {}) !==
    JSON.stringify(runtimePackage.dependencies ?? {})
  ) {
    failures.push("runtime lock root dependencies do not match package.runtime.json");
  }
}

if (policyEvidence.schemaVersion !== 1) {
  failures.push("runtime dependency evidence schemaVersion must be 1");
}
if (policyEvidence.policy?.minimumReleaseAgeMinutes !== 10080) {
  failures.push("runtime dependency evidence must enforce a seven-day age");
}
if (policyEvidence.policy?.registry !== "https://registry.npmjs.org/") {
  failures.push("runtime dependency evidence uses an unexpected registry");
}

const cutoff = new Date(policyEvidence.policy?.cutoffExclusive);
const generatedAt = new Date(policyEvidence.generatedAt);
if (
  Number.isNaN(cutoff.getTime()) ||
  Number.isNaN(generatedAt.getTime()) ||
  generatedAt.getTime() - cutoff.getTime() < 10080 * 60 * 1000
) {
  failures.push("runtime dependency evidence does not prove a full seven days");
}

const evidenceByName = new Map();
for (const item of policyEvidence.packages ?? []) {
  if (evidenceByName.has(item.name)) {
    failures.push(`duplicate dependency evidence for ${item.name}`);
  }
  evidenceByName.set(item.name, item);
  if (item.deprecated !== false) {
    failures.push(`${item.name}@${item.version} is deprecated or unverified`);
  }
  const publishedAt = new Date(item.publishedAt);
  if (
    Number.isNaN(publishedAt.getTime()) ||
    publishedAt.getTime() >= cutoff.getTime()
  ) {
    failures.push(`${item.name}@${item.version} violates the release-age cutoff`);
  }
}

const lockedNames = new Set();

for (const [packagePath, details] of Object.entries(runtimeLock.packages ?? {})) {
  if (!packagePath) continue;
  const marker = "node_modules/";
  const markerIndex = packagePath.lastIndexOf(marker);
  if (markerIndex < 0) {
    failures.push(`unexpected runtime lock package path: ${packagePath}`);
    continue;
  }

  const packageName = packagePath.slice(markerIndex + marker.length);
  lockedNames.add(packageName);
  const evidence = evidenceByName.get(packageName);
  if (!evidence) {
    failures.push(`${packageName}@${details.version} lacks policy evidence`);
  } else if (evidence.version !== details.version) {
    failures.push(
      `${packageName} locked ${details.version}, evidence records ${evidence.version}`,
    );
  }

  if (
    typeof details.resolved !== "string" ||
    !details.resolved.startsWith("https://registry.npmjs.org/")
  ) {
    failures.push(`${packageName} does not use the HTTPS npm registry`);
  }
  if (
    typeof details.integrity !== "string" ||
    !details.integrity.startsWith("sha512-")
  ) {
    failures.push(`${packageName} does not have a SHA-512 integrity value`);
  }
  if (details.hasInstallScript === true) {
    failures.push(`${packageName} unexpectedly declares an install script`);
  }
}

for (const packageName of evidenceByName.keys()) {
  if (!lockedNames.has(packageName)) {
    failures.push(`${packageName} has policy evidence but is absent from the lock`);
  }
}

if (failures.length > 0) {
  console.error("App gateway runtime lock check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  `App gateway runtime lock passed: ${lockedNames.size} exact packages, HTTPS registry, SHA-512 integrity, seven-day release-age evidence, no deprecations.`,
);
