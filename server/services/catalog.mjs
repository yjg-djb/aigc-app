import crypto from "node:crypto";
import { configured } from "../config.mjs";
import { readLocalDb, supabaseRequest } from "../repositories/data.mjs";

export function normalizeStoreApplication(input = {}) {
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

export function makeStoreSlug() {
  return `store-${crypto.randomBytes(6).toString("hex")}`;
}

export async function resolvePurchasableSelection(productId, variantId, quantity) {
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

export function assertProductPublishReady(product = {}) {
  const issues = productPublishIssues(product);
  if (issues.length) {
    throw Object.assign(new Error(`商品暂不能提交审核，请补充：${issues.join("、")}`), { statusCode: 400 });
  }
}

const MERCHANT_PRODUCT_STATUSES = new Set(["draft", "pending_review", "archived"]);
export const PRODUCT_REVIEWED_FIELDS = new Set([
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

export function normalizeProduct(input = {}, store) {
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

export function normalizeProductPatch(input = {}, store) {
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

export function normalizeProductVariant(input = {}, productId) {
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

export async function assertManagedProduct(productId, storeId) {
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
