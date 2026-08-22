const SPIKE_SEGMENT = ".spike.";
const APPROVED_SPIKE_IDENTIFIER = "com.fcztcx.spike.devbuild";
const IOS_IDENTIFIER = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/;
const ANDROID_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const ALLOWED_ENVIRONMENTS = new Set(["development", "release-evidence"]);

function requiredSpikeIdentifier(environment, key, pattern) {
  const value = String(environment[key] || "").trim();
  if (!value) {
    throw new Error(`${key} is required for the isolated Development Build Spike.`);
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

  const bundleIdentifier = requiredSpikeIdentifier(
    environment,
    "MOBILE_SPIKE_IOS_BUNDLE_ID",
    IOS_IDENTIFIER,
  );
  const androidPackage = requiredSpikeIdentifier(
    environment,
    "MOBILE_SPIKE_ANDROID_APPLICATION_ID",
    ANDROID_IDENTIFIER,
  );

  return {
    name: "AI 个性化平台 Dev Build Spike",
    slug: "ai-personalization-development-build-spike",
    owner: "ido_pp",
    version: "0.0.1",
    platforms: ["ios", "android"],
    orientation: "portrait",
    newArchEnabled: true,
    jsEngine: "hermes",
    updates: {
      enabled: false,
    },
    ios: {
      bundleIdentifier,
      buildNumber: "1",
      supportsTablet: false,
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    android: {
      package: androidPackage,
      versionCode: 1,
    },
    plugins: ["expo-dev-client"],
    extra: {
      eas: {
        projectId: "b7b4e2c3-5330-4c89-9c80-45a7cecbdd90",
      },
      mobileSpike: {
        capabilityId: "development-build-shell",
        environment: spikeEnvironment,
        productionEligible: false,
      },
    },
  };
}

export default createConfig();
