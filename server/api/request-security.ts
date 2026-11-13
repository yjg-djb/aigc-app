import net from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";

const DEVELOPMENT_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const RATE_LIMIT_EXEMPT_PATHS = new Set(["/api/health", "/api/health/ready"]);

function configurationError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function normalizeOrigin(value: string, production: boolean, appEnv: string): string {
  if (!value || value === "*") {
    throw configurationError("APP_ORIGIN 必须配置为明确来源，不能使用通配符", "INVALID_APP_ORIGIN");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw configurationError("APP_ORIGIN 包含无效来源", "INVALID_APP_ORIGIN");
  }
  if (!["http:", "https:"].includes(parsed.protocol)
    || parsed.username || parsed.password || (parsed.pathname && parsed.pathname !== "/")
    || parsed.search || parsed.hash) {
    throw configurationError("APP_ORIGIN 只能包含协议、主机和端口", "INVALID_APP_ORIGIN");
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname.replace(/^\[|\]$/gu, ""));
  if (production && parsed.protocol !== "https:" && !(appEnv === "preview" && loopback)) {
    throw configurationError("生产 APP_ORIGIN 必须使用 HTTPS", "INSECURE_APP_ORIGIN");
  }
  return parsed.origin;
}

export function resolveAllowedOrigins(
  configured: string | undefined,
  nodeEnv?: string,
  appEnv = "",
): readonly string[] {
  const production = nodeEnv === "production";
  const raw = String(configured ?? "").trim();
  if (production && !raw) throw configurationError("生产环境必须配置 APP_ORIGIN", "MISSING_APP_ORIGIN");
  const candidates = raw
    ? raw.split(",").map(value => value.trim()).filter(Boolean)
    : DEVELOPMENT_ORIGINS;
  if (!candidates.length || candidates.length > 20) {
    throw configurationError("APP_ORIGIN 必须包含 1 到 20 个来源", "INVALID_APP_ORIGIN");
  }
  return [...new Set(candidates.map(value => normalizeOrigin(value, production, appEnv.trim().toLowerCase())))];
}

export function applyCorsPolicy(
  request: IncomingMessage,
  response: ServerResponse,
  allowedOrigins: readonly string[],
): void {
  const origin = typeof request.headers.origin === "string" ? request.headers.origin : "";
  if (!origin) return;
  if (!allowedOrigins.includes(origin)) {
    throw Object.assign(new Error("当前来源不允许访问该服务"), {
      statusCode: 403,
      code: "CORS_ORIGIN_DENIED",
    });
  }
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Vary", "Origin");
}

function normalizeAddress(value: string | undefined): string {
  const candidate = String(value ?? "").trim().replace(/^\[|\]$/gu, "");
  const normalized = candidate.startsWith("::ffff:") ? candidate.slice(7) : candidate;
  return net.isIP(normalized) ? normalized : "";
}

export function requestClientAddress(request: IncomingMessage, trustedProxyHops = 0): string {
  const socketAddress = normalizeAddress(request.socket.remoteAddress) || "unknown";
  if (!trustedProxyHops) return socketAddress;
  const forwarded = String(request.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map(value => normalizeAddress(value))
    .filter(Boolean);
  return forwarded[forwarded.length - trustedProxyHops] ?? socketAddress;
}

interface RateBucket {
  resetAt: number;
  total: number;
  writes: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt: number;
  readonly retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(key: string, method?: string, now?: number): RateLimitResult;
  size(): number;
}

export function createRateLimiter(options: {
  readonly windowMs?: number;
  readonly maxRequests?: number;
  readonly maxWriteRequests?: number;
  readonly maxKeys?: number;
} = {}): RateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const maxRequests = options.maxRequests ?? 180;
  const maxWriteRequests = options.maxWriteRequests ?? 60;
  const maxKeys = options.maxKeys ?? 10_000;
  const buckets = new Map<string, RateBucket>();
  let nextCleanupAt = 0;

  return {
    consume(key, method = "GET", now = Date.now()) {
      if (now >= nextCleanupAt || buckets.size >= maxKeys) {
        for (const [bucketKey, bucket] of buckets) {
          if (bucket.resetAt <= now) buckets.delete(bucketKey);
        }
        nextCleanupAt = now + windowMs;
      }
      const normalizedKey = String(key || "unknown");
      const bucketKey = buckets.has(normalizedKey) || buckets.size < maxKeys ? normalizedKey : "__overflow__";
      let bucket = buckets.get(bucketKey);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { resetAt:now + windowMs,total:0,writes:0 };
        buckets.set(bucketKey, bucket);
      }
      bucket.total += 1;
      const write = !SAFE_METHODS.has(method.toUpperCase());
      if (write) bucket.writes += 1;
      const totalExceeded = bucket.total > maxRequests;
      const writesExceeded = write && bucket.writes > maxWriteRequests;
      const useTotal = totalExceeded || !write;
      const limit = useTotal ? maxRequests : maxWriteRequests;
      const used = useTotal ? bucket.total : bucket.writes;
      return {
        allowed: !totalExceeded && !writesExceeded,
        limit,
        remaining: Math.max(0, limit - used),
        resetAt: bucket.resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1_000)),
      };
    },
    size: () => buckets.size,
  };
}

/** The account a request claims, read from the bearer token's subject WITHOUT verifying the signature.
 * It only chooses a rate bucket: authentication still rejects a forged token, and every request also counts
 * against its address ceiling, so inventing subjects cannot exceed what one address may send. */
export function rateLimitSubject(request: IncomingMessage): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || header.length > 8_192) return null;
  const match = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/u.exec(header);
  if (!match) return null;
  try {
    const payload: unknown = JSON.parse(Buffer.from(match[2]!, "base64url").toString("utf8"));
    const subject = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as { sub?: unknown }).sub : null;
    return typeof subject === "string" && /^[A-Za-z0-9._:@-]{1,128}$/u.test(subject) ? `account:${subject}` : null;
  } catch {
    return null;
  }
}

export interface AccountRateLimiters {
  /** Per signed-in account: one heavy user slows only themselves, not everyone behind the same Wi-Fi. */
  readonly account: RateLimiter;
  /** Per address across all accounts: a generous ceiling that still bounds abuse from one address. */
  readonly ceiling: RateLimiter;
}

export function isRateLimitExempt(method: string | undefined, path: string): boolean {
  return method === "OPTIONS" || RATE_LIMIT_EXEMPT_PATHS.has(path);
}

export function enforceRateLimit(
  request: IncomingMessage,
  response: ServerResponse,
  limiter: RateLimiter,
  trustedProxyHops: number,
  byAccount?: AccountRateLimiters,
): void {
  const address = requestClientAddress(request, trustedProxyHops), subject = byAccount ? rateLimitSubject(request) : null;
  // 2026-11-13: one address shared 180 reads/60 writes a minute, so several testers on one Wi-Fi locked each other
  // out. A signed-in request now counts against its account; requests without an account keep the address limit.
  const own = subject ? byAccount!.account.consume(subject, request.method) : limiter.consume(address, request.method);
  const ceiling = byAccount ? byAccount.ceiling.consume(address, "GET") : null;
  const result = ceiling && !ceiling.allowed ? ceiling : own;
  response.setHeader("X-RateLimit-Limit", String(result.limit));
  response.setHeader("X-RateLimit-Remaining", String(result.remaining));
  response.setHeader("X-RateLimit-Reset", String(Math.ceil(result.resetAt / 1_000)));
  if (result.allowed) return;
  response.setHeader("Retry-After", String(result.retryAfterSeconds));
  throw Object.assign(new Error("请求过于频繁，请稍后重试"), {
    statusCode: 429,
    code: "RATE_LIMITED",
    retryable: true,
  });
}
