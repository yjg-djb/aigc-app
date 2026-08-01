export type ApiErrorKind =
  | "network"
  | "timeout"
  | "session"
  | "authentication"
  | "permission"
  | "validation"
  | "not_found"
  | "conflict"
  | "rate_limit"
  | "service"
  | "unknown";

export type ApiRecoveryAction =
  | "retry"
  | "sign_in"
  | "request_access"
  | "correct_input"
  | "refresh"
  | "wait"
  | "none";

type ApiRequestErrorOptions = {
  generationId?: string;
  retryable?: boolean;
  code?: string;
  retryAfterSeconds?: number;
  requestId?: string;
};

export type ApiErrorDescriptor = {
  kind: ApiErrorKind;
  message: string;
  retryable: boolean;
  recoveryAction: ApiRecoveryAction;
  statusCode?: number;
  code?: string;
  retryAfterSeconds?: number;
  requestId?: string;
};

export function classifyApiError(statusCode: number, code?: string): ApiErrorKind {
  if (code === "SESSION_REFRESH_FAILED") return "session";
  if (code === "REQUEST_TIMEOUT") return "timeout";
  if (statusCode === 0 || code === "NETWORK_ERROR") return "network";
  if (statusCode === 401) return "authentication";
  if (statusCode === 403) return "permission";
  if (statusCode === 404) return "not_found";
  if (statusCode === 409) return "conflict";
  if (statusCode === 429) return "rate_limit";
  if (statusCode === 400 || statusCode === 413 || statusCode === 422) {
    return "validation";
  }
  if (statusCode >= 500) return "service";
  return "unknown";
}

export function recoveryActionForApiError(
  kind: ApiErrorKind,
  retryable: boolean,
): ApiRecoveryAction {
  if (kind === "authentication") return "sign_in";
  if (kind === "permission") return "request_access";
  if (kind === "validation") return "correct_input";
  if (kind === "not_found" || kind === "conflict") return "refresh";
  if (kind === "rate_limit") return "wait";
  if (
    (kind === "network" || kind === "timeout" || kind === "session" || kind === "service")
    && retryable
  ) {
    return "retry";
  }
  return "none";
}

export class ApiRequestError extends Error {
  statusCode: number;
  generationId?: string;
  retryable: boolean;
  code?: string;
  retryAfterSeconds?: number;
  requestId?: string;
  kind: ApiErrorKind;
  recoveryAction: ApiRecoveryAction;

  constructor(
    message: string,
    statusCode: number,
    options?: ApiRequestErrorOptions,
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.statusCode = statusCode;
    this.generationId = options?.generationId;
    this.retryable = Boolean(options?.retryable);
    this.code = options?.code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.requestId = options?.requestId;
    this.kind = classifyApiError(statusCode, options?.code);
    this.recoveryAction = recoveryActionForApiError(this.kind, this.retryable);
  }
}

export function describeApiError(
  error: unknown,
  fallbackMessage: string,
): ApiErrorDescriptor {
  if (error instanceof ApiRequestError) {
    return {
      kind: error.kind,
      message: error.message || fallbackMessage,
      retryable: error.retryable,
      recoveryAction: error.recoveryAction,
      statusCode: error.statusCode,
      code: error.code,
      retryAfterSeconds: error.retryAfterSeconds,
      requestId: error.requestId,
    };
  }

  return {
    kind: "unknown",
    message: fallbackMessage,
    retryable: false,
    recoveryAction: "none",
  };
}

export function formatApiErrorMessage(descriptor: ApiErrorDescriptor): string {
  if (
    descriptor.recoveryAction === "wait"
    && descriptor.retryAfterSeconds
    && descriptor.retryAfterSeconds > 0
  ) {
    return `${descriptor.message}（请在 ${descriptor.retryAfterSeconds} 秒后重试）`;
  }
  return descriptor.message;
}

export function isApiMutationOutcomeUncertain(
  descriptor: ApiErrorDescriptor,
): boolean {
  return descriptor.kind === "network"
    || descriptor.kind === "timeout"
    || descriptor.kind === "session"
    || descriptor.kind === "service"
    || descriptor.recoveryAction === "refresh";
}
