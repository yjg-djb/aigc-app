import { pathToFileURL } from "node:url";
import { loadAiServiceAdmission } from "../candidates/ai-service-admission.ts";

import { createAiEngineStagingAdapter } from "../integrations/ai-engine-staging-adapter.ts";

function enabled(value) {
  return /^(1|true|yes)$/iu.test(String(value || "").trim());
}

function configurationError(message, code = "APP_API_GATEWAY_CONFIGURATION_INVALID") {
  return Object.assign(new Error(message), { code,statusCode:500 });
}

/**
 * Start the App API. The Creative Agent remains an optional, fail-closed
 * pre-integration dependency until a separately approved real-user release.
 */
export async function startAppApi(options = {}) {
  const environment = options.environment ?? process.env;
  loadAiServiceAdmission(environment);
  const realUserTrafficGate = String(
    environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED ?? "",
  ).trim().toLowerCase();

  if (enabled(environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED)) {
    throw configurationError(
      "Creative Agent staging 禁止真实用户流量",
      "AI_ENGINE_TRAFFIC_GATE_INVALID",
    );
  }

  if (enabled(environment.AI_ENGINE_ENABLED)) {
    if (realUserTrafficGate !== "false") {
      throw configurationError(
        "AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED 必须显式设置为 false",
        "AI_ENGINE_TRAFFIC_GATE_INVALID",
      );
    }
    const createAdapter = options.createAdapter ?? createAiEngineStagingAdapter;
    const adapter = createAdapter(environment);
    const contract = await adapter.contract();
    if (contract.realUserTrafficAllowed !== false) {
      throw configurationError(
        "Creative Agent staging 合同未关闭真实用户流量",
        "AI_ENGINE_CONTRACT_MISMATCH",
      );
    }
  }

  const loadRuntime = options.loadRuntime ?? (() => import("../bootstrap.mjs"));
  const runtime = await loadRuntime();
  if (typeof runtime.startServer !== "function") {
    throw configurationError("App API 运行模块缺少 startServer 入口");
  }
  return runtime.startServer();
}

const executedPath = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : "";

if (executedPath === import.meta.url) {
  await startAppApi();
}
