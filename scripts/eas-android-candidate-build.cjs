"use strict";
// Reviewed local launcher, outside the upload tree. This is not a permission
// sandbox: an already-running preload or a privileged filesystem writer is not contained.
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { createHash } = require("node:crypto");
const credentials = require("./eas-android-existing-credentials.cjs");
const iosCredentials = require("./eas-ios-existing-credentials.cjs");
const repository = path.resolve(__dirname, "..");
const nodeExecutable = "C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe";
const fixed = Object.freeze({
  projectId: "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3", owner: "ido_pp", slug: "ai-personalization-mobile",
  applicationId: "com.fcztcx.mobile", executionId: "34bcd68236c945dcaa6c181b1d505867",
  apiBaseUrl: "https://staging.fcztcx.com/mobile-candidate/app-api",
  oidcIssuer: "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867",
});
// Preserved device UI and try-on bindings, source commit 05582f80. No argument or environment
// variable can substitute a manifest, source directory, junction target or binding.
const candidate = Object.freeze({ manifest: "docs/parallel/2026-09-11/B33-mobile-upload-manifest.json",
  sha256: "42047b0ce26a82469b9855711fdedb276e4e09f8aa91d4ee62568018354a0a1a",
  nodeModulesTarget: "C:/Users/pp/.codex/worktrees/f53f/app-ui-opt/apps/mobile/node_modules" });
const cliDigest = "dbff08748bbaf4fa1a4c9f0cd0a14c2cf2eac709bf72563475ce22b83793bdd3";
const stepsRoot = "C:/Users/pp/AppData/Local/pnpm/store/v11/links/@expo/steps/21.5.0/7073d17216e7e8340778c628da5ab7e6c99e282a28e5c2a61177f3e078b39dbc/node_modules/@expo/steps";
const fastGlobRoot = "C:/Users/pp/AppData/Local/pnpm/store/v11/links/@/fast-glob/3.3.2/b6ca985ba3427e14ff62b1067453a21596c80edd0f25dd26796621c88738397a/node_modules/fast-glob";
const stepsSourceDigest = "7b842c37febabc0826e33ef770cf561daa8ccc1829f8279c9af8477d781dd907";
function requireThat(ok, code = "EAS_CANDIDATE_MISMATCH") { if (!ok) throw Object.assign(new Error(code), { code }); }
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const canonicalJson = value => value && typeof value === "object" ? JSON.stringify(value, Object.keys(value).sort()) : null;
function publicEnvironment(profile) {
  requireThat(["development", "internal-release"].includes(profile), "EAS_CANDIDATE_ARGUMENTS_INVALID");
  return { MOBILE_ENV: "staging", MOBILE_IOS_BUNDLE_ID: fixed.applicationId, MOBILE_ANDROID_APPLICATION_ID: fixed.applicationId,
    MOBILE_APP_SCHEME: "fcztcx", MOBILE_DEVELOPMENT_CLIENT: String(profile === "development"),
    EXPO_PUBLIC_API_BASE_URL: fixed.apiBaseUrl, EXPO_PUBLIC_API_TIMEOUT_MS: "12000", EXPO_PUBLIC_OIDC_ISSUER: fixed.oidcIssuer };
}
function checkInvocation(args, execArgs, env) {
  requireThat(execArgs.length === 0 && !Object.keys(env).some(key => /^(NODE_|EXPO_|EAS_|MOBILE_|APPLE_|ASC_|FASTLANE_|SPACESHIP_|npm_|pnpm_|DEBUG$)/i.test(key)),
    "EAS_CANDIDATE_PROCESS_OVERRIDE");
  requireThat(args.length === 0 || ([2, 3].includes(args.length) && ["--check", "--execute"].includes(args[0])), "EAS_CANDIDATE_ARGUMENTS_INVALID");
  const profile = args[1] ?? "development";
  const platform = args[2] ?? "android";
  requireThat(["android", "ios"].includes(platform) && (platform !== "ios" || profile === "internal-release"), "EAS_CANDIDATE_ARGUMENTS_INVALID");
  publicEnvironment(profile);
  return { profile, platform, execute: args[0] === "--execute" };
}
function readRegular(file) {
  const before = fs.lstatSync(file);
  requireThat(before.isFile() && !before.isSymbolicLink() && before.size <= 64 * 1024 * 1024, "EAS_CANDIDATE_FILE_INVALID");
  const fd = fs.openSync(file, "r");
  try {
    const opened = fs.fstatSync(fd), bytes = fs.readFileSync(fd), after = fs.lstatSync(file);
    requireThat([opened, fs.fstatSync(fd), after].every(stat => stat.isFile() && stat.ino === before.ino && stat.dev === before.dev
      && stat.size === before.size && stat.mtimeMs === before.mtimeMs && stat.ctimeMs === before.ctimeMs)
      && bytes.length === before.size, "EAS_CANDIDATE_FILE_CHANGED");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function checkManifest(manifest) {
  requireThat(manifest.schemaVersion === 1 && manifest.scope === "main-app-eas-upload-files" && manifest.cliVersion === "21.5.0"
    && manifest.projectId === fixed.projectId && manifest.uploaded === false && manifest.sourceAndEasCopyMatchSealedInput === true
    && JSON.stringify(manifest.profiles) === '["development","internal-release"]' && Array.isArray(manifest.files)
    && manifest.files.length === manifest.fileCount && manifest.files.length > 0);
  const names = new Set();
  for (const file of manifest.files) {
    requireThat(typeof file.path === "string" && /^[\x20-\x7e]+$/.test(file.path) && !file.path.includes("\\")
      && !file.path.includes(":") && !file.path.startsWith("/") && !file.path.split("/").some(part => !part || [".", "..", "node_modules", ".git"].includes(part))
      && !names.has(file.path.toLowerCase()) && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && /^[a-f0-9]{64}$/.test(file.sha256));
    names.add(file.path.toLowerCase());
  }
  requireThat(manifest.totalBytes === manifest.files.reduce((sum, file) => sum + file.bytes, 0)
    && hash(`[${manifest.files.map(file => canonicalJson({ bytes: file.bytes, path: file.path, sha256: file.sha256 })).join(",")}]`) === manifest.fileListSha256);
  return manifest;
}
function verifyTree(directory, manifest, nodeModulesTarget = null) {
  requireThat(fs.lstatSync(directory).isDirectory() && !fs.lstatSync(directory).isSymbolicLink()
    && samePath(fs.realpathSync(directory), directory), "EAS_CANDIDATE_TREE_LINK");
  const files = new Map(manifest.files.map(file => [file.path, file])), seen = new Set();
  function visit(relative = "") {
    for (const entry of fs.readdirSync(path.join(directory, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name, full = path.join(directory, name);
      if (name === "node_modules" && nodeModulesTarget) {
        requireThat(entry.isSymbolicLink() && samePath(fs.realpathSync(full), nodeModulesTarget), "EAS_CANDIDATE_DEPENDENCY_LINK");
        continue;
      }
      requireThat(!entry.isSymbolicLink(), "EAS_CANDIDATE_TREE_LINK");
      if (entry.isDirectory()) {
        requireThat([...files.keys()].some(file => file.startsWith(`${name}/`)), "EAS_CANDIDATE_EXTRA_PATH");
        visit(name);
      } else {
        const expected = files.get(name);
        requireThat(entry.isFile() && expected && !seen.has(name), "EAS_CANDIDATE_EXTRA_PATH");
        const bytes = readRegular(full);
        requireThat(bytes.length === expected.bytes && hash(bytes) === expected.sha256, "EAS_CANDIDATE_FILE_MISMATCH");
        seen.add(name);
      }
    }
  }
  visit();
  requireThat(seen.size === files.size, "EAS_CANDIDATE_FILE_MISSING");
}
function verifyCliSources() {
  const root = credentials.verifyInstalledCli(), files = ["package.json", "bin/run", "oclif.manifest.json"];
  function visit(relative) {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      requireThat(!entry.isSymbolicLink(), "EAS_CANDIDATE_CLI_SOURCE_MISMATCH");
      const file = `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith(".js")) files.push(file);
    }
  }
  visit("build");
  requireThat(files.length === 725 && hash(files.sort().map(file => `${file}\0${hash(readRegular(path.join(root, file)))}\n`).join("")) === cliDigest,
    "EAS_CANDIDATE_CLI_SOURCE_MISMATCH");
  return root;
}
function verifyStepFastGlobCompatibility(root) {
  try {
    const fromCli = Module.createRequire(path.join(root, "package.json")), parentFile = path.join(stepsRoot, "dist/BuildStepContext.js");
    requireThat(samePath(fromCli.resolve("@expo/steps/package.json"), path.join(stepsRoot, "package.json"))
      && hash(readRegular(path.join(stepsRoot, "package.json"))) === "ba9dba6bf6b7843759a2593c1c722611dc3a8261def80778e926f9148c287524"
      && hash(readRegular(parentFile)) === stepsSourceDigest
      && JSON.parse(readRegular(path.join(root, "package.json"))).dependencies["fast-glob"] === "3.3.2"
      && samePath(fromCli.resolve("fast-glob/package.json"), path.join(fastGlobRoot, "package.json"))
      && hash(readRegular(path.join(fastGlobRoot, "package.json"))) === "9cb705fdcccc6df1d9f53ead60c1b5c055f25d391350cb9abec0e36304aecbb5");
    const entry = fromCli.resolve("fast-glob");
    requireThat(samePath(entry, path.join(fastGlobRoot, "out/index.js")) && samePath(fs.realpathSync(entry), entry));
    return Object.freeze({ parentFile, entry });
  } catch { requireThat(false, "EAS_CANDIDATE_STEPS_DEPENDENCY_MISMATCH"); }
}
function installStepFastGlobCompatibility(root) {
  const { parentFile, entry } = verifyStepFastGlobCompatibility(root), originalLoad = Module._load;
  requireThat(!require.cache[parentFile], "EAS_CANDIDATE_GUARD_TOO_LATE");
  // steps 21.5.0 omitted this dependency. Reuse only the CLI's exact declared
  // version for this exact source request; never broaden global resolution.
  Module._load = function (request, parent, isMain) {
    if (request === "fast-glob" && parent?.filename === parentFile) {
      requireThat(hash(readRegular(parentFile)) === stepsSourceDigest, "EAS_CANDIDATE_STEPS_DEPENDENCY_MISMATCH");
      return originalLoad.call(this, entry, parent, isMain);
    }
    return originalLoad.apply(this, arguments);
  };
}
function checkConfig(exp, profile, env) {
  requireThat(exp?.owner === fixed.owner && exp.slug === fixed.slug && exp.extra?.eas?.projectId === fixed.projectId
    && exp.android?.package === fixed.applicationId && exp.ios?.bundleIdentifier === fixed.applicationId && exp.scheme === "fcztcx"
    && exp.newArchEnabled === true && exp.updates?.enabled === false && exp.extra?.publicRuntime?.environment === "staging"
    && exp.extra.publicRuntime.developmentClientEnabled === (profile === "development")
    && canonicalJson(env) === canonicalJson(publicEnvironment(profile)), "EAS_CANDIDATE_BINDING_MISMATCH");
}
function checkContext(ctx, profile, source, platform = "android") {
  requireThat(["android", "ios"].includes(platform) && ctx.platform === platform && ctx.projectId === fixed.projectId && ctx.accountName === fixed.owner
    && ctx.projectName === fixed.slug && ctx.buildProfileName === profile && ctx.nonInteractive === true
    && ctx.workflow === "managed" && !ctx.localBuildOptions?.localBuildMode && samePath(ctx.projectDir, source)
    && ctx.easJsonCliConfig?.appVersionSource === "remote" && ctx.buildProfile?.distribution === "internal"
    && ctx.buildProfile.autoIncrement === true && ctx.buildProfile.developmentClient === (profile === "development")
    && ctx.buildProfile.credentialsSource === "remote" && !ctx.buildProfile.withoutCredentials && ctx.buildProfile.keystoreName == null
    && !ctx.buildProfile.gradleCommand && !ctx.buildProfile.config && !ctx.isVerboseLoggingEnabled,
  "EAS_CANDIDATE_CONTEXT_MISMATCH");
  checkConfig(ctx.exp, profile, ctx.env);
  requireThat(canonicalJson(ctx.buildProfile.env) === canonicalJson(publicEnvironment(profile)), "EAS_CANDIDATE_BINDING_MISMATCH");
  if (platform === "ios") requireThat(profile === "internal-release" && !ctx.buildProfile.simulator
    && ctx.buildProfile.enterpriseProvisioning == null && ctx.buildProfile.scheme == null && ctx.buildProfile.buildConfiguration == null
    && ctx.exp.ios?.infoPlist?.ITSAppUsesNonExemptEncryption === false && !ctx.exp.ios?.usesBroadcastPushNotifications
    && ctx.exp.extra?.eas?.build == null && ctx.credentialsCtx?.freezeCredentials === true
    && !ctx.credentialsCtx.refreshAdHocProvisioningProfile && !ctx.credentialsCtx.appStore?.authCtx,
  "EAS_CANDIDATE_CONTEXT_MISMATCH");
}
async function verifyArchive(file, manifest, tar) {
  requireThat(fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink(), "EAS_CANDIDATE_ARCHIVE_MISMATCH");
  const expected = new Map(manifest.files.map(item => [`project/${item.path}`, item])), seen = new Set();
  let valid = true;
  try { await tar.list({ file, strict: true, onentry(entry) {
    if (entry.type === "Directory") {
      // node-tar may omit the final directory's trailing slash. Accept only
      // ancestors of expected files, with the same boundary in either form.
      const directory = entry.path.endsWith("/") ? entry.path : `${entry.path}/`;
      valid &&= directory === "project/" || [...expected.keys()].some(name => name.startsWith(directory));
      return;
    }
    const item = expected.get(entry.path), digest = createHash("sha256"); let bytes = 0;
    valid &&= entry.type === "File" && Boolean(item) && !seen.has(entry.path) && entry.size === item?.bytes;
    seen.add(entry.path);
    entry.on("data", chunk => { bytes += chunk.length; digest.update(chunk); });
    entry.on("end", () => { valid &&= bytes === item?.bytes && digest.digest("hex") === item?.sha256; });
  } }); } catch { requireThat(false, "EAS_CANDIDATE_ARCHIVE_MISMATCH"); }
  requireThat(valid && seen.size === expected.size, "EAS_CANDIDATE_ARCHIVE_MISMATCH");
  return hash(readRegular(file));
}
function installBuildChecks(root, manifest, profile, source, nodeModulesTarget, platform = "android", contextCheck = checkContext) {
  const originalLoad = Module._load, patched = new Set(), archives = new Map();
  const targets = new Map(["build/vcs/clients/noVcs.js", "build/build/android/build.js", "build/build/ios/build.js", "build/build/utils/repository.js", "build/uploads.js"]
    .map(file => [path.join(root, file), file]));
  requireThat([...targets.keys()].every(file => !require.cache[file]), "EAS_CANDIDATE_GUARD_TOO_LATE");
  const verifySource = () => verifyTree(source, manifest, nodeModulesTarget);
  function wrap(target, name, replacement) {
    requireThat(typeof target?.[name] === "function", "EAS_CANDIDATE_GUARD_SHAPE");
    const original = target[name];
    Object.defineProperty(target, name, { value: replacement(original), configurable: false, writable: false });
  }
  Module._load = function (request, parent, isMain) {
    const file = targets.get(Module._resolveFilename(request, parent, isMain)), exported = originalLoad.apply(this, arguments);
    if (!file || patched.has(file)) return exported;
    if (file.endsWith("/noVcs.js")) wrap(exported.default.prototype, "makeShallowCopyAsync", original => async function (destination) {
      requireThat(samePath(await this.getRootPathAsync(), source)); verifySource();
      const result = await original.call(this, destination);
      verifyTree(destination, manifest); verifySource();
      return result;
    });
    if (file.endsWith("/android/build.js")) wrap(exported, "createAndroidContextAsync", original => async function (ctx) {
      requireThat(platform === "android", "EAS_CANDIDATE_CONTEXT_MISMATCH");
      contextCheck(ctx, profile, source, platform); verifySource();
      return original.call(this, ctx);
    });
    if (file.endsWith("/ios/build.js")) wrap(exported, "createIosContextAsync", original => async function (ctx) {
      requireThat(platform === "ios", "EAS_CANDIDATE_CONTEXT_MISMATCH");
      contextCheck(ctx, profile, source, platform); verifySource();
      const result = await original.call(this, ctx);
      iosCredentials.checkTargets(result.targets); verifySource();
      return result;
    });
    if (file.endsWith("/repository.js")) wrap(exported, "makeProjectTarballAsync", original => async function (client) {
      verifySource(); const result = await original.call(this, client);
      try {
        const tar = Module.createRequire(path.join(root, "package.json"))("tar");
        archives.set(path.resolve(result.path), await verifyArchive(result.path, manifest, tar));
      } catch (error) {
        // The original already removed its shallow clone. Its caller never
        // receives this tar on rejection, so remove only this owned UUID tar.
        const tempRoot = require(path.join(root, "build/utils/paths.js")).getTmpDirectory();
        requireThat(samePath(path.dirname(result.path), tempRoot) && /^[a-f0-9-]{36}\.tar\.gz$/.test(path.basename(result.path))
          && fs.lstatSync(result.path).isFile() && !fs.lstatSync(result.path).isSymbolicLink(), "EAS_CANDIDATE_CLEANUP_REFUSED");
        fs.unlinkSync(result.path);
        throw error;
      }
      return result;
    });
    if (file.endsWith("/uploads.js")) {
      wrap(exported, "uploadFileAtPathToGCSAsync", original => async function (client, type, filePath, ...rest) {
        verifySource();
        if (type === "EAS_BUILD_GCS_PROJECT_SOURCES") {
          requireThat(archives.get(path.resolve(filePath)) === hash(readRegular(filePath)), "EAS_CANDIDATE_UPLOAD_MISMATCH");
        } else if (type === "EAS_BUILD_GCS_PROJECT_METADATA") {
          let metadata;
          try { metadata = JSON.parse(readRegular(filePath)); } catch { requireThat(false, "EAS_CANDIDATE_UPLOAD_MISMATCH"); }
          requireThat(archives.size === 1 && Object.keys(metadata).join() === "archiveContent"
            && JSON.stringify(metadata.archiveContent?.slice().sort()) === JSON.stringify(manifest.files.map(item => `project/${item.path}`).sort()),
          "EAS_CANDIDATE_UPLOAD_MISMATCH");
        } else requireThat(false, "EAS_CANDIDATE_UPLOAD_TYPE_DENIED");
        return original.call(this, client, type, filePath, ...rest);
      });
    }
    patched.add(file); return exported;
  };
}
function loadCandidate() {
  requireThat(candidate.manifest && /^[a-f0-9]{64}$/.test(candidate.sha256), "EAS_CANDIDATE_MANIFEST_NOT_PINNED");
  const bytes = readRegular(path.join(repository, candidate.manifest));
  requireThat(hash(bytes) === candidate.sha256, "EAS_CANDIDATE_MANIFEST_MISMATCH");
  const manifest = checkManifest(JSON.parse(bytes)), source = path.resolve(manifest.sourceDirectory);
  const launcherRelative = path.relative(source, __filename);
  requireThat(launcherRelative.startsWith(`..${path.sep}`) || path.isAbsolute(launcherRelative), "EAS_CANDIDATE_LAUNCHER_IN_SOURCE");
  const binding = JSON.parse(readRegular(path.join(repository, "config/mobile-staging-candidate.json")));
  requireThat(binding.executionId === fixed.executionId && binding.apiBaseUrl === fixed.apiBaseUrl && binding.oidcIssuer === fixed.oidcIssuer
    && binding.androidApplicationId === fixed.applicationId && binding.oidcClientId === "ido-mobile", "EAS_CANDIDATE_BINDING_MISMATCH");
  verifyTree(source, manifest, candidate.nodeModulesTarget);
  const eas = JSON.parse(readRegular(path.join(source, "eas.json")));
  requireThat(eas.cli?.version === "21.5.0" && eas.cli.appVersionSource === "remote" && Object.keys(eas.build).sort().join() === "development,internal-release");
  for (const profile of ["development", "internal-release"]) {
    const value = eas.build[profile];
    requireThat(canonicalJson(value.env) === canonicalJson(publicEnvironment(profile)) && value.distribution === "internal"
      && value.developmentClient === (profile === "development") && value.autoIncrement === true && !value.extends
      && value.credentialsSource == null && value.withoutCredentials == null && value.keystoreName == null);
  }
  return { manifest, source };
}
module.exports = { checkInvocation, checkManifest, verifyTree, verifyCliSources, verifyStepFastGlobCompatibility, installStepFastGlobCompatibility,
  checkConfig, checkContext, verifyArchive, installBuildChecks, publicEnvironment };
if (require.main === module) {
  try {
    const invocation = checkInvocation(process.argv.slice(2), process.execArgv, process.env);
    requireThat(samePath(fs.realpathSync(process.execPath), nodeExecutable) && process.version === "v24.19.0"
      && Object.keys(require.cache).every(file => [__filename, require.resolve("./eas-android-existing-credentials.cjs"),
        require.resolve("./eas-ios-existing-credentials.cjs")].includes(file)), "EAS_CANDIDATE_PROCESS_OVERRIDE");
    const root = verifyCliSources(), { manifest, source } = loadCandidate();
    if (invocation.platform === "ios") requireThat(samePath(iosCredentials.verifyInstalledIosCli(), root), "EAS_CANDIDATE_CLI_SOURCE_MISMATCH");
    verifyStepFastGlobCompatibility(root);
    if (!invocation.execute) console.log(JSON.stringify({ status: "offline-source-verified", profile: invocation.profile, platform: invocation.platform,
      fileCount: manifest.fileCount, cliExecuted: false, uploaded: false, signingVerified: false }));
    else {
      const guard = invocation.platform === "ios" ? iosCredentials.installExistingIosCredentialsGuard() : credentials.installExistingAndroidCredentialsGuard();
      installBuildChecks(root, manifest, invocation.profile, source, candidate.nodeModulesTarget, invocation.platform);
      installStepFastGlobCompatibility(root);
      Object.assign(process.env, publicEnvironment(invocation.profile), { EAS_NO_VCS: "1", EAS_PROJECT_ROOT: source, EXPO_NO_DOTENV: "1", CI: "1" });
      process.chdir(source);
      process.argv = [process.execPath, guard.cliEntry, "build", "--platform", invocation.platform, "--profile", invocation.profile,
        "--non-interactive", "--freeze-credentials", "--no-wait"];
      require(guard.cliEntry);
    }
  } catch (error) {
    console.error(JSON.stringify({ status: "refused", code: /^EAS_CANDIDATE_/.test(error?.code) ? error.code : "EAS_CANDIDATE_CHECK_FAILED" }));
    process.exitCode = 1;
  }
}
