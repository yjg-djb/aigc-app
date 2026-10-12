"use strict";
// One explicitly approved iOS internal materials candidate. This launcher never widens scope.
const fs = require("node:fs"), path = require("node:path");
const { createHash } = require("node:crypto");
const base = require("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/scripts/eas-android-candidate-build.cjs");
const signing = require("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/scripts/eas-ios-existing-credentials.cjs");
const { installSingleBuildGuard } = require("C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/scripts/eas-ios-single-build.cjs");
const repository = "C:/Users/pp/.codex/worktrees/ce29/app-ui-opt";
const fixed = Object.freeze({
  projectId: "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3",
  manifest: "docs/optimizations/2026-10-12/ios-device-build-v1-upload-manifest.json",
  manifestSha256: "b1aff4c37e2b45421db1ed7c8e4a9be1365c061fbb94d632d1e6a0bda86f87f0",
  source: ".tmp/ios-device-build-20261012-v1/source",
  node: "C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe",
});
const candidateEnvironment = Object.freeze({
  IDO_ALIPAY_MAIN_CANDIDATE: "alipay-ios-internal-20261007-v1",
  EAS_BUILD_PROFILE: "internal-release",
  EAS_BUILD_PLATFORM: "ios",
});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, Object.keys(value).sort());
function check(value, code) { if (!value) throw Error(code); }
function checkCandidateContext(ctx, profile, source, platform) {
  check(profile === "internal-release" && platform === "ios", "MATERIALS_CANDIDATE_PROFILE_DENIED");
  const expected = { ...base.publicEnvironment(profile), ...candidateEnvironment };
  check(canonical(ctx.env) === canonical(expected) && canonical(ctx.buildProfile.env) === canonical(expected), "MATERIALS_CANDIDATE_ENVIRONMENT_CHANGED");
  const eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
  const mobilePackage = JSON.parse(fs.readFileSync(path.join(source, "package.json")));
  require(path.join(source, "config/materials-main-candidate.cjs")).materialsCandidateForBuild(ctx.env, mobilePackage, eas);
  require(path.join(source, "config/alipay-main-candidate.cjs")).assertCandidateExpoConfig(ctx.exp);
  base.checkContext({ ...ctx, exp: { ...ctx.exp, scheme: "fcztcx" }, env: base.publicEnvironment(profile),
    buildProfile: { ...ctx.buildProfile, env: base.publicEnvironment(profile) } }, profile, source, platform);
}
module.exports = { checkCandidateContext, candidateEnvironment };

if (require.main === module) {
  try {
    const mode = process.argv[2];
    check(["--check", "--execute"].includes(mode) && process.argv.length === 3, "MATERIALS_CANDIDATE_EXPLICIT_MODE_REQUIRED");
    check(process.execArgv.length === 0 && !Object.keys(process.env).some(key => /^(NODE_|EXPO_|EAS_|MOBILE_|IDO_|APPLE_|ASC_|FASTLANE_|SPACESHIP_|npm_|pnpm_|DEBUG$)/i.test(key)), "MATERIALS_CANDIDATE_PROCESS_OVERRIDE");
    check(path.resolve(fs.realpathSync(process.execPath)).toLowerCase() === path.resolve(fixed.node).toLowerCase() && process.version === "v24.19.0", "MATERIALS_CANDIDATE_NODE_CHANGED");
    const bytes = fs.readFileSync(path.join(repository, fixed.manifest));
    check(hash(bytes) === fixed.manifestSha256, "MATERIALS_CANDIDATE_MANIFEST_CHANGED");
    const manifest = base.checkManifest(JSON.parse(bytes));
    const source = path.resolve(repository, fixed.source), deps = fs.realpathSync(path.join(repository, "apps/mobile/node_modules"));
    check(manifest.projectId === fixed.projectId && source === path.join(repository, fixed.source), "MATERIALS_CANDIDATE_SOURCE_CHANGED");
    const verifySource = () => base.verifyTree(source, manifest, deps);
    verifySource();
    const cliRoot = base.verifyCliSources(); signing.verifyInstalledIosCli(); base.verifyStepFastGlobCompatibility(cliRoot);
    const env = { ...base.publicEnvironment("internal-release"), ...candidateEnvironment };
    const eas = JSON.parse(fs.readFileSync(path.join(source, "eas.json")));
    check(canonical(eas.build["internal-release"].env) === canonical(env), "MATERIALS_CANDIDATE_PROFILE_ENV_CHANGED");
    const materials = require(path.join(source, "config/materials-main-candidate.cjs"));
    check(materials.materialsCandidateForBuild(env, JSON.parse(fs.readFileSync(path.join(source, "package.json"))), eas).id === "creation-materials-ios-internal-20261012-v1", "MATERIALS_CANDIDATE_NOT_ACCEPTED");
    if (mode === "--check") {
      console.log(JSON.stringify({ status: "offline-materials-ios-candidate-verified", sourceCommit: manifest.sourceCommit, files: manifest.fileCount, bytes: manifest.totalBytes, uploaded: false, binaryBuilt: false }));
    } else {
      const receipts = path.join(repository, ".tmp/ios-device-build-20261012-v1"); fs.mkdirSync(receipts, { recursive: true });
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
    console.error(JSON.stringify({ status: "refused", code: error?.code || error?.message || "MATERIALS_CANDIDATE_CHECK_FAILED" }));
    process.exitCode = 1;
  }
}
