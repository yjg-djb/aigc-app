import type { IncomingMessage, ServerResponse } from "node:http";

import { describe, expect, it } from "vitest";

import {
  applyCorsPolicy,
  createRateLimiter,
  isRateLimitExempt,
  requestClientAddress,
  resolveAllowedOrigins,
} from "../../server/api/request-security.ts";

describe("TypeScript API request security", () => {
  it("normalizes explicit origins and rejects unsafe production configuration", () => {
    expect(resolveAllowedOrigins(undefined, "development")).toEqual([
      "http://localhost:5173",
      "http://127.0.0.1:5173",
    ]);
    expect(resolveAllowedOrigins(
      "https://app.example.test/, https://admin.example.test",
      "production",
    )).toEqual(["https://app.example.test", "https://admin.example.test"]);
    expect(() => resolveAllowedOrigins("*", "production")).toThrow("不能使用通配符");
    expect(() => resolveAllowedOrigins("http://app.example.test", "production"))
      .toThrow("必须使用 HTTPS");
    expect(() => resolveAllowedOrigins("http://127.0.0.1:5173", "production", "production"))
      .toThrow("必须使用 HTTPS");
    expect(resolveAllowedOrigins("http://127.0.0.1:5173", "production", "preview"))
      .toEqual(["http://127.0.0.1:5173"]);
  });

  it("returns CORS headers only for exact allowed origins", () => {
    const headers = new Map<string, string | number | readonly string[]>();
    const response = {
      setHeader(name: string, value: string | number | readonly string[]) { headers.set(name, value); },
    } as unknown as ServerResponse;
    applyCorsPolicy(
      { headers:{ origin:"https://app.example.test" } } as IncomingMessage,
      response,
      ["https://app.example.test"],
    );
    expect(headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.test");
    expect(() => applyCorsPolicy(
      { headers:{ origin:"https://evil.example.test" } } as IncomingMessage,
      response,
      ["https://app.example.test"],
    )).toThrow("当前来源不允许访问该服务");
  });

  it("trusts forwarded addresses only when proxy hops are configured", () => {
    const request = {
      headers: { "x-forwarded-for":"198.51.100.9, 10.0.0.2" },
      socket: { remoteAddress:"::ffff:10.0.0.3" },
    } as unknown as IncomingMessage;
    expect(requestClientAddress(request, 0)).toBe("10.0.0.3");
    expect(requestClientAddress(request, 1)).toBe("10.0.0.2");
    expect(requestClientAddress(request, 2)).toBe("198.51.100.9");
  });

  it("separates total and write limits and exempts only probes/preflight", () => {
    const limiter = createRateLimiter({ windowMs:1_000,maxRequests:3,maxWriteRequests:1,maxKeys:2 });
    expect(limiter.consume("client-a", "POST", 1_000).allowed).toBe(true);
    expect(limiter.consume("client-a", "POST", 1_100).allowed).toBe(false);
    expect(limiter.consume("client-a", "GET", 1_200).allowed).toBe(true);
    expect(limiter.consume("client-a", "GET", 1_300).allowed).toBe(false);
    expect(isRateLimitExempt("OPTIONS", "/api/orders")).toBe(true);
    expect(isRateLimitExempt("GET", "/api/health/ready")).toBe(true);
    expect(isRateLimitExempt("GET", "/api/orders")).toBe(false);
  });
});
