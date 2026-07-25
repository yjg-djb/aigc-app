import { spawn } from "node:child_process";
import net from "node:net";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import { readJsonBody } from "../../server/http.mjs";
import {
  createJsonLogger,
  normalizeHttpError,
  redactLogData,
  requestPath,
  resolveRequestId,
  runWithLogContext,
  serializeError,
} from "../../server/observability.mjs";

async function reserveAvailablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitUntil(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for the API test process");
}

describe("server observability", () => {
  it("redacts credentials, private design input, images, and tokens", () => {
    const redacted = redactLogData({
      authorization: "Bearer header-secret",
      password: "unsafe-password",
      safe: "catalog_sync",
      image_provider: "doubao",
      input_fingerprint: "sha256-safe-audit-id",
      nested: {
        prompt: "private customer design",
        imageUrl: "data:image/png;base64,AAAAABBBBBCCCCC",
        message: "failed with sb_secret_abcdefghijklmnopqrstuvwxyz",
        url: "https://example.test/callback?access_token=secret-value&state=ok",
      },
    });

    expect(redacted.authorization).toBe("[REDACTED]");
    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.safe).toBe("catalog_sync");
    expect(redacted.image_provider).toBe("doubao");
    expect(redacted.input_fingerprint).toBe("sha256-safe-audit-id");
    expect(redacted.nested.prompt).toBe("[REDACTED]");
    expect(redacted.nested.imageUrl).toBe("[REDACTED]");
    expect(redacted.nested.message).not.toContain("sb_secret_");
    expect(redacted.nested.url).toContain("access_token=[REDACTED]");
    expect(redacted.nested.url).not.toContain("secret-value");
  });

  it("bounds oversized log strings", () => {
    const redacted = redactLogData({ message: "x".repeat(5000) });

    expect(redacted.message.length).toBeLessThan(2100);
    expect(redacted.message.endsWith("…[TRUNCATED]")).toBe(true);
  });

  it("writes one-line JSON records with stable core fields", () => {
    const lines = [];
    const sink = {
      info: line => lines.push(line),
      warn: line => lines.push(line),
      error: line => lines.push(line),
    };
    const logger = createJsonLogger("test-service", {
      sink,
      now: () => new Date("2026-07-25T10:00:00.000Z"),
    });

    logger.info("test_event", {
      request_id: "request-12345678",
      api_key: "must-not-appear",
    });

    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0]);
    expect(record).toMatchObject({
      timestamp: "2026-07-25T10:00:00.000Z",
      level: "info",
      service: "test-service",
      event: "test_event",
      request_id: "request-12345678",
      api_key: "[REDACTED]",
    });
  });

  it("propagates request context into nested asynchronous logs", async () => {
    const lines = [];
    const sink = {
      info: line => lines.push(line),
      warn: line => lines.push(line),
      error: line => lines.push(line),
    };
    const logger = createJsonLogger("test-service", { sink });

    await runWithLogContext(
      { request_id: "context-request-1234" },
      async () => {
        await Promise.resolve();
        logger.warn("nested_fallback", { stage: "intent" });
      },
    );

    expect(JSON.parse(lines[0])).toMatchObject({
      request_id: "context-request-1234",
      event: "nested_fallback",
      stage: "intent",
    });
  });

  it("accepts only bounded request IDs and strips query data from paths", () => {
    expect(resolveRequestId("client-request-1234")).toBe("client-request-1234");
    expect(resolveRequestId("bad id with spaces")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(requestPath("/api/orders?access_token=secret&email=user@example.test"))
      .toBe("/api/orders");
  });

  it("keeps expected client errors useful and hides internal failures", () => {
    const forbidden = normalizeHttpError(
      Object.assign(new Error("当前账号没有权限"), {
        statusCode: 403,
        code: "FORBIDDEN",
      }),
    );
    const databaseError = normalizeHttpError(
      Object.assign(new Error("duplicate key value violates internal_constraint"), {
        statusCode: 400,
        expose: false,
      }),
    );
    const internal = normalizeHttpError(
      new Error("connection failed with sb_secret_private-value"),
    );

    expect(forbidden).toMatchObject({
      statusCode: 403,
      message: "当前账号没有权限",
      code: "FORBIDDEN",
    });
    expect(databaseError.message).toBe("请求无法处理，请检查后重试");
    expect(databaseError.message).not.toContain("internal_constraint");
    expect(internal).toMatchObject({
      statusCode: 500,
      message: "服务暂时不可用，请稍后重试",
    });
    expect(internal.message).not.toContain("sb_secret");
  });

  it("redacts secrets from structured error details", () => {
    const error = Object.assign(
      new Error("Authorization: Bearer private-token"),
      { statusCode: 503, code: "UPSTREAM_FAILED" },
    );
    const serialized = serializeError(error, { includeStack: true });

    expect(serialized.status_code).toBe(503);
    expect(serialized.code).toBe("UPSTREAM_FAILED");
    expect(serialized.message).toBe("Authorization: Bearer [REDACTED]");
    expect(serialized.stack).not.toContain("private-token");
  });

  it("returns a safe 400 error for malformed JSON bodies", async () => {
    const request = Readable.from([Buffer.from("{\"broken\":")]);

    await expect(readJsonBody(request)).rejects.toMatchObject({
      message: "请求内容不是有效的 JSON",
      statusCode: 400,
      code: "INVALID_JSON",
    });
  });

  it("propagates request IDs and emits privacy-safe HTTP logs", async () => {
    const port = await reserveAvailablePort();
    const records = [];
    const unstructuredLines = [];
    const streamBuffers = { stdout: "", stderr: "" };
    const child = spawn(process.execPath, ["server/index.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        API_PORT: String(port),
        DEMO_USER_ID: "00000000-0000-4000-8000-000000000001",
        DOUBAO_API_KEY: "",
        ENABLE_PRESENTATION_DEMO: "true",
        IMAGE_AI_PROVIDER: "doubao",
        NODE_ENV: "test",
        OPENAI_API_KEY: "",
        SKIP_LOCAL_ENV_FILE: "true",
        SUPABASE_SECRET_KEY: "test-only-server-secret",
        SUPABASE_URL: "http://127.0.0.1:9",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const collectRecords = (stream, chunk) => {
      streamBuffers[stream] += chunk;
      const lines = streamBuffers[stream].split(/\r?\n/);
      streamBuffers[stream] = lines.pop() || "";
      for (const line of lines.filter(Boolean)) {
        try {
          records.push(JSON.parse(line));
        } catch {
          unstructuredLines.push(line);
        }
      }
    };
    child.stdout.on("data", chunk => collectRecords("stdout", chunk));
    child.stderr.on("data", chunk => collectRecords("stderr", chunk));

    try {
      await waitUntil(
        () => records.some(record => record.event === "server_started"),
      );
      const apiBase = `http://127.0.0.1:${port}`;
      const healthTrace = "trace-health-2001";
      const healthResponse = await fetch(
        `${apiBase}/api/health?access_token=must-not-reach-logs`,
        { headers: { "X-Request-Id": healthTrace } },
      );
      const authTrace = "trace-auth-200002";
      const authResponse = await fetch(`${apiBase}/api/favorites`, {
        headers: { "X-Request-Id": authTrace },
      });
      const authPayload = await authResponse.json();
      const jsonTrace = "trace-json-200003";
      const malformedResponse = await fetch(`${apiBase}/api/favorites`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Request-Id": jsonTrace,
          "X-Zdy-Presentation-Demo": "1",
        },
        body: "{\"privatePrompt\":\"must-not-reach-logs\"",
      });
      const malformedPayload = await malformedResponse.json();

      await waitUntil(
        () => records.some(record => record.request_id === jsonTrace),
      );

      expect(healthResponse.status).toBe(200);
      expect(healthResponse.headers.get("x-request-id")).toBe(healthTrace);
      expect(authResponse.status).toBe(401);
      expect(authResponse.headers.get("x-request-id")).toBe(authTrace);
      expect(authPayload.requestId).toBe(authTrace);
      expect(malformedResponse.status).toBe(400);
      expect(malformedPayload).toMatchObject({
        code: "INVALID_JSON",
        requestId: jsonTrace,
      });

      const healthRecord = records.find(
        record => record.request_id === healthTrace,
      );
      const authRecord = records.find(
        record => record.request_id === authTrace,
      );
      const malformedRecord = records.find(
        record => record.request_id === jsonTrace,
      );
      expect(healthRecord).toMatchObject({
        event: "http_request_completed",
        level: "info",
        path: "/api/health",
        status_code: 200,
      });
      expect(authRecord).toMatchObject({
        event: "http_request_failed",
        level: "warn",
        path: "/api/favorites",
        status_code: 401,
      });
      expect(authRecord.error).not.toHaveProperty("stack");
      expect(malformedRecord).toMatchObject({
        event: "http_request_failed",
        level: "warn",
        status_code: 400,
      });
      expect(malformedRecord.error).not.toHaveProperty("stack");
      expect(JSON.stringify(records)).not.toContain("must-not-reach-logs");
      expect(JSON.stringify(records)).not.toContain("privatePrompt");
      expect(unstructuredLines).toEqual([]);
    } finally {
      if (child.exitCode === null) child.kill();
      await Promise.race([
        new Promise(resolve => child.once("exit", resolve)),
        new Promise(resolve => setTimeout(resolve, 2000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  }, 15000);
});
