import Constants from "expo-constants";

export type PublicAppConfig = {
  capabilityId: "navigation-shell";
  environment: "development" | "staging-evidence" | "release-evidence" | "production-evidence";
  developmentClientEnabled: boolean;
  productionEligible: false;
};

const environments = new Set<PublicAppConfig["environment"]>([
  "development",
  "staging-evidence",
  "release-evidence",
  "production-evidence",
]);

export function getPublicAppConfig(): PublicAppConfig {
  const value = Constants.expoConfig?.extra?.mobileSpike as Partial<PublicAppConfig> | undefined;
  if (
    value?.capabilityId !== "navigation-shell" ||
    !value.environment ||
    !environments.has(value.environment) ||
    value.developmentClientEnabled !== (value.environment === "development") ||
    value.productionEligible !== false
  ) {
    throw new Error("导航 Spike 的公开构建配置缺失或不合法。请停止运行并重新构建。");
  }
  return value as PublicAppConfig;
}
