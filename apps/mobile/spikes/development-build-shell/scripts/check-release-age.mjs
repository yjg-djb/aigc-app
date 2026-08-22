import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_MINIMUM_RELEASE_AGE_MINUTES = 10_080;
const ALLOWED_VERSION_SPEC = /^[~^]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

export function exactVersionFromSpec(packageName, versionSpec) {
  const match = ALLOWED_VERSION_SPEC.exec(versionSpec);
  if (!match) {
    throw new Error(
      `${packageName} must use an exact, ~, or ^ semantic version for the release-age audit; received ${versionSpec}`,
    );
  }
  return match[1];
}

export function evaluateReleaseAge({
  minimumReleaseAgeMinutes = DEFAULT_MINIMUM_RELEASE_AGE_MINUTES,
  now,
  packageName,
  publishedAt,
  version,
}) {
  const currentTime = new Date(now);
  const publicationTime = new Date(publishedAt);
  if (Number.isNaN(currentTime.getTime()) || Number.isNaN(publicationTime.getTime())) {
    throw new Error(`${packageName}@${version} returned an invalid publication timestamp.`);
  }

  const eligibleAt = new Date(
    publicationTime.getTime() + minimumReleaseAgeMinutes * 60_000,
  );

  return {
    eligible: currentTime.getTime() >= eligibleAt.getTime(),
    eligibleAt: eligibleAt.toISOString(),
    packageName,
    publishedAt: publicationTime.toISOString(),
    version,
  };
}

async function fetchPackageMetadata(packageName, fetchImpl) {
  const registryUrl = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
  const response = await fetchImpl(registryUrl, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(
      `npm registry request failed for ${packageName}: ${response.status} ${response.statusText}`,
    );
  }
  return response.json();
}

export async function auditManifest({
  fetchImpl = fetch,
  manifest,
  minimumReleaseAgeMinutes = DEFAULT_MINIMUM_RELEASE_AGE_MINUTES,
  now = new Date(),
}) {
  const packageSpecs = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  };

  return Promise.all(
    Object.entries(packageSpecs).map(async ([packageName, versionSpec]) => {
      const version = exactVersionFromSpec(packageName, versionSpec);
      const metadata = await fetchPackageMetadata(packageName, fetchImpl);
      const publishedAt = metadata.time?.[version];
      if (!publishedAt) {
        throw new Error(`npm registry has no publication time for ${packageName}@${version}.`);
      }
      return evaluateReleaseAge({
        minimumReleaseAgeMinutes,
        now,
        packageName,
        publishedAt,
        version,
      });
    }),
  );
}

async function main() {
  const manifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  const results = await auditManifest({ manifest });
  const blocked = results.filter(result => !result.eligible);

  console.table(
    results.map(result => ({
      package: `${result.packageName}@${result.version}`,
      publishedAt: result.publishedAt,
      eligibleAt: result.eligibleAt,
      status: result.eligible ? "eligible" : "blocked",
    })),
  );

  if (blocked.length > 0) {
    throw new Error(
      `Dependency installation remains blocked: ${blocked
        .map(result => `${result.packageName}@${result.version} until ${result.eligibleAt}`)
        .join(", ")}`,
    );
  }

  console.log(
    "Direct dependency release-age audit passed. pnpm install must still enforce transitive dependency quarantine.",
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
