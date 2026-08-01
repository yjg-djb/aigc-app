import http from "node:http";
import {
  AI_CONTENT_SAFETY_MODE,
  API_HOST,
  APP_RELEASE_SHA,
  APP_SCHEMA_VERSION,
  API_RATE_LIMIT_MAX,
  API_RATE_LIMIT_MAX_KEYS,
  API_RATE_LIMIT_WINDOW_MS,
  API_SHUTDOWN_TIMEOUT_MS,
  API_WRITE_RATE_LIMIT_MAX,
  configured,
  DOUBAO_TEXT_MODEL,
  IMAGE_AI_PROVIDER,
  PORT,
  selectedImageModel,
  TRUST_PROXY_HOPS,
} from "./config.mjs";
import { send } from "./http.mjs";
import { handleAiRoutes } from "./routes/ai.mjs";
import { handleAfterSaleRoutes } from "./routes/after-sales.mjs";
import { handleAlertDeliveryOperationsRoutes } from "./routes/alert-delivery-operations.mjs";
import { handleAccountRoutes } from "./routes/account.mjs";
import { handleCatalogRoutes } from "./routes/catalog.mjs";
import { handleClientTelemetryRoutes } from "./routes/client-telemetry.mjs";
import { handleConversionFunnelRoutes } from "./routes/conversion-funnel.mjs";
import { handleContentSafetyRoutes } from "./routes/content-safety.mjs";
import { handleContentInteractionRoutes } from "./routes/content-interactions.mjs";
import { handleContentPublicationRoutes } from "./routes/content-publication.mjs";
import { handleDiscoverySearchRoutes } from "./routes/discovery-search.mjs";
import { handleLibraryRoutes } from "./routes/library.mjs";
import { handleMarketExperienceRoutes } from "./routes/market-experience.mjs";
import { handleNotificationRoutes } from "./routes/notifications.mjs";
import { handleOperationsRoutes } from "./routes/operations.mjs";
import { handleOrderRoutes } from "./routes/orders.mjs";
import { handlePaymentWebhookRoutes } from "./routes/payment-webhooks.mjs";
import { handlePlatformAdminRoutes } from "./routes/platform-admin.mjs";
import { handlePolicyGovernanceRoutes } from "./routes/policy-governance.mjs";
import { handleSettlementRoutes } from "./routes/settlements.mjs";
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
import {
  applyCorsPolicy,
  createRateLimiter,
  enforceRateLimit,
  isRateLimitExempt,
  resolveAllowedOrigins,
} from "./request-security.mjs";
import {
  createApiLifecycle,
  isRuntimeProbe,
} from "./runtime-lifecycle.mjs";
import { getReleaseReadiness } from "./release-readiness.mjs";

const routeHandlers = [
  handlePaymentWebhookRoutes,
  handleClientTelemetryRoutes,
  handleConversionFunnelRoutes,
  handleAlertDeliveryOperationsRoutes,
  handleAccountRoutes,
  handlePolicyGovernanceRoutes,
  handlePlatformAdminRoutes,
  handleOperationsRoutes,
  handleAiRoutes,
  handleContentInteractionRoutes,
  handleContentPublicationRoutes,
  handleDiscoverySearchRoutes,
  handleMarketExperienceRoutes,
  handleContentSafetyRoutes,
  handleNotificationRoutes,
  handleLibraryRoutes,
  handleAfterSaleRoutes,
  handleSettlementRoutes,
  handleOrderRoutes,
  handleCatalogRoutes,
];

async function handle(req, res, lifecycle) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, {
      ok: true,
      status: "alive",
      configured,
      languageProvider: "doubao",
      languageModel: DOUBAO_TEXT_MODEL,
      imageProvider: IMAGE_AI_PROVIDER,
      imageModel: selectedImageModel,
      contentSafetyMode: AI_CONTENT_SAFETY_MODE,
      releaseSha: APP_RELEASE_SHA || null,
      expectedSchemaVersion: APP_SCHEMA_VERSION || null,
      readinessProbe: "/api/health/ready",
      workerProbe: "/api/health/worker",
    });
  }
  if (req.method === "GET" && url.pathname === "/api/health/ready") {
    const runtime = lifecycle.snapshot();
    const readiness = await getReleaseReadiness(runtime);
    return send(res, readiness.ok ? 200 : 503, readiness);
  }
  if (req.method === "GET" && url.pathname === "/api/health/worker") {
    try {
      const health = await getAiOperationsHealth();
      return send(res, health.ok ? 200 : 503, {
        ok:health.ok,
        status:health.status,
        checkedAt:health.checkedAt,
        reasons:health.reasons,
        releaseSha:APP_RELEASE_SHA || null,
        expectedWorkerReleaseSha:health.worker.expectedReleaseSha,
        workerReleaseCompatible:health.worker.releaseCompatible,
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

function loadAllowedOrigins() {
  try {
    return resolveAllowedOrigins(process.env.APP_ORIGIN);
  } catch (error) {
    apiLogger.error("startup_configuration_invalid", {
      setting: "APP_ORIGIN",
      error: serializeError(error),
    });
    process.exitCode = 1;
    return null;
  }
}

function startServer(allowedOrigins) {
  const rateLimiter = createRateLimiter({
    windowMs: API_RATE_LIMIT_WINDOW_MS,
    maxRequests: API_RATE_LIMIT_MAX,
    maxWriteRequests: API_WRITE_RATE_LIMIT_MAX,
    maxKeys: API_RATE_LIMIT_MAX_KEYS,
  });
  let lifecycle;
  const server = http.createServer((req, res) => {
    const requestId = resolveRequestId(req.headers["x-request-id"]);
    const startedAt = process.hrtime.bigint();
    const path = requestPath(req.url);
    let failureLogged = false;
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    lifecycle.trackResponse(res, { probe: isRuntimeProbe(path) });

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
      Promise.resolve()
        .then(() => {
          applyCorsPolicy(req, res, allowedOrigins);
          if (lifecycle.isStopping() && !isRuntimeProbe(path)) {
            res.setHeader("Connection", "close");
            throw Object.assign(new Error("服务正在安全重启，请稍后重试"), {
              statusCode: 503,
              code: "SERVER_SHUTTING_DOWN",
              retryable: true,
              retryAfterSeconds: 1,
            });
          }
          if (!isRateLimitExempt(req, path)) {
            enforceRateLimit(req, res, rateLimiter, TRUST_PROXY_HOPS);
          }
          return handle(req, res, lifecycle);
        })
        .catch(error => {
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
            ...(failure.generationId
              ? { generationId: failure.generationId }
              : {}),
            ...(failure.retryable ? { retryable: true } : {}),
            ...(failure.code ? { code: failure.code } : {}),
            ...(failure.retryAfterSeconds
              ? { retryAfterSeconds: failure.retryAfterSeconds }
              : {}),
          });
        });
    });
  });
  lifecycle = createApiLifecycle({
    server,
    logger: apiLogger,
    shutdownTimeoutMs: API_SHUTDOWN_TIMEOUT_MS,
  });

  server.listen(PORT, API_HOST, () => {
    lifecycle.markReady();
    apiLogger.info("server_started", {
      host: API_HOST,
      port: PORT,
      allowed_origins: allowedOrigins,
      trusted_proxy_hops: TRUST_PROXY_HOPS,
      rate_limit_window_ms: API_RATE_LIMIT_WINDOW_MS,
      rate_limit_max: API_RATE_LIMIT_MAX,
      write_rate_limit_max: API_WRITE_RATE_LIMIT_MAX,
      shutdown_timeout_ms: API_SHUTDOWN_TIMEOUT_MS,
      image_provider: IMAGE_AI_PROVIDER,
      image_mode: configured.image ? "live" : "demo",
      database_mode: configured.database ? "supabase" : "local_json",
    });
  });

  const stop = signal => {
    void lifecycle.shutdown(signal)
      .then(result => {
        if (result.forced) process.exitCode = 1;
      })
      .catch(error => {
        process.exitCode = 1;
        apiLogger.error("server_shutdown_unhandled", {
          signal,
          error: serializeError(error, {
            includeStack: shouldIncludeErrorStack(),
          }),
        });
      });
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
}

const allowedOrigins = loadAllowedOrigins();
if (allowedOrigins) startServer(allowedOrigins);
