import http from "node:http";
import {
  AI_CONTENT_SAFETY_MODE,
  configured,
  DOUBAO_TEXT_MODEL,
  IMAGE_AI_PROVIDER,
  PORT,
  selectedImageModel,
} from "./config.mjs";
import { send } from "./http.mjs";
import { handleAiRoutes } from "./routes/ai.mjs";
import { handleCatalogRoutes } from "./routes/catalog.mjs";
import { handleLibraryRoutes } from "./routes/library.mjs";
import { handleOperationsRoutes } from "./routes/operations.mjs";
import { handleOrderRoutes } from "./routes/orders.mjs";
import {
  getAiOperationsHealth,
} from "./services/operations.mjs";

const routeHandlers = [
  handleOperationsRoutes,
  handleAiRoutes,
  handleLibraryRoutes,
  handleOrderRoutes,
  handleCatalogRoutes,
];

async function handle(req, res) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, { ok: true, configured, languageProvider: "doubao", languageModel: DOUBAO_TEXT_MODEL, imageProvider: IMAGE_AI_PROVIDER, imageModel: selectedImageModel, contentSafetyMode: AI_CONTENT_SAFETY_MODE, workerProbe: "/api/health/worker" });
  }
  if (req.method === "GET" && url.pathname === "/api/health/worker") {
    try {
      const health = await getAiOperationsHealth();
      return send(res, health.ok ? 200 : 503, {
        ok:health.ok,
        status:health.status,
        checkedAt:health.checkedAt,
        reasons:health.reasons,
      });
    } catch (error) {
      console.error("[atelier-api] worker health snapshot failed:", error);
      return send(res, 503, {
        ok:false,
        status:"monitoring_unavailable",
        reasons:["operations_snapshot_unavailable"],
      });
    }
  }
  for (const routeHandler of routeHandlers) {
    const result = await routeHandler(req, res, url);
    if (result !== false) return result;
  }
  return send(res, 404, { message: "接口不存在" });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    console.error(error);
    send(res, error.statusCode || 500, {
      message: error.publicMessage || error.message || "服务处理失败",
      ...(error.generationId ? { generationId: error.generationId } : {}),
      ...(error.retryable ? { retryable: true } : {}),
      ...(error.code ? { code: error.code } : {}),
      ...(error.retryAfterSeconds
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    });
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[atelier-api] http://127.0.0.1:${PORT}`);
  console.log(`[atelier-api] image provider: ${IMAGE_AI_PROVIDER} (${configured.image ? "live" : "demo"}); database: ${configured.database ? "Supabase" : "local JSON"}`);
});
