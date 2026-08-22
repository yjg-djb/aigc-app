import assert from "node:assert/strict";
import test from "node:test";

import {
  auditManifest,
  evaluateReleaseAge,
  exactVersionFromSpec,
} from "./check-release-age.mjs";

test("accepts exact and Expo-aligned version specs", () => {
  assert.equal(exactVersionFromSpec("expo", "~57.0.10"), "57.0.10");
  assert.equal(exactVersionFromSpec("react-native", "0.86.2"), "0.86.2");
  assert.equal(exactVersionFromSpec("typescript", "^6.0.3"), "6.0.3");
});

test("rejects floating or non-registry version specs", () => {
  assert.throws(() => exactVersionFromSpec("expo", "latest"), /must use an exact/);
  assert.throws(() => exactVersionFromSpec("expo", "*"), /must use an exact/);
  assert.throws(() => exactVersionFromSpec("expo", "workspace:*"), /must use an exact/);
});

test("blocks a package until the full quarantine interval elapses", () => {
  const result = evaluateReleaseAge({
    now: "2026-08-11T07:40:42.921Z",
    packageName: "expo",
    publishedAt: "2026-08-04T07:40:42.922Z",
    version: "57.0.10",
  });

  assert.equal(result.eligible, false);
  assert.equal(result.eligibleAt, "2026-08-11T07:40:42.922Z");
});

test("allows a package at the quarantine boundary", () => {
  const result = evaluateReleaseAge({
    now: "2026-08-11T07:40:42.922Z",
    packageName: "expo",
    publishedAt: "2026-08-04T07:40:42.922Z",
    version: "57.0.10",
  });

  assert.equal(result.eligible, true);
});

test("audits dependencies and devDependencies against registry metadata", async () => {
  const metadata = {
    expo: { time: { "57.0.10": "2026-08-04T07:40:42.922Z" } },
    typescript: { time: { "6.0.3": "2026-04-16T23:38:27.905Z" } },
  };
  const fetchImpl = async url => {
    const packageName = decodeURIComponent(new URL(url).pathname.slice(1));
    return {
      ok: true,
      async json() {
        return metadata[packageName];
      },
    };
  };

  const results = await auditManifest({
    fetchImpl,
    manifest: {
      dependencies: { expo: "~57.0.10" },
      devDependencies: { typescript: "~6.0.3" },
    },
    now: "2026-08-07T00:00:00.000Z",
  });

  assert.deepEqual(
    results.map(result => [result.packageName, result.eligible]),
    [
      ["expo", false],
      ["typescript", true],
    ],
  );
});
