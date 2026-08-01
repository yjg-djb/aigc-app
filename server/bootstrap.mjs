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
import { createAiRoutes } from "./api/routes/ai-routes.mjs";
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
import { createObjectStorage } from "./engines/object-storage.mjs";
import { createAiEngine } from "./engines/ai-engine.mjs";
import { createUnconfiguredPaymentGateway } from "./engines/payment-gateway.mjs";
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
const DOUBAO_API_KEY = String(process.env.DOUBAO_API_KEY || "").trim();
const DOUBAO_RESPONSES_ENDPOINT = process.env.DOUBAO_RESPONSES_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/responses";
const DOUBAO_TEXT_MODEL = process.env.DOUBAO_TEXT_MODEL || "doubao-seed-2-1-pro-260628";
const AI_TEXT_TIMEOUT_MS = Number(process.env.AI_TEXT_TIMEOUT_MS || 45000);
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
const ASSET_BUCKET = process.env.AI_ASSET_BUCKET || "ai-assets";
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

if (requiresCloudDatabase(APP_RUNTIME_MODE) && !configured.database && !configured.postgres) {
  throw new Error(`${APP_RUNTIME_MODE} 运行模式必须配置 DATABASE_URL 或 Supabase 数据库连接`);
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

async function assertProjectOwner(projectId, userId) {
  if (!projectId || !configured.database) return;
  const rows = await supabaseRequest("creation_projects", {
    query: `?select=id&id=eq.${encodeURIComponent(projectId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
  });
  if (!rows?.length) {
    throw Object.assign(new Error("创作项目不存在或无权访问"), { statusCode: 403 });
  }
}

async function resolveImage(input) {
  if (!input) return null;
  if (input.startsWith("data:")) {
    const match = input.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) throw new Error("参考图片格式无效");
    return { bytes: Buffer.from(match[2], "base64"), type: match[1], name: "reference.png" };
  }
  if (/^https?:\/\//i.test(input)) {
    const response = await fetch(input);
    if (!response.ok) throw new Error("无法读取模板图片");
    return { bytes: Buffer.from(await response.arrayBuffer()), type: response.headers.get("content-type") || "image/jpeg", name: "template.jpg" };
  }
  const localPath = path.resolve(rootDir, "public", input.replace(/^\/+/, ""));
  const publicRoot = path.resolve(rootDir, "public");
  if (!localPath.startsWith(publicRoot) || !existsSync(localPath)) throw new Error("模板图片不存在");
  return { bytes: await readFile(localPath), type: localPath.endsWith(".png") ? "image/png" : "image/jpeg", name: path.basename(localPath) };
}

function attributeText(attributes = {}) {
  return Object.entries(attributes).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`).join("; ");
}

function productPrompt(input) {
  return `Create a premium, photorealistic product design based on the supplied template. Preserve the product category and functional structure. Product: ${input.title}; category: ${input.productType}; designer request: ${input.prompt || "refine the original design"}; selected attributes: ${attributeText(input.attributes)}. Clean studio lighting, true materials, centered product, high-end customization presentation, no text, no logo, no watermark.`;
}

function scenePrompt(input) {
  return `Create a premium lifestyle presentation scene for this exact product. Preserve its shape, colors, materials and recognizable design. Product: ${input.title}; category: ${input.productType}. ${input.prompt || "Show a realistic model or usage scene with natural light and restrained editorial styling."} Mobile portrait composition, full product visible, high-end lifestyle campaign, no text, no logo, no watermark.`;
}

function designerProfile(productType = "") {
  if (/服装|滑雪服|滑雪裤/.test(productType)) return {
    role: "专业服装设计师",
    focus: "从人物气质与使用场景出发，处理廓形比例、结构分割、面料垂感、配色节奏、功能细节与穿着完整性",
    elements: ["用廓形与比例表达人物气质", "以结构分割建立专属配色节奏", "把个人符号藏入袖口、领口或局部工艺"],
  };
  if (/戒指|项链|手链|耳饰|珠宝/.test(productType)) return {
    role: "专业珠宝设计师",
    focus: "处理佩戴比例、核心造型、宝石或金属关系、表面工艺、象征含义、舒适度与可制造性",
    elements: ["用主石或核心轮廓承载故事象征", "通过金属表面与层次控制佩戴气质", "把专属信息转化为克制的结构细节"],
  };
  if (/箱包/.test(productType)) return {
    role: "专业箱包设计师",
    focus: "处理包体结构、容量分区、背负比例、五金语言、面料组合与可识别的细节系统",
    elements: ["用包体比例建立独特轮廓", "让五金与肩带形成统一设计语言", "把专属符号融入包牌、内衬或结构接缝"],
  };
  if (/滑雪板|滑雪头盔|运动/.test(productType)) return {
    role: "专业运动装备设计师",
    focus: "在安全与性能约束内处理结构功能区、运动视认性、动态图形、材质耐久与个人识别系统",
    elements: ["用整体图形建立高速运动中的辨识度", "让视觉元素避开并顺应核心功能区", "以材质对比和编号系统形成个人装备语言"],
  };
  return {
    role: "专业工业产品设计师",
    focus: "从使用场景出发处理造型比例、CMF、功能结构、人机体验、识别细节与可生产性",
    elements: ["用整体造型建立第一眼识别度", "让个性化视觉顺应产品结构与功能区", "以材质对比和局部细节形成设计记忆点"],
  };
}

function fallbackDesignConcepts(input, combinedPrompt, colors = []) {
  const productType = String(input.productType || "");
  const title = input.title || "当前产品";
  const seeds = /服装|滑雪服|滑雪裤/.test(productType)
    ? [
        { title:"结构签名", summary:"用不对称廓形与结构分割表达克制的力量感。", keywords:["立体剪裁","不对称分割","克制力量"], palette:colors.length ? colors : ["雪白","炭黑"], moves:["建立不对称斜向分割", "用压胶线强化身体动势", "以微收侧缝改善穿着比例"] },
        { title:"故事暗纹", summary:"把重要经历变成近看才发现的面料纹理与工艺细节。", keywords:["叙事纹样","同色层次","低调纪念"], palette:colors.length ? colors : ["雾白","岩灰","深墨黑"], moves:["将故事转译为抽象暗纹", "用同色异材质建立层次", "把纪念符号藏入内衬或袖口"] },
        { title:"功能图腾", summary:"让功能结构、识别色与个人符号组成完整的运动视觉系统。", keywords:["机能模块","动态识别","个人图腾"], palette:colors.length ? colors : ["炭黑","冰蓝","反光银"], moves:["围绕功能区组织模块化色块", "用反光细节建立动态识别", "把专属符号发展为连续视觉系统"] },
      ]
    : /戒指|项链|手链|耳饰|珠宝/.test(productType)
      ? [
          { title:"隐喻轮廓", summary:"把故事提炼成一眼可识别、但不直白的核心造型。", keywords:["抽象象征","雕塑轮廓","克制留白"], palette:colors.length ? colors : ["月光银","暖金"], moves:["以核心轮廓承载故事隐喻", "用负空间形成视觉记忆", "控制佩戴比例保持日常舒适"] },
          { title:"材质叙事", summary:"通过金属、宝石或表面肌理的关系表达情绪变化。", keywords:["材质对话","细腻层次","情绪光泽"], palette:colors.length ? colors : ["雾银","香槟金","夜蓝"], moves:["用两种表面工艺形成明暗对话", "以局部宝石色承载情绪重点", "让触感细节参与故事表达"] },
          { title:"私密印记", summary:"把名字、日期或共同记忆藏进结构，成为只有佩戴者知道的细节。", keywords:["隐藏信息","结构刻印","私人纪念"], palette:colors.length ? colors : ["黑银","玫瑰金"], moves:["将文字转译为结构节奏", "把日期藏入内圈或背面", "以可触摸细节强化私人连接"] },
        ]
      : [
          { title:"结构识别", summary:"用整体造型和结构比例建立第一眼辨识度。", keywords:["独特轮廓","结构秩序","精密感"], palette:colors.length ? colors : ["雾白","炭黑"], moves:["重组主次结构比例", "用连续线条统一外观", "在操作区域保留清晰层级"] },
          { title:"材质对比", summary:"通过软硬、哑光与光泽的材料关系形成高级个性。", keywords:["CMF设计","触感层次","高级克制"], palette:colors.length ? colors : ["岩灰","银色","深黑"], moves:["建立主辅材质对比", "用表面工艺划分功能层级", "控制高光区域形成视觉焦点"] },
          { title:"个人系统", summary:"把专属符号发展成贯穿产品的完整识别系统。", keywords:["专属符号","视觉系统","细节记忆"], palette:colors.length ? colors : ["深墨黑","冰蓝","亮银"], moves:["将个人符号模块化", "沿产品结构重复视觉节奏", "在关键交互点设置记忆细节"] },
        ];
  return seeds.map((concept, index) => ({
    id:`direction-${index + 1}`,
    title:concept.title,
    summary:concept.summary,
    keywords:concept.keywords,
    palette:concept.palette,
    designMoves:concept.moves,
    generationPrompt:`以“${concept.title}”为设计方向，将用户关于“${combinedPrompt}”的想法转化为${title}。${concept.moves.join("；")}。保留真实功能与产品结构，形成完整、鲜明、可生产的专业设计语言，避免简单换色和贴图。`,
  }));
}

function guideFallback(input = {}) {
  const prompt = String(input.prompt || "").trim();
  const userIdeas = [
    ...(Array.isArray(input.history)
      ? input.history.filter(item => item?.role === "user").map(item => String(item?.content || "").trim())
      : []),
    prompt,
  ].filter(Boolean);
  const combinedPrompt = userIdeas.join(" ");
  const title = input.title || "当前产品";
  const designer = designerProfile(input.productType);
  const colors = ["黑白", "白蓝", "冰蓝", "银色", "金色", "玫瑰金", "红色", "绿色", "大地色", "低饱和", "高对比"]
    .filter(color => combinedPrompt.includes(color));
  const personalization = ["名字", "缩写", "日期", "编号", "照片", "宠物", "故事", "纪念符号"]
    .filter(detail => combinedPrompt.includes(detail.replace("符号", "")));
  const useCase = /送|礼物/.test(combinedPrompt)
    ? "送给重要的人"
    : /纪念|故事|经历/.test(combinedPrompt)
      ? "纪念一段重要经历"
      : /滑雪|运动|户外/.test(combinedPrompt)
        ? "运动与户外使用"
        : /日常|通勤|每天/.test(combinedPrompt)
          ? "日常使用"
          : "";
  const styleMatches = ["极简", "复古", "机能", "温柔", "克制", "大胆", "有力量", "轻松", "有趣", "高级", "街头"]
    .filter(style => combinedPrompt.includes(style));
  const style = styleMatches.join("、");
  const hasFeeling = Boolean(style || colors.length);
  const hasMeaning = Boolean(useCase || personalization.length || combinedPrompt.length >= 28);
  const enoughDetail = userIdeas.length >= 2 || (hasFeeling && hasMeaning);
  const missingField = !useCase ? "use_case" : !hasFeeling ? "style" : "personalization";
  const lastIdea = userIdeas[userIdeas.length - 1] || "你的想法";
  const ideaSummary = lastIdea.length > 42 ? `${lastIdea.slice(0, 42)}…` : lastIdea;
  const nextQuestion = missingField === "use_case"
    ? "这件产品主要为谁而做，或者你希望在什么时刻使用它？"
    : missingField === "style"
      ? "如果把它当成一种气质，你希望它更温柔克制、轻松有趣，还是大胆有力量？"
      : "有没有一个名字、日期或只有你明白的符号，值得藏进设计里？";
  const concepts = fallbackDesignConcepts(input, combinedPrompt, colors);
  return {
    mode: "demo",
    status: enoughDetail ? "ready_to_generate" : "needs_clarification",
    reply: enoughDetail
      ? `我理解了：你想把“${ideaSummary}”变成一件真正属于你的「${title}」。我会保留实用结构，把故事和气质放进看得见的细节里。`
      : `我听见你最在意的是“${ideaSummary}”。先不急着谈专业参数，我们把它为什么重要说清楚，设计才会更像你。`,
    nextQuestion: enoughDetail ? "" : nextQuestion,
    missingFields: enoughDetail ? [] : [missingField],
    brief: {
      theme: ideaSummary,
      style: style || (enoughDetail ? "克制、耐看、有个人辨识度" : ""),
      colors,
      personalization,
      useCase,
      constraints: ["保留产品基础功能", "个性化细节需要可生产"],
      designElements: designer.elements,
    },
    concepts: enoughDetail ? concepts : [],
    generationPrompt: enoughDetail
      ? `将用户关于“${combinedPrompt}”的想法转化为${title}的个性化产品设计。保留产品品类、基础结构与真实使用功能；把情感含义转译为配色、材质、纹样和可生产细节；视觉克制、材质真实、主体完整、精品定制质感。`
      : "",
  };
}

function extractResponseText(payload) {
  if (typeof payload?.output_text === "string") return payload.output_text;
  const chunks = [];
  for (const item of payload?.output || []) {
    for (const content of item?.content || []) {
      if (typeof content?.text === "string") chunks.push(content.text);
      if (typeof content?.output_text === "string") chunks.push(content.output_text);
    }
  }
  return chunks.join("\n").trim();
}

function parseJsonObject(text) {
  const normalized = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = normalized.indexOf("{");
  const end = normalized.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI 未返回结构化引导结果");
  return JSON.parse(normalized.slice(start, end + 1));
}

function stringList(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === "string" && item.trim()).map(item => item.trim()).slice(0, 8) : [];
}

function normalizeDesignConcepts(value, fallbacks) {
  const normalized = Array.isArray(value) ? value.slice(0, 3).flatMap((concept, index) => {
    if (!concept || typeof concept !== "object") return [];
    const fallback = fallbacks[index] || fallbacks[0];
    const title = String(concept.title || "").trim();
    const summary = String(concept.summary || "").trim();
    if (!title || !summary) return [];
    const designMoves = stringList(concept.design_moves || concept.designMoves);
    return [{
      id:String(concept.id || `direction-${index + 1}`),
      title,
      summary,
      keywords:stringList(concept.keywords),
      palette:stringList(concept.palette),
      designMoves:designMoves.length ? designMoves : fallback.designMoves,
      generationPrompt:String(concept.generation_prompt || concept.generationPrompt || fallback.generationPrompt).trim(),
    }];
  }) : [];
  const usedIds = new Set(normalized.map(concept => concept.id));
  return [...normalized, ...fallbacks.filter(concept => !usedIds.has(concept.id))].slice(0, 3);
}

function normalizeGuideResult(result, input, responseId) {
  const fallback = guideFallback(input);
  const brief = result?.brief && typeof result.brief === "object" ? result.brief : {};
  const status = result?.status === "ready_to_generate" ? "ready_to_generate" : "needs_clarification";
  const designElements = stringList(brief.design_elements || brief.designElements);
  const concepts = normalizeDesignConcepts(result?.concepts, fallback.concepts);
  return {
    mode: "live",
    status,
    reply: String(result?.reply || fallback.reply).trim(),
    nextQuestion: status === "ready_to_generate" ? "" : String(result?.next_question || result?.nextQuestion || fallback.nextQuestion).trim(),
    missingFields: stringList(result?.missing_fields || result?.missingFields),
    brief: {
      theme: String(brief.theme || "").trim(),
      style: String(brief.style || "").trim(),
      colors: stringList(brief.colors),
      personalization: stringList(brief.personalization),
      useCase: String(brief.use_case || brief.useCase || "").trim(),
      constraints: stringList(brief.constraints),
      designElements: designElements.length ? designElements : fallback.brief.designElements,
    },
    concepts: status === "ready_to_generate" ? concepts : [],
    generationPrompt: status === "ready_to_generate" ? String(result?.generation_prompt || result?.generationPrompt || fallback.generationPrompt).trim() : "",
    responseId: responseId || undefined,
  };
}

async function guideProductDesign(input = {}) {
  if (!configured.language) {
    if (PRESENTATION_DEMO_ENABLED) return guideFallback(input);
    throw Object.assign(new Error("AI 设计引导服务尚未配置"), { statusCode:503 });
  }
  const designer = designerProfile(input.productType);
  const history = Array.isArray(input.history)
    ? input.history.slice(-10).map(item => `${item.role === "assistant" ? "AI" : "用户"}：${String(item.content || "").trim()}`).filter(Boolean).join("\n")
    : "";
  const instruction = `你是用户身边耐心、有审美、懂生产的个性化产品共创设计师。你的任务不是审问用户或输出设计报告，而是先理解这个想法为什么对用户重要，再把它逐步翻译成看得见、可修改、可生产的产品方向。

你的当前专业角色：${designer.role}
这个品类的专业工作重点：${designer.focus}

工作规则：
1. 每次先用一句自然的话复述你听到的真实意图、感受或故事，让用户确认“你理解我”，不要使用“已整理”“信息足够”“参数”等机械措辞。
2. 把用户的生活语言翻译为设计语言，写入 brief：theme 是核心表达，use_case 是为谁/何时使用，style 是希望呈现的气质，colors 和 personalization 是可见细节。
3. 只在缺少会明显改变成品方向的信息时追问；每轮最多问一个问题，不重复已回答内容。优先级依次为：为谁或使用场景、希望的感觉、专属符号/颜色。
4. 用户已经回答两轮，或已经表达“意义/场景”和“感觉/视觉偏好”时，应使用 ready_to_generate，不要让对话变成问卷。
5. 用户说“不知道”或表达模糊时，reply 要给出 2–3 个贴近其故事的可视化方向，next_question 让用户轻松选择。
6. brief.design_elements 必须给出 2–4 条针对当前品类的专业设计动作；不能只写“换颜色、加名字”，要体现结构、比例、材质、布局或工艺上的设计判断。
7. status 为 ready_to_generate 时必须输出恰好 3 个 concepts。三个概念要共享用户核心故事，但在结构方法、视觉语言或材质工艺上明显不同，不能只是换配色。每个概念包含名称、简述、3 个关键词、2–4 个配色、3 个专业设计动作，以及可独立生成图片的 generation_prompt。
8. 每个 concept.generation_prompt 必须把情感含义转译为具体的配色、材质、纹样、布局和至少三个有辨识度的设计细节，同时保留模板品类、基础结构与真实功能。方案应有鲜明个性和完整设计语言，避免普通电商款、简单换色或贴图感。
9. 回复使用简短、温暖、自然的中文，始终从“这件产品如何更像用户”出发，不替用户武断决定。
10. 只输出一个 JSON 对象，不要 Markdown，不要额外解释。

JSON 格式：
{"status":"needs_clarification|ready_to_generate","reply":"一句简洁总结","next_question":"缺失时只问一个问题，否则为空","missing_fields":[],"brief":{"theme":"","style":"","colors":[],"personalization":[],"use_case":"","constraints":[],"design_elements":[]},"concepts":[{"id":"direction-1","title":"4到8字名称","summary":"概念核心","keywords":[],"palette":[],"design_moves":[],"generation_prompt":"独立完整的生图提示"}],"generation_prompt":"三个概念的共同基础提示"}

当前模板：${input.title || "未命名模板"}
产品品类：${input.productType || "未指定"}
模板来源：${input.source || "平台模板"}
已选属性：${attributeText(input.attributes)}
历史对话：${history || "无"}
用户本轮输入：${String(input.prompt || "").trim() || "无"}`;
  const content = [];
  if (/^https:\/\//i.test(input.sourceImageUrl || "")) content.push({ type: "input_image", image_url: input.sourceImageUrl });
  content.push({ type: "input_text", text: instruction });
  const response = await fetch(DOUBAO_RESPONSES_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${DOUBAO_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: DOUBAO_TEXT_MODEL,
      input: [{ role: "user", content }],
      thinking: { type: "disabled" },
      max_output_tokens: 2800,
      temperature: 0.45,
      store: false,
    }),
    signal: AbortSignal.timeout(AI_TEXT_TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || payload?.message || `Doubao guide failed (${response.status})`);
  try {
    return normalizeGuideResult(parseJsonObject(extractResponseText(payload)), input, payload?.id);
  } catch (error) {
    if (PRESENTATION_DEMO_ENABLED) {
      console.warn(`[atelier-api] demo guide fallback: ${error instanceof Error ? error.message : "invalid structured response"}`);
      return guideFallback(input);
    }
    throw Object.assign(new Error("AI 设计引导返回了无效结果"), { statusCode:502, cause:error });
  }
}

async function callOpenAIImage({ prompt, images }) {
  if (!configured.openai) return null;
  let response;
  if (images.length) {
    const form = new FormData();
    form.set("model", OPENAI_IMAGE_MODEL);
    form.set("prompt", prompt);
    form.set("size", "1024x1536");
    form.set("quality", OPENAI_IMAGE_QUALITY);
    images.forEach((image, index) => form.append("image[]", new Blob([image.bytes], { type: image.type }), `${index}-${image.name}`));
    response = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
      body: form,
    });
  } else {
    response = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: OPENAI_IMAGE_MODEL, prompt, size: "1024x1536", quality: OPENAI_IMAGE_QUALITY }),
    });
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload?.error?.message || `AI 生成失败 (${response.status})`);
  const b64 = payload?.data?.[0]?.b64_json;
  if (!b64) throw new Error("AI 未返回图片");
  return {
    bytes: Buffer.from(b64, "base64"),
    contentType: "image/png",
    model: OPENAI_IMAGE_MODEL,
    provider: "openai",
  };
}

function imageDataUrl(image) {
  return `data:${image.type || "image/jpeg"};base64,${image.bytes.toString("base64")}`;
}

async function callDoubaoImage({ prompt, images }) {
  if (!configured.doubao) return null;
  const body = {
    model: DOUBAO_IMAGE_MODEL,
    prompt,
    response_format: "url",
    size: DOUBAO_IMAGE_SIZE,
    stream: false,
    watermark: DOUBAO_IMAGE_WATERMARK,
  };
  if (images.length === 1) body.image = imageDataUrl(images[0]);
  if (images.length > 1) body.image = images.map(imageDataUrl);

  const response = await fetch(DOUBAO_IMAGE_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DOUBAO_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(AI_IMAGE_TIMEOUT_MS),
  });
  const responseText = await response.text();
  let payload;
  try {
    payload = JSON.parse(responseText);
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new Error(payload?.error?.message || payload?.message || `Doubao image generation failed (${response.status})`);
  }

  const item = payload?.data?.[0];
  if (item?.b64_json) {
    return {
      bytes: Buffer.from(item.b64_json, "base64"),
      contentType: "image/jpeg",
      model: payload?.model || DOUBAO_IMAGE_MODEL,
      provider: "doubao",
    };
  }
  if (!item?.url || !/^https:\/\//i.test(item.url)) {
    throw new Error("Doubao image generation returned no usable image URL");
  }

  const imageResponse = await fetch(item.url);
  if (!imageResponse.ok) throw new Error(`Unable to download generated image (${imageResponse.status})`);
  return {
    bytes: Buffer.from(await imageResponse.arrayBuffer()),
    contentType: imageResponse.headers.get("content-type") || "image/jpeg",
    model: payload?.model || DOUBAO_IMAGE_MODEL,
    provider: "doubao",
  };
}

async function callImageModel(input) {
  if (IMAGE_AI_PROVIDER === "doubao") return callDoubaoImage(input);
  if (IMAGE_AI_PROVIDER === "openai") return callOpenAIImage(input);
  throw new Error(`Unsupported image AI provider: ${IMAGE_AI_PROVIDER}`);
}

function imageFileInfo(contentType = "image/png") {
  const normalized = contentType.toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return { extension: "jpg", contentType: "image/jpeg" };
  if (normalized.includes("webp")) return { extension: "webp", contentType: "image/webp" };
  return { extension: "png", contentType: "image/png" };
}

async function storeGeneratedImage(bytes, folder, id, generatedContentType) {
  const file = imageFileInfo(generatedContentType);
  const objectPath = `${folder}/${id}.${file.extension}`;
  if (configured.database) {
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${ASSET_BUCKET}/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
        "Content-Type": file.contentType,
        "x-upsert": "true",
      },
      body: bytes,
    });
    if (!response.ok) throw new Error(`素材上传失败 (${response.status})`);
    return `${SUPABASE_URL}/storage/v1/object/public/${ASSET_BUCKET}/${objectPath}`;
  }
  await mkdir(generatedDir, { recursive: true });
  await writeFile(path.join(generatedDir, `${id}.${file.extension}`), bytes);
  return `/generated/${id}.${file.extension}`;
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

async function generateAsset(input, kind, userId) {
  const id = crypto.randomUUID();
  const projectId = input.projectId || input.project_id || null;
  await assertProjectOwner(projectId, userId);
  const images = [];
  const reference = await resolveImage(input.referenceImage).catch(() => null);
  if (reference) images.push(reference);
  const productImageUrls = kind === "scene" && Array.isArray(input.productImageUrls) && input.productImageUrls.length
    ? input.productImageUrls.slice(0, 4)
    : [input.sourceImageUrl];
  for (const imageUrl of productImageUrls) {
    const resolved = await resolveImage(imageUrl).catch(() => null);
    if (resolved) images.push(resolved);
  }
  const prompt = kind === "scene" ? scenePrompt(input) : productPrompt(input);
  const generated = await callImageModel({ prompt, images });
  if (!generated && !PRESENTATION_DEMO_ENABLED) {
    throw Object.assign(new Error("AI 图片生成服务尚未配置"), { statusCode:503 });
  }
  const mode = generated ? "live" : "demo";
  const imageUrl = generated
    ? await storeGeneratedImage(generated.bytes, kind === "scene" ? "scenes" : "products", id, generated.contentType)
    : (input.referenceImage || input.sourceImageUrl);
  const baseRecord = {
    id,
    user_id: userId,
    project_id: projectId,
    status: "completed",
    mode,
    model: generated?.model || "demo-fallback",
    prompt,
    image_url: imageUrl,
    input: input,
    created_at: new Date().toISOString(),
  };
  const record = kind === "scene"
    ? { ...baseRecord, title: input.title || null }
    : { ...baseRecord, completed_at: new Date().toISOString() };
  await persistRecord(kind === "scene" ? "display_scenes" : "generation_jobs", kind === "scene" ? "scenes" : "generations", record);
  return { generationId: id, imageUrl, mode, provider: generated?.provider || "demo", status: "completed" };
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
const aiEngine = createAiEngine({ generateAsset, guideProductDesign });
const paymentGateway = createUnconfiguredPaymentGateway();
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
const productGovernanceService = postgresRuntime
  ? createProductGovernanceService(createPostgresProductGovernanceRepository(postgresRuntime.database))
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
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  createAiRoutes({ aiEngine, requestUserId }),
  createCreationRoutes({ creationService, requestUserId }),
  createFavoriteRoutes({ favoriteService, requestUserId }),
  createCartRoutes({ cartService, requestUserId }),
  createAddressRoutes({ addressService, requestUserId }),
  createOrderRoutes({ orderService, requestUserId }),
  createOrderManagementRoutes({ orderService, requirePlatformAdmin, requireStoreManager }),
  createNotificationRoutes({ notificationService, requestUserId }),
  createStoreRoutes({ requirePlatformAdmin, requestUserId, storeService }),
  ...(publicCatalogService ? [createPublicCatalogRoutes(publicCatalogService,send)] : []),
  createCatalogRoutes({ catalogService, requestUser, requirePlatformAdmin, requireStoreManager, storeService }),
]);

async function handle(req, res) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (await dispatchApiRoute({ req, res, url })) return;
  return send(res, 404, { message: "接口不存在" });
}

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
      const ok = (!postgresHealth || postgresHealth.reachable)
        && schemaCompatible !== false;
      return {
        ok,
        status: !postgresHealth || postgresHealth.reachable
          ? schemaCompatible === false ? "schema_version_mismatch" : "ready"
          : "database_unavailable",
        details: {
          releaseSha: APP_RELEASE_SHA || null,
          expectedSchemaVersion: APP_SCHEMA_VERSION || null,
          databaseSchemaVersion,
          schemaCompatible,
          postgres: postgresHealth,
        },
      };
    },
    closeResources: () => postgresRuntime?.close() ?? Promise.resolve(),
  });
  try {
    await runtime.start();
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
    apiContractVersion: API_CONTRACT_VERSION,
    releaseSha: APP_RELEASE_SHA || null,
    databaseSchemaVersion,
  });
  return runtime.server;
}
