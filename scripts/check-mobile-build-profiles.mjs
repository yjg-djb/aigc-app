// Offline config/plugin resolution against an already extracted input directory.
// Uses existing dependencies only; does not prebuild, install, sign, contact EAS, or call the API.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

assert.equal(process.argv.length, 3, "node scripts/check-mobile-build-profiles.mjs EXTRACTED_PROJECT");
const project = resolve(process.argv[2]);
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const manifest = readJson(join(project, "package.json"));
const eas = readJson(join(project, "eas.json"));
assert.equal(manifest.name, "@fcztcx/mobile");
assert.equal(manifest.main, "expo/AppEntry");
const require = createRequire(join(project, "package.json"));
const dependencies = {};
for (const [name, expected] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
  const installed = readJson(join(project, "node_modules", name, "package.json")).version;
  assert.equal(installed, expected, `installed dependency differs: ${name}`);
  dependencies[name] = installed;
}
const expoCli = require.resolve("expo/bin/cli");
const isolation = mkdtempSync(join(tmpdir(), "mobile-build-config-"));
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(?:SystemRoot|WINDIR|COMSPEC|PATHEXT|OS|NUMBER_OF_PROCESSORS)$/iu.test(key)));
Object.assign(environment, {
  HOME: isolation, USERPROFILE: isolation, APPDATA: isolation, LOCALAPPDATA: isolation,
  TEMP: isolation, TMP: isolation, CI: "1", EXPO_OFFLINE: "1", EXPO_NO_TELEMETRY: "1", EXPO_NO_DOTENV: "1",
});
const profiles = {};
for (const [name, developmentClient, platform, expectedEnv] of [
  ["development", true, null, "staging"],
  ["internal-release", false, "ios", "staging"],
  ["internal-video-android", false, "android", "staging"],
  ["production-ios", false, "ios", "production"],
  ["production-android", false, "android", "production"],
]) {
  const command = [expoCli, "config", "--type", "prebuild", "--json"];
  const result = spawnSync(process.execPath, command, {
    cwd: project, env: { ...environment, ...eas.build[name].env }, encoding: "utf8", windowsHide: true,
    timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout);
  assert.equal(config.newArchEnabled, true);
  assert.equal(config.jsEngine, "hermes");
  assert.equal(config.ios.bundleIdentifier, "com.fcztcx.mobile");
  assert.equal(config.android.package, "com.fcztcx.mobile");
  assert.deepEqual(config.scheme, platform === "ios" ? ["fcztcx", "fcztcx-alipay-pay"] : "fcztcx");
  require(join(project, "config/materials-main-candidate.cjs")).materialsCandidateForBuild(eas.build[name].env, manifest, eas);
  require(join(project, "config/video-main-candidate.cjs")).videoCandidateForBuild(eas.build[name].env, manifest, eas);
  require(join(project, "config/voice-main-candidate.cjs")).voiceCandidateForBuild(eas.build[name].env, eas);
  if (platform === "ios") require(join(project, "config/alipay-main-candidate.cjs")).assertCandidateExpoConfig(config);
  if (platform === "android") require(join(project, "config/alipay-android-candidate.cjs")).assertAndroidCandidateExpoConfig(config);
  assert.equal(config.owner, "ido_pp");
  assert.equal(config.extra.eas.projectId, "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3");
  assert.equal(config.extra.publicRuntime.environment, expectedEnv);
  assert.equal(config.extra.publicRuntime.developmentClientEnabled, developmentClient);
  assert.equal(config.updates.enabled, false);
  const plugins = config.plugins.map(plugin => typeof plugin === "string" ? plugin : plugin[0]);
  const expectedPlugins = developmentClient
    ? ["expo-dev-client", "expo-secure-store", "expo-video", "expo-image-picker", "./plugins/withVoiceInputCandidate.cjs"]
    : platform === "ios"
      ? ["expo-secure-store", "expo-video", "expo-image-picker", "./plugins/withVoiceInputCandidate.cjs", "./plugins/withAlipayMainCandidate.cjs"]
      : ["expo-secure-store", "expo-video", "expo-image-picker", "./plugins/withVoiceInputCandidate.cjs", "./plugins/withAlipayAndroidCandidate.cjs"];
  assert.deepEqual(plugins, expectedPlugins);
  profiles[name] = { command: [process.execPath, ...command], exitCode: result.status,
    package: config.android.package, bundleIdentifier: config.ios.bundleIdentifier, scheme: config.scheme,
    projectId: config.extra.eas.projectId, owner: config.owner, developmentClient, plugins,
    pluginHistory: config._internal?.pluginHistory ?? null, warnings: result.stderr.trim() };
}
console.log(JSON.stringify({ project, dependencyVersions: dependencies, entryModule: require.resolve(manifest.main),
  profiles, configResolved: true, nativeProjectsGenerated: false, binaryBuilt: false }, null, 2));
