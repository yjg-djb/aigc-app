const SPIKE_SEGMENT = ".spike.";
const APPROVED_SPIKE_IDENTIFIERS = Object.freeze({
  development: "com.fcztcx.spike.securecredentials",
  "release-evidence": "com.fcztcx.spike.securecredentials.release"
});
const IOS_IDENTIFIER = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/;
const ANDROID_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const ALLOWED_ENVIRONMENTS = new Set(["development", "release-evidence"]);

function requiredSpikeIdentifier(environment, spikeEnvironment, key, pattern) {
  const value = String(environment[key] || "").trim();
  if (!value) throw new Error(`${key} is required for the isolated credential Spike.`);
  if (!pattern.test(value) || !value.includes(SPIKE_SEGMENT)) {
    throw new Error(`${key} must be a valid reverse-domain identifier containing ${SPIKE_SEGMENT}`);
  }
  const approvedIdentifier = APPROVED_SPIKE_IDENTIFIERS[spikeEnvironment];
  if (value !== approvedIdentifier) {
    throw new Error(`${key} must match the approved ${spikeEnvironment} identifier ${approvedIdentifier}`);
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
    spikeEnvironment,
    "MOBILE_SPIKE_IOS_BUNDLE_ID",
    IOS_IDENTIFIER
  );
  const androidPackage = requiredSpikeIdentifier(
    environment,
    spikeEnvironment,
    "MOBILE_SPIKE_ANDROID_APPLICATION_ID",
    ANDROID_IDENTIFIER
  );
  const isDevelopment = spikeEnvironment === "development";
  const buildVersion = isDevelopment ? 1 : 2;
  const plugins = [
    ["expo-secure-store", { configureAndroidBackup: true }]
  ];
  if (isDevelopment) plugins.unshift("expo-dev-client");

  return {
    name: isDevelopment ? "AI 个性化平台安全凭据 Spike" : "安全凭据 Spike Release",
    slug: "ai-personalization-secure-credential-spike",
    owner: "ido_pp",
    version: isDevelopment ? "0.0.1" : "0.0.2",
    scheme: "ido-auth-spike",
    platforms: ["ios", "android"],
    orientation: "portrait",
    newArchEnabled: true,
    jsEngine: "hermes",
    updates: { enabled: false },
    ios: {
      bundleIdentifier,
      buildNumber: String(buildVersion),
      supportsTablet: false,
      infoPlist: { ITSAppUsesNonExemptEncryption: false }
    },
    android: {
      package: androidPackage,
      versionCode: buildVersion
    },
    plugins,
    extra: {
      eas: {
        projectId: "6ebc0f1a-9901-4801-a8dc-4c3c0e225927"
      },
      mobileSpike: {
        capabilityId: "secure-credential-storage",
        environment: spikeEnvironment,
        developmentClientEnabled: isDevelopment,
        productionEligible: false,
        identityConfigured: false
      }
    }
  };
}

export default createConfig();
