import { isMobileApiError } from "../network/apiError.ts";
import { isMobileApiSessionRecoveryError } from "./sessionContract.ts";

export type MobileAccountReadFailureStatus = "authentication-required" | "offline" | "error";

export type MobileAccountReadState =
  | { readonly status: "loading" }
  | { readonly status: "ready" }
  | {
      readonly status: MobileAccountReadFailureStatus;
      readonly code: string;
      readonly message: string;
      readonly retryable: boolean;
      readonly traceId: string | null;
    };

export const mobileAccountReadLoading: MobileAccountReadState = { status: "loading" };
export const mobileAccountReadReady: MobileAccountReadState = { status: "ready" };

export function mobileAccountAuthenticationRequired(
  message = "请先完成安全登录，再读取真实账号资料。",
): MobileAccountReadState {
  return {
    status: "authentication-required",
    code: "AUTHENTICATION_REQUIRED",
    message,
    retryable: false,
    traceId: null,
  };
}

export function classifyMobileAccountReadFailure(
  error: unknown,
  fallbackMessage = "账号读取失败，请稍后重新检查。",
): MobileAccountReadState {
  if (isMobileApiSessionRecoveryError(error)) {
    if (error.sessionInvalidated || error.kind === "authentication") {
      return {
        status: "authentication-required",
        code: error.code,
        message: error.message,
        retryable: false,
        traceId: null,
      };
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
      return {
        status: "authentication-required",
        code: error.code,
        message: error.message,
        retryable: false,
        traceId: error.traceId,
      };
    }
    if (error.kind === "network" || error.kind === "timeout") {
      return {
        status: "offline",
        code: error.code,
        message: error.message,
        retryable: true,
        traceId: error.traceId,
      };
    }
    return {
      status: "error",
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      traceId: error.traceId,
    };
  }

  return {
    status: "error",
    code: "ACCOUNT_READ_FAILED",
    message: fallbackMessage,
    retryable: true,
    traceId: null,
  };
}
