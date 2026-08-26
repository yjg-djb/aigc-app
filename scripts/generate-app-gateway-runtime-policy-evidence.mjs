import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const cutoffValue = args.get("--cutoff");
const outputValue = args.get("--output");
if (!cutoffValue || !outputValue) {
  throw new Error("Usage: --cutoff <ISO timestamp> --output <path>");
}

const cutoff = new Date(cutoffValue);
if (Number.isNaN(cutoff.getTime())) throw new Error("Invalid cutoff timestamp.");

const repoRoot = process.cwd();
const runtimeLock = JSON.parse(
  await readFile(
    resolve(repoRoot, "ops/staging/app-gateway/package-lock.runtime.json"),
    "utf8",
  ),
);

const lockedPackages = Object.entries(runtimeLock.packages ?? {})
  .filter(([packagePath]) => packagePath)
  .map(([packagePath, details]) => ({
    name: packagePath.slice(packagePath.lastIndexOf("node_modules/") + 13),
    version: details.version,
  }))
  .sort((left, right) => left.name.localeCompare(right.name));

async function readPackageEvidence({ name, version }) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const registryUrl = `https://registry.npmjs.org/${encodeURIComponent(name)}`;
      const response = await fetch(registryUrl, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(
          `${name}: npm registry returned HTTP ${response.status}`,
        );
      }
      const metadata = await response.json();
      const versionMetadata = metadata.versions?.[version];
      const publishedAt = metadata.time?.[version];
      if (!versionMetadata || !publishedAt) {
        throw new Error(`${name}@${version}: registry metadata is incomplete`);
      }
      if (versionMetadata.deprecated) {
        throw new Error(
          `${name}@${version}: deprecated: ${versionMetadata.deprecated}`,
        );
      }
      if (new Date(publishedAt).getTime() >= cutoff.getTime()) {
        throw new Error(
          `${name}@${version}: published ${publishedAt}, after cutoff ${cutoff.toISOString()}`,
        );
      }
      return { name, version, publishedAt, deprecated: false };
    } catch (error) {
      lastError = error;
      if (attempt < 3) await delay(attempt * 500);
    }
  }
  throw lastError;
}

const evidencePackages = new Array(lockedPackages.length);
let nextPackageIndex = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (nextPackageIndex < lockedPackages.length) {
      const packageIndex = nextPackageIndex;
      nextPackageIndex += 1;
      evidencePackages[packageIndex] = await readPackageEvidence(
        lockedPackages[packageIndex],
      );
    }
  }),
);

const evidence = {
  schemaVersion: 1,
  policy: {
    minimumReleaseAgeMinutes: 10080,
    cutoffExclusive: cutoff.toISOString(),
    registry: "https://registry.npmjs.org/",
  },
  generatedAt: new Date().toISOString(),
  packages: evidencePackages,
};

await writeFile(
  resolve(repoRoot, outputValue),
  `${JSON.stringify(evidence, null, 2)}\n`,
  "utf8",
);
console.log(
  `Recorded release-age evidence for ${evidencePackages.length} runtime packages.`,
);
