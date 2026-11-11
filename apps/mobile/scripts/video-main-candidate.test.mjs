import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { candidate, assertVideoCandidate, videoCandidateForBuild } from "../config/video-main-candidate.cjs";
const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const eas = JSON.parse(await readFile(new URL("../eas.json", import.meta.url), "utf8"));
const now = Date.parse(candidate.acceptedAt) + 1000;
const env = eas.build["internal-video-android"].env;
Object.assign(process.env, env);
const { createConfig } = await import("../app.config.mjs");

test("main iOS and Android configurations include the real video plugin with background and PiP off", () => {
  for (const profile of ["development", "internal-release", "internal-video-android"]) {
    const config = createConfig(eas.build[profile].env);
    assert.deepEqual(config.plugins.find(value => Array.isArray(value) && value[0] === "expo-video"),
      ["expo-video", { supportsBackgroundPlayback: false, supportsPictureInPicture: false }]);
    assert.equal(config.extra.videoMainCandidate.id, candidate.id);
    assert.equal(config.extra.videoMainCandidate.productionEligible, false);
    assert.equal(config.newArchEnabled, true); assert.equal(config.updates.enabled, false);
    assert.ok(config.extra.publicRuntime.nativeCapabilitiesEnabled.includes("short-video-feed-internal-candidate"));
    if (profile === "internal-video-android") {
      assert.ok(config.platforms.includes("android"));
      assert.equal(config.extra.alipayMainCandidate, undefined);
    }
  }
});
test("production, unknown hosts, unknown distribution and unbound cloud builds are rejected", () => {
  for (const changed of [{ MOBILE_ENV: "production" }, { EXPO_PUBLIC_API_BASE_URL: "https://other.invalid" },
    { MOBILE_ANDROID_APPLICATION_ID: "com.other.app" }, { EAS_BUILD_PROFILE: "production" },
    { EAS_BUILD_PLATFORM: "web" }, { EAS_BUILD: "true", EAS_BUILD_PROFILE: "" },
    { EAS_BUILD_PLATFORM: "ios" }]) {
    assert.throws(() => videoCandidateForBuild({ ...env, ...changed }, pkg, eas, now), /VIDEO_INTERNAL_CANDIDATE_DENIED/);
  }
  assert.throws(() => videoCandidateForBuild(env, pkg, { build: { ...eas.build,
    "internal-video-android": { ...eas.build["internal-video-android"], distribution: "store" } } }, now));
  assert.throws(() => createConfig({ ...env, MOBILE_ENV: "production", EXPO_PUBLIC_MOBILE_ENV: "production" }), /VIDEO_INTERNAL_CANDIDATE_DENIED/);
});
test("exact dependency, framework baseline and fixed deadline cannot silently change", () => {
  for (const time of [Date.parse(candidate.acceptedAt) - 1, Date.parse(candidate.expiresAt), NaN]) {
    assert.throws(() => videoCandidateForBuild(env, pkg, eas, time));
  }
  for (const changed of [{ version: "57.0.5" }, { expiresAt: "2027-01-01T00:00:00.000Z" },
    { productionEligible: true }, { otaEnabled: true }, { backgroundPlayback: true }, { buildAuthorized: true }]) {
    assert.throws(() => assertVideoCandidate({ ...candidate, ...changed }, now));
  }
  for (const changed of [{ "expo-video": "^57.0.2" }, { expo: "57.0.11" }]) {
    assert.throws(() => videoCandidateForBuild(env, { ...pkg, dependencies: { ...pkg.dependencies, ...changed } }, eas, now));
  }
  assert.equal(videoCandidateForBuild(env, pkg, eas, now).id, candidate.id);
});
