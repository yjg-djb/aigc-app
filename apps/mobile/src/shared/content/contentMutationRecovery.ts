import { isMobileApiSessionRecoveryError } from "../../platform/auth/sessionContract.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";

export type ContentAuthorityRefreshFailure = {
  readonly status: "authentication-required" | "offline" | "error";
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly traceId: string | null;
};

export type ContentAuthorityRefreshResult<T> =
  | { readonly status: "success"; readonly authority: T }
  | { readonly status: "failure"; readonly failure: ContentAuthorityRefreshFailure };

export function classifyContentAuthorityRefreshFailure(error: unknown): ContentAuthorityRefreshFailure {
  if (isMobileApiSessionRecoveryError(error)) {
    if (error.sessionInvalidated || error.kind === "authentication") {
      return { status: "authentication-required", code: error.code, message: error.message, retryable: false, traceId: null };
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
      return { status: "authentication-required", code: error.code, message: error.message, retryable: false, traceId: error.traceId };
    }
    const offline = error.kind === "network" || error.kind === "timeout";
    return {
      status: offline ? "offline" : "error",
      code: error.code,
      message: error.message,
      retryable: offline || error.retryable,
      traceId: error.traceId,
    };
  }
  return {
    status: "error",
    code: "CONTENT_AUTHORITY_READ_FAILED",
    message: "作品权威状态读取失败，请稍后重试。",
    retryable: true,
    traceId: null,
  };
}

export async function refreshContentMutationAuthority<T>(readAuthority: () => Promise<T>): Promise<ContentAuthorityRefreshResult<T>> {
  try {
    return { status: "success", authority: await readAuthority() };
  } catch (error) {
    return { status: "failure", failure: classifyContentAuthorityRefreshFailure(error) };
  }
}
