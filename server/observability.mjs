import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const REDACTED = "[REDACTED]";
const MAX_LOG_STRING_LENGTH = 2000;
const MAX_LOG_ARRAY_LENGTH = 20;
const MAX_LOG_OBJECT_KEYS = 50;
const MAX_LOG_DEPTH = 5;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/;
const SAFE_ERROR_CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;
const CREDENTIAL_KEY_PATTERN = /(?:authorization|cookie|password|passwd|passcode|token|secret|service[_-]?role|api[_-]?key)/i;
const logContextStorage = new AsyncLocalStorage();

function isSensitiveKey(key) {
  const normalized = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
  return CREDENTIAL_KEY_PATTERN.test(normalized)
    || /(?:^|_)(?:prompt|input|image|image_url|base64|body|payload)$/.test(
      normalized,
    );
}

function sanitizeText(value) {
  let result = String(value)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, `Bearer ${REDACTED}`)
    .replace(/\bsb_secret_[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\b(?:sk|rk)-[A-Za-z0-9_-]{12,}\b/g, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, REDACTED)
    .replace(
      /(data:image\/[A-Za-z0-9.+-]+;base64,)[A-Za-z0-9+/=\s]+/gi,
      `$1${REDACTED}`,
    )
    .replace(
      /([?&](?:access_token|refresh_token|token|api_key|apikey|key|secret|password)=)[^&#\s]+/gi,
      `$1${REDACTED}`,
    );
  if (result.length > MAX_LOG_STRING_LENGTH) {
    result = `${result.slice(0, MAX_LOG_STRING_LENGTH)}…[TRUNCATED]`;
  }
  return result;
}

function redactValue(value, key, depth, seen) {
  if (isSensitiveKey(key)) return REDACTED;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return "[BINARY]";
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return serializeError(value);
  if (depth >= MAX_LOG_DEPTH) return "[MAX_DEPTH]";
  if (typeof value !== "object") return sanitizeText(value);
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);

  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_LOG_ARRAY_LENGTH)
      .map(item => redactValue(item, key, depth + 1, seen));
    if (value.length > MAX_LOG_ARRAY_LENGTH) items.push("[TRUNCATED]");
    return items;
  }

  return Object.fromEntries(
    Object.entries(value)
      .slice(0, MAX_LOG_OBJECT_KEYS)
      .map(([entryKey, entryValue]) => [
        entryKey,
        redactValue(entryValue, entryKey, depth + 1, seen),
      ])
      .filter(([, entryValue]) => entryValue !== undefined),
  );
}

export function redactLogData(value) {
  return redactValue(value, "", 0, new WeakSet());
}

export function shouldIncludeErrorStack() {
  return process.env.NODE_ENV !== "production"
    || process.env.LOG_INCLUDE_STACK === "true";
}

export function serializeError(error, options = {}) {
  const candidate = error instanceof Error ? error : new Error(String(error));
  const serialized = {
    type: sanitizeText(candidate.name || "Error"),
    message: sanitizeText(candidate.message || "Unknown error"),
  };
  if (
    typeof candidate.code === "string"
    && SAFE_ERROR_CODE_PATTERN.test(candidate.code)
  ) {
    serialized.code = candidate.code;
  }
  const statusCode = Number(candidate.statusCode);
  if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599) {
    serialized.status_code = statusCode;
  }
  if (options.includeStack && candidate.stack) {
    serialized.stack = sanitizeText(candidate.stack);
  }
  return serialized;
}

export function createJsonLogger(service, options = {}) {
  const sink = options.sink || console;
  const now = options.now || (() => new Date());

  function emit(level, event, fields = {}) {
    const context = redactLogData(logContextStorage.getStore() || {});
    const safeFields = redactLogData(fields);
    const record = {
      ...context,
      ...safeFields,
      timestamp: now().toISOString(),
      level,
      service,
      event,
    };
    const line = JSON.stringify(record);
    const writer = sink[level] || sink.log;
    writer.call(sink, line);
    return record;
  }

  return {
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}

export const apiLogger = createJsonLogger("atelier-api");
export const workerLogger = createJsonLogger("atelier-worker");

export function runWithLogContext(context, callback) {
  return logContextStorage.run(redactLogData(context), callback);
}

export function resolveRequestId(headerValue) {
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (
    typeof candidate === "string"
    && REQUEST_ID_PATTERN.test(candidate)
  ) {
    return candidate;
  }
  return crypto.randomUUID();
}

export function requestPath(requestUrl) {
  try {
    return new URL(requestUrl || "/", "http://localhost").pathname;
  } catch {
    return "/";
  }
}

export function elapsedMilliseconds(startedAt) {
  return Math.max(
    0,
    Math.round(Number(process.hrtime.bigint() - startedAt) / 1_000_000),
  );
}

export function normalizeHttpError(error) {
  const parsedStatus = Number(error?.statusCode);
  const statusCode = Number.isInteger(parsedStatus)
    && parsedStatus >= 400
    && parsedStatus <= 599
    ? parsedStatus
    : 500;
  const explicitPublicMessage = typeof error?.publicMessage === "string"
    ? error.publicMessage.trim()
    : "";
  const mayExposeMessage = Boolean(explicitPublicMessage)
    || error?.expose === true
    || (statusCode < 500 && error?.expose !== false);
  const defaultMessage = statusCode >= 500
    ? "服务暂时不可用，请稍后重试"
    : "请求无法处理，请检查后重试";
  const rawMessage = mayExposeMessage
    ? explicitPublicMessage || error?.message || defaultMessage
    : defaultMessage;
  const code = typeof error?.code === "string"
    && SAFE_ERROR_CODE_PATTERN.test(error.code)
    ? error.code
    : undefined;
  const retryAfter = Number(error?.retryAfterSeconds);

  return {
    statusCode,
    message: sanitizeText(rawMessage),
    ...(typeof error?.generationId === "string"
      ? { generationId: error.generationId.slice(0, 128) }
      : {}),
    ...(error?.retryable ? { retryable: true } : {}),
    ...(code ? { code } : {}),
    ...(Number.isInteger(retryAfter) && retryAfter > 0
      ? { retryAfterSeconds: Math.min(retryAfter, 3600) }
      : {}),
  };
}
