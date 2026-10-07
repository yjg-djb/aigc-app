import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
const require = createRequire(import.meta.url);
const { compileModsAsync } = require("expo/config-plugins");
const withVideo = require("expo-video/app.plugin.js").default;
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const compile = async (twice, baseline = false) => {
  const options = { supportsBackgroundPlayback: false, supportsPictureInPicture: false };
  let config = { name: "Video internal configuration test", slug: "video-internal-test",
    android: { package: "com.fcztcx.mobile", permissions: ["android.permission.INTERNET"] },
    ios: { bundleIdentifier: "com.fcztcx.mobile", infoPlist: { CFBundleDisplayName: "Existing name" } },
  };
  if (!baseline) config = withVideo(config, options);
  if (twice) config = withVideo(config, options);
  return (await compileModsAsync(config, { projectRoot, platforms: ["ios", "android"], introspect: true }))._internal.modResults;
};
test("real Expo Video plugin adds no iOS audio background mode or microphone/photo permission", async () => {
  const first = await compile(false), second = await compile(true);
  assert.deepEqual(first.ios.infoPlist, second.ios.infoPlist);
  const info = first.ios.infoPlist;
  assert.equal(info.CFBundleDisplayName, "Existing name");
  assert.ok(!info.UIBackgroundModes?.includes("audio"));
  for (const key of ["NSMicrophoneUsageDescription", "NSPhotoLibraryUsageDescription", "NSPhotoLibraryAddUsageDescription"]) assert.equal(info[key], undefined);
});
test("real Android plugin is repeatable, adds no background playback service and does not enable main-activity PiP", async () => {
  const first = await compile(false), second = await compile(true);
  assert.deepEqual(first.android.manifest, second.android.manifest);
  const manifest = first.android.manifest.manifest;
  const permissions = (manifest["uses-permission"] ?? []).map(p => p.$["android:name"]);
  // Expo's base template already contains legacy storage permissions; this plugin must not add any.
  const baseline = (await compile(false, true)).android.manifest.manifest;
  const existingPermissions = (baseline["uses-permission"] ?? []).map(p => p.$["android:name"]);
  assert.deepEqual([...permissions].sort(), [...existingPermissions].sort());
  assert.ok(!permissions.some(p => /FOREGROUND_SERVICE/u.test(p)));
  const application = manifest.application[0];
  assert.ok(!(application.service ?? []).some(s => /ExpoVideoPlaybackService/u.test(s.$["android:name"])));
  const main = application.activity.find(a => a.$["android:name"] === ".MainActivity");
  assert.notEqual(main.$["android:supportsPictureInPicture"], "true");
});
