import http from "node:http";
import crypto from "node:crypto";
import {
  configured,
  DOUBAO_TEXT_MODEL,
  IMAGE_AI_PROVIDER,
  PORT,
  selectedImageModel,
} from "./config.mjs";
import { requestUserId, requirePlatformAdmin, requireStoreManager } from "./auth.mjs";
import { normalizeQuantity, pathId, readJsonBody, send } from "./http.mjs";
import {
  persistRecord,
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
  writeLocalProducts,
} from "./repositories/data.mjs";
import { generateAsset, guideProductDesign, storeProductImage } from "./services/generation.mjs";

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

async function handle(req, res) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, { ok: true, configured, languageProvider: "doubao", languageModel: DOUBAO_TEXT_MODEL, imageProvider: IMAGE_AI_PROVIDER, imageModel: selectedImageModel });
  }
  if (req.method === "POST" && url.pathname === "/api/ai/orchestrate") {
    const body = await readJsonBody(req);
    const input = body?.input || {};
    if (body?.task === "guide") return send(res, 200, await guideProductDesign(input));
    const userId = await requestUserId(req);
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
    if (!Array.isArray(body.items) || body.items.length === 0) return send(res, 400, { message: "订单中没有商品" });
    if (configured.database) {
      const orderId = await supabaseRequest("rpc/create_order", { method: "POST", body: { p_items: body.items, p_address_id: body.addressId || null, p_note: body.note || "", p_user_id: userId } });
      const rows = await supabaseRequest("orders", { query: `?select=*,order_items(*),order_fulfillments(*)&id=eq.${orderId}&limit=1` });
      return send(res, 201, rows?.[0] || { id: orderId });
    }
    const db = await readLocalDb();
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
    const order = { id: orderId, order_no: `OD${Date.now()}`, user_id: userId, address_id: body.addressId || null, status: "pending_payment", payment_status: "unpaid", currency: "CNY", subtotal, shipping_fee: 0, discount: 0, total: subtotal, note: body.note || "", created_at: now, updated_at: now, order_items: orderItems, order_fulfillments:orderFulfillments };
    db.orders.unshift(order);
    db.orderFulfillments.unshift(...orderFulfillments);
    db.cartItems = db.cartItems.filter(cartItem => !(cartItem.user_id === userId && body.items.some(item =>
      String(item.product_id) === String(cartItem.product_id)
      && String(item.variant_id || "") === String(cartItem.variant_id || "")
    )));
    db.notifications.unshift({ id: crypto.randomUUID(), user_id: userId, type: "order", title: "订单已创建", body: "请完成支付以继续处理订单", data: { order_id: order.id }, is_read: false, created_at: now });
    await writeLocalDb(db);
    return send(res, 201, order);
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
    const { store } = await requireStoreManager(req);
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
  console.log(`[atelier-api] image provider: ${IMAGE_AI_PROVIDER} (${configured.image ? "live" : "demo"}); database: ${configured.database ? "Supabase" : "local JSON"}`);
});
