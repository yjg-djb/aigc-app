export type MobileApiErrorKind =
  | "configuration"
  | "authentication"
  | "timeout"
  | "cancelled"
  | "network"
  | "protocol"
  | "server";

export type MobileApiErrorOptions = {
  readonly kind: MobileApiErrorKind;
  readonly code: string;
  readonly message: string;
  readonly status?: number | null;
  readonly traceId?: string | null;
  readonly requestId?: string | null;
  readonly retryable?: boolean;
  readonly details?: unknown;
  readonly cause?: unknown;
};

export class MobileApiError extends Error {
  readonly kind: MobileApiErrorKind;
  readonly code: string;
  readonly status: number | null;
  readonly traceId: string | null;
  readonly requestId?: string | null;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(options: MobileApiErrorOptions) {
    super(options.message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MobileApiError";
    this.kind = options.kind;
    this.code = options.code;
    this.status = options.status ?? null;
    this.traceId = options.traceId ?? null;
    this.requestId = options.requestId;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export function isMobileApiError(error: unknown): error is MobileApiError {
  return error instanceof MobileApiError;
}
