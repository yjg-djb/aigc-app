import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";

const REDACTED = "[REDACTED]";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/u;
const CREDENTIAL_KEY_PATTERN = /(?:authorization|cookie|password|passcode|token|secret|service[_-]?role|api[_-]?key)/iu;
const contextStorage = new AsyncLocalStorage<Readonly<Record<string, unknown>>>();

type LogLevel = "info" | "warn" | "error";

export interface Logger {
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
}

interface LogSink {
  info(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

function sensitiveKey(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").replaceAll("-", "_");
  return CREDENTIAL_KEY_PATTERN.test(normalized)
    || /(?:^|_)(?:prompt|input|image|image_url|base64|body|payload)$/iu.test(normalized);
}

function sanitizeText(value: string): string {
  const redacted = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, `Bearer ${REDACTED}`)
    .replace(/\bsb_secret_[A-Za-z0-9_-]+/gu, REDACTED)
    .replace(/\b(?:sk|rk)-[A-Za-z0-9_-]{12,}\b/gu, REDACTED)
    .replace(/([?&](?:access_token|refresh_token|api_key|apikey|secret|password)=)[^&#\s]+/giu, `$1${REDACTED}`);
  return redacted.length > 2_000 ? `${redacted.slice(0, 2_000)}…[TRUNCATED]` : redacted;
}

function redact(value: unknown, key = "", depth = 0, seen = new WeakSet<object>()): unknown {
  if (sensitiveKey(key)) return REDACTED;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return "[BINARY]";
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return serializeError(value);
  if (typeof value !== "object") return sanitizeText(String(value));
  if (depth >= 5) return "[MAX_DEPTH]";
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 20).map(item => redact(item, key, depth + 1, seen));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 50)
      .map(([entryKey, entryValue]) => [entryKey, redact(entryValue, entryKey, depth + 1, seen)])
      .filter(([, entryValue]) => entryValue !== undefined),
  );
}

export function redactLogData(value: unknown): unknown {
  return redact(value);
}

export function serializeError(error: unknown): Readonly<Record<string, unknown>> {
  const candidate = error instanceof Error ? error : new Error(String(error));
  const extended = candidate as Error & { code?: unknown; statusCode?: unknown };
  const statusCode = Number(extended.statusCode);
  return {
    type: sanitizeText(candidate.name || "Error"),
    message: sanitizeText(candidate.message || "Unknown error"),
    ...(typeof extended.code === "string" ? { code:sanitizeText(extended.code).slice(0, 80) } : {}),
    ...(Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
      ? { statusCode }
      : {}),
  };
}

export function createJsonLogger(
  service: string,
  sink: LogSink = console,
  now: () => Date = () => new Date(),
): Logger {
  const emit = (level: LogLevel, event: string, fields: Readonly<Record<string, unknown>> = {}) => {
    const record = {
      ...(redactLogData(contextStorage.getStore() ?? {}) as Record<string, unknown>),
      ...(redactLogData(fields) as Record<string, unknown>),
      timestamp: now().toISOString(),
      level,
      service,
      event,
    };
    sink[level](JSON.stringify(record));
  };
  return {
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}

export function runWithLogContext<Result>(
  context: Readonly<Record<string, unknown>>,
  operation: () => Result,
): Result {
  return contextStorage.run(
    redactLogData(context) as Readonly<Record<string, unknown>>,
    operation,
  );
}

export function resolveRequestId(header: string | readonly string[] | undefined): string {
  const candidate = Array.isArray(header) ? header[0] : header;
  return typeof candidate === "string" && REQUEST_ID_PATTERN.test(candidate)
    ? candidate
    : crypto.randomUUID();
}

export function requestPath(requestUrl: string | undefined): string {
  try {
    return new URL(requestUrl ?? "/", "http://localhost").pathname;
  } catch {
    return "/";
  }
}
