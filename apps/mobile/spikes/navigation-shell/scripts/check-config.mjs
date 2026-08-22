import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createConfig } = await import("../app.config.mjs");
const identifier = "com.fcztcx.spike.navigation";
const releaseConfig = createConfig({
  MOBILE_SPIKE_ENV: "release-evidence",
  MOBILE_SPIKE_IOS_BUNDLE_ID: identifier,
  MOBILE_SPIKE_ANDROID_APPLICATION_ID: identifier,
});
const developmentConfig = createConfig({
  MOBILE_SPIKE_ENV: "development",
  MOBILE_SPIKE_IOS_BUNDLE_ID: identifier,
  MOBILE_SPIKE_ANDROID_APPLICATION_ID: identifier,
});

if (!releaseConfig.newArchEnabled || releaseConfig.jsEngine !== "hermes") throw new Error("New Architecture and Hermes must stay enabled.");
if (releaseConfig.updates?.enabled !== false) throw new Error("OTA updates must stay disabled for this evidence Spike.");
if (releaseConfig.scheme !== "ido-nav-spike") throw new Error("Unexpected navigation Spike scheme.");
if (releaseConfig.ios.bundleIdentifier !== identifier || releaseConfig.android.package !== identifier) throw new Error("Isolated identifiers do not match.");
if (releaseConfig.extra.mobileSpike.capabilityId !== "navigation-shell" || releaseConfig.extra.mobileSpike.productionEligible !== false) {
  throw new Error("Navigation Spike evidence metadata is invalid.");
}
if (releaseConfig.extra.eas?.projectId !== "c3cb377e-a2c1-4e51-8658-90839a379312") {
  throw new Error("Navigation Spike EAS project ID is missing or unexpected.");
}
for (const plugin of ["expo-router", "expo-splash-screen"]) {
  if (!releaseConfig.plugins.includes(plugin)) throw new Error(`Missing required config plugin: ${plugin}`);
}
if (releaseConfig.plugins.includes("expo-dev-client")) throw new Error("Release evidence must not enable the development client plugin.");
if (!developmentConfig.plugins.includes("expo-dev-client")) throw new Error("Development builds must enable the development client plugin.");
if (releaseConfig.extra.mobileSpike.developmentClientEnabled !== false) throw new Error("Release metadata incorrectly claims a development client.");
if (developmentConfig.extra.mobileSpike.developmentClientEnabled !== true) throw new Error("Development metadata does not declare its development client.");
if (fs.existsSync(path.join(rootDirectory, "ios")) || fs.existsSync(path.join(rootDirectory, "android"))) {
  throw new Error("Generated ios/ or android/ directory must not be owned by this CNG Spike.");
}

console.log("Navigation Spike config passed.");
