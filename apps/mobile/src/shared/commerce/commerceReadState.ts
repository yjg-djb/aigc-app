import { isMobileApiError } from "../../platform/network/apiError.ts";
import { isMobileApiSessionRecoveryError } from "../../platform/auth/sessionContract.ts";

type CommerceReadFailureStatus = "authentication-required" | "offline" | "error";

type CommerceReadFailureDetails = {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly traceId: string | null;
};

export type CommerceReadFailure = {
  [Status in CommerceReadFailureStatus]: CommerceReadFailureDetails & { readonly status: Status };
}[CommerceReadFailureStatus];

export type CommerceReadState<T> =
  | { readonly status: "loading" }
  | { readonly status: "content"; readonly data: T }
  | { readonly status: "empty" }
  | CommerceReadFailure;

export function commerceAuthenticationRequired(message = "请先验证真实账号，再读取交易数据。"): CommerceReadFailure {
  return {
    status: "authentication-required",
    code: "AUTHENTICATION_REQUIRED",
    message,
    retryable: false,
    traceId: null,
  };
}

export function classifyCommerceReadFailure(error: unknown): CommerceReadFailure {
  if (isMobileApiSessionRecoveryError(error)) {
    if (error.sessionInvalidated || error.kind === "authentication") {
      return commerceAuthenticationRequired(error.message);
    }
    return {
      status: error.kind === "network" ? "offline" : "error",
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      traceId: null,
    };
  }
  if (isMobileApiError(error)) {
    if (error.kind === "authentication" || error.status === 401) {
      return { ...commerceAuthenticationRequired(error.message), code: error.code, traceId: error.traceId };
    }
    return {
      status: error.kind === "network" || error.kind === "timeout" ? "offline" : "error",
      code: error.code,
      message: error.message,
      retryable: error.retryable || error.kind === "network" || error.kind === "timeout",
      traceId: error.traceId,
    };
  }
  return {
    status: "error",
    code: "COMMERCE_READ_FAILED",
    message: "交易数据读取失败，请稍后重试。",
    retryable: true,
    traceId: null,
  };
}
