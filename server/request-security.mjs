import net from "node:net";

const DEFAULT_DEVELOPMENT_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const RATE_LIMIT_EXEMPT_PATHS = new Set([
  "/api/health",
  "/api/health/ready",
  "/api/health/worker",
]);

function configurationError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isPreviewLoopbackOrigin(parsed, appEnv) {
  const hostname = parsed.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  return appEnv === "preview"
    && parsed.protocol === "http:"
    && ["localhost", "127.0.0.1", "::1"].includes(hostname);
}

function normalizeOrigin(value, production, appEnv) {
  if (!value || value === "*") {
    throw configurationError(
      "APP_ORIGIN 必须配置为明确的 HTTPS 来源，不能使用通配符",
      "INVALID_APP_ORIGIN",
    );
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw configurationError(
      "APP_ORIGIN 包含无效来源",
      "INVALID_APP_ORIGIN",
    );
  }
  if (
    !["http:", "https:"].includes(parsed.protocol)
    || parsed.username
    || parsed.password
    || (parsed.pathname && parsed.pathname !== "/")
    || parsed.search
    || parsed.hash
  ) {
    throw configurationError(
      "APP_ORIGIN 只能包含协议、主机和端口",
      "INVALID_APP_ORIGIN",
    );
  }
  if (
    production
    && parsed.protocol !== "https:"
    && !isPreviewLoopbackOrigin(parsed, appEnv)
  ) {
    throw configurationError(
      "生产 APP_ORIGIN 必须使用 HTTPS；preview 仅允许本机回环 HTTP",
      "INSECURE_APP_ORIGIN",
    );
  }
  return parsed.origin;
}

export function resolveAllowedOrigins(
  configuredOrigins,
  nodeEnv = process.env.NODE_ENV,
  appEnv = process.env.APP_ENV,
) {
  const production = nodeEnv === "production";
  const normalizedAppEnv = String(appEnv || "").trim().toLowerCase();
  const rawOrigins = String(configuredOrigins || "").trim();
  if (production && !rawOrigins) {
    throw configurationError(
      "生产环境必须显式配置 APP_ORIGIN",
      "MISSING_APP_ORIGIN",
    );
  }
  const candidates = rawOrigins
    ? rawOrigins.split(",").map(value => value.trim()).filter(Boolean)
    : DEFAULT_DEVELOPMENT_ORIGINS;
  if (!candidates.length || candidates.length > 20) {
    throw configurationError(
      "APP_ORIGIN 必须包含 1 到 20 个来源",
      "INVALID_APP_ORIGIN",
    );
  }
  return [...new Set(
    candidates.map(value => normalizeOrigin(
      value,
      production,
      normalizedAppEnv,
    )),
  )];
}

export function applyCorsPolicy(req, res, allowedOrigins) {
  const origin = typeof req.headers.origin === "string"
    ? req.headers.origin
    : "";
  if (!origin) return;
  if (!allowedOrigins.includes(origin)) {
    throw Object.assign(new Error("当前来源不允许访问该服务"), {
      statusCode: 403,
      code: "CORS_ORIGIN_DENIED",
    });
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
}

function normalizeAddress(value) {
  const candidate = String(value || "").trim().replace(/^\[|\]$/g, "");
  const normalized = candidate.startsWith("::ffff:")
    ? candidate.slice(7)
    : candidate;
  return net.isIP(normalized) ? normalized : "";
}

export function requestClientAddress(req, trustedProxyHops = 0) {
  const socketAddress = normalizeAddress(req.socket?.remoteAddress) || "unknown";
  if (!trustedProxyHops) return socketAddress;
  const forwarded = String(req.headers["x-forwarded-for"] || "")
    .split(",")
    .map(normalizeAddress)
    .filter(Boolean);
  const index = forwarded.length - trustedProxyHops;
  return index >= 0 ? forwarded[index] : socketAddress;
}

export function isRateLimitExempt(req, path) {
  return req.method === "OPTIONS" || RATE_LIMIT_EXEMPT_PATHS.has(path);
}

export function createRateLimiter(options = {}) {
  const windowMs = Number(options.windowMs || 60000);
  const maxRequests = Number(options.maxRequests || 180);
  const maxWriteRequests = Number(options.maxWriteRequests || 60);
  const maxKeys = Number(options.maxKeys || 10000);
  const buckets = new Map();
  let nextCleanupAt = 0;

  function cleanup(now) {
    if (now < nextCleanupAt && buckets.size < maxKeys) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
    nextCleanupAt = now + windowMs;
  }

  function consume(key, method = "GET", now = Date.now()) {
    cleanup(now);
    const normalizedKey = String(key || "unknown");
    const bucketKey = buckets.has(normalizedKey) || buckets.size < maxKeys
      ? normalizedKey
      : "__overflow__";
    let bucket = buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = {
        resetAt: now + windowMs,
        total: 0,
        writes: 0,
      };
      buckets.set(bucketKey, bucket);
    }

    bucket.total += 1;
    const writeRequest = !SAFE_METHODS.has(String(method || "GET").toUpperCase());
    if (writeRequest) bucket.writes += 1;
    const totalExceeded = bucket.total > maxRequests;
    const writesExceeded = writeRequest && bucket.writes > maxWriteRequests;
    const useTotalLimit = totalExceeded || !writeRequest;
    const limit = useTotalLimit ? maxRequests : maxWriteRequests;
    const used = useTotalLimit ? bucket.total : bucket.writes;
    const allowed = !totalExceeded && !writesExceeded;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((bucket.resetAt - now) / 1000),
    );

    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - used),
      resetAt: bucket.resetAt,
      retryAfterSeconds,
    };
  }

  return {
    consume,
    size: () => buckets.size,
  };
}

export function enforceRateLimit(req, res, limiter, trustedProxyHops = 0) {
  const result = limiter.consume(
    requestClientAddress(req, trustedProxyHops),
    req.method,
  );
  res.setHeader("X-RateLimit-Limit", String(result.limit));
  res.setHeader("X-RateLimit-Remaining", String(result.remaining));
  res.setHeader(
    "X-RateLimit-Reset",
    String(Math.ceil(result.resetAt / 1000)),
  );
  if (result.allowed) return result;
  res.setHeader("Retry-After", String(result.retryAfterSeconds));
  throw Object.assign(new Error("请求过于频繁，请稍后重试"), {
    statusCode: 429,
    code: "RATE_LIMITED",
    retryable: true,
    retryAfterSeconds: result.retryAfterSeconds,
  });
}
