import { isMobileApiError } from "../network/apiError.ts";

export type MobileAccountMutationRetryPolicy = "same-key" | "new-key" | "sign-in" | "none";

export type MobileAccountMutationFailure = {
  readonly kind: "authentication-required" | "offline" | "conflict" | "error";
  readonly code: string;
  readonly message: string;
  readonly retryPolicy: MobileAccountMutationRetryPolicy;
  readonly traceId: string | null;
};

const VERSION_CONFLICT_CODES = new Set([
  "ACCOUNT_PROFILE_VERSION_CONFLICT",
  "ACCOUNT_PREFERENCES_VERSION_CONFLICT",
]);

export function classifyMobileAccountMutationFailure(error: unknown): MobileAccountMutationFailure {
  if (isMobileApiError(error)) {
    if (error.kind === "authentication" || error.status === 401) {
      return {
        kind: "authentication-required",
        code: error.code,
        message: error.message,
        retryPolicy: "sign-in",
        traceId: error.traceId,
      };
    }
    if (error.kind === "network" || error.kind === "timeout") {
      return {
        kind: "offline",
        code: error.code,
        message: error.message,
        retryPolicy: "same-key",
        traceId: error.traceId,
      };
    }
    if (error.status === 409 || VERSION_CONFLICT_CODES.has(error.code)) {
      return {
        kind: "conflict",
        code: error.code,
        message: error.message,
        retryPolicy: "new-key",
        traceId: error.traceId,
      };
    }
    const ambiguous = error.kind === "protocol" || error.retryable;
    return {
      kind: "error",
      code: error.code,
      message: error.message,
      retryPolicy: ambiguous ? "same-key" : "none",
      traceId: error.traceId,
    };
  }
  return {
    kind: "error",
    code: "ACCOUNT_MUTATION_FAILED",
    message: "账号写入失败，当前状态尚未确认。",
    retryPolicy: "same-key",
    traceId: null,
  };
}
