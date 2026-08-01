import { spawn } from "node:child_process";
import net from "node:net";
import { describe, expect, it } from "vitest";

import {
  applyCorsPolicy,
  createRateLimiter,
  isRateLimitExempt,
  requestClientAddress,
  resolveAllowedOrigins,
} from "../../server/request-security.mjs";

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
  throw new Error("Timed out waiting for the API security test process");
}

function collectStructuredOutput(child) {
  const records = [];
  const unstructuredLines = [];
  const buffers = { stdout: "", stderr: "" };
  const collect = (stream, chunk) => {
    buffers[stream] += chunk;
    const lines = buffers[stream].split(/\r?\n/);
    buffers[stream] = lines.pop() || "";
    for (const line of lines.filter(Boolean)) {
      try {
        records.push(JSON.parse(line));
      } catch {
        unstructuredLines.push(line);
      }
    }
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => collect("stdout", chunk));
  child.stderr.on("data", chunk => collect("stderr", chunk));
  return { records, unstructuredLines };
}

async function stopChild(child) {
  if (child.exitCode === null) child.kill();
  await Promise.race([
    new Promise(resolve => child.once("exit", resolve)),
    new Promise(resolve => setTimeout(resolve, 2000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

describe("request security", () => {
  it("requires explicit HTTPS origins in production", () => {
    expect(resolveAllowedOrigins("", "development")).toEqual([
      "http://localhost:5173",
      "http://127.0.0.1:5173",
    ]);
    expect(
      resolveAllowedOrigins(
        "https://app.example.test/, https://admin.example.test",
        "production",
      ),
    ).toEqual([
      "https://app.example.test",
      "https://admin.example.test",
    ]);

    for (const value of [
      "",
      "*",
      "http://localhost:5173",
      "https://app.example.test/path",
      "https://user:password@app.example.test",
    ]) {
      expect(() => resolveAllowedOrigins(value, "production")).toThrow();
    }
  });

  it("allows HTTP only for exact loopback origins in preview production", () => {
    expect(resolveAllowedOrigins(
      "http://127.0.0.1:8080, http://localhost:8080, http://[::1]:8080",
      "production",
      "preview",
    )).toEqual([
      "http://127.0.0.1:8080",
      "http://localhost:8080",
      "http://[::1]:8080",
    ]);

    for (const value of [
      "http://127.0.0.1:8080",
      "http://localhost:8080",
    ]) {
      expect(() => resolveAllowedOrigins(
        value,
        "production",
        "production",
      )).toThrow();
    }

    for (const value of [
      "http://192.168.1.20:8080",
      "http://10.0.0.20:8080",
      "http://localhost.example.test:8080",
      "http://app.example.test",
    ]) {
      expect(() => resolveAllowedOrigins(
        value,
        "production",
        "preview",
      )).toThrow();
    }
  });

  it("returns CORS headers only to exact allowed origins", () => {
    const headers = {};
    const response = {
      setHeader: (name, value) => {
        headers[name] = value;
      },
    };

    applyCorsPolicy(
      { headers: { origin: "https://app.example.test" } },
      response,
      ["https://app.example.test"],
    );
    expect(headers).toEqual({
      "Access-Control-Allow-Origin": "https://app.example.test",
      Vary: "Origin",
    });
    expect(() => applyCorsPolicy(
      { headers: { origin: "https://evil.example.test" } },
      response,
      ["https://app.example.test"],
    )).toThrowError("当前来源不允许访问该服务");
  });

  it("ignores forwarded addresses unless proxy hops are explicitly trusted", () => {
    const request = {
      headers: {
        "x-forwarded-for": "198.51.100.9, 10.0.0.2",
      },
      socket: { remoteAddress: "::ffff:10.0.0.3" },
    };

    expect(requestClientAddress(request, 0)).toBe("10.0.0.3");
    expect(requestClientAddress(request, 1)).toBe("10.0.0.2");
    expect(requestClientAddress(request, 2)).toBe("198.51.100.9");
    expect(requestClientAddress({
      headers: { "x-forwarded-for": "spoofed-value" },
      socket: { remoteAddress: "10.0.0.3" },
    }, 1)).toBe("10.0.0.3");
  });

  it("applies independent total and write limits with a bounded key store", () => {
    const limiter = createRateLimiter({
      windowMs: 1000,
      maxRequests: 3,
      maxWriteRequests: 1,
      maxKeys: 2,
    });

    expect(limiter.consume("client-a", "POST", 1000)).toMatchObject({
      allowed: true,
      limit: 1,
      remaining: 0,
    });
    expect(limiter.consume("client-a", "POST", 1100)).toMatchObject({
      allowed: false,
      limit: 1,
      remaining: 0,
    });
    expect(limiter.consume("client-a", "GET", 1200).allowed).toBe(true);
    expect(limiter.consume("client-a", "GET", 1300).allowed).toBe(false);
    expect(limiter.consume("client-a", "GET", 2100)).toMatchObject({
      allowed: true,
      remaining: 2,
    });

    limiter.consume("client-b", "GET", 2100);
    limiter.consume("client-c", "GET", 2100);
    expect(limiter.size()).toBeLessThanOrEqual(3);
  });

  it("exempts only preflight and deployment health probes", () => {
    expect(isRateLimitExempt({ method: "OPTIONS" }, "/api/orders")).toBe(true);
    expect(isRateLimitExempt({ method: "GET" }, "/api/health")).toBe(true);
    expect(isRateLimitExempt({ method: "GET" }, "/api/health/ready")).toBe(true);
    expect(isRateLimitExempt({ method: "GET" }, "/api/health/worker")).toBe(true);
    expect(isRateLimitExempt({ method: "GET" }, "/api/orders")).toBe(false);
  });

  it("enforces CORS and rate limits in a production API process", async () => {
    const port = await reserveAvailablePort();
    const child = spawn(process.execPath, ["server/index.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        API_PORT: String(port),
        API_RATE_LIMIT_MAX: "10",
        API_WRITE_RATE_LIMIT_MAX: "1",
        APP_ORIGIN: "https://app.example.test",
        DOUBAO_API_KEY: "",
        IMAGE_AI_PROVIDER: "doubao",
        NODE_ENV: "production",
        OPENAI_API_KEY: "",
        SKIP_LOCAL_ENV_FILE: "true",
        SUPABASE_SECRET_KEY: "test-only-server-secret",
        SUPABASE_URL: "http://127.0.0.1:9",
        TRUST_PROXY_HOPS: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = collectStructuredOutput(child);

    try {
      await waitUntil(
        () => output.records.some(record => record.event === "server_started"),
      );
      const apiBase = `http://127.0.0.1:${port}`;
      const allowedResponse = await fetch(`${apiBase}/api/health`, {
        headers: { Origin: "https://app.example.test" },
      });
      const readinessResponse = await fetch(`${apiBase}/api/health/ready`, {
        headers: { Origin: "https://app.example.test" },
      });
      const deniedResponse = await fetch(`${apiBase}/api/health`, {
        headers: { Origin: "https://evil.example.test" },
      });
      const deniedPayload = await deniedResponse.json();
      const firstWrite = await fetch(`${apiBase}/api/not-found`, {
        method: "POST",
      });
      const secondWrite = await fetch(`${apiBase}/api/not-found`, {
        method: "POST",
      });
      const limitedPayload = await secondWrite.json();

      expect(allowedResponse.status).toBe(200);
      expect(allowedResponse.headers.get("access-control-allow-origin"))
        .toBe("https://app.example.test");
      expect(readinessResponse.status).toBe(200);
      await expect(readinessResponse.json()).resolves.toMatchObject({
        ok: true,
        status: "ready",
        inFlightRequests: 0,
      });
      expect(deniedResponse.status).toBe(403);
      expect(deniedResponse.headers.get("access-control-allow-origin"))
        .toBeNull();
      expect(deniedPayload.code).toBe("CORS_ORIGIN_DENIED");
      expect(firstWrite.status).toBe(404);
      expect(firstWrite.headers.get("x-ratelimit-limit")).toBe("1");
      expect(firstWrite.headers.get("x-ratelimit-remaining")).toBe("0");
      expect(secondWrite.status).toBe(429);
      expect(secondWrite.headers.get("retry-after")).toBeTruthy();
      expect(limitedPayload).toMatchObject({
        code: "RATE_LIMITED",
        retryable: true,
      });
      await waitUntil(
        () => output.records.some(
          record => record.status_code === 429,
        ),
      );
      const limitedRecord = output.records.find(
        record => record.status_code === 429,
      );
      expect(limitedRecord).toMatchObject({
        event: "http_request_failed",
        level: "warn",
      });
      expect(limitedRecord.error).not.toHaveProperty("stack");
      expect(output.unstructuredLines).toEqual([]);
    } finally {
      await stopChild(child);
    }
  }, 15000);

  it("refuses to start production with an insecure origin", async () => {
    const port = await reserveAvailablePort();
    const child = spawn(process.execPath, ["server/index.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        APP_ENV: "production",
        API_PORT: String(port),
        APP_ORIGIN: "http://localhost:5173",
        NODE_ENV: "production",
        SKIP_LOCAL_ENV_FILE: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = collectStructuredOutput(child);

    await waitUntil(() => child.exitCode !== null);

    expect(child.exitCode).toBe(1);
    expect(output.records).toContainEqual(expect.objectContaining({
      event: "startup_configuration_invalid",
      level: "error",
      setting: "APP_ORIGIN",
    }));
    expect(output.records.some(record => record.event === "server_started"))
      .toBe(false);
    expect(output.unstructuredLines).toEqual([]);
  }, 10000);

  it("starts preview production with an exact loopback HTTP origin", async () => {
    const port = await reserveAvailablePort();
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ["server/index.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        APP_ENV: "preview",
        APP_ORIGIN: origin,
        API_PORT: String(port),
        DOUBAO_API_KEY: "",
        IMAGE_AI_PROVIDER: "doubao",
        NODE_ENV: "production",
        OPENAI_API_KEY: "",
        SKIP_LOCAL_ENV_FILE: "true",
        SUPABASE_SECRET_KEY: "test-only-server-secret",
        SUPABASE_URL: "http://127.0.0.1:9",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = collectStructuredOutput(child);

    try {
      await waitUntil(
        () => output.records.some(record => record.event === "server_started"),
      );
      const response = await fetch(`${origin}/api/health`, {
        headers: { Origin: origin },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe(origin);
      expect(output.unstructuredLines).toEqual([]);
    } finally {
      await stopChild(child);
    }
  }, 15000);
});
