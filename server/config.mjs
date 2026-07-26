import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
export const rootDir = path.resolve(serverDir, "..");

function loadEnvFile() {
  if (process.env.SKIP_LOCAL_ENV_FILE === "true") return;
  const envPath = path.join(rootDir, ".env.local");
  if (!existsSync(envPath)) return;

  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!match || match[1].startsWith("#")) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(match[1] in process.env)) process.env[match[1]] = value;
  }
}

loadEnvFile();

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(parsed)));
}

export const PORT = Number(process.env.API_PORT || 8787);
export const DOUBAO_API_KEY = process.env.DOUBAO_API_KEY || "";
export const DOUBAO_RESPONSES_ENDPOINT = process.env.DOUBAO_RESPONSES_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/responses";
export const DOUBAO_TEXT_MODEL = process.env.DOUBAO_TEXT_MODEL || "doubao-seed-2-1-pro-260628";
export const AI_TEXT_TIMEOUT_MS = Number(process.env.AI_TEXT_TIMEOUT_MS || 45000);
export const AI_IMAGE_TIMEOUT_MS = Number(process.env.AI_IMAGE_TIMEOUT_MS || 120000);
export const AI_WORKER_POLL_MS = Math.min(
  30000,
  Math.max(250, Number(process.env.AI_WORKER_POLL_MS || 1500)),
);
export const AI_WORKER_RECOVERY_MS = Math.min(
  300000,
  Math.max(5000, Number(process.env.AI_WORKER_RECOVERY_MS || 30000)),
);
export const AI_WORKER_HEARTBEAT_MS = boundedInteger(
  process.env.AI_WORKER_HEARTBEAT_MS,
  15000,
  5000,
  60000,
);
export const AI_WORKER_STALE_MS = boundedInteger(
  process.env.AI_WORKER_STALE_MS,
  Math.max(60000, AI_WORKER_HEARTBEAT_MS * 3),
  AI_WORKER_HEARTBEAT_MS * 2,
  15 * 60 * 1000,
);
export const AI_QUEUE_ALERT_DEPTH = boundedInteger(
  process.env.AI_QUEUE_ALERT_DEPTH,
  10,
  1,
  10000,
);
export const AI_QUEUE_ALERT_AGE_MS = boundedInteger(
  process.env.AI_QUEUE_ALERT_AGE_MS,
  5 * 60 * 1000,
  30000,
  24 * 60 * 60 * 1000,
);
export const AI_FAILURE_ALERT_COUNT = boundedInteger(
  process.env.AI_FAILURE_ALERT_COUNT,
  5,
  1,
  10000,
);
export const API_RATE_LIMIT_WINDOW_MS = boundedInteger(
  process.env.API_RATE_LIMIT_WINDOW_MS,
  60000,
  1000,
  60 * 60 * 1000,
);
export const API_RATE_LIMIT_MAX = boundedInteger(
  process.env.API_RATE_LIMIT_MAX,
  180,
  10,
  10000,
);
export const API_WRITE_RATE_LIMIT_MAX = boundedInteger(
  process.env.API_WRITE_RATE_LIMIT_MAX,
  60,
  1,
  API_RATE_LIMIT_MAX,
);
export const API_RATE_LIMIT_MAX_KEYS = boundedInteger(
  process.env.API_RATE_LIMIT_MAX_KEYS,
  10000,
  100,
  100000,
);
export const TRUST_PROXY_HOPS = boundedInteger(
  process.env.TRUST_PROXY_HOPS,
  0,
  0,
  5,
);
export const API_SHUTDOWN_TIMEOUT_MS = boundedInteger(
  process.env.API_SHUTDOWN_TIMEOUT_MS,
  30000,
  1000,
  120000,
);
export const APP_RELEASE_SHA = String(
  process.env.APP_RELEASE_SHA || "",
).trim().slice(0, 64);
export const APP_SCHEMA_VERSION = /^\d{14}$/u.test(
  String(process.env.APP_SCHEMA_VERSION || "").trim(),
)
  ? String(process.env.APP_SCHEMA_VERSION).trim()
  : "";
export const AI_WORKER_RUNTIME_NAME = String(
  process.env.AI_WORKER_RUNTIME_NAME || "ai-generation-worker",
).trim().slice(0, 100) || "ai-generation-worker";
export const AI_WORKER_RELEASE_SHA = String(
  process.env.AI_WORKER_RELEASE_SHA || APP_RELEASE_SHA || "",
).trim().slice(0, 64);
export const AI_DAILY_GENERATION_LIMIT = boundedInteger(
  process.env.AI_DAILY_GENERATION_LIMIT,
  20,
  1,
  1000,
);
export const AI_MAX_ACTIVE_GENERATIONS = boundedInteger(
  process.env.AI_MAX_ACTIVE_GENERATIONS,
  1,
  1,
  10,
);
export const AI_MIN_GENERATION_INTERVAL_MS = boundedInteger(
  process.env.AI_MIN_GENERATION_INTERVAL_MS,
  3000,
  0,
  60000,
);
const configuredContentSafetyMode = String(
  process.env.AI_CONTENT_SAFETY_MODE || "enforce",
).toLowerCase();
export const AI_CONTENT_SAFETY_MODE = ["enforce", "monitor"].includes(
  configuredContentSafetyMode,
)
  ? configuredContentSafetyMode
  : "enforce";
export const AI_JOB_STALE_MS = Math.max(
  AI_IMAGE_TIMEOUT_MS + 30000,
  Number(process.env.AI_JOB_STALE_MS || 300000),
);
export const DOUBAO_IMAGE_ENDPOINT = process.env.DOUBAO_IMAGE_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/images/generations";
export const DOUBAO_IMAGE_MODEL = process.env.DOUBAO_IMAGE_MODEL || "doubao-seedream-5-0-pro-260628";
export const DOUBAO_IMAGE_SIZE = process.env.DOUBAO_IMAGE_SIZE || "2K";
export const DOUBAO_IMAGE_WATERMARK = String(process.env.DOUBAO_IMAGE_WATERMARK || "false").toLowerCase() === "true";
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
export const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
export const OPENAI_IMAGE_QUALITY = process.env.OPENAI_IMAGE_QUALITY || "low";
export const IMAGE_AI_PROVIDER = (process.env.IMAGE_AI_PROVIDER || (DOUBAO_API_KEY ? "doubao" : "openai")).toLowerCase();
export const DOUBAO_IMAGE_ESTIMATED_COST_MICROS = boundedInteger(
  process.env.DOUBAO_IMAGE_ESTIMATED_COST_MICROS,
  0,
  0,
  Number.MAX_SAFE_INTEGER,
);
export const OPENAI_IMAGE_ESTIMATED_COST_MICROS = boundedInteger(
  process.env.OPENAI_IMAGE_ESTIMATED_COST_MICROS,
  0,
  0,
  Number.MAX_SAFE_INTEGER,
);
const configuredCostCurrency = String(
  process.env.AI_COST_CURRENCY || "USD",
).toUpperCase();
export const AI_COST_CURRENCY = /^[A-Z]{3}$/.test(configuredCostCurrency)
  ? configuredCostCurrency
  : "USD";
export const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
export const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
export const ASSET_BUCKET = process.env.AI_ASSET_BUCKET || "ai-assets";
const configuredAssetTtl = Number(process.env.AI_ASSET_SIGNED_URL_TTL_SECONDS || 3600);
export const AI_ASSET_SIGNED_URL_TTL_SECONDS = Math.min(
  86400,
  Math.max(60, Number.isFinite(configuredAssetTtl) ? configuredAssetTtl : 3600),
);
export const PRODUCT_ASSET_BUCKET = process.env.PRODUCT_ASSET_BUCKET || "product-assets";
export const DEMO_USER_ID = process.env.DEMO_USER_ID || "";
export const PRESENTATION_DEMO_ENABLED = process.env.ENABLE_PRESENTATION_DEMO === "true" && process.env.NODE_ENV !== "production";
export const localDbPath = process.env.LOCAL_DB_PATH
  ? path.resolve(rootDir, process.env.LOCAL_DB_PATH)
  : path.join(serverDir, "data", "local-db.json");
export const seedProductsPath = path.join(serverDir, "data", "products.seed.json");
export const fashionProductsSeedPath = path.join(serverDir, "data", "fashion-products.seed.json");
export const generatedDir = path.join(rootDir, "public", "generated");
export const RETIRED_PRODUCT_SKUS = new Set(["APPAREL-JACKET-001", "SKI-SUIT-001", "SKI-BOARD-001"]);

export const configured = {
  doubao: Boolean(DOUBAO_API_KEY),
  language: Boolean(DOUBAO_API_KEY),
  openai: Boolean(OPENAI_API_KEY),
  image: IMAGE_AI_PROVIDER === "doubao" ? Boolean(DOUBAO_API_KEY) : Boolean(OPENAI_API_KEY),
  database: Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY),
};

export const selectedImageModel = IMAGE_AI_PROVIDER === "doubao"
  ? DOUBAO_IMAGE_MODEL
  : OPENAI_IMAGE_MODEL;

export const selectedImageEstimatedCostMicros = IMAGE_AI_PROVIDER === "doubao"
  ? DOUBAO_IMAGE_ESTIMATED_COST_MICROS
  : OPENAI_IMAGE_ESTIMATED_COST_MICROS;
