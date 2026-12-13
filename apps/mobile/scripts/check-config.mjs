import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = {
  MOBILE_IOS_BUNDLE_ID: "com.fcztcx.mobile",
  MOBILE_ANDROID_APPLICATION_ID: "com.fcztcx.mobile",
  MOBILE_APP_SCHEME: "fcztcx",
  MOBILE_DEVELOPMENT_CLIENT: "false",
  EXPO_PUBLIC_API_BASE_URL: "https://staging.fcztcx.com/mobile-candidate/app-api",
};
Object.assign(process.env, base, { MOBILE_ENV: "development" });
const { createConfig } = await import("../app.config.mjs");
const configs = ["development", "staging"].map((environment) =>
  createConfig({ ...base, MOBILE_ENV: environment, EXPO_PUBLIC_MOBILE_ENV: environment }),
);

assert.deepEqual(configs.map((config) => config.extra.publicRuntime.environment), ["development", "staging"]);
for (const config of configs) {
  assert.equal(config.name, "具象");
  assert.equal(config.version, "1.0.0");
  assert.equal(config.newArchEnabled, true);
  assert.equal(config.icon, "./assets/ido-app-icon-v1.png");
  assert.equal(config.jsEngine, "hermes");
  assert.deepEqual(config.plugins, [["expo-secure-store", { configureAndroidBackup: true }], ["expo-video", { supportsBackgroundPlayback: false, supportsPictureInPicture: false }], ["expo-image-picker", { photosPermission: "用于选择你要发布或用于 AI 创作的图片和视频", cameraPermission: false, microphonePermission: "在你按住说话时使用麦克风，把说话内容识别成可编辑的文字；不保存录音。" }], "./plugins/withVoiceInputCandidate.cjs"]);
  assert.deepEqual(config.extra.publicRuntime.nativeCapabilitiesEnabled, ["secure-credential-storage", "short-video-feed-internal-candidate", "creation-materials-internal-candidate", "system-speech-input-internal-candidate"]);
  assert.deepEqual(config.extra.voiceMainCandidate, { id: "voice-input-internal-20261206-v1", productionEligible: false, expiresAt: "2026-12-13T03:00:00.000Z" });
  assert.equal(config.extra.publicRuntime.developmentClientEnabled, false);
  assert.equal(config.extra.eas.projectId, "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3");
  assert.equal(config.extra.legal.appName, "具象");
  assert.equal(config.extra.legal.icpNumber, "粤ICP备2025438621号-2A");
  assert.equal(config.ios.bundleIdentifier.includes(".spike."), false);
  assert.equal(config.android.package.includes(".spike."), false);
  const serialized = JSON.stringify(config).toLowerCase();
  for (const forbidden of ["clientsecret", "privatekey", "access_token", "refresh_token", "merchantkey"]) {
    assert.equal(serialized.includes(forbidden), false, `public config contains forbidden key: ${forbidden}`);
  }
}

// Production env pointing at staging API MUST STILL be rejected fail-closed!
assert.throws(() => createConfig({ ...base, MOBILE_ENV: "production", EXPO_PUBLIC_MOBILE_ENV: "production" }), /VIDEO_INTERNAL_CANDIDATE_DENIED/);
// The mirror transports MOBILE_ENV into JS; it cannot select a different audience or bypass native gates.
assert.equal(createConfig({ ...base, MOBILE_ENV: "development" }).extra.publicRuntime.environment, "development");
for (const mirror of ["production", "preview", "", " staging "]) {
  assert.throws(() => createConfig({ ...base, MOBILE_ENV: "staging", EXPO_PUBLIC_MOBILE_ENV: mirror }), /EXPO_PUBLIC_MOBILE_ENV/);
}
for (const build of [{ EAS_BUILD: "true" }, { EAS_BUILD_PROFILE: "development" }, { MOBILE_ENV: "production" }]) {
  assert.throws(() => createConfig({ ...base, MOBILE_ENV: "staging", ...build }), /EXPO_PUBLIC_MOBILE_ENV/);
}
assert.throws(() => createConfig({ ...base, MOBILE_ENV: "preview", EXPO_PUBLIC_MOBILE_ENV: "preview" }), /MOBILE_ENV must be one of/);
const appIcon = fs.readFileSync(path.join(root, configs[0].icon));
assert.equal(appIcon.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "app icon must be PNG");
assert.equal(appIcon.readUInt32BE(16), appIcon.readUInt32BE(20), "app icon must be square");
assert.ok(appIcon.readUInt32BE(16) >= 1024, "app icon must cover iOS's largest generated size");
assert.equal(appIcon[25], 2, "approved app icon must remain opaque RGB");
assert.throws(() => createConfig({ ...base, MOBILE_ENV: "" }), /MOBILE_ENV must be one of/);
assert.throws(() => createConfig({ ...base, MOBILE_ENV: "production", EXPO_PUBLIC_MOBILE_ENV: "production", MOBILE_IOS_BUNDLE_ID: "com.example.spike.mobile" }), /must not reuse/);
assert.equal(fs.existsSync(path.join(root, "ios")), false);
assert.equal(fs.existsSync(path.join(root, "android")), false);

const eas = JSON.parse(fs.readFileSync(path.join(root, "eas.json"), "utf8"));
assert.equal(eas.cli.appVersionSource, "remote");
const development = eas.build.development;
const internalRelease = eas.build["internal-release"];
assert.equal(development.autoIncrement, true);
assert.equal(development.developmentClient, true);
assert.equal(development.distribution, "internal");
assert.deepEqual(development.env, {
  ...base,
  MOBILE_ENV: "staging",
  EXPO_PUBLIC_MOBILE_ENV: "staging",
  MOBILE_DEVELOPMENT_CLIENT: "true",
  EXPO_PUBLIC_API_BASE_URL: "https://staging.fcztcx.com/mobile-candidate/app-api",
  EXPO_PUBLIC_API_TIMEOUT_MS: "12000",
  EXPO_PUBLIC_OIDC_ISSUER: "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867",
});
assert.equal(internalRelease.developmentClient, false);
assert.equal(internalRelease.autoIncrement, true);
assert.equal(internalRelease.distribution, "internal");
assert.equal(internalRelease.android.buildType, "apk");
assert.deepEqual(internalRelease.env, {
  ...base,
  MOBILE_ENV: "staging",
  EXPO_PUBLIC_MOBILE_ENV: "staging",
  MOBILE_DEVELOPMENT_CLIENT: "false",
  EXPO_PUBLIC_API_BASE_URL: "https://staging.fcztcx.com/mobile-candidate/app-api",
  EXPO_PUBLIC_API_TIMEOUT_MS: "12000",
  EXPO_PUBLIC_OIDC_ISSUER: "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867",
  IDO_ALIPAY_MAIN_CANDIDATE: "alipay-ios-internal-20261206-v1",
  EAS_BUILD_PROFILE: "internal-release",
  EAS_BUILD_PLATFORM: "ios",
});
const internalAndroid = eas.build["internal-video-android"];
assert.equal(internalAndroid.developmentClient, false);
assert.equal(internalAndroid.distribution, "internal");
assert.equal(internalAndroid.android.buildType, "apk");
assert.deepEqual(internalAndroid.env, {
  ...base,
  MOBILE_ENV: "staging",
  EXPO_PUBLIC_MOBILE_ENV: "staging",
  MOBILE_DEVELOPMENT_CLIENT: "false",
  EXPO_PUBLIC_API_BASE_URL: "https://staging.fcztcx.com/mobile-candidate/app-api",
  EXPO_PUBLIC_API_TIMEOUT_MS: "12000",
  EXPO_PUBLIC_OIDC_ISSUER: "https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867",
  IDO_ALIPAY_ANDROID_CANDIDATE: "alipay-android-internal-20261206-v1",
  EAS_BUILD_PROFILE: "internal-video-android",
  EAS_BUILD_PLATFORM: "android",
});
const androidConfig = createConfig(internalAndroid.env);
assert.deepEqual(androidConfig.platforms, ["android"]);
assert.equal(androidConfig.scheme, "fcztcx");
assert.equal(androidConfig.plugins.includes("./plugins/withAlipayAndroidCandidate.cjs"), true);
assert.equal(androidConfig.plugins.includes("./plugins/withAlipayMainCandidate.cjs"), false);
assert.deepEqual(androidConfig.extra.alipayAndroidCandidate, { id: "alipay-android-internal-20261206-v1", productionEligible: false, expiresAt: "2026-12-13T03:00:00.000Z" });
assert.throws(() => createConfig({ ...internalAndroid.env, IDO_ALIPAY_MAIN_CANDIDATE: "alipay-ios-internal-20261206-v1" }), /ALIPAY_(MAIN_|ANDROID_)?CANDIDATE_DENIED/);
assert.throws(() => createConfig({ ...internalAndroid.env, EAS_BUILD_PLATFORM: "ios" }), /CANDIDATE_DENIED/);

// Verify ADR-0017 production store profiles (production-ios & production-android)
const prodIos = eas.build["production-ios"];
const prodAndroid = eas.build["production-android"];
assert.equal(prodIos.distribution, "store");
assert.equal(prodIos.developmentClient, false);
assert.equal(prodAndroid.distribution, "store");
assert.equal(prodAndroid.developmentClient, false);
assert.equal(prodAndroid.android.buildType, "apk");

const prodIosConfig = createConfig(prodIos.env);
assert.equal(prodIosConfig.name, "具象");
assert.equal(prodIosConfig.version, "1.0.0");
assert.deepEqual(prodIosConfig.platforms, ["ios"]);
assert.deepEqual(prodIosConfig.scheme, ["fcztcx", "fcztcx-alipay-pay"]);
assert.equal(prodIosConfig.extra.publicRuntime.environment, "production");
assert.deepEqual(prodIosConfig.extra.alipayMainCandidate, { id: "alipay-ios-prod-20261211-v1", productionEligible: true, expiresAt: null });
assert.equal(prodIosConfig.plugins.includes("./plugins/withAlipayMainCandidate.cjs"), true);
assert.equal(prodIosConfig.plugins.includes("./plugins/withAlipayAndroidCandidate.cjs"), false);
assert.equal(prodIosConfig.extra.legal.baseUrl, "https://api.fcztcx.com/legal");
assert.throws(() => createConfig({ ...prodIos.env, IDO_ALIPAY_ANDROID_CANDIDATE: "alipay-android-prod-20261211-v1" }), /ALIPAY_(MAIN_|ANDROID_)?CANDIDATE_DENIED/);
assert.throws(() => createConfig({ ...prodIos.env, EXPO_PUBLIC_API_BASE_URL: "https://staging.fcztcx.com/mobile-candidate/app-api" }), /VIDEO_INTERNAL_CANDIDATE_DENIED/);

const prodAndroidConfig = createConfig(prodAndroid.env);
assert.deepEqual(prodAndroidConfig.platforms, ["android"]);
assert.equal(prodAndroidConfig.scheme, "fcztcx");
assert.equal(prodAndroidConfig.extra.publicRuntime.environment, "production");
assert.deepEqual(prodAndroidConfig.extra.alipayAndroidCandidate, { id: "alipay-android-prod-20261211-v1", productionEligible: true, expiresAt: null });
assert.equal(prodAndroidConfig.plugins.includes("./plugins/withAlipayAndroidCandidate.cjs"), true);
assert.equal(prodAndroidConfig.plugins.includes("./plugins/withAlipayMainCandidate.cjs"), false);
assert.throws(() => createConfig({ ...prodAndroid.env, EAS_BUILD_PLATFORM: "ios" }), /CANDIDATE_DENIED/);

for (const [profile, value] of Object.entries(eas.build)) {
  assert.equal(value.env.EXPO_PUBLIC_MOBILE_ENV, value.env.MOBILE_ENV, `${profile}: exact purpose mirror`);
  const missing = { ...value.env, EAS_BUILD_PROFILE: profile };
  delete missing.EXPO_PUBLIC_MOBILE_ENV;
  assert.throws(() => createConfig(missing), /EXPO_PUBLIC_MOBILE_ENV/, `${profile}: missing mirror`);
}

const easIgnore = fs.readFileSync(path.join(root, ".easignore"), "utf8");
for (const excluded of ["spikes/", "node_modules/", ".pnpm-store/", ".local-tools/"]) {
  assert.equal(easIgnore.includes(excluded), true, `.easignore must exclude ${excluded}`);
}

const envExample = fs.readFileSync(path.join(root, ".env.example"), "utf8");
const publicEnvironmentKeys = envExample
  .split(/\r?\n/u)
  .map((line) => line.trim())
  .filter((line) => line.startsWith("EXPO_PUBLIC_"))
  .map((line) => line.split("=", 1)[0]);
assert.deepEqual(publicEnvironmentKeys, [
  "EXPO_PUBLIC_MOBILE_ENV",
  "EXPO_PUBLIC_API_BASE_URL",
  "EXPO_PUBLIC_API_TIMEOUT_MS",
  "EXPO_PUBLIC_OIDC_ISSUER",
]);
assert.doesNotMatch(publicEnvironmentKeys.join("\n"), /(?:SECRET|TOKEN|PRIVATE_KEY|MERCHANT)/iu);

console.log("Mobile staging & ADR-0017 production store configurations passed.");
