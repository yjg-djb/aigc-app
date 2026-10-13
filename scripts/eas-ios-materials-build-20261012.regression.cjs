"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkCandidateContext, candidateEnvironment } = require("./eas-ios-materials-build-20261012.cjs");
const { publicEnvironment } = require("./eas-android-candidate-build.cjs");
const mobile = path.resolve(__dirname, "../apps/mobile");
function fixture(t) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-12T06:00:00.000Z") });
  const source = fs.mkdtempSync(path.join(os.tmpdir(), "ido-materials-context-"));
  t.after(() => {
    assert.equal(path.dirname(source), os.tmpdir());
    assert.ok(path.basename(source).startsWith("ido-materials-context-"));
    fs.rmSync(source, { recursive: true });
  });
  fs.mkdirSync(path.join(source, "config"));
  for (const file of ["package.json", "eas.json", "config/materials-main-candidate.cjs", "config/materials-main-candidate.json", "config/alipay-main-candidate.cjs", "config/alipay-main-candidate.json"]) {
    fs.copyFileSync(path.join(mobile, file), path.join(source, file));
  }
  const env = { ...publicEnvironment("internal-release"), ...candidateEnvironment };
  const projectId = "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3";
  const exp = { owner: "ido_pp", slug: "ai-personalization-mobile", scheme: ["fcztcx", "fcztcx-alipay-pay"],
    platforms: ["ios"], newArchEnabled: true, updates: { enabled: false }, android: { package: "com.fcztcx.mobile" },
    ios: { bundleIdentifier: "com.fcztcx.mobile", appleTeamId: "MGYGWUY59K", infoPlist: { ITSAppUsesNonExemptEncryption: false } },
    extra: { eas: { projectId }, publicRuntime: { environment: "staging", developmentClientEnabled: false },
      alipayMainCandidate: { id: "alipay-ios-internal-20261007-v1", productionEligible: false } } };
  const ctx = { exp, env, platform: "ios", projectId, accountName: "ido_pp", projectName: exp.slug,
    buildProfileName: "internal-release", nonInteractive: true, workflow: "managed", localBuildOptions: {}, projectDir: source,
    easJsonCliConfig: { appVersionSource: "remote" }, credentialsCtx: { freezeCredentials: true, appStore: {} },
    buildProfile: { env: { ...env }, distribution: "internal", autoIncrement: true, developmentClient: false, credentialsSource: "remote" } };
  return { source, ctx, check: () => checkCandidateContext(ctx, "internal-release", source, "ios") };
}
test("validates dependency versions from the source package, not Expo config", t => {
  const f = fixture(t);
  assert.equal(f.ctx.exp.dependencies, undefined);
  assert.doesNotThrow(f.check);
});
test("rejects missing or changed native dependency despite plausible Expo config", t => {
  const f = fixture(t);
  const file = path.join(f.source, "package.json"), pkg = JSON.parse(fs.readFileSync(file));
  f.ctx.exp.dependencies = { ...pkg.dependencies };
  pkg.dependencies["expo-image-picker"] = "57.0.8";
  fs.writeFileSync(file, JSON.stringify(pkg));
  assert.throws(f.check, /MATERIALS_INTERNAL_CANDIDATE_DENIED/);
  delete pkg.dependencies["expo-image-picker"];
  fs.writeFileSync(file, JSON.stringify(pkg));
  assert.throws(f.check, /MATERIALS_INTERNAL_CANDIDATE_DENIED/);
});
test("preserves platform, environment, credentials and expiry restrictions", t => {
  const f = fixture(t);
  assert.throws(() => checkCandidateContext(f.ctx, "internal-release", f.source, "android"), /PROFILE_DENIED/);
  f.ctx.env.MOBILE_ENV = "production";
  assert.throws(f.check, /ENVIRONMENT_CHANGED/);
  f.ctx.env.MOBILE_ENV = "staging";
  f.ctx.credentialsCtx.freezeCredentials = false;
  assert.throws(f.check, /CONTEXT_MISMATCH/);
  f.ctx.credentialsCtx.freezeCredentials = true;
  t.mock.timers.setTime(Date.parse("2026-10-19T03:56:06.000Z"));
  assert.throws(f.check, /MATERIALS_INTERNAL_CANDIDATE_DENIED/);
});
