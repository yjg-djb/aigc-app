const SPIKE_SEGMENT = ".spike.";
const APPROVED_SPIKE_IDENTIFIER = "com.fcztcx.spike.navigation";
const EAS_PROJECT_ID = "c3cb377e-a2c1-4e51-8658-90839a379312";
const IOS_IDENTIFIER = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/;
const ANDROID_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const ALLOWED_ENVIRONMENTS = new Set([
  "development",
  "staging-evidence",
  "release-evidence",
  "production-evidence",
]);

function requiredSpikeIdentifier(environment, key, pattern) {
  const value = String(environment[key] || "").trim();
  if (!value) {
    throw new Error(`${key} is required for the isolated navigation Spike.`);
  }
  if (!pattern.test(value) || !value.includes(SPIKE_SEGMENT)) {
    throw new Error(`${key} must be a valid reverse-domain identifier containing ${SPIKE_SEGMENT}`);
  }
  if (value !== APPROVED_SPIKE_IDENTIFIER) {
    throw new Error(`${key} must match the approved isolated identifier ${APPROVED_SPIKE_IDENTIFIER}`);
  }
  return value;
}

export function createConfig(environment = process.env) {
  const spikeEnvironment = String(environment.MOBILE_SPIKE_ENV || "development").trim();
  if (!ALLOWED_ENVIRONMENTS.has(spikeEnvironment)) {
    throw new Error(`MOBILE_SPIKE_ENV must be one of: ${[...ALLOWED_ENVIRONMENTS].join(", ")}`);
  }

  const bundleIdentifier = requiredSpikeIdentifier(environment, "MOBILE_SPIKE_IOS_BUNDLE_ID", IOS_IDENTIFIER);
  const androidPackage = requiredSpikeIdentifier(environment, "MOBILE_SPIKE_ANDROID_APPLICATION_ID", ANDROID_IDENTIFIER);
  const isDevelopment = spikeEnvironment === "development";
  const plugins = ["expo-router", "expo-splash-screen"];
  if (isDevelopment) plugins.unshift("expo-dev-client");

  return {
    name: "AI 个性化平台导航 Spike",
    slug: "ai-personalization-navigation-spike",
    owner: "ido_pp",
    version: "0.0.1",
    scheme: "ido-nav-spike",
    platforms: ["ios", "android"],
    orientation: "portrait",
    newArchEnabled: true,
    jsEngine: "hermes",
    updates: { enabled: false },
    experiments: { typedRoutes: true },
    ios: {
      bundleIdentifier,
      buildNumber: "1",
      supportsTablet: false,
      infoPlist: { ITSAppUsesNonExemptEncryption: false },
    },
    android: {
      package: androidPackage,
      versionCode: 1,
    },
    plugins,
    extra: {
      eas: {
        projectId: EAS_PROJECT_ID,
      },
      mobileSpike: {
        capabilityId: "navigation-shell",
        environment: spikeEnvironment,
        developmentClientEnabled: isDevelopment,
        productionEligible: false,
      },
    },
  };
}

export default createConfig();
