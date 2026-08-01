import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  isLocalAdapterAllowed,
  isPresentationDemoAllowed,
  requiresCloudDatabase,
  resolveServerRuntimeMode,
} from "./runtime-mode.mjs";
import { initializeRequestContext, readJsonBody, send, sendError } from "./api/http.mjs";
import { createRouter } from "./api/router.mjs";
import { createAiGenerationRoutes } from "./api/routes/ai-generation-routes.ts";
import { createCommerceRoutes } from "./api/routes/commerce-routes.ts";
import { createContentCommunityRoutes } from "./api/routes/content-community-routes.ts";
import { createAfterSalesRoutes } from "./api/routes/after-sales-routes.ts";
import { createSettlementRoutes } from "./api/routes/settlement-routes.ts";
import { createPlatformGovernanceRoutes } from "./api/routes/platform-governance-routes.ts";
import { createObservabilityRoutes } from "./api/routes/observability-routes.ts";
import { createAddressRoutes } from "./api/routes/address-routes.mjs";
import { createCartRoutes } from "./api/routes/cart-routes.mjs";
import { createCatalogRoutes } from "./api/routes/catalog-routes.mjs";
import { createPublicCatalogRoutes } from "./api/routes/public-catalog-routes.ts";
import { createAccountRoutes } from "./api/routes/account-routes.ts";
import { createMerchantCatalogRoutes } from "./api/routes/merchant-catalog-routes.ts";
import { createProductGovernanceRoutes } from "./api/routes/product-governance-routes.ts";
import { createCreationRoutes } from "./api/routes/creation-routes.mjs";
import { createFavoriteRoutes } from "./api/routes/favorite-routes.mjs";
import { createOrderRoutes } from "./api/routes/order-routes.mjs";
import { createOrderManagementRoutes } from "./api/routes/order-management-routes.mjs";
import { createNotificationRoutes } from "./api/routes/notification-routes.mjs";
import { createSystemRoutes } from "./api/routes/system-routes.mjs";
import { createStoreRoutes } from "./api/routes/store-routes.mjs";
import { createCreationService } from "./orchestration/creation-service.mjs";
import { createAddressService } from "./orchestration/address-service.mjs";
import { createCartService } from "./orchestration/cart-service.mjs";
import { createFavoriteService } from "./orchestration/favorite-service.mjs";
import { createOrderService } from "./orchestration/order-service.mjs";
import { createNotificationService } from "./orchestration/notification-service.mjs";
import { createStoreService } from "./orchestration/store-service.mjs";
import { createCatalogService } from "./orchestration/catalog-service.mjs";
import { createPublicCatalogService } from "./orchestration/public-catalog-service.ts";
import { createAccountService } from "./orchestration/account-service.ts";
import { createMerchantCatalogService } from "./orchestration/merchant-catalog-service.ts";
import { createProductGovernanceService } from "./orchestration/product-governance-service.ts";
import { createProductAssetService } from "./orchestration/product-asset-service.ts";
import { createAiGenerationService } from "./orchestration/ai-generation-service.ts";
import { createCommerceService } from "./orchestration/commerce-service.ts";
import { createContentCommunityService } from "./orchestration/content-community-service.ts";
import { createAfterSalesService } from "./orchestration/after-sales-service.ts";
import { createSettlementService } from "./orchestration/settlement-service.ts";
import { createPlatformGovernanceService } from "./orchestration/platform-governance-service.ts";
import { createObservabilityService } from "./orchestration/observability-service.ts";
import { createCreationRepository } from "./storage/creation-repository.mjs";
import { createAddressRepository } from "./storage/address-repository.mjs";
import { createCartRepository } from "./storage/cart-repository.mjs";
import { createFavoriteRepository } from "./storage/favorite-repository.mjs";
import { createOrderRepository } from "./storage/order-repository.mjs";
import { createNotificationRepository } from "./storage/notification-repository.mjs";
import { createStoreRepository } from "./storage/store-repository.mjs";
import { createCatalogRepository } from "./storage/catalog-repository.mjs";
import { createPostgresCatalogReadRepository } from "./storage/postgres/catalog-read-repository.ts";
import { createPostgresAccountRepository } from "./storage/postgres/account-repository.ts";
import { createPostgresMerchantCatalogRepository } from "./storage/postgres/merchant-catalog-repository.ts";
import { createPostgresProductGovernanceRepository } from "./storage/postgres/product-governance-repository.ts";
import { createPostgresAiGenerationRepository } from "./storage/postgres/ai-generation-repository.ts";
import { createPostgresCommerceRepository } from "./storage/postgres/commerce-repository.ts";
import { createPostgresContentRepository } from "./storage/postgres/content-community-repository.ts";
import { createPostgresAfterSalesRepository } from "./storage/postgres/after-sales-repository.ts";
import { createPostgresSettlementRepository } from "./storage/postgres/settlement-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "./storage/postgres/platform-governance-repository.ts";
import { createPostgresObservabilityRepository } from "./storage/postgres/observability-repository.ts";
import { createMemoryAiGenerationRepository } from "./storage/memory/ai-generation-repository.ts";
import { createObjectStorage } from "./engines/object-storage.mjs";
import { createProviderAiEngine } from "./engines/provider-ai-engine.ts";
import { createUnconfiguredPaymentGateway } from "./engines/payment-gateway.mjs";
import { createStripeRefundGateway } from "./engines/refund-gateway.ts";
import { createAlertDeliveryEngine } from "./engines/alert-delivery-engine.ts";
import { createProductAssetStorage } from "./engines/product-asset-storage.ts";
import { createJwtIdentityProvider } from "./engines/identity-provider.ts";
import { requirePlatformAdmin as assertPlatformAdmin } from "./context/account.ts";
import { createPostgresRuntime, loadPostgresRuntimeConfiguration } from "./bootstrap.ts";
import { API_CONTRACT_VERSION, apiContracts, assertUniqueApiContracts } from "./api/contracts.ts";
import { createJsonLogger } from "./api/observability.ts";
import { createApiServer } from "./api/server.ts";
import { postgresSchemaMigrations } from "./storage/postgres/schema-migrations.ts";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(serverDir, "..");

function loadEnvFile() {
  if (process.env.SKIP_LOCAL_ENV_FILE === "true") return;
  const envPath = path.join(rootDir, ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!match || match[1].startsWith("#")) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!(match[1] in process.env)) process.env[match[1]] = value;
  }
}

loadEnvFile();

const APP_RUNTIME_MODE = resolveServerRuntimeMode(process.env.APP_RUNTIME_MODE, process.env.NODE_ENV);
const POSTGRES_RUNTIME_CONFIGURATION = String(process.env.DATABASE_URL || "").trim()
  ? loadPostgresRuntimeConfiguration(process.env)
  : null;
const postgresRuntime = POSTGRES_RUNTIME_CONFIGURATION
  ? createPostgresRuntime(POSTGRES_RUNTIME_CONFIGURATION,postgresSchemaMigrations)
  : null;
const PORT = Number(process.env.API_PORT || 8787);
const API_RATE_LIMIT_WINDOW_MS = Number(process.env.API_RATE_LIMIT_WINDOW_MS || 60000);
const API_RATE_LIMIT_MAX = Number(process.env.API_RATE_LIMIT_MAX || 180);
const API_WRITE_RATE_LIMIT_MAX = Number(process.env.API_WRITE_RATE_LIMIT_MAX || 60);
const API_SHUTDOWN_TIMEOUT_MS = Number(process.env.API_SHUTDOWN_TIMEOUT_MS || 30000);
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS || 0);
const APP_RELEASE_SHA = String(process.env.APP_RELEASE_SHA || "").trim();
const APP_SCHEMA_VERSION = String(process.env.APP_SCHEMA_VERSION || "").trim();
const DEPLOYMENT_SCOPE = String(process.env.DEPLOYMENT_SCOPE || process.env.APP_ENV || APP_RUNTIME_MODE).trim().slice(0,63) || "development";
const REQUIRE_ALERT_DELIVERY = String(process.env.REQUIRE_ALERT_DELIVERY || (APP_RUNTIME_MODE === "production" ? "true" : "false")).toLowerCase() === "true";
const DOUBAO_API_KEY = String(process.env.DOUBAO_API_KEY || "").trim();
const DOUBAO_RESPONSES_ENDPOINT = process.env.DOUBAO_RESPONSES_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/responses";
const DOUBAO_TEXT_MODEL = process.env.DOUBAO_TEXT_MODEL || "doubao-seed-2-1-pro-260628";
const AI_IMAGE_TIMEOUT_MS = Number(process.env.AI_IMAGE_TIMEOUT_MS || 120000);
const DOUBAO_IMAGE_ENDPOINT = process.env.DOUBAO_IMAGE_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/images/generations";
const DOUBAO_IMAGE_MODEL = process.env.DOUBAO_IMAGE_MODEL || "doubao-seedream-5-0-pro-260628";
const DOUBAO_IMAGE_SIZE = process.env.DOUBAO_IMAGE_SIZE || "2K";
const DOUBAO_IMAGE_WATERMARK = String(process.env.DOUBAO_IMAGE_WATERMARK || "false").toLowerCase() === "true";
const OPENAI_API_KEY = String(process.env.OPENAI_API_KEY || "").trim();
const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
const OPENAI_IMAGE_QUALITY = process.env.OPENAI_IMAGE_QUALITY || "low";
const IMAGE_AI_PROVIDER = (process.env.IMAGE_AI_PROVIDER || (DOUBAO_API_KEY ? "doubao" : "openai")).toLowerCase();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const OIDC_ISSUER_URL = String(process.env.OIDC_ISSUER_URL || (SUPABASE_URL ? `${SUPABASE_URL}/auth/v1` : "")).replace(/\/$/,"");
const OIDC_AUDIENCE = String(process.env.OIDC_AUDIENCE || "authenticated").trim();
const OIDC_JWKS_URL = String(process.env.OIDC_JWKS_URL || "").trim();
const PRODUCT_ASSET_BUCKET = process.env.PRODUCT_ASSET_BUCKET || "product-assets";
const DEMO_USER_ID = process.env.DEMO_USER_ID || "";
const PRESENTATION_DEMO_ENABLED = isPresentationDemoAllowed(APP_RUNTIME_MODE);
const localDbPath = process.env.LOCAL_DB_PATH
  ? path.resolve(rootDir, process.env.LOCAL_DB_PATH)
  : path.join(serverDir, "data", "local-db.json");
const localOrderLocks = new Map();
const seedProductsPath = path.join(serverDir, "data", "products.seed.json");
const fashionProductsSeedPath = path.join(serverDir, "data", "fashion-products.seed.json");
const generatedDir = path.join(rootDir, "public", "generated");
const RETIRED_PRODUCT_SKUS = new Set(["APPAREL-JACKET-001", "SKI-SUIT-001", "SKI-BOARD-001"]);

const configured = {
  doubao: Boolean(DOUBAO_API_KEY),
  language: Boolean(DOUBAO_API_KEY),
  openai: Boolean(OPENAI_API_KEY),
  image: IMAGE_AI_PROVIDER === "doubao" ? Boolean(DOUBAO_API_KEY) : Boolean(OPENAI_API_KEY),
  database: Boolean(SUPABASE_URL.trim() && SUPABASE_SECRET_KEY.trim()),
  postgres: Boolean(postgresRuntime),
  identity: Boolean(OIDC_ISSUER_URL && OIDC_AUDIENCE),
};

assertUniqueApiContracts(apiContracts);
const apiLogger = createJsonLogger("atelier-api");

if (requiresCloudDatabase(APP_RUNTIME_MODE) && !configured.postgres) {
  throw new Error(`${APP_RUNTIME_MODE} 运行模式必须配置 DATABASE_URL；业务数据不允许回退 Supabase 或本地 JSON`);
}

const identityProvider = configured.identity
  ? createJwtIdentityProvider({
      issuer:OIDC_ISSUER_URL,
      audience:OIDC_AUDIENCE,
      ...(OIDC_JWKS_URL ? { jwksUrl:OIDC_JWKS_URL } : {}),
    })
  : null;

const selectedImageModel = IMAGE_AI_PROVIDER === "doubao" ? DOUBAO_IMAGE_MODEL : OPENAI_IMAGE_MODEL;

async function readLocalDb() {
  await mkdir(path.dirname(localDbPath), { recursive: true });
  const coreSeedProducts = existsSync(seedProductsPath) ? JSON.parse(await readFile(seedProductsPath, "utf8")) : [];
  const fashionSeedProducts = existsSync(fashionProductsSeedPath)
    ? JSON.parse(await readFile(fashionProductsSeedPath, "utf8")).map((product, index) => ({
        id:`30000000-0000-4000-8000-${String(index + 53).padStart(12, "0")}`,
        resource_type:"product",
        gallery:[],
        currency:"CNY",
        customizable:true,
        customization_schema:{ fields:["颜色", "材质", "结构", "图案", "尺码"] },
        status:"active",
        ...product,
      }))
    : [];
  const mergeSeedProducts = products => {
    const catalog = new Map(
      products
        .filter(product => !RETIRED_PRODUCT_SKUS.has(product.sku))
        .map(product => [product.sku || product.id, product]),
    );
    fashionSeedProducts.forEach(product => catalog.set(product.sku, product));
    return [...catalog.values()];
  };
  const seedProducts = mergeSeedProducts(coreSeedProducts);
  if (!existsSync(localDbPath)) return { stores: [], products: seedProducts, productVariants: [], creations: [], generations: [], scenes: [], favorites: [], cartItems: [], addresses: [], orders: [], orderFulfillments: [], notifications: [] };
  const db = JSON.parse(await readFile(localDbPath, "utf8"));
  db.products = mergeSeedProducts(Array.isArray(db.products) && db.products.length ? db.products : seedProducts);
  return { stores: [], products: [], productVariants: [], creations: [], generations: [], scenes: [], favorites: [], cartItems: [], addresses: [], orders: [], orderFulfillments: [], notifications: [], ...db };
}

async function writeLocalDb(db) {
  await mkdir(path.dirname(localDbPath), { recursive: true });
  await writeFile(localDbPath, JSON.stringify(db, null, 2), "utf8");
}

async function withLocalOrderLock(lockKey, task) {
  const previous = localOrderLocks.get(lockKey) ?? Promise.resolve();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const tail = previous.then(() => gate);
  localOrderLocks.set(lockKey, tail);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (localOrderLocks.get(lockKey) === tail) localOrderLocks.delete(lockKey);
  }
}

async function writeLocalRecord(collection, record) {
  const db = await readLocalDb();
  db[collection] = [record, ...(db[collection] || [])].slice(0, 500);
  await writeLocalDb(db);
  return record;
}

async function writeLocalProducts(records) {
  const db = await readLocalDb();
  const products = [...(db.products || [])];
  for (const record of records) {
    const index = products.findIndex(item => (record.sku && item.sku === record.sku) || item.id === record.id);
    if (index >= 0) products[index] = { ...products[index], ...record };
    else products.unshift(record);
  }
  db.products = products.slice(0, 1000);
  await writeLocalDb(db);
  return records;
}

async function supabaseRequest(table, { method = "GET", query = "", body, prefer } = {}) {
  if (!configured.database) return null;
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
    method,
    headers: {
      apikey: SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
      "Content-Type": "application/json",
      Prefer: prefer || (method === "POST" ? "return=representation" : "count=exact"),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new Error(payload?.message || payload?.details || `数据库请求失败 (${response.status})`);
    error.statusCode = response.status;
    throw error;
  }
  if (response.status === 204) return [];
  const responseText = await response.text();
  if (!responseText.trim()) return [];
  return JSON.parse(responseText);
}

async function requestUser(req) {
  const authorization = req.headers.authorization || "";
  if (configured.database && authorization.startsWith("Bearer ")) {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: authorization },
    });
    if (response.ok) return response.json();
  }
  if (
    configured.database
    && PRESENTATION_DEMO_ENABLED
    && DEMO_USER_ID
    && req.headers["x-zdy-presentation-demo"] === "1"
  ) return { id:DEMO_USER_ID, app_metadata:{ presentation_demo:true } };
  if (!configured.database && isLocalAdapterAllowed(APP_RUNTIME_MODE)) {
    return { id:`local-${APP_RUNTIME_MODE}-user`, app_metadata:{ role:"admin", runtime_mode:APP_RUNTIME_MODE } };
  }
  throw Object.assign(new Error("请先登录"), { statusCode: 401 });
}

function bearerClaims(req) {
  const token = String(req.headers.authorization || "").match(/^Bearer\s+([^\s]+)$/iu)?.[1];
  const payload = token?.split(".")[1];
  if (!payload) return {};
  try { return JSON.parse(Buffer.from(payload,"base64url").toString("utf8")); }
  catch { return {}; }
}

async function authenticateIdentity(req) {
  if (identityProvider) {
    try { return await identityProvider.authenticate(req.headers.authorization); }
    catch (error) {
      if (!configured.database || !["IDENTITY_PROVIDER_UNAVAILABLE","AUTH_TOKEN_ALGORITHM_UNSUPPORTED"].includes(error?.code)) throw error;
    }
  }
  const user = await requestUser(req);
  const claims = bearerClaims(req);
  const role = ["admin","merchant"].includes(user?.app_metadata?.role) ? user.app_metadata.role : "consumer";
  return {
    accountId:user.id,
    subject:user.id,
    issuer:OIDC_ISSUER_URL || "supabase-userinfo",
    email:user.email || null,
    displayName:String(user?.user_metadata?.display_name || user?.user_metadata?.full_name || user?.email?.split("@")[0] || "用户").slice(0,40),
    avatarUrl:user?.user_metadata?.avatar_url || null,
    role,
    assuranceLevel:claims.aal === "aal2" ? "aal2" : claims.aal === "aal1" ? "aal1" : null,
    authenticationMethods:Array.isArray(claims.amr)
      ? claims.amr.filter(item => item?.method && Number.isFinite(Number(item.timestamp))).map(item => ({ method:String(item.method),timestamp:Number(item.timestamp) }))
      : [],
  };
}

async function optionalAuthenticateIdentity(req) {
  if (!req.headers.authorization && req.headers["x-zdy-presentation-demo"] !== "1") return null;
  return authenticateIdentity(req);
}

async function requestUserId(req) {
  return (await requestUser(req)).id;
}

async function requirePlatformAdmin(req) {
  assertPlatformAdmin(await authenticateIdentity(req));
  return requestUser(req);
}

async function findManagedStore(user) {
  return storeService.findManaged(user);
}

async function requireStoreManager(req) {
  const user = await requestUser(req);
  const store = await findManagedStore(user);
  if (!store) {
    throw Object.assign(new Error("请先开通店铺并通过平台审核后再管理商品"), { statusCode: 403 });
  }
  return { user, store };
}

async function resolvePurchasableSelection(productId, variantId, quantity) {
  if (configured.database) {
    const products = await supabaseRequest("products", {
      query: `?select=id,name,sku,base_price,cover_url,status&id=eq.${encodeURIComponent(productId)}&status=eq.active&limit=1`,
    });
    const product = products?.[0];
    if (!product) throw Object.assign(new Error("商品不存在或已下架"), { statusCode: 400 });
    const variants = await supabaseRequest("product_variants", {
      query: `?select=id,product_id,name,sku,attributes,price,stock&product_id=eq.${encodeURIComponent(productId)}`,
    });
    if (variants?.length && !variantId) throw Object.assign(new Error("请选择商品规格"), { statusCode: 400 });
    const variant = variantId ? variants?.find(item => item.id === String(variantId)) : null;
    if (variantId && !variant) throw Object.assign(new Error("商品规格不存在或已失效"), { statusCode: 400 });
    if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
    return { product, variant };
  }
  return null;
}

async function persistRecord(table, localCollection, record) {
  if (configured.database) {
    const rows = await supabaseRequest(table, { method: "POST", body: record });
    return rows?.[0] ?? record;
  }
  return writeLocalRecord(localCollection, record);
}

function imageFileInfo(contentType = "image/png") {
  const normalized = contentType.toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return { extension: "jpg", contentType: "image/jpeg" };
  if (normalized.includes("webp")) return { extension: "webp", contentType: "image/webp" };
  return { extension: "png", contentType: "image/png" };
}

function validateUploadedImage(bytes, contentType) {
  const isJpeg = contentType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = contentType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = contentType === "image/webp" && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (!isJpeg && !isPng && !isWebp) {
    throw Object.assign(new Error("图片内容与文件类型不匹配"), { statusCode: 400 });
  }
}

async function ensureProductAssetBucket() {
  const headers = { apikey:SUPABASE_SECRET_KEY, Authorization:`Bearer ${SUPABASE_SECRET_KEY}` };
  const current = await fetch(`${SUPABASE_URL}/storage/v1/bucket/${PRODUCT_ASSET_BUCKET}`, { headers });
  if (current.ok) return;
  if (current.status !== 404) throw new Error(`商品图片存储检查失败 (${current.status})`);

  const created = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: "POST",
    headers: { ...headers, "Content-Type":"application/json" },
    body: JSON.stringify({
      id: PRODUCT_ASSET_BUCKET,
      name: PRODUCT_ASSET_BUCKET,
      public: true,
      file_size_limit: 6 * 1024 * 1024,
      allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
    }),
  });
  if (!created.ok && created.status !== 409) throw new Error(`商品图片存储创建失败 (${created.status})`);
}

async function storeProductImage({ dataBase64, contentType }, storeId) {
  const normalizedContentType = String(contentType || "").toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(normalizedContentType)) {
    throw Object.assign(new Error("仅支持 JPG、PNG 或 WebP 图片"), { statusCode: 400 });
  }
  if (!dataBase64 || !/^[a-z0-9+/]+={0,2}$/i.test(dataBase64)) {
    throw Object.assign(new Error("图片数据格式不正确"), { statusCode: 400 });
  }
  const bytes = Buffer.from(dataBase64, "base64");
  if (!bytes.length || bytes.length > 6 * 1024 * 1024) {
    throw Object.assign(new Error("商品图片不能超过 6 MB"), { statusCode: 413 });
  }
  validateUploadedImage(bytes, normalizedContentType);
  const file = imageFileInfo(normalizedContentType);
  const objectPath = `stores/${storeId}/products/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${file.extension}`;

  if (configured.database) {
    await ensureProductAssetBucket();
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${PRODUCT_ASSET_BUCKET}/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
        "Content-Type": file.contentType,
      },
      body: bytes,
    });
    if (!response.ok) throw new Error(`商品图片上传失败 (${response.status})`);
    return { path:objectPath, url:`${SUPABASE_URL}/storage/v1/object/public/${PRODUCT_ASSET_BUCKET}/${objectPath}` };
  }

  const localName = `product-${crypto.randomUUID()}.${file.extension}`;
  await mkdir(generatedDir, { recursive:true });
  await writeFile(path.join(generatedDir, localName), bytes);
  return { path:`generated/${localName}`, url:`/generated/${localName}` };
}

const creationRepository = createCreationRepository({
  databaseConfigured: configured.database,
  persistRecord,
  readLocalDb,
  supabaseRequest,
});
const favoriteRepository = createFavoriteRepository({
  databaseConfigured: configured.database,
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
});
const creationService = createCreationService({
  creationRepository,
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
const favoriteService = createFavoriteService({
  favoriteRepository,
  now: () => new Date().toISOString(),
});
const cartRepository = createCartRepository({
  databaseConfigured: configured.database,
  readLocalDb,
  resolveRemoteSelection: resolvePurchasableSelection,
  supabaseRequest,
  writeLocalDb,
});
const cartService = createCartService({
  cartRepository,
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
const addressRepository = createAddressRepository({
  databaseConfigured: configured.database,
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
});
const addressService = createAddressService({
  addressRepository,
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
const orderRepository = createOrderRepository({
  createId: () => crypto.randomUUID(),
  databaseConfigured: configured.database,
  now: () => new Date().toISOString(),
  orderNumber: () => `OD${Date.now()}`,
  readLocalDb,
  supabaseRequest,
  withLocalOrderLock,
  writeLocalDb,
});
const notificationRepository = createNotificationRepository({
  databaseConfigured: configured.database,
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
});
const notificationService = createNotificationService({ notificationRepository });
const storeRepository = createStoreRepository({
  databaseConfigured: configured.database,
  localAdapterAllowed: isLocalAdapterAllowed(APP_RUNTIME_MODE),
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
});
const storeService = createStoreService({
  createId: () => crypto.randomUUID(),
  createSlug: () => `store-${crypto.randomBytes(6).toString("hex")}`,
  notificationRepository,
  now: () => new Date().toISOString(),
  storeRepository,
});
const catalogRepository = createCatalogRepository({
  databaseConfigured: configured.database,
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
  writeLocalProducts,
});
const objectStorage = createObjectStorage({ storeProductImage });
const providerAiEngine = createProviderAiEngine({
  imageProvider:IMAGE_AI_PROVIDER === "doubao" ? "doubao" : "openai",
  imageModel:selectedImageModel,
  imageEndpoint:DOUBAO_IMAGE_ENDPOINT,
  imageApiKey:IMAGE_AI_PROVIDER === "doubao" ? DOUBAO_API_KEY : OPENAI_API_KEY,
  imageSize:DOUBAO_IMAGE_SIZE,
  imageWatermark:DOUBAO_IMAGE_WATERMARK,
  openAiQuality:OPENAI_IMAGE_QUALITY,
  textEndpoint:DOUBAO_RESPONSES_ENDPOINT,
  textModel:DOUBAO_TEXT_MODEL,
  textApiKey:DOUBAO_API_KEY,
  timeoutMs:AI_IMAGE_TIMEOUT_MS,
  allowDemo:PRESENTATION_DEMO_ENABLED,
});
const paymentGateway = createUnconfiguredPaymentGateway();
const refundGateway = createStripeRefundGateway(process.env);
const alertDeliveryEngine = createAlertDeliveryEngine(process.env);
const productAssetStorage = createProductAssetStorage(process.env);
const catalogService = createCatalogService({
  catalogRepository,
  createId: () => crypto.randomUUID(),
  createSku: () => `SKU-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
  notificationRepository,
  now: () => new Date().toISOString(),
  objectStorage,
});
const publicCatalogService = postgresRuntime
  ? createPublicCatalogService(createPostgresCatalogReadRepository(postgresRuntime.database))
  : null;
const accountService = postgresRuntime
  ? createAccountService(createPostgresAccountRepository(postgresRuntime.database))
  : null;
const merchantCatalogService = postgresRuntime
  ? createMerchantCatalogService(createPostgresMerchantCatalogRepository(postgresRuntime.database))
  : null;
const productGovernanceRepository = postgresRuntime
  ? createPostgresProductGovernanceRepository(postgresRuntime.database)
  : null;
const productGovernanceService = productGovernanceRepository
  ? createProductGovernanceService(productGovernanceRepository)
  : null;
const productAssetService = productGovernanceRepository
  ? createProductAssetService(productGovernanceRepository,productAssetStorage)
  : null;
const aiGenerationService = createAiGenerationService(
  postgresRuntime
    ? createPostgresAiGenerationRepository(postgresRuntime.database)
    : createMemoryAiGenerationRepository(),
  providerAiEngine,
);
const commerceService = postgresRuntime
  ? createCommerceService(createPostgresCommerceRepository(postgresRuntime.database))
  : null;
const contentCommunityService = postgresRuntime
  ? createContentCommunityService(createPostgresContentRepository(postgresRuntime.database))
  : null;
const afterSalesService = postgresRuntime
  ? createAfterSalesService(createPostgresAfterSalesRepository(postgresRuntime.database),refundGateway)
  : null;
const settlementService = postgresRuntime
  ? createSettlementService(createPostgresSettlementRepository(postgresRuntime.database))
  : null;
const platformGovernanceRepository = postgresRuntime
  ? createPostgresPlatformGovernanceRepository(postgresRuntime.database)
  : null;
const platformGovernanceService = platformGovernanceRepository
  ? createPlatformGovernanceService(platformGovernanceRepository)
  : null;
const observabilityService = postgresRuntime && platformGovernanceRepository
  ? createObservabilityService(createPostgresObservabilityRepository(postgresRuntime.database),platformGovernanceRepository,alertDeliveryEngine,{deploymentScope:DEPLOYMENT_SCOPE,releaseSha:APP_RELEASE_SHA||null})
  : null;
const orderService = createOrderService({
  createId: () => crypto.randomUUID(),
  notificationRepository,
  now: () => new Date().toISOString(),
  orderRepository,
});
const dispatchApiRoute = createRouter([
  createSystemRoutes(async () => ({
    ok: true,
    runtimeMode: APP_RUNTIME_MODE,
    configured,
    languageProvider: "doubao",
    languageModel: DOUBAO_TEXT_MODEL,
    imageProvider: IMAGE_AI_PROVIDER,
    imageModel: selectedImageModel,
    paymentConfigured: paymentGateway.configured,
    refundConfigured: refundGateway.configured,
    alertDelivery: alertDeliveryEngine.state,
    objectStorage: { configured:productAssetStorage.configured,provider:productAssetStorage.provider },
    apiContractVersion: API_CONTRACT_VERSION,
    apiContractCount: apiContracts.length,
    releaseSha: APP_RELEASE_SHA || null,
    expectedSchemaVersion: APP_SCHEMA_VERSION || null,
    postgres: postgresRuntime
      ? await postgresRuntime.health()
      : { configured:false,reachable:false,database:null,latencyMs:null },
  })),
  ...(accountService ? [createAccountRoutes({
    service:accountService,
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  ...(merchantCatalogService ? [createMerchantCatalogRoutes({
    service:merchantCatalogService,
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  ...(productGovernanceService ? [createProductGovernanceRoutes({
    service:productGovernanceService,
    assetService:productAssetService,
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  createAiGenerationRoutes({ service:aiGenerationService,authenticate:authenticateIdentity,readJsonBody,send }),
  ...(commerceService ? [createCommerceRoutes({ service:commerceService,authenticate:authenticateIdentity,readJsonBody,send })] : []),
  ...(contentCommunityService ? [createContentCommunityRoutes({ service:contentCommunityService,authenticate:authenticateIdentity,optionalAuthenticate:optionalAuthenticateIdentity,readJsonBody,send })] : []),
  ...(afterSalesService ? [createAfterSalesRoutes({service:afterSalesService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(settlementService ? [createSettlementRoutes({service:settlementService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(platformGovernanceService ? [createPlatformGovernanceRoutes({service:platformGovernanceService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(observabilityService ? [createObservabilityRoutes({service:observabilityService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(publicCatalogService ? [createPublicCatalogRoutes(publicCatalogService,send)] : []),
  ...(PRESENTATION_DEMO_ENABLED ? [
    createCreationRoutes({ creationService, requestUserId }),
    createFavoriteRoutes({ favoriteService, requestUserId }),
    createCartRoutes({ cartService, requestUserId }),
    createAddressRoutes({ addressService, requestUserId }),
    createOrderRoutes({ orderService, requestUserId }),
    createOrderManagementRoutes({ orderService, requirePlatformAdmin, requireStoreManager }),
    createNotificationRoutes({ notificationService, requestUserId }),
    createStoreRoutes({ requirePlatformAdmin, requestUserId, storeService }),
    createCatalogRoutes({ catalogService, requestUser, requirePlatformAdmin, requireStoreManager, storeService }),
  ] : []),
]);

async function handle(req, res) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (await dispatchApiRoute({ req, res, url })) return;
  return send(res, 404, { message: "接口不存在" });
}

let aiWorkerTimer = null;
let observabilityTimer = null;
let aiWorkerBusy = false;
let aiWorkerLastHeartbeat = 0;
function startInlineAiWorker() {
  if (String(process.env.AI_INLINE_WORKER || "true").toLowerCase() === "false") return;
  const pollMs = Math.max(250, Number(process.env.AI_WORKER_POLL_MS || 1000));
  const workerId = String(process.env.AI_WORKER_ID || `api-${process.pid}`);
  const tick = async () => {
    if (aiWorkerBusy) return;
    aiWorkerBusy = true;
    try {
      if (Date.now() - aiWorkerLastHeartbeat >= 15_000) {
        await aiGenerationService.heartbeat(workerId);
        aiWorkerLastHeartbeat = Date.now();
      }
      await aiGenerationService.processNext(workerId, 90);
    }
    catch (error) { apiLogger.warn("ai_generation_worker_job_failed", { workerId,error }); }
    finally { aiWorkerBusy = false; }
  };
  void aiGenerationService.recoverStale(new Date(Date.now() - 120_000).toISOString()).catch(error => apiLogger.warn("ai_generation_recovery_failed", { error }));
  aiWorkerTimer = setInterval(() => void tick(), pollMs);
  aiWorkerTimer.unref();
}

function startObservabilityWorker(){if(!observabilityService||String(process.env.OBSERVABILITY_INLINE_WORKER||"true").toLowerCase()==="false")return;const interval=Math.max(15_000,Number(process.env.OBSERVABILITY_INTERVAL_MS||60_000)),workerId=`observability-${process.pid}`;const tick=()=>observabilityService.evaluateAndDeliver(workerId).catch(error=>apiLogger.warn("observability_worker_failed",{error}));void tick();observabilityTimer=setInterval(()=>void tick(),interval);observabilityTimer.unref();}

export async function startServer() {
  const migrationResult = postgresRuntime
    ? await postgresRuntime.initialize()
    : { applied:[],current:[] };
  const databaseSchemaVersion = migrationResult.current.at(-1) || null;
  const runtime = createApiServer({
    port: PORT,
    appOrigin: process.env.APP_ORIGIN,
    appEnv: process.env.APP_ENV,
    nodeEnv: process.env.NODE_ENV,
    trustedProxyHops: TRUST_PROXY_HOPS,
    rateLimitWindowMs: API_RATE_LIMIT_WINDOW_MS,
    rateLimitMax: API_RATE_LIMIT_MAX,
    writeRateLimitMax: API_WRITE_RATE_LIMIT_MAX,
    shutdownTimeoutMs: API_SHUTDOWN_TIMEOUT_MS,
    logger: apiLogger,
    hooks: { initializeRequestContext,send,sendError },
    dispatch: handle,
    readiness: async () => {
      const postgresHealth = postgresRuntime ? await postgresRuntime.health() : null;
      const schemaCompatible = APP_SCHEMA_VERSION
        ? databaseSchemaVersion === APP_SCHEMA_VERSION
        : null;
      const workerRelease = postgresRuntime && APP_RELEASE_SHA
        ? (await postgresRuntime.database.query(`select count(*) filter(where heartbeat_at>now()-interval '2 minutes')::int fresh,count(*) filter(where heartbeat_at>now()-interval '2 minutes' and release_sha is distinct from $2)::int incompatible from ai_worker_heartbeats where deployment_scope=$1`,[DEPLOYMENT_SCOPE,APP_RELEASE_SHA])).rows[0]
        : null;
      const workerReleaseCompatible = workerRelease
        ? Number(workerRelease.fresh) > 0 && Number(workerRelease.incompatible) === 0
        : null;
      const alertDeliveryCompatible = !REQUIRE_ALERT_DELIVERY || alertDeliveryEngine.state.ready;
      const ok = (!postgresHealth || postgresHealth.reachable)
        && schemaCompatible !== false
        && workerReleaseCompatible !== false
        && alertDeliveryCompatible;
      return {
        ok,
        status: !postgresHealth || postgresHealth.reachable
          ? schemaCompatible === false ? "schema_version_mismatch"
            : workerReleaseCompatible === false ? "worker_release_mismatch"
              : !alertDeliveryCompatible ? "alert_delivery_unavailable" : "ready"
          : "database_unavailable",
        details: {
          releaseSha: APP_RELEASE_SHA || null,
          expectedSchemaVersion: APP_SCHEMA_VERSION || null,
          databaseSchemaVersion,
          schemaCompatible,
          workerReleaseCompatible,
          alertDelivery:alertDeliveryEngine.state,
          alertDeliveryRequired:REQUIRE_ALERT_DELIVERY,
          postgres: postgresHealth,
        },
      };
    },
    closeResources: async () => {
      if (aiWorkerTimer) { clearInterval(aiWorkerTimer);aiWorkerTimer=null; }
      if (observabilityTimer) { clearInterval(observabilityTimer);observabilityTimer=null; }
      await (postgresRuntime?.close() ?? Promise.resolve());
    },
  });
  try {
    await runtime.start();
    startInlineAiWorker();
    startObservabilityWorker();
  } catch (error) {
    await runtime.shutdown("startup_failure");
    throw error;
  }
  const shutdown = signal => {
    void runtime.shutdown(signal).catch(error => {
      apiLogger.error("server_shutdown_failed", { signal,error });
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  apiLogger.info("runtime_configured", {
    runtimeMode: APP_RUNTIME_MODE,
    imageProvider: IMAGE_AI_PROVIDER,
    imageConfigured: configured.image,
    legacyDatabaseConfigured: configured.database,
    postgresConfigured: configured.postgres,
    paymentConfigured: paymentGateway.configured,
    alertDeliveryReady: alertDeliveryEngine.state.ready,
    apiContractVersion: API_CONTRACT_VERSION,
    releaseSha: APP_RELEASE_SHA || null,
    databaseSchemaVersion,
  });
  return runtime.server;
}
