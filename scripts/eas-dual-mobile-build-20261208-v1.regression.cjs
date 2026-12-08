"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkCandidateContext, environmentFor, requireSuccessfulLocalCommand } = require("./eas-dual-mobile-build-20261208-v1.cjs");
const mobile = path.resolve(__dirname, "../apps/mobile");
const projectId = "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3";
const files = ["package.json", "eas.json", "config/materials-main-candidate.cjs", "config/materials-main-candidate.json", "config/video-main-candidate.cjs",
  "config/video-main-candidate.json", "config/alipay-main-candidate.cjs", "config/alipay-main-candidate.json", "config/alipay-android-candidate.cjs", "config/alipay-android-candidate.json",
  "config/voice-main-candidate.cjs", "config/voice-main-candidate.json"];

const clocked = new WeakSet();
function fixture(t, platform) {
  if (!clocked.has(t)) { t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-08T12:00:00.000Z") }); clocked.add(t); }
  const source = fs.mkdtempSync(path.join(os.tmpdir(), "ido-dual-context-"));
  t.after(() => {
    assert.equal(path.dirname(source), os.tmpdir());
    assert.ok(path.basename(source).startsWith("ido-dual-context-"));
    fs.rmSync(source, { recursive: true });
  });
  fs.mkdirSync(path.join(source, "config"));
  for (const file of files) fs.copyFileSync(path.join(mobile, file), path.join(source, file));
  const env = environmentFor(platform);
  const extra = { eas: { projectId }, publicRuntime: { environment: "staging", developmentClientEnabled: false },
    videoMainCandidate: { id: "feed-video-internal-20261206-v1", productionEligible: false },
    materialsMainCandidate: { id: "creation-materials-internal-20261206-v1", productionEligible: false },
    voiceMainCandidate: { id: "voice-input-internal-20261206-v1", productionEligible: false, expiresAt: "2026-12-13T03:00:00.000Z" },
    ...(platform === "ios" ? { alipayMainCandidate: { id: "alipay-ios-internal-20261206-v1", productionEligible: false } }
      : { alipayAndroidCandidate: { id: "alipay-android-internal-20261206-v1", productionEligible: false } }) };
  const exp = { owner: "ido_pp", slug: "ai-personalization-mobile", scheme: platform === "ios" ? ["fcztcx", "fcztcx-alipay-pay"] : "fcztcx",
    platforms: [platform], newArchEnabled: true, updates: { enabled: false }, android: { package: "com.fcztcx.mobile" },
    ios: { bundleIdentifier: "com.fcztcx.mobile", appleTeamId: "MGYGWUY59K", infoPlist: { ITSAppUsesNonExemptEncryption: false } }, extra };
  const profile = platform === "ios" ? "internal-release" : "internal-video-android";
  const ctx = { exp, env: { ...env }, platform, projectId, accountName: "ido_pp", projectName: exp.slug,
    buildProfileName: profile, nonInteractive: true, workflow: "managed", localBuildOptions: {}, projectDir: source,
    easJsonCliConfig: { appVersionSource: "remote" }, credentialsCtx: { freezeCredentials: true, appStore: {} },
    buildProfile: { env: { ...env }, distribution: "internal", autoIncrement: true, developmentClient: false, credentialsSource: "remote",
      ...(platform === "android" ? { buildType: "apk" } : {}) } };
  return { source, ctx, check: () => checkCandidateContext(ctx, profile, source, platform) };
}

for (const platform of ["ios", "android"]) {
  test(`${platform}: accepts its own renewed candidates`, t => {
    assert.doesNotThrow(fixture(t, platform).check);
  });
}

test("each platform rejects the other platform's Alipay candidate", t => {
  const a = fixture(t, "android");
  a.ctx.env.IDO_ALIPAY_MAIN_CANDIDATE = "alipay-ios-internal-20261206-v1"; a.ctx.buildProfile.env = { ...a.ctx.env };
  assert.throws(a.check, /DUAL_BUILD_ENV_CHANGED/);
  const i = fixture(t, "ios");
  i.ctx.exp.extra.alipayAndroidCandidate = { id: "alipay-android-internal-20261206-v1", productionEligible: false };
  delete i.ctx.exp.extra.alipayMainCandidate;
  assert.throws(i.check, /ALIPAY_MAIN_CANDIDATE_DENIED/);
});

test("android requires an APK and the Android-only Expo config", t => {
  const f = fixture(t, "android");
  f.ctx.buildProfile.buildType = "app-bundle";
  assert.throws(f.check, /DUAL_BUILD_ANDROID_CHANGED/);
  const g = fixture(t, "android");
  g.ctx.exp.platforms = ["ios", "android"];
  assert.throws(g.check, /ALIPAY_ANDROID_CANDIDATE_DENIED/);
});

test("environment, credentials and the 2026-12-13 deadline stay enforced", t => {
  const f = fixture(t, "android");
  f.ctx.env.MOBILE_ENV = "production";
  assert.throws(f.check, /DUAL_BUILD_ENV_CHANGED/);
  f.ctx.env.MOBILE_ENV = "staging";
  f.ctx.buildProfile.credentialsSource = "local";
  assert.throws(f.check, /CONTEXT_MISMATCH/);
  f.ctx.buildProfile.credentialsSource = "remote";
  t.mock.timers.setTime(Date.parse("2026-12-13T03:00:00.000Z"));
  assert.throws(f.check, /CANDIDATE_DENIED/);
});

test("the voice candidate must be in the Expo config, internal only", t => {
  const f = fixture(t, "ios");
  delete f.ctx.exp.extra.voiceMainCandidate;
  assert.throws(f.check, /DUAL_BUILD_VOICE_CONFIG_CHANGED/);
  const g = fixture(t, "android");
  g.ctx.exp.extra.voiceMainCandidate = { id: "voice-input-internal-20261206-v1", productionEligible: true };
  assert.throws(g.check, /DUAL_BUILD_VOICE_CONFIG_CHANGED/);
});

test("the voice candidate also stops at its deadline", t => {
  const f = fixture(t, "ios");
  t.mock.timers.setTime(Date.parse("2026-12-06T02:59:59.000Z"));
  assert.throws(f.check, /CANDIDATE_DENIED/);
});

// Local JS export is a required gate: a successful wrapper must not hide a failed child.
test("local export rejects a nonzero exit status", () => {
  assert.throws(() => requireSuccessfulLocalCommand({ status: 1, signal: null }, "IOS_EXPORT"), /IOS_EXPORT_FAILED/);
});
test("local export rejects spawn errors, signals, and absent exit status", () => {
  for (const result of [{ status: null, error: Error("spawn failed") }, { status: null, signal: "SIGTERM" }, { status: undefined }]) {
    assert.throws(() => requireSuccessfulLocalCommand(result, "ANDROID_EXPORT"), /ANDROID_EXPORT_FAILED/);
  }
});
test("local export accepts only a clean zero exit status", () => {
  assert.doesNotThrow(() => requireSuccessfulLocalCommand({ status: 0, error: undefined, signal: null }, "IOS_EXPORT"));
  assert.throws(() => requireSuccessfulLocalCommand({ status: 0, error: Error("spawn failed") }, "IOS_EXPORT"), /IOS_EXPORT_FAILED/);
});
