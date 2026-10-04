export interface ApiErrorOptions {
  readonly code?: string;
  readonly details?: unknown;
  readonly retryable?: boolean;
  readonly statusCode?: number;
}
export class ApiError extends Error {
  constructor(message: string, options?: ApiErrorOptions);
  code: string;
  details: unknown;
  retryable: boolean;
  statusCode: number;
}
export interface NormalizedErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly traceId: string;
  readonly retryable: boolean;
  readonly details?: unknown;
}
export function errorCodeForStatus(status: number): "BAD_REQUEST" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "METHOD_NOT_ALLOWED" | "CONFLICT" | "PAYLOAD_TOO_LARGE" | "UNPROCESSABLE_ENTITY" | "RATE_LIMITED" | "INTERNAL_ERROR" | "REQUEST_FAILED";
export function normalizeErrorPayload(status: number, payload: unknown, traceId: string): NormalizedErrorPayload;
export function normalizeThrownError(error: unknown, traceId: string): { readonly status: number; readonly payload: NormalizedErrorPayload };
