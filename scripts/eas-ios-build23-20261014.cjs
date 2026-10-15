"use strict";
// Build 23: one iOS internal candidate (receipt confirmation + ADR-0010 renewal). This launcher never widens scope
// and is not build approval: --execute may only run after the user explicitly approves this one build.
const fs = require("node:fs"), path = require("node:path");
const { createHash } = require("node:crypto");
const base = require("./eas-android-candidate-build.cjs");
const signing = require("./eas-ios-existing-credentials.cjs");
const { installSingleBuildGuard } = require("./eas-ios-single-build.cjs");
const repository = path.resolve(__dirname, "..");
const fixed = Object.freeze({
  projectId: "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3",
  manifest: "docs/optimizations/2026-10-14/ios-build23-upload-manifest.json",
  manifestSha256: "58b3daea999f3ead938381fa29b719a081951a26464deb7ebefc46c6a8172364",
  source: ".tmp/ios-build23-20261014/source",
  node: "C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe",
});
const candidateEnvironment = Object.freeze({
  IDO_ALIPAY_MAIN_CANDIDATE: "alipay-ios-internal-20261014-v1",
  EAS_BUILD_PROFILE: "internal-release",
  EAS_BUILD_PLATFORM: "ios",
});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, Object.keys(value).sort());
function check(value, code) { if (!value) throw Error(code); }
function checkCandidateContext(ctx, profile, source, platform) {
  check(profile === "internal-release" && platform === "ios", "BUILD23_CANDIDATE_PROFILE_DENIED");
  const expected = { ...base.publicEnvironment(profile), ...candidateEnvironment };
  check(canonical(ctx.env) === canonical(expected) && canonical(ctx.buildProfile.env) === canonical(expected), "BUILD23_CANDIDATE_ENVIRONMENT_CHANGED");
  const eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
  const mobilePackage = JSON.parse(fs.readFileSync(path.join(source, "package.json")));
  require(path.join(source, "config/materials-main-candidate.cjs")).materialsCandidateForBuild(ctx.env, mobilePackage, eas);
  require(path.join(source, "config/video-main-candidate.cjs")).videoCandidateForBuild(ctx.env, mobilePackage, eas);
  require(path.join(source, "config/alipay-main-candidate.cjs")).assertCandidateExpoConfig(ctx.exp);
  base.checkContext({ ...ctx, exp: { ...ctx.exp, scheme: "fcztcx" }, env: base.publicEnvironment(profile),
    buildProfile: { ...ctx.buildProfile, env: base.publicEnvironment(profile) } }, profile, source, platform);
}
module.exports = { checkCandidateContext, candidateEnvironment, fixed };

if (require.main === module) {
  try {
    // Superseded 2026-10-15 by scripts/eas-dual-mobile-build-20261015-v1.cjs (ADR-0011 source); this sealed iOS-only
    // input must never be built.
    check(false, "BUILD23_SUPERSEDED_BY_DUAL_20261015");
    const mode = process.argv[2];
    check(["--check", "--execute"].includes(mode) && process.argv.length === 3, "BUILD23_EXPLICIT_MODE_REQUIRED");
    check(process.execArgv.length === 0 && !Object.keys(process.env).some(key => /^(NODE_|EXPO_|EAS_|MOBILE_|IDO_|APPLE_|ASC_|FASTLANE_|SPACESHIP_|npm_|pnpm_|DEBUG$)/i.test(key)), "BUILD23_PROCESS_OVERRIDE");
    check(path.resolve(fs.realpathSync(process.execPath)).toLowerCase() === path.resolve(fixed.node).toLowerCase() && process.version === "v24.19.0", "BUILD23_NODE_CHANGED");
    const bytes = fs.readFileSync(path.join(repository, fixed.manifest));
    check(/^[a-f0-9]{64}$/.test(fixed.manifestSha256) && hash(bytes) === fixed.manifestSha256, "BUILD23_MANIFEST_CHANGED");
    const manifest = base.checkManifest(JSON.parse(bytes));
    const source = path.resolve(repository, fixed.source), deps = fs.realpathSync(path.join(repository, "apps/mobile/node_modules"));
    check(manifest.projectId === fixed.projectId && source === path.join(repository, fixed.source), "BUILD23_SOURCE_CHANGED");
    const verifySource = () => base.verifyTree(source, manifest, deps);
    verifySource();
    const cliRoot = base.verifyCliSources(); signing.verifyInstalledIosCli(); base.verifyStepFastGlobCompatibility(cliRoot);
    const env = { ...base.publicEnvironment("internal-release"), ...candidateEnvironment };
    const eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
    check(canonical(eas.build["internal-release"].env) === canonical(env), "BUILD23_PROFILE_ENV_CHANGED");
    const mobilePackage = JSON.parse(fs.readFileSync(path.join(source, "package.json")));
    check(require(path.join(source, "config/materials-main-candidate.cjs")).materialsCandidateForBuild(env, mobilePackage, eas).id === "creation-materials-ios-internal-20261012-v1"
      && require(path.join(source, "config/video-main-candidate.cjs")).videoCandidateForBuild(env, mobilePackage, eas).id === "feed-video-internal-20261014-v1"
      && require(path.join(source, "config/alipay-main-candidate.cjs")).candidateForBuild(env).id === candidateEnvironment.IDO_ALIPAY_MAIN_CANDIDATE, "BUILD23_CANDIDATE_NOT_ACCEPTED");
    if (mode === "--check") {
      console.log(JSON.stringify({ status: "offline-build23-ios-candidate-verified", sourceCommit: manifest.sourceCommit, files: manifest.fileCount, bytes: manifest.totalBytes, uploaded: false, binaryBuilt: false }));
    } else {
      const receipts = path.join(repository, ".tmp/ios-build23-20261014"); fs.mkdirSync(receipts, { recursive: true });
      installSingleBuildGuard(cliRoot, { projectId: fixed.projectId, manifestSha256: fixed.manifestSha256, attemptFile: path.join(receipts, "ios-attempt.json"), receiptFile: path.join(receipts, "ios-receipt.json"), verifySource });
      const guard = signing.installExistingIosCredentialsGuard();
      base.installBuildChecks(cliRoot, manifest, "internal-release", source, deps, "ios", checkCandidateContext);
      base.installStepFastGlobCompatibility(cliRoot);
      Object.assign(process.env, env, { EAS_NO_VCS: "1", EAS_PROJECT_ROOT: source, EXPO_NO_DOTENV: "1", CI: "1" });
      process.chdir(source);
      process.argv = [process.execPath, guard.cliEntry, "build", "--platform", "ios", "--profile", "internal-release", "--non-interactive", "--freeze-credentials", "--no-wait"];
      require(guard.cliEntry);
    }
  } catch (error) {
    console.error(JSON.stringify({ status: "refused", code: error?.code || error?.message || "BUILD23_CHECK_FAILED" }));
    process.exitCode = 1;
  }
}
