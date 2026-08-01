import { describe, expect, it } from "vitest";

import {
  createJsonLogger,
  redactLogData,
  requestPath,
  resolveRequestId,
  runWithLogContext,
} from "../../server/api/observability.ts";

describe("TypeScript API observability", () => {
  it("redacts credentials and private design input", () => {
    const value = redactLogData({
      authorization: "Bearer private-token",
      apiKey: "secret-key",
      prompt: "private design",
      safe: "catalog_sync",
      url: "https://example.test?access_token=secret-value&state=ok",
    });
    expect(value).toEqual({
      authorization: "[REDACTED]",
      apiKey: "[REDACTED]",
      prompt: "[REDACTED]",
      safe: "catalog_sync",
      url: "https://example.test?access_token=[REDACTED]&state=ok",
    });
  });

  it("keeps query secrets out of paths and propagates async request context", async () => {
    const lines: string[] = [];
    const sink = {
      info: (line: string) => lines.push(line),
      warn: (line: string) => lines.push(line),
      error: (line: string) => lines.push(line),
    };
    const logger = createJsonLogger("test", sink, () => new Date("2026-08-02T00:00:00.000Z"));
    expect(requestPath("/api/orders?access_token=secret")).toBe("/api/orders");
    expect(resolveRequestId("valid-request-1234")).toBe("valid-request-1234");
    await runWithLogContext({ requestId:"valid-request-1234" }, async () => {
      await Promise.resolve();
      logger.info("nested", { password:"hidden" });
    });
    expect(JSON.parse(lines[0]!)).toMatchObject({
      requestId: "valid-request-1234",
      password: "[REDACTED]",
      event: "nested",
    });
  });
});
