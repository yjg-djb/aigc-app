import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";

import { createApiLifecycle, type ApiLifecycle } from "./lifecycle.ts";
import {
  createJsonLogger,
  requestPath,
  resolveRequestId,
  runWithLogContext,
  serializeError,
  type Logger,
} from "./observability.ts";
import {
  applyCorsPolicy,
  createRateLimiter,
  enforceAddressRateLimit,
  enforceRateLimit,
  isRateLimitExempt,
  resolveAllowedOrigins,
  type RateLimitIdentity,
} from "./request-security.ts";

interface RequestContextResult {
  readonly traceId: string;
}

interface HttpHooks {
  initializeRequestContext(request: IncomingMessage, response: ServerResponse): RequestContextResult;
  send(response: ServerResponse, status: number, payload: unknown): void;
  sendError(response: ServerResponse, error: unknown): void;
}

export interface ApiServerOptions {
  readonly port: number;
  readonly host?: string;
  readonly appOrigin?: string;
  readonly appEnv?: string;
  readonly nodeEnv?: string;
  readonly trustedProxyHops?: number;
  readonly rateLimitWindowMs?: number;
  readonly rateLimitMax?: number;
  readonly writeRateLimitMax?: number;
  /** Per signed-in account (reads+writes / writes) and the per-address ceiling across accounts. */
  readonly accountRateLimitMax?: number;
  readonly accountWriteRateLimitMax?: number;
  readonly addressRateLimitCeiling?: number;
  /** Optional lookup for rate accounting only; route authentication/authorization remains mandatory.
   * Return a verified issuer/subject, never claims decoded from an unverified bearer token. */
  resolveRateLimitIdentity?: (request: IncomingMessage) => Promise<RateLimitIdentity | null>;
  readonly shutdownTimeoutMs?: number;
  readonly logger?: Logger;
  readonly hooks: HttpHooks;
  dispatch(request: IncomingMessage, response: ServerResponse): Promise<void>;
  readiness?: () => Promise<{
    readonly ok: boolean;
    readonly status: string;
    readonly details?: Readonly<Record<string, unknown>>;
  }>;
  closeResources?: () => Promise<void>;
}

export interface ApiServerRuntime {
  readonly server: Server;
  readonly lifecycle: ApiLifecycle;
  start(): Promise<void>;
  shutdown(signal?: string): Promise<void>;
}

const API_LISTEN_HOSTS = new Set([
  "0.0.0.0",
  "127.0.0.1",
  "::",
  "::1",
  "localhost",
]);

export function resolveApiListenHost(value: unknown): string {
  const host = String(value ?? "").trim().toLowerCase() || "127.0.0.1";
  if (!API_LISTEN_HOSTS.has(host)) {
    throw new Error("API_HOST must be an approved loopback or wildcard listen address");
  }
  return host;
}

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || resolved <= 0) throw new Error(`${name} must be a positive integer`);
  return resolved;
}

export function createApiServer(options: ApiServerOptions): ApiServerRuntime {
  const logger = options.logger ?? createJsonLogger("atelier-api");
  const allowedOrigins = resolveAllowedOrigins(options.appOrigin, options.nodeEnv, options.appEnv);
  const limiter = createRateLimiter({
    windowMs: positiveInteger(options.rateLimitWindowMs, 60_000, "API_RATE_LIMIT_WINDOW_MS"),
    maxRequests: positiveInteger(options.rateLimitMax, 180, "API_RATE_LIMIT_MAX"),
    maxWriteRequests: positiveInteger(options.writeRateLimitMax, 60, "API_WRITE_RATE_LIMIT_MAX"),
  });
  const windowMs = positiveInteger(options.rateLimitWindowMs, 60_000, "API_RATE_LIMIT_WINDOW_MS");
  const accountLimiters = {
    account: createRateLimiter({ windowMs,
      maxRequests: positiveInteger(options.accountRateLimitMax, 300, "API_ACCOUNT_RATE_LIMIT_MAX"),
      maxWriteRequests: positiveInteger(options.accountWriteRateLimitMax, 60, "API_ACCOUNT_WRITE_RATE_LIMIT_MAX") }),
    // Counts every request of the address as a read: its write limit never applies.
    ceiling: createRateLimiter({ windowMs,
      maxRequests: positiveInteger(options.addressRateLimitCeiling, 1_500, "API_ADDRESS_RATE_LIMIT_CEILING") }),
  };
  const server = http.createServer();
  const lifecycle = createApiLifecycle(
    server,
    logger,
    positiveInteger(options.shutdownTimeoutMs, 30_000, "API_SHUTDOWN_TIMEOUT_MS"),
  );
  server.on("request", (request, response) => {
    const startedAt = performance.now();
    const path = requestPath(request.url);
    const requestId = resolveRequestId(request.headers["x-request-id"]);
    response.setHeader("X-Request-Id", requestId);
    lifecycle.trackResponse(response, path === "/api/health" || path === "/api/health/ready");
    response.once("finish", () => {
      logger.info("http_request_completed", {
        requestId,
        method: request.method,
        path,
        statusCode: response.statusCode,
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      });
    });
    void runWithLogContext({ requestId }, async () => {
      try {
        const context = options.hooks.initializeRequestContext(request, response);
        response.setHeader("X-Trace-Id", context.traceId);
        applyCorsPolicy(request, response, allowedOrigins);
        if (!isRateLimitExempt(request.method, path)) {
          const trustedProxyHops = options.trustedProxyHops ?? 0;
          enforceAddressRateLimit(request, response, accountLimiters.ceiling, trustedProxyHops);
          const identity = await options.resolveRateLimitIdentity?.(request);
          enforceRateLimit(request, response, limiter, trustedProxyHops,
            identity ? { identity, limiter: accountLimiters.account } : undefined);
        }
        if (request.method === "OPTIONS") {
          options.hooks.send(response, 204, {});
          return;
        }
        if (request.method === "GET" && path === "/api/health/ready") {
          const snapshot = lifecycle.snapshot();
          const dependency = options.readiness
            ? await options.readiness()
            : { ok:true,status:"ready",details:{} };
          const ready = snapshot.ready && dependency.ok;
          options.hooks.send(response, ready ? 200 : 503, {
            ok: ready,
            status: snapshot.ready ? dependency.status : snapshot.status,
            inFlightRequests: snapshot.inFlightRequests,
            ...dependency.details,
          });
          return;
        }
        await options.dispatch(request, response);
      } catch (error) {
        logger.warn("http_request_failed", {
          requestId,
          method: request.method,
          path,
          error: serializeError(error),
        });
        if (!response.headersSent) options.hooks.sendError(response, error);
        else response.destroy();
      }
    });
  });
  let resourcesClosed = false;
  const closeResources = async () => {
    if (resourcesClosed) return;
    resourcesClosed = true;
    await options.closeResources?.();
  };
  return {
    server,
    lifecycle,
    start: () => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port, options.host ?? "127.0.0.1", () => {
        server.removeListener("error", reject);
        lifecycle.markReady();
        logger.info("server_started", {
          host: options.host ?? "127.0.0.1",
          port: options.port,
          allowedOrigins,
        });
        resolve();
      });
    }),
    async shutdown(signal = "manual") {
      await lifecycle.shutdown(signal);
      await closeResources();
    },
  };
}
