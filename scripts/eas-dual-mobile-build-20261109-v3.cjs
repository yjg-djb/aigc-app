"use strict";
// v13, 2026-11-09 (user: "构建"): iOS 33 and Android 25, one job each, no retry. v12 plus the root-cause fixes
// 2a01b287e (view flattening: iOS create input keyboard, feed flash; Android keyboard lifts; studio edges) and c7e0e957a
// (feed keeps content on return, product detail side bands), and the approved loading plan (009479f3f, d129c94a4, ec7b44226).
// Candidates remain internal-only under ADR-0015 until 2026-11-16T03:00:00Z. Node v24.22.1 must be on PATH.
// Seal with .tmp/dual-mobile-build-20261109-v3/seal.cjs before --check.
// Not build approval: each `--execute <platform>` may run only after the user explicitly approves that build,
// and the single-build guard refuses a second job or retry per platform.
const fs = require("node:fs"), path = require("node:path");
const { createHash } = require("node:crypto");
const base = require("./eas-android-candidate-build.cjs");
const ios = require("./eas-ios-existing-credentials.cjs");
const android = require("./eas-android-existing-credentials.cjs");
const { installSingleBuildGuard } = require("./eas-ios-single-build.cjs");
const repository = path.resolve(__dirname, "..");
const fixed = Object.freeze({
  projectId: "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3",
  manifest: "docs/optimizations/2026-11-09/dual-mobile-build-v13-upload-manifest.json",
  manifestSha256: "e244cbb954e04c712d0555091151406085d3bda732ea2ad4326445285460caf9",
  source: ".tmp/dual-mobile-build-20261109-v3/source",
  node: "C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe",
});
const candidates = Object.freeze({
  ios: Object.freeze({ IDO_ALIPAY_MAIN_CANDIDATE: "alipay-ios-internal-20261109-v1" }),
  android: Object.freeze({ IDO_ALIPAY_ANDROID_CANDIDATE: "alipay-android-internal-20261109-v1" }),
});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, Object.keys(value).sort());
function check(value, code) { if (!value) throw Error(code); }
function profileFor(platform) {
  check(["ios", "android"].includes(platform), "DUAL_BUILD_PLATFORM_REQUIRED");
  return platform === "ios" ? "internal-release" : "internal-video-android";
}
function environmentFor(platform) {
  return { ...base.publicEnvironment("internal-release"), EAS_BUILD_PROFILE: profileFor(platform), EAS_BUILD_PLATFORM: platform, ...candidates[platform] };
}
function checkCandidates(source, env, exp) {
  const pkg = JSON.parse(fs.readFileSync(path.join(source, "package.json"))), eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
  const video = require(path.join(source, "config/video-main-candidate.cjs")).videoCandidateForBuild(env, pkg, eas);
  const materials = require(path.join(source, "config/materials-main-candidate.cjs")).materialsCandidateForBuild(env, pkg, eas);
  check(video.id === "feed-video-internal-20261109-v1" && materials.id === "creation-materials-internal-20261109-v1", "DUAL_BUILD_MEDIA_CANDIDATE_CHANGED");
  // The owned voice module is autolinked into every build (ADR-0014): the build must carry exactly that internal candidate.
  const voice = require(path.join(source, "config/voice-main-candidate.cjs")).voiceCandidateForBuild(env, eas);
  check(voice.id === "voice-input-internal-20261109-v1" && voice.productionEligible === false, "DUAL_BUILD_VOICE_CANDIDATE_CHANGED");
  if (exp) check(exp.extra?.voiceMainCandidate?.id === voice.id && exp.extra.voiceMainCandidate.productionEligible === false, "DUAL_BUILD_VOICE_CONFIG_CHANGED");
  if (exp) check(exp.extra?.videoMainCandidate?.id === video.id && exp.extra.videoMainCandidate.productionEligible === false
    && exp.extra?.materialsMainCandidate?.id === materials.id && exp.extra.materialsMainCandidate.productionEligible === false, "DUAL_BUILD_MEDIA_CONFIG_CHANGED");
  const iosPolicy = require(path.join(source, "config/alipay-main-candidate.cjs"));
  const androidPolicy = require(path.join(source, "config/alipay-android-candidate.cjs"));
  if (env.EAS_BUILD_PLATFORM === "ios") {
    check(iosPolicy.candidateForBuild(env)?.id === candidates.ios.IDO_ALIPAY_MAIN_CANDIDATE && androidPolicy.androidCandidateForBuild(env) === null, "DUAL_BUILD_ALIPAY_PLATFORM_CHANGED");
    if (exp) iosPolicy.assertCandidateExpoConfig(exp);
  } else {
    check(androidPolicy.androidCandidateForBuild(env)?.id === candidates.android.IDO_ALIPAY_ANDROID_CANDIDATE && iosPolicy.candidateForBuild(env) === null, "DUAL_BUILD_ALIPAY_PLATFORM_CHANGED");
    if (exp) { androidPolicy.assertAndroidCandidateExpoConfig(exp); check(!exp.extra?.alipayMainCandidate, "DUAL_BUILD_ANDROID_CHANGED"); }
  }
}
function checkCandidateContext(ctx, profile, source, platform) {
  check(profile === profileFor(platform) && ctx.buildProfileName === profile, "DUAL_BUILD_PROFILE_CHANGED");
  const env = environmentFor(platform);
  check(canonical(ctx.env) === canonical(env) && canonical(ctx.buildProfile.env) === canonical(env), "DUAL_BUILD_ENV_CHANGED");
  if (platform === "android") check(ctx.buildProfile.android?.buildType === "apk" || ctx.buildProfile.buildType === "apk", "DUAL_BUILD_ANDROID_CHANGED");
  checkCandidates(source, env, ctx.exp);
  // Validate the actual candidate profile above before reusing the complete base
  // identity, remote-credential, internal-distribution, and archive restrictions.
  const standard = base.publicEnvironment("internal-release");
  base.checkContext({ ...ctx, buildProfileName: "internal-release", exp: { ...ctx.exp, scheme: "fcztcx" }, env: standard,
    buildProfile: { ...ctx.buildProfile, env: standard } }, "internal-release", source, platform);
}
module.exports = { profileFor, environmentFor, checkCandidateContext, fixed };

if (require.main === module) {
  try {
    const [mode, platform] = process.argv.slice(2), profile = profileFor(platform);
    check(process.argv.length === 4 && ["--check", "--execute"].includes(mode), "DUAL_BUILD_EXPLICIT_MODE_REQUIRED");
    check(process.execArgv.length === 0 && !Object.keys(process.env).some(key => /^(NODE_|EXPO_|EAS_|MOBILE_|IDO_|APPLE_|ASC_|FASTLANE_|SPACESHIP_|npm_|pnpm_|DEBUG$)/i.test(key)), "DUAL_BUILD_PROCESS_OVERRIDE");
    check(path.resolve(fs.realpathSync(process.execPath)).toLowerCase() === path.resolve(fixed.node).toLowerCase() && process.version === "v24.22.1", "DUAL_BUILD_NODE_CHANGED");
    const bytes = fs.readFileSync(path.join(repository, fixed.manifest));
    check(/^[a-f0-9]{64}$/.test(fixed.manifestSha256) && hash(bytes) === fixed.manifestSha256, "DUAL_BUILD_MANIFEST_CHANGED");
    const manifest = base.checkManifest(JSON.parse(bytes));
    const source = path.resolve(repository, fixed.source), deps = fs.realpathSync(path.join(repository, "apps/mobile/node_modules"));
    check(manifest.projectId === fixed.projectId && manifest.executionProfiles?.[platform] === profile && source === path.join(repository, fixed.source), "DUAL_BUILD_SOURCE_CHANGED");
    const verifySource = () => base.verifyTree(source, manifest, deps);
    verifySource();
    const cliRoot = base.verifyCliSources(); ios.verifyInstalledIosCli(); base.verifyStepFastGlobCompatibility(cliRoot);
    const env = environmentFor(platform), eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
    check(canonical(eas.build[profile].env) === canonical(env) && eas.build[profile].distribution === "internal"
      && eas.build[profile].developmentClient === false && eas.build[profile].autoIncrement === true, "DUAL_BUILD_PROFILE_CONFIG_CHANGED");
    checkCandidates(source, env, null);
    if (mode === "--check") {
      console.log(JSON.stringify({ status: "offline-source-verified", platform, profile, sourceCommit: manifest.sourceCommit, files: manifest.fileCount, uploaded: false, binaryBuilt: false }));
    } else {
      const receipts = path.join(repository, ".tmp/dual-mobile-build-20261109-v3");
      installSingleBuildGuard(cliRoot, { projectId: fixed.projectId, platform, manifestSha256: fixed.manifestSha256,
        attemptFile: path.join(receipts, platform + "-attempt.json"), receiptFile: path.join(receipts, platform + "-receipt.json"), verifySource });
      const guard = platform === "ios" ? ios.installExistingIosCredentialsGuard() : android.installExistingAndroidCredentialsGuard();
      base.installBuildChecks(cliRoot, manifest, profile, source, deps, platform, checkCandidateContext);
      base.installStepFastGlobCompatibility(cliRoot);
      Object.assign(process.env, env, { EAS_NO_VCS: "1", EAS_PROJECT_ROOT: source, EXPO_NO_DOTENV: "1", CI: "1" });
      process.chdir(source);
      process.argv = [process.execPath, guard.cliEntry, "build", "--platform", platform, "--profile", profile, "--non-interactive", "--freeze-credentials", "--no-wait"];
      require(guard.cliEntry);
    }
  } catch (error) {
    console.error(JSON.stringify({ status: "refused", code: error?.code || error?.message || "DUAL_BUILD_FAILED" }));
    process.exitCode = 1;
  }
}
