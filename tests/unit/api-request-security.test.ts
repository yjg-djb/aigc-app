import type { IncomingMessage, ServerResponse } from "node:http";

import { describe, expect, it } from "vitest";

import {
  applyCorsPolicy,
  createRateLimiter,
  enforceRateLimit,
  isRateLimitExempt,
  enforceAddressRateLimit,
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

  const from = (address: string, authorization?: string, method = "GET") => ({ method, headers: authorization ? { authorization } : {}, socket: { remoteAddress: address } }) as unknown as IncomingMessage;
  const reply = () => ({ setHeader() {} }) as unknown as ServerResponse;

  it("ignores bearer claims without an explicitly verified identity", () => {
    const anonymous = createRateLimiter({ maxRequests: 1 });
    const forged = `Bearer e30.${Buffer.from(JSON.stringify({ sub: "victim" })).toString("base64url")}.signature`;
    enforceRateLimit(from("10.0.0.1", forged), reply(), anonymous, 0);
    expect(() => enforceRateLimit(from("10.0.0.1"), reply(), anonymous, 0)).toThrow("请求过于频繁");
  });

  it("separates verified accounts on a shared address and separates issuer/subject pairs unambiguously", () => {
    const anonymous = createRateLimiter({ maxRequests: 1 }), accounts = createRateLimiter({ maxRequests: 2, maxWriteRequests: 1 });
    const send = (issuer: string, subject: string, method = "GET") => enforceRateLimit(from("10.0.0.1", undefined, method), reply(), anonymous, 0,
      { identity: { issuer, subject }, limiter: accounts });
    send("issuer", "user-1"); send("issuer", "user-1");
    expect(() => send("issuer", "user-1")).toThrow("请求过于频繁");
    expect(() => send("issuer", "user-2")).not.toThrow();
    expect(() => send("other-issuer", "user-1")).not.toThrow();
    send("a:b", "c"); send("a:b", "c");
    expect(() => send("a", "b:c")).not.toThrow();
    send("issuer", "writer", "POST");
    expect(() => send("issuer", "writer", "POST")).toThrow("请求过于频繁");
  });

  it("bounds pre-authentication requests by address independently of account budgets", () => {
    const ceiling = createRateLimiter({ maxRequests: 2, maxWriteRequests: 1 });
    const send = () => enforceAddressRateLimit(from("10.0.0.1", undefined, "POST"), reply(), ceiling, 0);
    send(); send();
    expect(send).toThrow("请求过于频繁");
    expect(() => enforceAddressRateLimit(from("10.0.0.2"), reply(), ceiling, 0)).not.toThrow();
  });
});
