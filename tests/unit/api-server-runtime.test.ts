import type { ServerResponse } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { createJsonLogger } from "../../server/api/observability.ts";
import {
  createApiServer,
  resolveApiListenHost,
  type ApiServerRuntime,
} from "../../server/api/server.ts";

function send(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key, X-Request-Id",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  });
  response.end(JSON.stringify(payload));
}

describe("TypeScript API server runtime", () => {
  let runtime: ApiServerRuntime | null = null;

  afterEach(async () => {
    await runtime?.shutdown("test");
    runtime = null;
  });

  it("allows only explicit loopback and container wildcard listen addresses", () => {
    expect(resolveApiListenHost(undefined)).toBe("127.0.0.1");
    expect(resolveApiListenHost(" 0.0.0.0 ")).toBe("0.0.0.0");
    expect(resolveApiListenHost("::")).toBe("::");
    expect(() => resolveApiListenHost("api.example.test"))
      .toThrow("approved loopback or wildcard listen address");
  });

  it("enforces CORS and rate limits and exposes readiness", async () => {
    const logLines: string[] = [];
    const sink = {
      info: (line: string) => logLines.push(line),
      warn: (line: string) => logLines.push(line),
      error: (line: string) => logLines.push(line),
    };
    runtime = createApiServer({
      port: 0,
      appOrigin: "https://app.example.test",
      nodeEnv: "production",
      rateLimitMax: 10,
      writeRateLimitMax: 1,
      shutdownTimeoutMs: 1_000,
      logger: createJsonLogger("test-api", sink),
      hooks: {
        initializeRequestContext(_request, response) {
          const traceId = String(response.getHeader("X-Request-Id"));
          return { traceId };
        },
        send,
        sendError(response, error) {
          const candidate = error as { code?: string;message?: string;retryable?: boolean;statusCode?: number };
          send(response, candidate.statusCode ?? 500, {
            code: candidate.code ?? "INTERNAL_ERROR",
            message: candidate.message ?? "failed",
            retryable: candidate.retryable ?? false,
          });
        },
      },
      async dispatch(request, response) {
        const path = new URL(request.url ?? "/", "http://localhost").pathname;
        if (path === "/api/health") send(response, 200, { ok:true });
        else send(response, 404, { code:"NOT_FOUND",message:"missing" });
      },
      async readiness() {
        return { ok:true,status:"ready",details:{ releaseSha:"test-release" } };
      },
    });
    await runtime.start();
    const address = runtime.server.address();
    if (!address || typeof address === "string") throw new Error("API test server did not bind a port");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const health = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin:"https://app.example.test","X-Request-Id":"test-request-0001" },
    });
    const readiness = await fetch(`${baseUrl}/api/health/ready`, {
      headers: { Origin:"https://app.example.test" },
    });
    const denied = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin:"https://evil.example.test" },
    });
    const firstWrite = await fetch(`${baseUrl}/api/not-found`, { method:"POST" });
    const secondWrite = await fetch(`${baseUrl}/api/not-found`, { method:"POST" });

    expect(health.status).toBe(200);
    expect(health.headers.get("access-control-allow-origin")).toBe("https://app.example.test");
    expect(health.headers.get("x-request-id")).toBe("test-request-0001");
    await expect(readiness.json()).resolves.toMatchObject({
      ok: true,
      status: "ready",
      releaseSha: "test-release",
    });
    expect(denied.status).toBe(403);
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
    expect(firstWrite.status).toBe(404);
    expect(firstWrite.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(secondWrite.status).toBe(429);
    await expect(secondWrite.json()).resolves.toMatchObject({ code:"RATE_LIMITED",retryable:true });

    const records = logLines.map(line => JSON.parse(line) as Record<string, unknown>);
    expect(records).toContainEqual(expect.objectContaining({ event:"server_started",level:"info" }));
    expect(records).toContainEqual(expect.objectContaining({ event:"http_request_failed",level:"warn" }));
  });
});
