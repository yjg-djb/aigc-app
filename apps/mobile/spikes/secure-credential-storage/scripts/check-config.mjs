import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const developmentIdentifier = "com.fcztcx.spike.securecredentials";
const releaseIdentifier = "com.fcztcx.spike.securecredentials.release";
process.env.MOBILE_SPIKE_ENV = "release-evidence";
process.env.MOBILE_SPIKE_IOS_BUNDLE_ID = releaseIdentifier;
process.env.MOBILE_SPIKE_ANDROID_APPLICATION_ID = releaseIdentifier;
const { createConfig } = await import("../app.config.mjs");
const releaseConfig = createConfig({
  MOBILE_SPIKE_ENV: "release-evidence",
  MOBILE_SPIKE_IOS_BUNDLE_ID: releaseIdentifier,
  MOBILE_SPIKE_ANDROID_APPLICATION_ID: releaseIdentifier
});
const developmentConfig = createConfig({
  MOBILE_SPIKE_ENV: "development",
  MOBILE_SPIKE_IOS_BUNDLE_ID: developmentIdentifier,
  MOBILE_SPIKE_ANDROID_APPLICATION_ID: developmentIdentifier
});

if (!releaseConfig.newArchEnabled || releaseConfig.jsEngine !== "hermes") throw new Error("New Architecture and Hermes must stay enabled.");
if (releaseConfig.updates?.enabled !== false) throw new Error("OTA updates must stay disabled for this evidence Spike.");
if (releaseConfig.scheme !== "fcztcx") throw new Error("Credential Spike must use the exact approved OIDC redirect scheme.");
if (releaseConfig.ios.bundleIdentifier !== releaseIdentifier || releaseConfig.android.package !== releaseIdentifier) {
  throw new Error("Release evidence identifiers do not match.");
}
if (developmentConfig.ios.bundleIdentifier !== developmentIdentifier || developmentConfig.android.package !== developmentIdentifier) {
  throw new Error("Development identifiers do not match.");
}
if (releaseConfig.extra.mobileSpike.capabilityId !== "secure-credential-storage" || releaseConfig.extra.mobileSpike.productionEligible !== false) {
  throw new Error("Credential Spike evidence metadata is invalid.");
}
if (releaseConfig.extra.mobileSpike.identityConfigured !== true) throw new Error("Delivered mobile Keycloak identity must be enabled for the evidence Spike.");
if (releaseConfig.extra.eas?.projectId !== "6ebc0f1a-9901-4801-a8dc-4c3c0e225927") throw new Error("Credential Spike EAS project ID is missing or unexpected.");
if (!developmentConfig.plugins.includes("expo-dev-client")) throw new Error("Development config must include expo-dev-client.");
if (releaseConfig.plugins.includes("expo-dev-client")) throw new Error("Release evidence config must exclude expo-dev-client.");
if (developmentConfig.extra.mobileSpike.developmentClientEnabled !== true) throw new Error("Development metadata must identify the development client.");
if (releaseConfig.extra.mobileSpike.developmentClientEnabled !== false) throw new Error("Release metadata must reject the development client.");
if (releaseConfig.version !== "0.0.4" || releaseConfig.ios.buildNumber !== "4" || releaseConfig.android.versionCode !== 4) {
  throw new Error("Release evidence binary version must include the OIDC redirect configuration change.");
}
const secureStorePlugin = releaseConfig.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-secure-store");
if (!secureStorePlugin || secureStorePlugin[1]?.configureAndroidBackup !== true) throw new Error("SecureStore Android backup policy is missing.");
if (fs.existsSync(path.join(rootDirectory, "ios")) || fs.existsSync(path.join(rootDirectory, "android"))) {
  throw new Error("Generated ios/ or android/ directory must not be owned by this CNG Spike.");
}

console.log("Secure credential Spike config passed.");
