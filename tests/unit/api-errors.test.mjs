import { describe, expect, it } from "vitest";
import { normalizeErrorPayload, normalizeThrownError } from "../../server/api/errors.mjs";

describe("API error model", () => {
  it("normalizes explicit client errors without changing their status meaning", () => {
    expect(normalizeErrorPayload(409, { message:"状态冲突" }, "trace-12345678")).toEqual({
      code: "CONFLICT",
      message: "状态冲突",
      retryable: false,
      traceId: "trace-12345678",
    });
  });

  it("marks server failures retryable and rejects malformed JSON as a client error", () => {
    expect(normalizeThrownError(new Error("provider unavailable"), "trace-server")).toEqual({
      status: 500,
      payload: {
        code: "INTERNAL_ERROR",
        message: "provider unavailable",
        retryable: true,
        traceId: "trace-server",
      },
    });
    expect(normalizeThrownError(new SyntaxError("bad json"), "trace-json").status).toBe(400);
  });
});
