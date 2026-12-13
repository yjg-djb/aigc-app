import { createRequire } from "node:module";
const { candidateForBuild } = createRequire(import.meta.url)("./config/alipay-main-candidate.cjs");
const { androidCandidateForBuild } = createRequire(import.meta.url)("./config/alipay-android-candidate.cjs");
const require = createRequire(import.meta.url);
const { videoCandidateForBuild } = require("./config/video-main-candidate.cjs");
const { materialsCandidateForBuild } = require("./config/materials-main-candidate.cjs");
const { voiceCandidateForBuild } = require("./config/voice-main-candidate.cjs");
const { MICROPHONE_USAGE } = require("./plugins/withVoiceInputCandidate.cjs");
const mobilePackage = require("./package.json");
const eas = require("./eas.json");
const ENVIRONMENTS = new Set(["development", "staging", "production"]);
const IOS_IDENTIFIER = /^[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/;
const ANDROID_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const APP_SCHEME = /^[a-z][a-z0-9+.-]*$/;
const EAS_PROJECT_ID = "e7b675bc-a14b-4ff1-9f91-4cfaf08562d3";

function required(environment, key, pattern) {
  const value = String(environment[key] || "").trim();
  if (!value) throw new Error(`${key} is required for a mobile build.`);
  if (!pattern.test(value)) throw new Error(`${key} is invalid.`);
  if (value.includes(".spike.")) throw new Error(`${key} must not reuse an isolated Spike identifier.`);
  return value;
}

export function createConfig(environment = process.env) {
  const mobileEnvironment = String(environment.MOBILE_ENV || "").trim();
  if (!ENVIRONMENTS.has(mobileEnvironment)) {
    throw new Error(`MOBILE_ENV must be one of: ${[...ENVIRONMENTS].join(", ")}`);
  }

  // Carry the existing build purpose into JS; this mirror grants no production/native admission.
  // Legacy local config inspection may omit it, but a named/cloud build and production never may.
  const publicEnvironment = environment.EXPO_PUBLIC_MOBILE_ENV;
  const buildRequiresMirror = environment.EAS_BUILD === "true" || Boolean(environment.EAS_BUILD_PROFILE)
    || mobileEnvironment === "production";
  if ((publicEnvironment === undefined && buildRequiresMirror)
    || (publicEnvironment !== undefined && publicEnvironment !== mobileEnvironment)) {
    throw new Error("EXPO_PUBLIC_MOBILE_ENV must be present for a build and exactly match MOBILE_ENV.");
  }

  const bundleIdentifier = required(environment, "MOBILE_IOS_BUNDLE_ID", IOS_IDENTIFIER);
  const androidPackage = required(environment, "MOBILE_ANDROID_APPLICATION_ID", ANDROID_IDENTIFIER);
  const scheme = required(environment, "MOBILE_APP_SCHEME", APP_SCHEME);
  const developmentClientEnabled = String(environment.MOBILE_DEVELOPMENT_CLIENT || "false").trim() === "true";
  const plugins = [["expo-secure-store", { configureAndroidBackup: true }]];
  if (developmentClientEnabled) plugins.unshift("expo-dev-client");
  const videoCandidate = videoCandidateForBuild(environment, mobilePackage, eas);
  plugins.push(["expo-video", { supportsBackgroundPlayback: false, supportsPictureInPicture: false }]);
  const materialsCandidate=materialsCandidateForBuild(environment, mobilePackage, eas);
  // The picker still never records (camera false); the microphone string belongs to ADR-0014 hold-to-talk, and false would block RECORD_AUDIO.
  plugins.push(["expo-image-picker", {photosPermission:"用于选择你要发布或用于 AI 创作的图片和视频",cameraPermission:false,microphonePermission:MICROPHONE_USAGE}]);
  const voiceCandidate = voiceCandidateForBuild(environment, eas);
  plugins.push("./plugins/withVoiceInputCandidate.cjs");
  const alipayCandidate = candidateForBuild(environment);
  if (alipayCandidate) plugins.push("./plugins/withAlipayMainCandidate.cjs");
  const alipayAndroidCandidate = androidCandidateForBuild(environment);
  if (alipayAndroidCandidate) plugins.push("./plugins/withAlipayAndroidCandidate.cjs");

  return {
    name: "具象",
    slug: "ai-personalization-mobile",
    owner: "ido_pp",
    version: "1.0.0",
    icon: "./assets/ido-app-icon-v1.png",
    scheme: alipayCandidate ? [scheme, alipayCandidate.paymentScheme] : scheme,
    orientation: "portrait",
    platforms: alipayCandidate ? ["ios"] : alipayAndroidCandidate ? ["android"] : ["ios", "android"],
    newArchEnabled: true,
    jsEngine: "hermes",
    updates: { enabled: false },
    ios: {
      bundleIdentifier,
      ...(alipayCandidate ? { appleTeamId: alipayCandidate.teamId } : {}),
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
      materialsMainCandidate: { id: materialsCandidate.id, productionEligible: materialsCandidate.productionEligible === true },
      eas: { projectId: EAS_PROJECT_ID },
      videoMainCandidate: { id: videoCandidate.id, productionEligible: videoCandidate.productionEligible === true, expiresAt: videoCandidate.expiresAt ?? null },
      voiceMainCandidate: { id: voiceCandidate.id, productionEligible: voiceCandidate.productionEligible === true, expiresAt: voiceCandidate.expiresAt ?? null },
      ...(alipayCandidate ? { alipayMainCandidate: { id: alipayCandidate.id, productionEligible: alipayCandidate.productionEligible === true, expiresAt: alipayCandidate.expiresAt ?? null } } : {}),
      ...(alipayAndroidCandidate ? { alipayAndroidCandidate: { id: alipayAndroidCandidate.id, productionEligible: alipayAndroidCandidate.productionEligible === true, expiresAt: alipayAndroidCandidate.expiresAt ?? null } } : {}),
      legal: {
        appName: "具象",
        icpNumber: String(environment.EXPO_PUBLIC_APP_ICP_NUMBER || "粤ICP备2025438621号-2A").trim(),
        operatorName: "深圳市丰创智拓科技有限公司",
        supportEmail: "19926587929@163.com",
        baseUrl: String(environment.EXPO_PUBLIC_LEGAL_BASE_URL || (mobileEnvironment === "production" ? "https://api.fcztcx.com/legal" : "https://staging.fcztcx.com/legal")).trim(),
      },
      publicRuntime: {
        environment: mobileEnvironment,
        productShell: "five-entry-foundation",
        nativeCapabilitiesEnabled: mobileEnvironment === "production"
          ? ["secure-credential-storage", "short-video-feed", "camera-gallery-upload", "system-speech-input", "alipay-app-sdk"]
          : ["secure-credential-storage", "short-video-feed-internal-candidate", "creation-materials-internal-candidate", "system-speech-input-internal-candidate"],
        developmentClientEnabled,
      },
    },
  };
}

export default createConfig();
