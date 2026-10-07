import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
const require = createRequire(import.meta.url);
const { compileModsAsync } = require("expo/config-plugins");
const withVoiceInput = require("../plugins/withVoiceInput.cjs");
const withShareAssets = require("../plugins/withShareAssets.cjs");
const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
const config = () => ({
  name: "Consumer media configuration test", slug: "consumer-media-configuration-test",
  android: { package: "com.example.spike.media", permissions: ["android.permission.INTERNET"] },
  ios: { bundleIdentifier: "com.example.spike.media", infoPlist: { CFBundleDisplayName: "Existing name" } },
});
const compile = async (twice = false) => {
  let value = withShareAssets(withVoiceInput(config()));
  if (twice) value = withShareAssets(withVoiceInput(value));
  return (await compileModsAsync(value, { projectRoot, platforms: ["ios", "android"], introspect: true }))._internal.modResults;
};
test("Android grants only microphone and recognizer visibility, without gallery/camera/background permissions", async () => {
  const first = await compile();
  const second = await compile(true);
  // Android manifest permission order has no semantic meaning; compare contents and all other fields.
  const normalized = value => {
    const copy = structuredClone(value);
    copy.manifest["uses-permission"].sort((a, b) => a.$["android:name"].localeCompare(b.$["android:name"]));
    return copy;
  };
  assert.deepEqual(normalized(first.android.manifest), normalized(second.android.manifest));
  const manifest = first.android.manifest.manifest;
  const permissions = manifest["uses-permission"].filter(item => item.$["tools:node"] !== "remove").map(item => item.$["android:name"]);
  for (const legacy of ["READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE"]) {
    assert.ok(manifest["uses-permission"].some(item => item.$["android:name"] === "android.permission." + legacy && item.$["tools:node"] === "remove"));
  }
  assert.equal(permissions.filter(value => value === "android.permission.RECORD_AUDIO").length, 1);
  assert.ok(permissions.includes("android.permission.INTERNET"));
  assert.ok(!permissions.some(value => /READ_MEDIA|EXTERNAL_STORAGE|CAMERA|FOREGROUND_SERVICE/u.test(value)));
  const actions = manifest.queries.flatMap(query => query.intent ?? []).flatMap(intent => intent.action ?? []).map(action => action.$["android:name"]);
  assert.equal(actions.filter(value => value === "android.speech.RecognitionService").length, 1);
});
test("iOS keeps existing metadata and only adds just-in-time purpose strings", async () => {
  const first = await compile();
  const second = await compile(true);
  const info = first.ios.infoPlist;
  assert.deepEqual(info, second.ios.infoPlist);
  assert.equal(info.CFBundleDisplayName, "Existing name");
  assert.ok(info.NSMicrophoneUsageDescription);
  assert.ok(info.NSSpeechRecognitionUsageDescription);
  assert.ok(info.NSPhotoLibraryAddUsageDescription);
  assert.equal(info.NSPhotoLibraryUsageDescription, undefined);
  assert.equal(info.UIBackgroundModes, undefined);
});
