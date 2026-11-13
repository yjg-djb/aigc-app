import type { IncomingMessage, ServerResponse } from "node:http";

import { describe, expect, it } from "vitest";

import {
  applyCorsPolicy,
  createRateLimiter,
  enforceRateLimit,
  isRateLimitExempt,
  rateLimitSubject,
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

  // 2026-11-13 (review F-005): several testers behind one Wi-Fi shared one address bucket and locked each other out.
  const bearer = (subject: unknown) => `Bearer ${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ sub: subject })).toString("base64url")}.signature`;
  const from = (address: string, authorization?: string, method = "GET") => ({ method, headers: authorization ? { authorization } : {}, socket: { remoteAddress: address } }) as unknown as IncomingMessage;
  const reply = () => ({ setHeader() {} }) as unknown as ServerResponse;
  const limiters = () => ({ anonymous: createRateLimiter({ maxRequests: 2, maxWriteRequests: 1 }),
    byAccount: { account: createRateLimiter({ maxRequests: 3, maxWriteRequests: 1 }), ceiling: createRateLimiter({ maxRequests: 6 }) } });

  it("reads the claimed account only from a well-formed bearer subject", () => {
    expect(rateLimitSubject(from("10.0.0.1", bearer("user-1")))).toBe("account:user-1");
    for (const header of [undefined, "Basic abc", "Bearer not-a-token", bearer(""), bearer(42), bearer("a b"), bearer("x".repeat(129)), `Bearer a.${Buffer.from("[1]").toString("base64url")}.c`])
      expect(rateLimitSubject(from("10.0.0.1", header))).toBeNull();
  });

  it("limits each signed-in account separately on a shared address", () => {
    const { anonymous, byAccount } = limiters(), send = (subject: string, method = "GET") => enforceRateLimit(from("10.0.0.1", bearer(subject), method), reply(), anonymous, 0, byAccount);
    for (let i = 0; i < 3; i++) send("user-1");
    expect(() => send("user-1")).toThrow("请求过于频繁");                 // user-1 used its own allowance...
    expect(() => send("user-2")).not.toThrow();                            // ...user-2 on the same Wi-Fi is unaffected.
    send("user-2", "POST"); expect(() => send("user-2", "POST")).toThrow("请求过于频繁");  // Writes stay limited per account.
  });

  it("keeps the address limit for requests without an account and a ceiling across accounts", () => {
    const { anonymous, byAccount } = limiters();
    const guest = () => enforceRateLimit(from("10.0.0.2"), reply(), anonymous, 0, byAccount);
    guest(); guest(); expect(() => guest()).toThrow("请求过于频繁");
    // Inventing a new subject per request cannot exceed what one address may send in total.
    const forged = (index: number) => enforceRateLimit(from("10.0.0.3", bearer(`forged-${index}`)), reply(), anonymous, 0, byAccount);
    for (let i = 0; i < 6; i++) forged(i);
    expect(() => forged(6)).toThrow("请求过于频繁");
    // Without account limiters the previous address-only behaviour is unchanged.
    const legacy = createRateLimiter({ maxRequests: 1 }), plain = () => enforceRateLimit(from("10.0.0.4", bearer("user-9")), reply(), legacy, 0);
    plain(); expect(() => plain()).toThrow("请求过于频繁");
  });
});
