import http from "node:http";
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
import { orderRequestFingerprint, requireIdempotencyKey } from "./order-idempotency.mjs";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(serverDir, "..");

function loadEnvFile() {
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
const PORT = Number(process.env.API_PORT || 8787);
const DOUBAO_API_KEY = process.env.DOUBAO_API_KEY || "";
const DOUBAO_RESPONSES_ENDPOINT = process.env.DOUBAO_RESPONSES_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/responses";
const DOUBAO_TEXT_MODEL = process.env.DOUBAO_TEXT_MODEL || "doubao-seed-2-1-pro-260628";
const AI_TEXT_TIMEOUT_MS = Number(process.env.AI_TEXT_TIMEOUT_MS || 45000);
const AI_IMAGE_TIMEOUT_MS = Number(process.env.AI_IMAGE_TIMEOUT_MS || 120000);
const DOUBAO_IMAGE_ENDPOINT = process.env.DOUBAO_IMAGE_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/images/generations";
const DOUBAO_IMAGE_MODEL = process.env.DOUBAO_IMAGE_MODEL || "doubao-seedream-5-0-pro-260628";
const DOUBAO_IMAGE_SIZE = process.env.DOUBAO_IMAGE_SIZE || "2K";
const DOUBAO_IMAGE_WATERMARK = String(process.env.DOUBAO_IMAGE_WATERMARK || "false").toLowerCase() === "true";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
const OPENAI_IMAGE_QUALITY = process.env.OPENAI_IMAGE_QUALITY || "low";
const IMAGE_AI_PROVIDER = (process.env.IMAGE_AI_PROVIDER || (DOUBAO_API_KEY ? "doubao" : "openai")).toLowerCase();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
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
  database: Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY),
};

if (requiresCloudDatabase(APP_RUNTIME_MODE) && !configured.database) {
  throw new Error(`${APP_RUNTIME_MODE} 运行模式必须配置 SUPABASE_URL 和 SUPABASE_SECRET_KEY`);
}

const selectedImageModel = IMAGE_AI_PROVIDER === "doubao" ? DOUBAO_IMAGE_MODEL : OPENAI_IMAGE_MODEL;

async function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("请求内容过大"), { statusCode: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": process.env.APP_ORIGIN || "http://localhost:5173",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key, X-Zdy-Presentation-Demo",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  });
  res.end(JSON.stringify(payload));
}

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

async function requestUserId(req) {
  return (await requestUser(req)).id;
}

async function requirePlatformAdmin(req) {
  const user = await requestUser(req);
  if (user?.app_metadata?.role !== "admin") {
    throw Object.assign(new Error("当前账号没有平台审核权限"), { statusCode: 403 });
  }
  return user;
}

async function findManagedStore(user) {
  if (configured.database) {
    const rows = await supabaseRequest("stores", {
      query: `?select=id,name,slug,store_type,logo_url,description,status&owner_id=eq.${encodeURIComponent(user.id)}&status=eq.active&order=created_at.asc&limit=1`,
    });
    return rows?.[0] || null;
  }
  if (isLocalAdapterAllowed(APP_RUNTIME_MODE)) {
    return {
      id: "local-demo-store",
      name: "本地演示店铺",
      slug: "local-demo-store",
      store_type: "merchant",
      logo_url: null,
      description: "仅用于本地开发验证",
      status: "active",
    };
  }
  return null;
}

async function requireStoreManager(req) {
  const user = await requestUser(req);
  const store = await findManagedStore(user);
  if (!store) {
    throw Object.assign(new Error("请先开通店铺并通过平台审核后再管理商品"), { statusCode: 403 });
  }
  return { user, store };
}

function normalizeStoreApplication(input = {}) {
  const name = String(input.name || "").trim();
  const storeType = String(input.store_type || "merchant");
  const entityType = String(input.entity_type || "individual");
  const entityName = String(input.entity_name || "").trim();
  const contactName = String(input.contact_name || "").trim();
  const contactPhone = String(input.contact_phone || "").trim();
  const description = String(input.description || "").trim();
  const categories = Array.isArray(input.product_categories)
    ? [...new Set(input.product_categories.map(item => String(item).trim()).filter(Boolean))].slice(0, 12)
    : [];
  if (name.length < 2 || name.length > 50) throw Object.assign(new Error("店铺名称需要填写 2 到 50 个字符"), { statusCode: 400 });
  if (!["brand", "creator", "merchant"].includes(storeType)) throw Object.assign(new Error("店铺类型不正确"), { statusCode: 400 });
  if (!["individual", "company"].includes(entityType)) throw Object.assign(new Error("经营主体类型不正确"), { statusCode: 400 });
  if (entityName.length < 2 || entityName.length > 80) throw Object.assign(new Error("请填写完整的经营主体名称"), { statusCode: 400 });
  if (contactName.length < 2 || contactName.length > 30) throw Object.assign(new Error("请填写联系人姓名"), { statusCode: 400 });
  if (!/^[+0-9\s-]{6,20}$/.test(contactPhone)) throw Object.assign(new Error("联系电话格式不正确"), { statusCode: 400 });
  if (categories.length === 0) throw Object.assign(new Error("请至少选择一个主营品类"), { statusCode: 400 });
  if (description.length < 20 || description.length > 500) throw Object.assign(new Error("店铺介绍需要填写 20 到 500 个字符"), { statusCode: 400 });
  if (input.accept_agreement !== true) throw Object.assign(new Error("请阅读并同意平台商家规范"), { statusCode: 400 });
  return {
    name,
    store_type: storeType,
    logo_url: String(input.logo_url || "").trim() || null,
    description,
    status: "pending",
    application: {
      entity_type: entityType,
      entity_name: entityName,
      contact_name: contactName,
      contact_phone: contactPhone,
      product_categories: categories,
      agreement_version: "2026-07",
    },
    rejection_reason: null,
    submitted_at: new Date().toISOString(),
    reviewed_at: null,
    reviewed_by: null,
    updated_at: new Date().toISOString(),
  };
}

function makeStoreSlug() {
  return `store-${crypto.randomBytes(6).toString("hex")}`;
}

function pathId(pathname, prefix) {
  return decodeURIComponent(pathname.slice(prefix.length)).replace(/^\/+/, "");
}

function normalizeQuantity(value) {
  const quantity = Number(value || 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw Object.assign(new Error("商品数量必须在 1 到 99 之间"), { statusCode: 400 });
  }
  return quantity;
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

function productPublishIssues(product = {}) {
  const issues = [];
  const name = String(product.name || "").trim();
  const category = String(product.category || "").trim();
  const coverUrl = String(product.cover_url || "").trim();
  const price = Number(product.base_price ?? product.price ?? 0);
  if (!name) issues.push("商品名称");
  if (!category) issues.push("商品分类");
  if (!Number.isFinite(price) || price <= 0) issues.push("大于 0 的商品价格");
  if (!coverUrl) issues.push("商品主图");
  return issues;
}

function assertProductPublishReady(product = {}) {
  const issues = productPublishIssues(product);
  if (issues.length) {
    throw Object.assign(new Error(`商品暂不能提交审核，请补充：${issues.join("、")}`), { statusCode: 400 });
  }
}

const MERCHANT_PRODUCT_STATUSES = new Set(["draft", "pending_review", "archived"]);
const PRODUCT_REVIEWED_FIELDS = new Set([
  "sku",
  "name",
  "category",
  "resource_type",
  "description",
  "cover_url",
  "gallery",
  "base_price",
  "price",
  "currency",
  "customizable",
  "customization_schema",
  "metadata",
]);

function normalizeProduct(input = {}, store) {
  const now = new Date().toISOString();
  const price = Number(input.base_price ?? input.price ?? 0);
  const name = String(input.name || "").trim();
  const category = String(input.category || "").trim();
  if (!name) throw Object.assign(new Error("商品名称不能为空"), { statusCode: 400 });
  if (name.length > 120) throw Object.assign(new Error("商品名称不能超过 120 个字符"), { statusCode: 400 });
  if (!category) throw Object.assign(new Error("商品分类不能为空"), { statusCode: 400 });
  if (category.length > 80) throw Object.assign(new Error("商品分类不能超过 80 个字符"), { statusCode: 400 });
  if (!Number.isFinite(price) || price < 0) throw Object.assign(new Error("商品价格格式不正确"), { statusCode: 400 });
  const status = input.status ?? "draft";
  if (!MERCHANT_PRODUCT_STATUSES.has(status)) {
    throw Object.assign(new Error("店主只能保存草稿、提交审核或归档商品"), { statusCode: 400 });
  }
  const record = {
    id: crypto.randomUUID(),
    store_id: store.id,
    sku: input.sku || `SKU-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
    name,
    category,
    resource_type: ["product", "template", "element"].includes(input.resource_type) ? input.resource_type : "product",
    description: input.description || "",
    cover_url: input.cover_url || "",
    gallery: Array.isArray(input.gallery) ? input.gallery : [],
    base_price: price,
    currency: input.currency || "CNY",
    customizable: input.customizable !== false,
    customization_schema: input.customization_schema && typeof input.customization_schema === "object" ? input.customization_schema : {},
    metadata: {
      ...(input.metadata && typeof input.metadata === "object" ? input.metadata : {}),
      source: store.name,
      source_type: store.store_type,
    },
    status,
    submitted_at: status === "pending_review" ? now : null,
    reviewed_at: null,
    reviewed_by: null,
    review_reason: null,
    created_at: now,
    updated_at: now,
  };
  if (status === "pending_review") assertProductPublishReady(record);
  return record;
}

function normalizeProductPatch(input = {}, store) {
  const patch = {};
  if ("name" in input) {
    const name = String(input.name || "").trim();
    if (!name) throw Object.assign(new Error("商品名称不能为空"), { statusCode: 400 });
    if (name.length > 120) throw Object.assign(new Error("商品名称不能超过 120 个字符"), { statusCode: 400 });
    patch.name = name;
  }
  if ("category" in input) {
    const category = String(input.category || "").trim();
    if (!category) throw Object.assign(new Error("商品分类不能为空"), { statusCode: 400 });
    if (category.length > 80) throw Object.assign(new Error("商品分类不能超过 80 个字符"), { statusCode: 400 });
    patch.category = category;
  }
  if ("base_price" in input || "price" in input) {
    const price = Number(input.base_price ?? input.price);
    if (!Number.isFinite(price) || price < 0) throw Object.assign(new Error("商品价格格式不正确"), { statusCode: 400 });
    patch.base_price = price;
  }
  if ("sku" in input) patch.sku = String(input.sku || "").trim() || null;
  if ("resource_type" in input) {
    if (!["product", "template", "element"].includes(input.resource_type)) throw Object.assign(new Error("商品类型不正确"), { statusCode: 400 });
    patch.resource_type = input.resource_type;
  }
  if ("status" in input) {
    if (!MERCHANT_PRODUCT_STATUSES.has(input.status)) throw Object.assign(new Error("店主只能保存草稿、提交审核或归档商品"), { statusCode: 400 });
    patch.status = input.status;
  }
  if ("description" in input) patch.description = String(input.description || "");
  if ("cover_url" in input) patch.cover_url = String(input.cover_url || "");
  if ("gallery" in input) patch.gallery = Array.isArray(input.gallery) ? input.gallery : [];
  if ("currency" in input) patch.currency = String(input.currency || "CNY");
  if ("customizable" in input) patch.customizable = input.customizable !== false;
  if ("customization_schema" in input) patch.customization_schema = input.customization_schema && typeof input.customization_schema === "object" ? input.customization_schema : {};
  if ("metadata" in input) {
    patch.metadata = {
      ...(input.metadata && typeof input.metadata === "object" ? input.metadata : {}),
      source: store.name,
      source_type: store.store_type,
    };
  }
  patch.updated_at = new Date().toISOString();
  return patch;
}

function normalizeProductVariant(input = {}, productId) {
  const name = String(input.name || "").trim();
  const sku = String(input.sku || "").trim() || null;
  const price = Number(input.price ?? 0);
  const stock = Number(input.stock ?? 0);
  const rawAttributes = input.attributes && typeof input.attributes === "object" && !Array.isArray(input.attributes)
    ? input.attributes
    : {};
  const attributes = Object.fromEntries(
    Object.entries(rawAttributes)
      .map(([key, value]) => [String(key).trim(), String(value ?? "").trim()])
      .filter(([key, value]) => key && value)
      .slice(0, 12),
  );
  if (!name || name.length > 80) throw Object.assign(new Error("规格名称需要填写 1 到 80 个字符"), { statusCode: 400 });
  if (sku && sku.length > 100) throw Object.assign(new Error("规格 SKU 不能超过 100 个字符"), { statusCode: 400 });
  if (!Number.isFinite(price) || price < 0 || price > 99999999) throw Object.assign(new Error("规格价格格式不正确"), { statusCode: 400 });
  if (!Number.isInteger(stock) || stock < 0 || stock > 999999) throw Object.assign(new Error("库存必须是 0 到 999999 的整数"), { statusCode: 400 });
  return {
    product_id: productId,
    name,
    sku,
    attributes,
    price,
    stock,
  };
}

async function assertManagedProduct(productId, storeId) {
  if (configured.database) {
    const rows = await supabaseRequest("products", {
      query: `?select=*&id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}&limit=1`,
    });
    if (rows?.[0]) return rows[0];
  } else {
    const product = (await readLocalDb()).products.find(item => item.id === productId && item.store_id === storeId);
    if (product) return product;
  }
  throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode: 404 });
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

async function handle(req, res) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, { ok: true, runtimeMode:APP_RUNTIME_MODE, configured, languageProvider: "doubao", languageModel: DOUBAO_TEXT_MODEL, imageProvider: IMAGE_AI_PROVIDER, imageModel: selectedImageModel });
  }
  if (req.method === "POST" && url.pathname === "/api/ai/orchestrate") {
    const body = await readJsonBody(req);
    const input = body?.input || {};
    const userId = await requestUserId(req);
    if (body?.task === "guide") return send(res, 200, await guideProductDesign(input));
    if (body?.task === "product-generation") return send(res, 200, await generateAsset(input, "product", userId));
    if (body?.task === "display-generation") return send(res, 200, await generateAsset(input, "scene", userId));
    throw Object.assign(new Error("不支持的 AI 任务类型"), { statusCode: 400 });
  }
  if (req.method === "POST" && url.pathname === "/api/ai/generations") {
    const userId = await requestUserId(req);
    return send(res, 200, await generateAsset(await readJsonBody(req), "product", userId));
  }
  if (req.method === "POST" && url.pathname === "/api/ai/scenes") {
    const userId = await requestUserId(req);
    return send(res, 200, await generateAsset(await readJsonBody(req), "scene", userId));
  }
  if (url.pathname === "/api/creations" && req.method === "POST") {
    const userId = await requestUserId(req);
    const { payload } = await readJsonBody(req);
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      user_id: userId,
      product_id: payload?.productId || payload?.product_id || null,
      title: payload?.title || null,
      payload: payload || {},
      status: "draft",
      created_at: now,
      updated_at: now,
    };
    return send(res, 201, await persistRecord("creation_projects", "creations", record));
  }
  if (url.pathname === "/api/creations" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("creation_projects", { query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=50` })
      : (await readLocalDb()).creations.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/favorites" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("favorites", { query: `?select=product_id,created_at&user_id=eq.${userId}&order=created_at.desc` })
      : (await readLocalDb()).favorites.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/favorites" && req.method === "POST") {
    const userId = await requestUserId(req);
    const { productId } = await readJsonBody(req);
    if (!productId) return send(res, 400, { message: "请选择要收藏的商品" });
    const record = { user_id: userId, product_id: String(productId), created_at: new Date().toISOString() };
    if (configured.database) {
      const rows = await supabaseRequest("favorites", { method: "POST", query: "?on_conflict=user_id,product_id", body: record, prefer: "resolution=merge-duplicates,return=representation" });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    db.favorites = [record, ...db.favorites.filter(item => !(item.user_id === userId && item.product_id === String(productId)))];
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  if (url.pathname.startsWith("/api/favorites/") && req.method === "DELETE") {
    const userId = await requestUserId(req);
    const productId = pathId(url.pathname, "/api/favorites/");
    if (configured.database) {
      await supabaseRequest("favorites", { method: "DELETE", query: `?user_id=eq.${userId}&product_id=eq.${productId}`, prefer: "return=minimal" });
    } else {
      const db = await readLocalDb();
      db.favorites = db.favorites.filter(item => !(item.user_id === userId && item.product_id === productId));
      await writeLocalDb(db);
    }
    return send(res, 200, { ok: true });
  }
  if (url.pathname === "/api/cart" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("cart_items", { query: `?select=*,products(*)&user_id=eq.${userId}&order=updated_at.desc` })
      : (await readLocalDb()).cartItems.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/cart" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (!body.productId) return send(res, 400, { message: "请选择要加入购物车的商品" });
    const quantity = normalizeQuantity(body.quantity);
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(), user_id: userId, product_id: String(body.productId), variant_id: body.variantId || null,
      quantity, customization: body.customization || {}, created_at: now, updated_at: now,
    };
    if (configured.database) {
      await resolvePurchasableSelection(record.product_id, record.variant_id, quantity);
      const variantFilter = record.variant_id ? `&variant_id=eq.${encodeURIComponent(record.variant_id)}` : "&variant_id=is.null";
      const existing = await supabaseRequest("cart_items", { query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&product_id=eq.${encodeURIComponent(record.product_id)}${variantFilter}&limit=1` });
      if (existing?.[0]) {
        const rows = await supabaseRequest("cart_items", { method: "PATCH", query: `?id=eq.${encodeURIComponent(existing[0].id)}&user_id=eq.${encodeURIComponent(userId)}`, body: { quantity, customization:record.customization, updated_at:now }, prefer: "return=representation" });
        return send(res, 200, rows?.[0] || { ...existing[0], quantity, customization:record.customization, updated_at:now });
      }
      const rows = await supabaseRequest("cart_items", { method: "POST", body: record });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    const product = db.products.find(item => String(item.id) === record.product_id && item.status === "active");
    if (!product) throw Object.assign(new Error("商品不存在或已下架"), { statusCode: 400 });
    const variants = db.productVariants.filter(item => String(item.product_id) === record.product_id);
    if (variants.length && !record.variant_id) throw Object.assign(new Error("请选择商品规格"), { statusCode: 400 });
    const variant = record.variant_id ? variants.find(item => String(item.id) === String(record.variant_id)) : null;
    if (record.variant_id && !variant) throw Object.assign(new Error("商品规格不存在或已失效"), { statusCode: 400 });
    if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
    const existingIndex = db.cartItems.findIndex(item => item.user_id === userId && item.product_id === record.product_id && (item.variant_id || null) === record.variant_id);
    if (existingIndex >= 0) db.cartItems[existingIndex] = { ...db.cartItems[existingIndex], quantity, customization:record.customization, updated_at:now };
    else db.cartItems.unshift(record);
    await writeLocalDb(db);
    return send(res, existingIndex >= 0 ? 200 : 201, existingIndex >= 0 ? db.cartItems[existingIndex] : record);
  }
  if (url.pathname.startsWith("/api/cart/product/") && req.method === "DELETE") {
    const userId = await requestUserId(req);
    const productId = pathId(url.pathname, "/api/cart/product/");
    if (configured.database) {
      await supabaseRequest("cart_items", { method: "DELETE", query: `?product_id=eq.${productId}&user_id=eq.${userId}`, prefer: "return=minimal" });
    } else {
      const db = await readLocalDb();
      db.cartItems = db.cartItems.filter(item => !(item.product_id === productId && item.user_id === userId));
      await writeLocalDb(db);
    }
    return send(res, 200, { ok: true });
  }
  if (url.pathname.startsWith("/api/cart/") && ["PATCH", "DELETE"].includes(req.method)) {
    const userId = await requestUserId(req);
    const itemId = pathId(url.pathname, "/api/cart/");
    if (req.method === "DELETE") {
      if (configured.database) await supabaseRequest("cart_items", { method: "DELETE", query: `?id=eq.${itemId}&user_id=eq.${userId}`, prefer: "return=minimal" });
      else {
        const db = await readLocalDb();
        db.cartItems = db.cartItems.filter(item => !(item.id === itemId && item.user_id === userId));
        await writeLocalDb(db);
      }
      return send(res, 200, { ok: true });
    }
    const body = await readJsonBody(req);
    const quantity = normalizeQuantity(body.quantity);
    const patch = { quantity, customization: body.customization || {}, updated_at: new Date().toISOString() };
    if (configured.database) {
      const current = await supabaseRequest("cart_items", { query: `?select=id,product_id,variant_id&id=eq.${encodeURIComponent(itemId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1` });
      if (!current?.[0]) throw Object.assign(new Error("购物车商品不存在"), { statusCode: 404 });
      await resolvePurchasableSelection(current[0].product_id, current[0].variant_id, quantity);
      const rows = await supabaseRequest("cart_items", { method: "PATCH", query: `?id=eq.${itemId}&user_id=eq.${userId}`, body: patch, prefer: "return=representation" });
      return send(res, 200, rows?.[0] || patch);
    }
    const db = await readLocalDb();
    const index = db.cartItems.findIndex(item => item.id === itemId && item.user_id === userId);
    if (index < 0) return send(res, 404, { message: "购物车商品不存在" });
    const current = db.cartItems[index];
    const product = db.products.find(item => String(item.id) === String(current.product_id) && item.status === "active");
    if (!product) throw Object.assign(new Error("商品不存在或已下架"), { statusCode: 400 });
    const variants = db.productVariants.filter(item => String(item.product_id) === String(current.product_id));
    const variant = current.variant_id ? variants.find(item => String(item.id) === String(current.variant_id)) : null;
    if (variants.length && !variant) throw Object.assign(new Error("商品规格不存在或已失效"), { statusCode: 400 });
    if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
    db.cartItems[index] = { ...db.cartItems[index], ...patch };
    await writeLocalDb(db);
    return send(res, 200, db.cartItems[index]);
  }
  if (url.pathname === "/api/addresses" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("addresses", { query: `?select=*&user_id=eq.${userId}&order=is_default.desc,updated_at.desc` })
      : (await readLocalDb()).addresses.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/addresses" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (!body.recipient || !body.phone || !body.detail) return send(res, 400, { message: "请完整填写收货人、手机号和详细地址" });
    const now = new Date().toISOString();
    const record = { id: crypto.randomUUID(), user_id: userId, recipient: body.recipient, phone: body.phone, province: body.province || "", city: body.city || "", district: body.district || "", detail: body.detail, is_default: Boolean(body.isDefault), created_at: now, updated_at: now };
    if (configured.database) {
      if (record.is_default) {
        await supabaseRequest("addresses", { method: "PATCH", query: `?user_id=eq.${userId}&is_default=eq.true`, body: { is_default:false, updated_at:now }, prefer: "return=minimal" });
      }
      const rows = await supabaseRequest("addresses", { method: "POST", body: record });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    if (record.is_default) db.addresses = db.addresses.map(item => item.user_id === userId ? { ...item, is_default: false } : item);
    db.addresses.unshift(record);
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  if (url.pathname === "/api/merchant/orders" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const status = url.searchParams.get("status") || "all";
    const allowedStatuses = ["all", "paid", "processing", "shipped", "completed", "cancelled", "refunded"];
    if (!allowedStatuses.includes(status)) throw Object.assign(new Error("店铺订单筛选状态不正确"), { statusCode: 400 });
    let items;
    if (configured.database) {
      const statusQuery = status === "all"
        ? "&status=in.(paid,processing,shipped,completed,cancelled,refunded)"
        : `&status=eq.${encodeURIComponent(status)}`;
      items = await supabaseRequest("order_fulfillments", {
        query: `?select=*,orders!inner(id,order_no,user_id,address_id,note,currency,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&store_id=eq.${encodeURIComponent(store.id)}${statusQuery}&order=updated_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.orderFulfillments
        .filter(item => item.store_id === store.id && item.status !== "pending_payment" && (status === "all" || item.status === status))
        .map(item => {
          const order = db.orders.find(orderItem => orderItem.id === item.order_id);
          return {
            ...item,
            orders: order ? { ...order, addresses: db.addresses.find(address => address.id === order.address_id) || null } : null,
            order_items: (order?.order_items || []).filter(orderItem => orderItem.fulfillment_id === item.id || orderItem.store_id === store.id),
          };
        })
        .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/merchant/orders/") && req.method === "PATCH") {
    const { user, store } = await requireStoreManager(req);
    const fulfillmentId = pathId(url.pathname, "/api/merchant/orders/");
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const note = String(body.note || "").trim();
    const carrier = String(body.tracking_carrier || "").trim();
    const trackingNo = String(body.tracking_no || "").trim();
    const transitions = {
      start_processing: { from:"paid", status:"processing" },
      ship: { from:"processing", status:"shipped" },
      complete: { from:"shipped", status:"completed" },
    };
    const transition = Object.hasOwn(transitions, action) ? transitions[action] : null;
    if (!transition) throw Object.assign(new Error("店铺订单处理动作不正确"), { statusCode: 400 });
    if (action === "ship" && (carrier.length < 2 || trackingNo.length < 5)) throw Object.assign(new Error("发货时请填写物流公司和有效运单号"), { statusCode: 400 });

    if (configured.database) {
      const currentRows = await supabaseRequest("order_fulfillments", {
        query: `?select=*,orders!inner(id,order_no,user_id,note,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(store.id)}&limit=1`,
      });
      const current = currentRows?.[0];
      if (!current) throw Object.assign(new Error("店铺订单不存在"), { statusCode: 404 });
      if (current.status !== transition.from) throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode: 409 });
      await supabaseRequest("rpc/transition_store_fulfillment", { method:"POST", body: {
        p_fulfillment_id: fulfillmentId,
        p_store_id: store.id,
        p_actor_id: user.id,
        p_action: action,
        p_note: note,
        p_tracking_carrier: carrier || null,
        p_tracking_no: trackingNo || null,
      } });
      const updatedRows = await supabaseRequest("order_fulfillments", {
        query: `?select=*,orders!inner(id,order_no,user_id,note,payment_status,created_at,addresses(recipient,phone,province,city,district,detail)),order_items(*)&id=eq.${encodeURIComponent(fulfillmentId)}&store_id=eq.${encodeURIComponent(store.id)}&limit=1`,
      });
      const updated = updatedRows?.[0];
      await supabaseRequest("notifications", { method:"POST", body: {
        id: crypto.randomUUID(),
        user_id: current.orders.user_id,
        type: "store_fulfillment",
        title: action === "ship" ? `${store.name} 已发货` : action === "complete" ? `${store.name} 的商品已完成` : `${store.name} 已开始生产`,
        body: action === "ship" ? `${carrier} · ${trackingNo}` : note || `订单 ${current.orders.order_no} 的店铺履约状态已更新`,
        data: { order_id:current.order_id, fulfillment_id:fulfillmentId, store_id:store.id, status:transition.status },
        is_read: false,
        created_at: new Date().toISOString(),
      }, prefer:"return=minimal" });
      return send(res, 200, updated || current);
    }

    const db = await readLocalDb();
    const index = db.orderFulfillments.findIndex(item => item.id === fulfillmentId && item.store_id === store.id);
    if (index < 0) throw Object.assign(new Error("店铺订单不存在"), { statusCode: 404 });
    const current = db.orderFulfillments[index];
    if (current.status !== transition.from) throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode: 409 });
    const now = new Date().toISOString();
    db.orderFulfillments[index] = {
      ...current,
      status: transition.status,
      merchant_note: note,
      ...(action === "start_processing" ? { processing_at:now } : {}),
      ...(action === "ship" ? { shipped_at:now, tracking_carrier:carrier, tracking_no:trackingNo } : {}),
      ...(action === "complete" ? { completed_at:now } : {}),
      status_updated_by: user.id,
      updated_at: now,
    };
    const parentIndex = db.orders.findIndex(order => order.id === current.order_id);
    if (parentIndex >= 0) {
      const siblings = db.orderFulfillments.filter(item => item.order_id === current.order_id).map(item => item.id === fulfillmentId ? db.orderFulfillments[index] : item);
      const parentStatus = siblings.every(item => item.status === "completed") ? "completed"
        : siblings.every(item => ["shipped", "completed"].includes(item.status)) ? "shipped"
        : siblings.some(item => ["processing", "shipped", "completed"].includes(item.status)) ? "processing"
        : "paid";
      db.orders[parentIndex] = { ...db.orders[parentIndex], status:parentStatus, updated_at:now };
    }
    await writeLocalDb(db);
    return send(res, 200, db.orderFulfillments[index]);
  }
  if (url.pathname === "/api/admin/orders" && req.method === "GET") {
    await requirePlatformAdmin(req);
    const status = url.searchParams.get("status") || "all";
    const allowedStatuses = ["all", "pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"];
    if (!allowedStatuses.includes(status)) throw Object.assign(new Error("订单筛选状态不正确"), { statusCode: 400 });
    const statusQuery = status === "all" ? "" : `&status=eq.${encodeURIComponent(status)}`;
    let items;
    if (configured.database) {
      items = await supabaseRequest("orders", {
        query: `?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)${statusQuery}&order=created_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.orders
        .filter(item => status === "all" || item.status === status)
        .map(item => ({ ...item, addresses: db.addresses.find(address => address.id === item.address_id) || null }))
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/admin/orders/") && req.method === "PATCH") {
    const admin = await requirePlatformAdmin(req);
    const orderId = pathId(url.pathname, "/api/admin/orders/");
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const note = String(body.note || "").trim();
    const carrier = String(body.tracking_carrier || "").trim();
    const trackingNo = String(body.tracking_no || "").trim();
    const transitions = {
      confirm_payment: { from:["pending_payment"], status:"paid", payment_status:"paid" },
      start_processing: { from:["paid"], status:"processing", payment_status:"paid" },
      ship: { from:["processing"], status:"shipped", payment_status:"paid" },
      complete: { from:["shipped"], status:"completed", payment_status:"paid" },
      cancel: { from:["pending_payment"], status:"cancelled", payment_status:"unpaid" },
      refund: { from:["paid", "processing", "shipped", "completed"], status:"refunded", payment_status:"refunded" },
    };
    const transition = Object.hasOwn(transitions, action) ? transitions[action] : null;
    if (!transition) throw Object.assign(new Error("订单处理动作不正确"), { statusCode: 400 });
    if (["cancel", "refund"].includes(action) && note.length < 4) throw Object.assign(new Error("取消或退款时请填写明确原因"), { statusCode: 400 });
    if (action === "ship" && (carrier.length < 2 || trackingNo.length < 5)) throw Object.assign(new Error("发货时请填写物流公司和有效运单号"), { statusCode: 400 });

    const currentItems = configured.database
      ? await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)&id=eq.${encodeURIComponent(orderId)}&limit=1` })
      : [];
    let db = null;
    let current = currentItems?.[0];
    if (!configured.database) {
      db = await readLocalDb();
      const item = db.orders.find(order => order.id === orderId);
      current = item ? { ...item, addresses: db.addresses.find(address => address.id === item.address_id) || null } : null;
    }
    if (!current) throw Object.assign(new Error("订单不存在"), { statusCode: 404 });
    if (!transition.from.includes(current.status)) throw Object.assign(new Error(`订单当前为“${current.status}”，不能执行该操作`), { statusCode: 409 });
    if (action === "start_processing" && current.payment_status !== "paid") throw Object.assign(new Error("只有已付款订单可以开始生产"), { statusCode: 409 });

    const now = new Date().toISOString();
    const patch = {
      status: transition.status,
      payment_status: transition.payment_status,
      status_updated_by: admin.id,
      admin_note: note || current.admin_note || "",
      updated_at: now,
    };
    if (action === "confirm_payment") patch.paid_at = now;
    if (action === "start_processing") patch.processing_at = now;
    if (action === "ship") {
      patch.shipped_at = now;
      patch.tracking_carrier = carrier;
      patch.tracking_no = trackingNo;
    }
    if (action === "complete") patch.completed_at = now;
    if (action === "cancel") patch.cancelled_at = now;
    if (action === "refund") patch.refunded_at = now;

    let updated;
    if (configured.database) {
      await supabaseRequest("rpc/transition_order", { method:"POST", body: {
        p_order_id: orderId,
        p_action: action,
        p_actor_id: admin.id,
        p_note: note,
        p_tracking_carrier: carrier || null,
        p_tracking_no: trackingNo || null,
      } });
      const rows = await supabaseRequest("orders", {
        query: `?select=*,order_items(*),order_fulfillments(*),addresses(recipient,phone,province,city,district,detail)&id=eq.${encodeURIComponent(orderId)}&limit=1`,
      });
      if (!rows?.[0]) throw Object.assign(new Error("订单更新后无法读取，请刷新后重试"), { statusCode: 409 });
      updated = rows[0];
      await supabaseRequest("notifications", { method: "POST", body: {
        id: crypto.randomUUID(),
        user_id: current.user_id,
        type: "order_status",
        title: action === "ship" ? "订单已发货" : action === "refund" ? "订单已退款" : action === "cancel" ? "订单已取消" : "订单状态已更新",
        body: action === "ship" ? `${carrier} · ${trackingNo}` : note || `订单 ${current.order_no} 已更新为 ${transition.status}`,
        data: { order_id:current.id, status:transition.status },
        is_read: false,
        created_at: now,
      }, prefer: "return=minimal" });
    } else {
      const index = db.orders.findIndex(order => order.id === orderId && order.status === current.status);
      if (index < 0) throw Object.assign(new Error("订单状态已变化，请刷新后重试"), { statusCode: 409 });
      if (["cancel", "refund"].includes(action)) {
        for (const item of current.order_items || []) {
          if (!item.variant_id || item.inventory_restored_at) continue;
          const variant = db.productVariants.find(candidate => String(candidate.id) === String(item.variant_id));
          if (variant) variant.stock = Number(variant.stock || 0) + Number(item.quantity || 0);
          item.inventory_restored_at = now;
          item.inventory_restore_reason = note;
        }
      }
      db.orders[index] = { ...db.orders[index], ...patch };
      updated = db.orders[index];
      db.orderFulfillments = db.orderFulfillments.map(fulfillment => fulfillment.order_id === orderId ? {
        ...fulfillment,
        status: transition.status,
        ...(action === "start_processing" ? { processing_at:now } : {}),
        ...(action === "ship" ? { shipped_at:now, tracking_carrier:carrier, tracking_no:trackingNo } : {}),
        ...(action === "complete" ? { completed_at:now } : {}),
        ...(action === "cancel" ? { cancelled_at:now } : {}),
        ...(action === "refund" ? { refunded_at:now } : {}),
        status_updated_by: admin.id,
        updated_at: now,
      } : fulfillment);
      db.notifications.unshift({ id:crypto.randomUUID(), user_id:current.user_id, type:"order_status", title:action === "ship" ? "订单已发货" : action === "refund" ? "订单已退款" : action === "cancel" ? "订单已取消" : "订单状态已更新", body:action === "ship" ? `${carrier} · ${trackingNo}` : note || `订单 ${current.order_no} 已更新为 ${transition.status}`, data:{ order_id:current.id, status:transition.status }, is_read:false, created_at:now });
      await writeLocalDb(db);
    }
    return send(res, 200, { ...updated, order_items:updated.order_items || current.order_items || [], order_fulfillments:updated.order_fulfillments || current.order_fulfillments || [], addresses:updated.addresses || current.addresses || null });
  }
  if (url.pathname === "/api/orders" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*)&user_id=eq.${userId}&order=created_at.desc` })
      : (await readLocalDb()).orders.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/orders" && req.method === "POST") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    const idempotencyKey = requireIdempotencyKey(req.headers["idempotency-key"]);
    const idempotencyFingerprint = orderRequestFingerprint(body);
    if (!Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { message: "订单中没有商品" });
    if (configured.database) {
      const orderId = await supabaseRequest("rpc/create_order", { method: "POST", body: { p_items: body.items, p_idempotency_key:idempotencyKey, p_request_fingerprint:idempotencyFingerprint, p_address_id: body.addressId || null, p_note: body.note || "", p_user_id: userId } });
      const rows = await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*)&id=eq.${orderId}&limit=1` });
      return send(res, 201, rows?.[0] || { id: orderId });
    }
    return withLocalOrderLock(`${userId}:${idempotencyKey}`, async () => {
      const db = await readLocalDb();
      const existingOrder = db.orders.find(order => order.user_id === userId && order.idempotency_key === idempotencyKey);
      if (existingOrder) {
        if (existingOrder.idempotency_fingerprint !== idempotencyFingerprint) {
          throw Object.assign(new Error("该幂等键已用于不同的订单请求"), { statusCode: 409 });
        }
        return send(res, 200, existingOrder);
      }
      const orderId = crypto.randomUUID();
      const now = new Date().toISOString();
      const orderItems = body.items.map(item => {
        const product = db.products.find(productItem => String(productItem.id) === String(item.product_id) && productItem.status === "active");
        if (!product) throw Object.assign(new Error("订单中的商品不存在或已下架"), { statusCode: 400 });
        const quantity = normalizeQuantity(item.quantity);
        const variants = db.productVariants.filter(variantItem => String(variantItem.product_id) === String(product.id));
        if (variants.length && !item.variant_id) throw Object.assign(new Error("订单商品尚未选择规格"), { statusCode: 400 });
        const variant = item.variant_id ? variants.find(variantItem => String(variantItem.id) === String(item.variant_id)) : null;
        if (item.variant_id && !variant) throw Object.assign(new Error("订单中的商品规格不存在或已失效"), { statusCode: 400 });
        if (variant && Number(variant.stock) < quantity) throw Object.assign(new Error("当前规格库存不足"), { statusCode: 409 });
        if (variant) variant.stock = Number(variant.stock) - quantity;
        const unitPrice = Number(variant?.price ?? product.base_price ?? 0);
        return { id: crypto.randomUUID(), order_id:orderId, product_id: product.id, variant_id: variant?.id || null, store_id:product.store_id || "local-demo-store", product_name: product.name, product_image: product.cover_url, sku: variant?.sku || product.sku, unit_price: unitPrice, quantity, customization: item.customization || {}, line_total: unitPrice * quantity };
      });
      const subtotal = orderItems.reduce((sum, item) => sum + item.line_total, 0);
      const fulfillmentByStore = new Map();
      for (const item of orderItems) {
        const existing = fulfillmentByStore.get(item.store_id);
        if (existing) existing.subtotal += item.line_total;
        else fulfillmentByStore.set(item.store_id, {
          id:crypto.randomUUID(), order_id:orderId, store_id:item.store_id,
          store_name:db.stores.find(store => store.id === item.store_id)?.name || "本地演示店铺",
          status:"pending_payment", subtotal:item.line_total, merchant_note:"", created_at:now, updated_at:now,
        });
      }
      const orderFulfillments = [...fulfillmentByStore.values()];
      for (const item of orderItems) item.fulfillment_id = orderFulfillments.find(fulfillment => fulfillment.store_id === item.store_id)?.id || null;
      const order = { id: orderId, order_no: `OD${Date.now()}`, user_id: userId, address_id: body.addressId || null, idempotency_key:idempotencyKey, idempotency_fingerprint:idempotencyFingerprint, status: "pending_payment", payment_status: "unpaid", currency: "CNY", subtotal, shipping_fee: 0, discount: 0, total: subtotal, note: body.note || "", created_at: now, updated_at: now, order_items: orderItems, order_fulfillments:orderFulfillments };
      db.orders.unshift(order);
      db.orderFulfillments.unshift(...orderFulfillments);
      db.cartItems = db.cartItems.filter(cartItem => !(cartItem.user_id === userId && body.items.some(item =>
        String(item.product_id) === String(cartItem.product_id)
        && String(item.variant_id || "") === String(cartItem.variant_id || "")
      )));
      db.notifications.unshift({ id: crypto.randomUUID(), user_id: userId, type: "order", title: "订单已创建", body: "请完成支付以继续处理订单", data: { order_id: order.id }, is_read: false, created_at: now });
      await writeLocalDb(db);
      return send(res, 201, order);
    });
  }
  if (url.pathname === "/api/notifications" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("notifications", { query: `?select=*&user_id=eq.${userId}&order=created_at.desc&limit=100` })
      : (await readLocalDb()).notifications.filter(item => item.user_id === userId);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/notifications/read" && req.method === "PATCH") {
    const userId = await requestUserId(req);
    const body = await readJsonBody(req);
    if (configured.database) {
      const query = body.ids?.length ? `?user_id=eq.${userId}&id=in.(${body.ids.join(",")})` : `?user_id=eq.${userId}&is_read=eq.false`;
      await supabaseRequest("notifications", { method: "PATCH", query, body: { is_read: true }, prefer: "return=minimal" });
    } else {
      const db = await readLocalDb();
      const ids = new Set(body.ids || []);
      db.notifications = db.notifications.map(item => item.user_id === userId && (!ids.size || ids.has(item.id)) ? { ...item, is_read: true } : item);
      await writeLocalDb(db);
    }
    return send(res, 200, { ok: true });
  }
  if (url.pathname === "/api/store-application" && req.method === "GET") {
    const userId = await requestUserId(req);
    const items = configured.database
      ? await supabaseRequest("stores", { query: `?select=*&owner_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=1` })
      : (await readLocalDb()).stores.filter(item => item.owner_id === userId).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 1);
    return send(res, 200, { store: items?.[0] || null });
  }
  if (url.pathname === "/api/store-application" && req.method === "POST") {
    const userId = await requestUserId(req);
    const application = normalizeStoreApplication(await readJsonBody(req));
    const existingItems = configured.database
      ? await supabaseRequest("stores", { query: `?select=*&owner_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=1` })
      : (await readLocalDb()).stores.filter(item => item.owner_id === userId).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 1);
    const existing = existingItems?.[0];
    if (existing?.status === "active") throw Object.assign(new Error("当前账号已经开通店铺"), { statusCode: 409 });
    if (existing?.status === "pending") throw Object.assign(new Error("店铺申请正在审核中，请勿重复提交"), { statusCode: 409 });
    if (existing?.status === "disabled") throw Object.assign(new Error("该店铺已被停用，请联系平台客服处理"), { statusCode: 403 });
    if (configured.database) {
      if (existing) {
        const rows = await supabaseRequest("stores", { method: "PATCH", query: `?id=eq.${encodeURIComponent(existing.id)}&owner_id=eq.${encodeURIComponent(userId)}`, body: application, prefer: "return=representation" });
        return send(res, 200, rows?.[0] || { ...existing, ...application });
      }
      const record = { id:crypto.randomUUID(), owner_id:userId, slug:makeStoreSlug(), ...application, created_at:new Date().toISOString() };
      const rows = await supabaseRequest("stores", { method: "POST", body: record, prefer: "return=representation" });
      return send(res, 201, rows?.[0] || record);
    }
    const db = await readLocalDb();
    if (existing) {
      const index = db.stores.findIndex(item => item.id === existing.id && item.owner_id === userId);
      db.stores[index] = { ...db.stores[index], ...application };
      await writeLocalDb(db);
      return send(res, 200, db.stores[index]);
    }
    const record = { id:crypto.randomUUID(), owner_id:userId, slug:makeStoreSlug(), ...application, created_at:new Date().toISOString() };
    db.stores.unshift(record);
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  if (url.pathname === "/api/admin/store-applications" && req.method === "GET") {
    await requirePlatformAdmin(req);
    const status = url.searchParams.get("status");
    const statusQuery = ["pending", "active", "rejected", "disabled"].includes(status || "") ? `&status=eq.${status}` : "";
    const items = configured.database
      ? await supabaseRequest("stores", { query: `?select=*${statusQuery}&order=submitted_at.desc.nullslast,created_at.desc&limit=200` })
      : (await readLocalDb()).stores.filter(item => !status || item.status === status);
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/admin/store-applications/") && req.method === "PATCH") {
    const admin = await requirePlatformAdmin(req);
    const storeId = pathId(url.pathname, "/api/admin/store-applications/");
    const body = await readJsonBody(req);
    if (!["approve", "reject"].includes(body.decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode: 400 });
    const reason = String(body.reason || "").trim();
    if (body.decision === "reject" && reason.length < 4) throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode: 400 });
    const currentItems = configured.database
      ? await supabaseRequest("stores", { query: `?select=*&id=eq.${encodeURIComponent(storeId)}&limit=1` })
      : (await readLocalDb()).stores.filter(item => item.id === storeId).slice(0, 1);
    const current = currentItems?.[0];
    if (!current) throw Object.assign(new Error("店铺申请不存在"), { statusCode: 404 });
    if (current.status !== "pending") throw Object.assign(new Error("只有待审核申请可以处理"), { statusCode: 409 });
    const approved = body.decision === "approve";
    const patch = {
      status: approved ? "active" : "rejected",
      rejection_reason: approved ? null : reason,
      reviewed_at: new Date().toISOString(),
      reviewed_by: admin.id,
      updated_at: new Date().toISOString(),
    };
    let updated;
    if (configured.database) {
      const rows = await supabaseRequest("stores", { method: "PATCH", query: `?id=eq.${encodeURIComponent(storeId)}&status=eq.pending`, body: patch, prefer: "return=representation" });
      if (!rows?.[0]) throw Object.assign(new Error("申请状态已变化，请刷新后重试"), { statusCode: 409 });
      updated = rows[0];
      if (current.owner_id) {
        await supabaseRequest("notifications", { method: "POST", body: {
          id: crypto.randomUUID(),
          user_id: current.owner_id,
          type: "store_review",
          title: approved ? "店铺申请已通过" : "店铺申请需要修改",
          body: approved ? `${current.name} 已开通，可以开始管理商品。` : reason,
          data: { store_id:current.id, decision:body.decision },
          is_read: false,
          created_at: new Date().toISOString(),
        }, prefer: "return=minimal" });
      }
    } else {
      const db = await readLocalDb();
      const index = db.stores.findIndex(item => item.id === storeId && item.status === "pending");
      if (index < 0) throw Object.assign(new Error("申请状态已变化，请刷新后重试"), { statusCode: 409 });
      db.stores[index] = { ...db.stores[index], ...patch };
      updated = db.stores[index];
      if (current.owner_id) db.notifications.unshift({ id:crypto.randomUUID(), user_id:current.owner_id, type:"store_review", title:approved ? "店铺申请已通过" : "店铺申请需要修改", body:approved ? `${current.name} 已开通，可以开始管理商品。` : reason, data:{ store_id:current.id, decision:body.decision }, is_read:false, created_at:new Date().toISOString() });
      await writeLocalDb(db);
    }
    return send(res, 200, updated);
  }
  if (url.pathname === "/api/admin/product-reviews" && req.method === "GET") {
    await requirePlatformAdmin(req);
    const status = url.searchParams.get("status") || "pending_review";
    if (!["pending_review", "active", "rejected"].includes(status)) {
      throw Object.assign(new Error("商品审核状态不正确"), { statusCode: 400 });
    }
    let items;
    if (configured.database) {
      items = await supabaseRequest("products", {
        query: `?select=*,stores(id,name,store_type,status,owner_id)&status=eq.${encodeURIComponent(status)}&order=submitted_at.desc.nullslast,updated_at.desc&limit=200`,
      });
    } else {
      const db = await readLocalDb();
      items = db.products
        .filter(item => item.status === status)
        .map(item => ({ ...item, stores: db.stores.find(store => store.id === item.store_id) || null }))
        .sort((a, b) => String(b.submitted_at || b.updated_at || "").localeCompare(String(a.submitted_at || a.updated_at || "")));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname.startsWith("/api/admin/product-reviews/") && req.method === "PATCH") {
    const admin = await requirePlatformAdmin(req);
    const productId = pathId(url.pathname, "/api/admin/product-reviews/");
    const body = await readJsonBody(req);
    if (!["approve", "reject"].includes(body.decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode: 400 });
    const reason = String(body.reason || "").trim();
    if (body.decision === "reject" && reason.length < 4) throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode: 400 });
    const currentItems = configured.database
      ? await supabaseRequest("products", { query: `?select=*,stores(id,name,status,owner_id)&id=eq.${encodeURIComponent(productId)}&limit=1` })
      : (() => null)();
    let current = currentItems?.[0];
    let localDb = null;
    if (!configured.database) {
      localDb = await readLocalDb();
      const product = localDb.products.find(item => item.id === productId);
      current = product ? { ...product, stores: localDb.stores.find(store => store.id === product.store_id) || null } : null;
    }
    if (!current) throw Object.assign(new Error("商品不存在"), { statusCode: 404 });
    if (current.status !== "pending_review") throw Object.assign(new Error("只有待审核商品可以处理"), { statusCode: 409 });
    if (current.stores?.status !== "active") throw Object.assign(new Error("商品所属店铺不是正常营业状态"), { statusCode: 409 });
    if (body.decision === "approve") assertProductPublishReady(current);
    const approved = body.decision === "approve";
    const patch = {
      status: approved ? "active" : "rejected",
      reviewed_at: new Date().toISOString(),
      reviewed_by: admin.id,
      review_reason: approved ? (reason || null) : reason,
      updated_at: new Date().toISOString(),
    };
    let updated;
    if (configured.database) {
      const rows = await supabaseRequest("products", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(productId)}&status=eq.pending_review`,
        body: patch,
        prefer: "return=representation",
      });
      if (!rows?.[0]) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode: 409 });
      updated = rows[0];
      if (current.stores?.owner_id) {
        await supabaseRequest("notifications", { method: "POST", body: {
          id: crypto.randomUUID(),
          user_id: current.stores.owner_id,
          type: "product_review",
          title: approved ? "商品审核已通过" : "商品审核需要修改",
          body: approved ? `《${current.name}》已上架到市场。` : reason,
          data: { product_id:current.id, decision:body.decision },
          is_read: false,
          created_at: new Date().toISOString(),
        }, prefer: "return=minimal" });
      }
    } else {
      const index = localDb.products.findIndex(item => item.id === productId && item.status === "pending_review");
      if (index < 0) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode: 409 });
      localDb.products[index] = { ...localDb.products[index], ...patch };
      updated = localDb.products[index];
      if (current.stores?.owner_id) localDb.notifications.unshift({ id:crypto.randomUUID(), user_id:current.stores.owner_id, type:"product_review", title:approved ? "商品审核已通过" : "商品审核需要修改", body:approved ? `《${current.name}》已上架到市场。` : reason, data:{ product_id:current.id, decision:body.decision }, is_read:false, created_at:new Date().toISOString() });
      await writeLocalDb(localDb);
    }
    return send(res, 200, updated);
  }
  if (url.pathname === "/api/products" && req.method === "GET") {
    let items;
    if (configured.database) {
      items = await supabaseRequest("products", { query: "?select=*,product_variants(*),stores!inner(status)&status=eq.active&stores.status=eq.active&order=created_at.desc" });
    } else {
      const db = await readLocalDb();
      const activeStoreIds = new Set(db.stores.filter(store => store.status === "active").map(store => store.id));
      items = db.products.filter(product => product.status === "active" && (!product.store_id || activeStoreIds.has(product.store_id))).map(product => ({
        ...product,
        product_variants: db.productVariants.filter(variant => variant.product_id === product.id),
      }));
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/merchant/store" && req.method === "GET") {
    const user = await requestUser(req);
    const store = await findManagedStore(user);
    return send(res, 200, { store });
  }
  if (url.pathname === "/api/merchant/products" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const items = configured.database
      ? await supabaseRequest("products", { query: `?select=*&store_id=eq.${encodeURIComponent(store.id)}&order=updated_at.desc` })
      : (await readLocalDb()).products.filter(item => item.store_id === store.id);
    return send(res, 200, { items: items || [] });
  }
  const merchantVariantRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/variants(?:\/([^/]+))?$/);
  if (merchantVariantRoute) {
    const { store } = await requireStoreManager(req);
    const productId = decodeURIComponent(merchantVariantRoute[1]);
    const variantId = merchantVariantRoute[2] ? decodeURIComponent(merchantVariantRoute[2]) : "";
    await assertManagedProduct(productId, store.id);

    if (req.method === "GET" && !variantId) {
      const items = configured.database
        ? await supabaseRequest("product_variants", { query: `?select=*&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc` })
        : (await readLocalDb()).productVariants.filter(item => item.product_id === productId);
      return send(res, 200, { items: items || [] });
    }

    if (req.method === "POST" && !variantId) {
      const record = {
        id: crypto.randomUUID(),
        ...normalizeProductVariant(await readJsonBody(req), productId),
        created_at: new Date().toISOString(),
      };
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", { method: "POST", body: record, prefer: "return=representation" });
        return send(res, 201, rows?.[0] ?? record);
      }
      const db = await readLocalDb();
      db.productVariants.push(record);
      await writeLocalDb(db);
      return send(res, 201, record);
    }

    if (req.method === "PATCH" && variantId) {
      const patch = normalizeProductVariant(await readJsonBody(req), productId);
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          body: patch,
          prefer: "return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
        return send(res, 200, rows[0]);
      }
      const db = await readLocalDb();
      const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
      if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
      db.productVariants[index] = { ...db.productVariants[index], ...patch };
      await writeLocalDb(db);
      return send(res, 200, db.productVariants[index]);
    }

    if (req.method === "DELETE" && variantId) {
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", {
          method: "DELETE",
          query: `?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          prefer: "return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
      } else {
        const db = await readLocalDb();
        const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
        if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
        db.productVariants.splice(index, 1);
        await writeLocalDb(db);
      }
      return send(res, 200, { id: variantId });
    }
    return send(res, 405, { message: "规格接口不支持当前操作" });
  }
  if (url.pathname.startsWith("/api/merchant/products/") && req.method === "PATCH") {
    const { store } = await requireStoreManager(req);
    const productId = pathId(url.pathname, "/api/merchant/products/");
    const currentProduct = await assertManagedProduct(productId, store.id);
    const body = await readJsonBody(req);
    const patch = normalizeProductPatch(body, store);
    const nextProduct = { ...currentProduct, ...patch };
    const contentChanged = Object.keys(body).some(key => PRODUCT_REVIEWED_FIELDS.has(key));
    if (currentProduct.status === "pending_review" && contentChanged && nextProduct.status === "pending_review") {
      throw Object.assign(new Error("待审核商品不能直接修改，请先撤回为草稿"), { statusCode: 409 });
    }
    if (currentProduct.status === "active" && contentChanged && nextProduct.status === "active") {
      throw Object.assign(new Error("已上架商品修改后必须重新提交审核"), { statusCode: 409 });
    }
    if (nextProduct.status === "pending_review") {
      assertProductPublishReady(nextProduct);
      patch.submitted_at = new Date().toISOString();
      patch.reviewed_at = null;
      patch.reviewed_by = null;
      patch.review_reason = null;
    } else if (patch.status === "draft" || patch.status === "archived") {
      patch.submitted_at = null;
      patch.reviewed_at = null;
      patch.reviewed_by = null;
      patch.review_reason = null;
    }
    if (configured.database) {
      const rows = await supabaseRequest("products", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(store.id)}`,
        body: patch,
        prefer: "return=representation",
      });
      if (!rows?.[0]) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode: 404 });
      return send(res, 200, rows[0]);
    }
    const db = await readLocalDb();
    const index = db.products.findIndex(item => item.id === productId && item.store_id === store.id);
    if (index < 0) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode: 404 });
    db.products[index] = { ...db.products[index], ...patch };
    await writeLocalDb(db);
    return send(res, 200, db.products[index]);
  }
  if (url.pathname === "/api/products/assets" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    return send(res, 201, await storeProductImage(await readJsonBody(req, 9 * 1024 * 1024), store.id));
  }
  if (url.pathname === "/api/products" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    const record = normalizeProduct(await readJsonBody(req), store);
    if (configured.database) {
      const rows = await supabaseRequest("products", { method: "POST", body: record, prefer: "return=representation" });
      return send(res, 201, rows?.[0] ?? record);
    }
    await writeLocalProducts([record]);
    return send(res, 201, record);
  }
  if (url.pathname === "/api/products/import" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    const body = await readJsonBody(req);
    if (!Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { message: "没有可导入的商品" });
    if (body.items.length > 200) return send(res, 400, { message: "单次最多导入 200 个商品" });
    const records = body.items.map(item => normalizeProduct(item, store));
    const items = configured.database
      ? await supabaseRequest("products", { method: "POST", body: records, prefer: "return=representation" })
      : await writeLocalProducts(records);
    return send(res, 201, { items: items || records, count: records.length });
  }
  return send(res, 404, { message: "接口不存在" });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    console.error(error);
    send(res, error.statusCode || 500, { message: error.message || "服务处理失败" });
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[atelier-api] http://127.0.0.1:${PORT}`);
  console.log(`[atelier-api] runtime mode: ${APP_RUNTIME_MODE}`);
  console.log(`[atelier-api] image provider: ${IMAGE_AI_PROVIDER} (${configured.image ? "live" : "demo"}); database: ${configured.database ? "Supabase" : "local JSON"}`);
});
