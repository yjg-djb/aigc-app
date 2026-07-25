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
import {
  apiLogger,
  elapsedMilliseconds,
  normalizeHttpError,
  requestPath,
  resolveRequestId,
  runWithLogContext,
  serializeError,
  shouldIncludeErrorStack,
} from "./observability.mjs";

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
      apiLogger.error("worker_health_snapshot_failed", {
        request_id: req.requestId,
        error: serializeError(error, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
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
  const requestId = resolveRequestId(req.headers["x-request-id"]);
  const startedAt = process.hrtime.bigint();
  const path = requestPath(req.url);
  let failureLogged = false;
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  res.once("finish", () => {
    if (failureLogged) return;
    const statusCode = res.statusCode;
    const level = statusCode >= 500
      ? "error"
      : statusCode >= 400
        ? "warn"
        : "info";
    apiLogger[level]("http_request_completed", {
      request_id: requestId,
      method: req.method,
      path,
      status_code: statusCode,
      duration_ms: elapsedMilliseconds(startedAt),
    });
  });

  runWithLogContext({ request_id: requestId }, () => {
    handle(req, res).catch(error => {
      const failure = normalizeHttpError(error);
      failureLogged = true;
      apiLogger[failure.statusCode >= 500 ? "error" : "warn"](
        "http_request_failed",
        {
          method: req.method,
          path,
          status_code: failure.statusCode,
          duration_ms: elapsedMilliseconds(startedAt),
          error: serializeError(error, {
            includeStack: failure.statusCode >= 500
              && shouldIncludeErrorStack(),
          }),
        },
      );
      if (res.headersSent) {
        res.destroy();
        return;
      }
      send(res, failure.statusCode, {
        message: failure.message,
        requestId,
        ...(failure.generationId ? { generationId: failure.generationId } : {}),
        ...(failure.retryable ? { retryable: true } : {}),
        ...(failure.code ? { code: failure.code } : {}),
        ...(failure.retryAfterSeconds
          ? { retryAfterSeconds: failure.retryAfterSeconds }
          : {}),
      });
    });
  });
});

server.listen(PORT, "127.0.0.1", () => {
  apiLogger.info("server_started", {
    host: "127.0.0.1",
    port: PORT,
    image_provider: IMAGE_AI_PROVIDER,
    image_mode: configured.image ? "live" : "demo",
    database_mode: configured.database ? "supabase" : "local_json",
  });
});
