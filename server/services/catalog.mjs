import crypto from "node:crypto";
import { configured } from "../config.mjs";
import { readLocalDb, supabaseRequest } from "../repositories/data.mjs";
import { normalizeVariantManufacturingSpec } from "./manufacturing-bindings.mjs";
import { isStoreQualificationCurrent } from "./store-qualification.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function optionalUuid(value, label) {
  const normalized = String(value || "").trim();
  if (normalized && !UUID_PATTERN.test(normalized)) throw Object.assign(new Error(`${label}不正确`), { statusCode:400 });
  return normalized || null;
}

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

export function normalizeMerchantStoreProfile(input = {}, current = {}) {
  const currentApplication = current?.application && typeof current.application === "object"
    ? current.application
    : {};
  const name = String(input.name ?? current.name ?? "").trim();
  const logoUrl = String(input.logo_url ?? current.logo_url ?? "").trim();
  const description = String(input.description ?? current.description ?? "").trim();
  const contactName = String(input.contact_name ?? currentApplication.contact_name ?? "").trim();
  const contactPhone = String(input.contact_phone ?? currentApplication.contact_phone ?? "").trim();
  const qualificationUrl = String(input.qualification_url ?? currentApplication.qualification_url ?? "").trim();
  const fulfillmentNote = String(input.fulfillment_note ?? currentApplication.fulfillment_note ?? "").trim();
  const categories = Array.isArray(input.product_categories)
    ? [...new Set(input.product_categories.map(item => String(item).trim()).filter(Boolean))].slice(0, 12)
    : Array.isArray(currentApplication.product_categories)
      ? currentApplication.product_categories
      : [];

  if (name.length < 2 || name.length > 50) throw Object.assign(new Error("店铺名称需要填写 2 到 50 个字符"), { statusCode: 400 });
  if (description.length < 20 || description.length > 500) throw Object.assign(new Error("店铺介绍需要填写 20 到 500 个字符"), { statusCode: 400 });
  if (contactName.length < 2 || contactName.length > 30) throw Object.assign(new Error("请填写联系人姓名"), { statusCode: 400 });
  if (!/^[+0-9\s-]{6,20}$/.test(contactPhone)) throw Object.assign(new Error("联系电话格式不正确"), { statusCode: 400 });
  if (categories.length === 0) throw Object.assign(new Error("请至少选择一个主营品类"), { statusCode: 400 });
  if (logoUrl && !/^https?:\/\//i.test(logoUrl)) throw Object.assign(new Error("店铺 Logo 需要填写完整的 http(s) 地址"), { statusCode: 400 });
  if (qualificationUrl && !/^https?:\/\//i.test(qualificationUrl)) throw Object.assign(new Error("资质证明需要填写完整的 http(s) 地址"), { statusCode: 400 });
  if (fulfillmentNote.length > 500) throw Object.assign(new Error("履约说明不能超过 500 个字符"), { statusCode: 400 });

  return {
    name,
    logo_url: logoUrl || null,
    description,
    application: {
      ...currentApplication,
      contact_name: contactName,
      contact_phone: contactPhone,
      product_categories: categories,
      qualification_url: qualificationUrl || null,
      fulfillment_note: fulfillmentNote || null,
    },
    updated_at: new Date().toISOString(),
  };
}

export function makeStoreSlug() {
  return `store-${crypto.randomBytes(6).toString("hex")}`;
}

export async function resolvePurchasableSelection(productId, variantId, quantity) {
  if (configured.database) {
    const products = await supabaseRequest("products", {
      query: `?select=id,name,sku,base_price,cover_url,status,store_id,stores(status,qualification_expires_at)&id=eq.${encodeURIComponent(productId)}&status=eq.active&limit=1`,
    });
    const product = products?.[0];
    if (!product) throw Object.assign(new Error("商品不存在或已下架"), { statusCode: 400 });
    if (product.store_id && !isStoreQualificationCurrent(product.stores)) {
      throw Object.assign(new Error("商家资质已过期，当前商品暂不可购买"), { statusCode:409, code:"STORE_QUALIFICATION_EXPIRED" });
    }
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
  "category_id",
  "brand_id",
  "ip_license_id",
  "catalog_attributes",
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
    category_id:input.category_id || null,
    brand_id:optionalUuid(input.brand_id,"品牌绑定"),
    ip_license_id:optionalUuid(input.ip_license_id,"IP 授权绑定"),
    resource_type: ["product", "template", "element"].includes(input.resource_type) ? input.resource_type : "product",
    description: input.description || "",
    cover_url: input.cover_url || "",
    gallery: Array.isArray(input.gallery) ? input.gallery : [],
    base_price: price,
    currency: input.currency || "CNY",
    customizable: input.customizable !== false,
    customization_schema: input.customization_schema && typeof input.customization_schema === "object" ? input.customization_schema : {},
    catalog_attributes:input.catalog_attributes && typeof input.catalog_attributes === "object" && !Array.isArray(input.catalog_attributes) ? input.catalog_attributes : {},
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
    current_review_version_id:null,
    approved_review_version_id:null,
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
  if ("category_id" in input) patch.category_id = String(input.category_id || "").trim() || null;
  if ("brand_id" in input) patch.brand_id = optionalUuid(input.brand_id,"品牌绑定");
  if ("ip_license_id" in input) patch.ip_license_id = optionalUuid(input.ip_license_id,"IP 授权绑定");
  if ("catalog_attributes" in input) {
    patch.catalog_attributes = input.catalog_attributes && typeof input.catalog_attributes === "object" && !Array.isArray(input.catalog_attributes)
      ? input.catalog_attributes
      : {};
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
  const barcode = String(input.barcode || "").trim() || null;
  const imageUrl = String(input.image_url || "").trim() || null;
  const price = Number(input.price ?? 0);
  const stock = Number(input.stock ?? 0);
  const lowStockThreshold = Number(input.low_stock_threshold ?? 5);
  const weightGrams = Number(input.weight_grams ?? 0);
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
  if (barcode && (barcode.length > 64 || !/^[A-Za-z0-9._/-]+$/.test(barcode))) {
    throw Object.assign(new Error("条码只能包含字母、数字、点、斜杠、下划线和连字符，且不能超过 64 个字符"), { statusCode: 400 });
  }
  if (imageUrl && (imageUrl.length > 2048 || !/^(https?:\/\/|\/)/i.test(imageUrl))) {
    throw Object.assign(new Error("规格图片需要使用 HTTPS、HTTP 或站内路径"), { statusCode: 400 });
  }
  if (!Number.isFinite(price) || price < 0 || price > 99999999) throw Object.assign(new Error("规格价格格式不正确"), { statusCode: 400 });
  if (!Number.isInteger(stock) || stock < 0 || stock > 999999) throw Object.assign(new Error("库存必须是 0 到 999999 的整数"), { statusCode: 400 });
  if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0 || lowStockThreshold > 999999) {
    throw Object.assign(new Error("低库存阈值必须是 0 到 999999 的整数"), { statusCode: 400 });
  }
  if (!Number.isInteger(weightGrams) || weightGrams < 0 || weightGrams > 1000000) {
    throw Object.assign(new Error("重量必须是 0 到 1000000 克的整数"), { statusCode: 400 });
  }
  return {
    product_id: productId,
    name,
    sku,
    barcode,
    image_url:imageUrl,
    attributes,
    manufacturing_spec:normalizeVariantManufacturingSpec(input.manufacturing_spec),
    price,
    stock,
    low_stock_threshold:lowStockThreshold,
    weight_grams:weightGrams,
    updated_at:new Date().toISOString(),
  };
}

export function variantAttributeSignature(attributes = {}) {
  return Object.entries(attributes)
    .map(([key, value]) => [String(key).trim(), String(value ?? "").trim()])
    .filter(([key, value]) => key && value)
    .sort(([left], [right]) => left.localeCompare(right, "zh-CN"))
    .map(([key, value]) => `${key}=${value}`)
    .join("|");
}

export function assertVariantIdentifiersAvailable(existing = [], candidate, excludeId = "") {
  const signature = variantAttributeSignature(candidate.attributes);
  const collision = existing.find(item => item.id !== excludeId && (
    (candidate.sku && item.sku === candidate.sku)
    || (candidate.barcode && item.barcode === candidate.barcode)
    || (signature && variantAttributeSignature(item.attributes) === signature)
  ));
  if (!collision) return;
  if (candidate.sku && collision.sku === candidate.sku) {
    throw Object.assign(new Error(`规格 SKU “${candidate.sku}”已存在`), { statusCode: 409 });
  }
  if (candidate.barcode && collision.barcode === candidate.barcode) {
    throw Object.assign(new Error(`条码“${candidate.barcode}”已存在`), { statusCode: 409 });
  }
  throw Object.assign(new Error("相同销售属性组合的规格已存在"), { statusCode: 409 });
}

export function normalizeVariantGeneration(input = {}, productId) {
  const rawAxes = Array.isArray(input.axes) ? input.axes : [];
  if (rawAxes.length < 1 || rawAxes.length > 3) {
    throw Object.assign(new Error("规格组合需要设置 1 到 3 个销售属性"), { statusCode: 400 });
  }
  const usedKeys = new Set();
  const axes = rawAxes.map((rawAxis, axisIndex) => {
    const key = String(rawAxis?.key || "").trim();
    const label = String(rawAxis?.label || "").trim();
    const values = Array.from(new Set(
      (Array.isArray(rawAxis?.values) ? rawAxis.values : [])
        .map(value => String(value ?? "").trim())
        .filter(Boolean),
    ));
    if (!key || key.length > 40 || !label || label.length > 40) {
      throw Object.assign(new Error(`第 ${axisIndex + 1} 个销售属性的名称不正确`), { statusCode: 400 });
    }
    if (usedKeys.has(key)) throw Object.assign(new Error(`销售属性“${label}”重复`), { statusCode: 400 });
    if (!values.length || values.length > 20 || values.some(value => value.length > 50)) {
      throw Object.assign(new Error(`销售属性“${label}”需要填写 1 到 20 个有效选项`), { statusCode: 400 });
    }
    usedKeys.add(key);
    return { key, label, values };
  });
  const combinationCount = axes.reduce((count, axis) => count * axis.values.length, 1);
  if (combinationCount > 100) {
    throw Object.assign(new Error("单次最多生成 100 个规格组合"), { statusCode: 400 });
  }
  const skuPrefix = String(input.sku_prefix || "SKU").trim().replace(/\s+/g, "-").slice(0, 88) || "SKU";
  let combinations = [{}];
  for (const axis of axes) {
    combinations = combinations.flatMap(attributes => axis.values.map(value => ({ ...attributes, [axis.key]:value })));
  }
  return combinations.map((attributes, index) => normalizeProductVariant({
    name:axes.map(axis => attributes[axis.key]).join(" / "),
    sku:`${skuPrefix}-${String(index + 1).padStart(3, "0")}`,
    barcode:null,
    image_url:input.image_url,
    attributes,
    manufacturing_spec:input.manufacturing_spec,
    price:input.price,
    stock:input.stock,
    low_stock_threshold:input.low_stock_threshold,
    weight_grams:input.weight_grams,
  }, productId));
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
