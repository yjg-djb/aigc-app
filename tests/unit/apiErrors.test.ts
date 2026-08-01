import { describe, expect, it } from "vitest";

import {
  ApiRequestError,
  classifyApiError,
  describeApiError,
  formatApiErrorMessage,
  isApiMutationOutcomeUncertain,
  recoveryActionForApiError,
} from "../../src/app/services/api/errors";

describe("unified API error model", () => {
  it("classifies authentication, permission, conflict and rate-limit responses", () => {
    expect(classifyApiError(401)).toBe("authentication");
    expect(classifyApiError(403)).toBe("permission");
    expect(classifyApiError(409)).toBe("conflict");
    expect(classifyApiError(429)).toBe("rate_limit");
  });

  it("distinguishes a transient session refresh failure from a terminal 401", () => {
    const transient = new ApiRequestError(
      "登录状态暂时无法校验",
      0,
      { code: "SESSION_REFRESH_FAILED", retryable: true },
    );
    const terminal = new ApiRequestError("请重新登录", 401, {
      code: "AUTH_REQUIRED",
    });

    expect(transient).toMatchObject({
      kind: "session",
      recoveryAction: "retry",
    });
    expect(terminal).toMatchObject({
      kind: "authentication",
      recoveryAction: "sign_in",
    });
  });

  it("maps recoveries without allowing unsafe automatic conflict retries", () => {
    expect(recoveryActionForApiError("conflict", true)).toBe("refresh");
    expect(recoveryActionForApiError("rate_limit", true)).toBe("wait");
    expect(recoveryActionForApiError("network", true)).toBe("retry");
    expect(recoveryActionForApiError("timeout", true)).toBe("retry");
    expect(recoveryActionForApiError("service", false)).toBe("none");
  });

  it("preserves safe API metadata for UI and diagnostics", () => {
    const descriptor = describeApiError(
      new ApiRequestError("请求过于频繁", 429, {
        code: "RATE_LIMITED",
        retryable: true,
        retryAfterSeconds: 12,
        requestId: "request-12345678",
      }),
      "操作失败",
    );

    expect(descriptor).toEqual({
      kind: "rate_limit",
      message: "请求过于频繁",
      retryable: true,
      recoveryAction: "wait",
      statusCode: 429,
      code: "RATE_LIMITED",
      retryAfterSeconds: 12,
      requestId: "request-12345678",
    });
  });

  it("does not expose an unknown internal exception to the user", () => {
    expect(describeApiError(new Error("database password leaked"), "操作失败"))
      .toEqual({
        kind: "unknown",
        message: "操作失败",
        retryable: false,
        recoveryAction: "none",
      });
  });

  it("adds a concrete wait time to rate-limit feedback", () => {
    const descriptor = describeApiError(
      new ApiRequestError("操作过于频繁", 429, {
        retryable: true,
        retryAfterSeconds: 8,
      }),
      "操作失败",
    );

    expect(formatApiErrorMessage(descriptor))
      .toBe("操作过于频繁（请在 8 秒后重试）");
  });

  it("marks only mutation outcomes that require server reconciliation as uncertain", () => {
    const network = describeApiError(new ApiRequestError(
      "网络中断",
      0,
      { code: "NETWORK_ERROR", retryable: true },
    ), "操作失败");
    const conflict = describeApiError(new ApiRequestError(
      "状态已变化",
      409,
    ), "操作失败");
    const timeout = describeApiError(new ApiRequestError(
      "请求等待时间过长",
      0,
      { code:"REQUEST_TIMEOUT", retryable:true },
    ), "操作失败");
    const rateLimit = describeApiError(new ApiRequestError(
      "请求过于频繁",
      429,
      { retryable: true },
    ), "操作失败");

    expect(isApiMutationOutcomeUncertain(network)).toBe(true);
    expect(timeout).toMatchObject({
      kind:"timeout",
      recoveryAction:"retry",
    });
    expect(isApiMutationOutcomeUncertain(timeout)).toBe(true);
    expect(isApiMutationOutcomeUncertain(conflict)).toBe(true);
    expect(isApiMutationOutcomeUncertain(rateLimit)).toBe(false);
  });
});
