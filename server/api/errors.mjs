const STATUS_CODES = new Map([
  [400, "BAD_REQUEST"],
  [401, "UNAUTHORIZED"],
  [403, "FORBIDDEN"],
  [404, "NOT_FOUND"],
  [405, "METHOD_NOT_ALLOWED"],
  [409, "CONFLICT"],
  [413, "PAYLOAD_TOO_LARGE"],
  [422, "UNPROCESSABLE_ENTITY"],
  [429, "RATE_LIMITED"],
]);

export class ApiError extends Error {
  constructor(message, { code = "BAD_REQUEST", details, retryable = false, statusCode = 400 } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.details = details;
    this.retryable = retryable;
    this.statusCode = statusCode;
  }
}

export function errorCodeForStatus(status) {
  return STATUS_CODES.get(status) ?? (status >= 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED");
}

export function normalizeErrorPayload(status, payload, traceId) {
  const source = payload && typeof payload === "object" ? payload : {};
  // Database diagnostics stay in the server log. The client can report the request ID.
  if (status >= 500 && (source.code === "42501" || /permission denied for (?:table|schema|relation|sequence|function) /i.test(String(source.message ?? "")))) {
    return {code: "INTERNAL_ERROR", message: "服务暂时无法读取数据，请稍后重试。", traceId, retryable: true};
  }
  const message = typeof source.message === "string" && source.message.trim()
    ? source.message
    : status >= 500 ? "服务处理失败" : "请求失败";
  const normalized = {
    code: typeof source.code === "string" && source.code.trim() ? source.code : errorCodeForStatus(status),
    message,
    traceId,
    retryable: typeof source.retryable === "boolean" ? source.retryable : status === 408 || status === 425 || status === 429 || status >= 500,
  };
  if (source.details !== undefined) normalized.details = source.details;
  return normalized;
}

export function normalizeThrownError(error, traceId) {
  const syntaxError = error instanceof SyntaxError;
  const status = syntaxError ? 400 : Number(error?.statusCode) || 500;
  return {
    status,
    payload: normalizeErrorPayload(status, {
      code: error?.code,
      message: syntaxError ? "请求 JSON 格式不正确" : error?.message,
      retryable: error?.retryable,
      details: error?.details,
    }, traceId),
  };
}
