"use strict";
// One explicitly approved main-App iPhone candidate. This launcher is never uploaded.
const fs = require("node:fs"), path = require("node:path");
const { createHash } = require("node:crypto");
const base = require("./eas-android-candidate-build.cjs");
const signing = require("./eas-ios-existing-credentials.cjs");
const { installSingleBuildGuard } = require("./eas-ios-single-build.cjs");
const repository = path.resolve(__dirname, "..");
const fixed = Object.freeze({
  projectId: "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3",
  manifest: "docs/optimizations/2026-10-07/ios-device-build-v1-upload-manifest.json",
  manifestSha256: "210df95da6a59f40d7b90a57e865a4a90451151dcab0f1d1a13ccbfa22bbecbc",
  node: "C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe",
});
const candidateEnvironment = Object.freeze({
  IDO_ALIPAY_MAIN_CANDIDATE: "alipay-ios-internal-20261007-v1",
  EAS_BUILD_PROFILE: "internal-release",
  EAS_BUILD_PLATFORM: "ios",
});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, Object.keys(value).sort());
function check(value, code) { if (!value) throw new Error(code); }
function checkCandidateContext(ctx, profile, source, platform) {
  check(profile === "internal-release" && platform === "ios", "MAIN_CANDIDATE_PROFILE_DENIED");
  const expected = { ...base.publicEnvironment(profile), ...candidateEnvironment };
  check(canonical(ctx.env) === canonical(expected) && canonical(ctx.buildProfile.env) === canonical(expected), "MAIN_CANDIDATE_ENVIRONMENT_CHANGED");
  require(path.join(source, "config/alipay-main-candidate.cjs")).assertCandidateExpoConfig(ctx.exp);
  const standard = base.publicEnvironment(profile);
  // The candidate policy above validates the exact login + payment scheme pair.
  // Retain all base identity/signing checks against its original login binding.
  base.checkContext({ ...ctx, exp: { ...ctx.exp, scheme: "fcztcx" }, env: standard,
    buildProfile: { ...ctx.buildProfile, env: standard } }, profile, source, platform);
}
module.exports = { checkCandidateContext, candidateEnvironment };

if (require.main === module) {
  try {
    const mode = process.argv[2];
    check(["--check", "--execute"].includes(mode) && process.argv.length === 3, "MAIN_CANDIDATE_EXPLICIT_MODE_REQUIRED");
    check(process.execArgv.length === 0 && !Object.keys(process.env).some(key => /^(NODE_|EXPO_|EAS_|MOBILE_|IDO_|APPLE_|ASC_|FASTLANE_|SPACESHIP_|npm_|pnpm_|DEBUG$)/i.test(key)), "MAIN_CANDIDATE_PROCESS_OVERRIDE");
    check(path.resolve(fs.realpathSync(process.execPath)).toLowerCase() === path.resolve(fixed.node).toLowerCase() && process.version === "v24.19.0", "MAIN_CANDIDATE_NODE_CHANGED");
    const bytes = fs.readFileSync(path.join(repository, fixed.manifest));
    check(/^[a-f0-9]{64}$/.test(fixed.manifestSha256) && hash(bytes) === fixed.manifestSha256, "MAIN_CANDIDATE_MANIFEST_CHANGED");
    const manifest = base.checkManifest(JSON.parse(bytes));
    const source = path.resolve(manifest.sourceDirectory), deps = fs.realpathSync(path.join(repository, "apps/mobile/node_modules"));
    check(manifest.projectId === fixed.projectId && source === path.join(repository, ".tmp/ios-device-build-20261007-v1/source"), "MAIN_CANDIDATE_SOURCE_CHANGED");
    const verifySource = () => base.verifyTree(source, manifest, deps);
    verifySource();
    const cliRoot = base.verifyCliSources(); signing.verifyInstalledIosCli(); base.verifyStepFastGlobCompatibility(cliRoot);
    const env = { ...base.publicEnvironment("internal-release"), ...candidateEnvironment };
    const eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
    check(canonical(eas.build["internal-release"].env) === canonical(env), "MAIN_CANDIDATE_PROFILE_ENV_CHANGED");
    const policy = require(path.join(source, "config/alipay-main-candidate.cjs"));
    check(policy.candidateForBuild(env)?.id === candidateEnvironment.IDO_ALIPAY_MAIN_CANDIDATE, "MAIN_CANDIDATE_NOT_ACCEPTED");
    if (mode === "--check") {
      console.log(JSON.stringify({ status: "offline-main-candidate-verified", sourceCommit: manifest.sourceCommit, files: manifest.fileCount, bytes: manifest.totalBytes, uploaded: false, binaryBuilt: false }));
    } else {
      const receipts = path.join(repository, ".tmp/ios-device-build-20261007-v1"); fs.mkdirSync(receipts, { recursive: true });
      installSingleBuildGuard(cliRoot, { projectId: fixed.projectId, manifestSha256: fixed.manifestSha256, attemptFile: path.join(receipts, "ios-attempt.json"), receiptFile: path.join(receipts, "ios-receipt.json"), verifySource });
      const guard = signing.installExistingIosCredentialsGuard();
      base.installBuildChecks(cliRoot, manifest, "internal-release", source, deps, "ios", checkCandidateContext);
      // Resolve the known missing steps dependency before inspection wrappers.
      base.installStepFastGlobCompatibility(cliRoot);
      Object.assign(process.env, env, { EAS_NO_VCS: "1", EAS_PROJECT_ROOT: source, EXPO_NO_DOTENV: "1", CI: "1" });
      process.chdir(source);
      process.argv = [process.execPath, guard.cliEntry, "build", "--platform", "ios", "--profile", "internal-release", "--non-interactive", "--freeze-credentials", "--no-wait"];
      require(guard.cliEntry);
    }
  } catch (error) {
    console.error(JSON.stringify({ status: "refused", code: error?.code || error?.message || "MAIN_CANDIDATE_CHECK_FAILED" }));
    process.exitCode = 1;
  }
}
