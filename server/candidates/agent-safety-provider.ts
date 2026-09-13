import { createAliyunImageSafetyProvider } from "../integrations/aliyun-image-safety.ts";
import { createTencentImageSafetyProvider } from "../integrations/tencent-image-safety.ts";
import type { loadAgentSafetyConfiguration } from "./agent-safety-configuration.ts";

export function createAgentSafetyProvider(configuration: ReturnType<typeof loadAgentSafetyConfiguration>, fetcher?: typeof fetch) {
  return configuration.provider === "aliyun-green" ? createAliyunImageSafetyProvider(configuration, fetcher) : createTencentImageSafetyProvider(configuration, fetcher);
}
