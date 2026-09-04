import { isMobileApiError } from "../../platform/network/apiError.ts";

export type CommerceMutationRetryPolicy = "same-key" | "refresh" | "sign-in" | "none";

export type CommerceMutationFailure = {
  readonly kind: "authentication-required" | "offline" | "conflict" | "error";
  readonly code: string;
  readonly message: string;
  readonly retryPolicy: CommerceMutationRetryPolicy;
  readonly traceId: string | null;
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Readonly<Record<string, unknown>>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

export function commerceMutationFingerprint(value: unknown): string {
  return JSON.stringify(canonical(value));
}

export function classifyCommerceMutationFailure(error: unknown): CommerceMutationFailure {
  if (isMobileApiError(error)) {
    if (error.kind === "authentication" || error.status === 401) {
      return { kind: "authentication-required", code: error.code, message: error.message, retryPolicy: "sign-in", traceId: error.traceId };
    }
    if (error.kind === "network" || error.kind === "timeout") {
      return { kind: "offline", code: error.code, message: error.message, retryPolicy: "same-key", traceId: error.traceId };
    }
    if (error.code === "COMMERCE_AUTHORITY_MISMATCH") {
      return { kind: "conflict", code: error.code, message: error.message, retryPolicy: "refresh", traceId: error.traceId };
    }
    if (error.status === 409) {
      return { kind: "conflict", code: error.code, message: error.message, retryPolicy: "refresh", traceId: error.traceId };
    }
    const ambiguous = error.kind === "protocol" || error.retryable;
    return { kind: "error", code: error.code, message: error.message, retryPolicy: ambiguous ? "same-key" : "none", traceId: error.traceId };
  }
  return {
    kind: "error",
    code: "COMMERCE_MUTATION_FAILED",
    message: "交易写入结果尚未确认，请使用同一请求重试。",
    retryPolicy: "same-key",
    traceId: null,
  };
}
