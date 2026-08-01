import crypto from "node:crypto";

import { configured } from "../config.mjs";
import { readLocalDb, supabaseRequest } from "../repositories/data.mjs";

const PRODUCT_FIELDS = [
  ["sku", "商品 SKU"],
  ["name", "商品名称"],
  ["category", "商品分类"],
  ["category_id", "平台类目"],
  ["catalog_attributes", "类目属性"],
  ["resource_type", "商品类型"],
  ["description", "商品描述"],
  ["cover_url", "商品主图"],
  ["gallery", "商品图集"],
  ["base_price", "基础价格"],
  ["currency", "币种"],
  ["customizable", "AI 定制开关"],
  ["customization_schema", "定制范围"],
  ["metadata", "展示与制造信息"],
];

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value ?? null;
}

function equal(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function productEvidence(product = {}) {
  return Object.fromEntries(PRODUCT_FIELDS.map(([field]) => [field, canonical(product[field])]));
}

function variantEvidence(variant = {}) {
  return {
    id:variant.id,
    name:variant.name,
    sku:variant.sku ?? null,
    barcode:variant.barcode ?? null,
    image_url:variant.image_url ?? null,
    attributes:canonical(variant.attributes || {}),
    manufacturing_spec:canonical(variant.manufacturing_spec || {}),
    price:Number(variant.price || 0),
    weight_grams:Number(variant.weight_grams || 0),
  };
}

function templateEvidence(template) {
  if (!template) return null;
  return {
    id:template.id,
    template_key:template.template_key,
    title:template.title,
    category:template.category,
    base_model:template.base_model,
    fixed_attributes:canonical(template.fixed_attributes || []),
    editable_attributes:canonical(template.editable_attributes || []),
    manufacturing_rules:canonical(template.manufacturing_rules || {}),
    version:Number(template.version || 1),
  };
}

export function buildProductReviewSnapshot(product, variants = [], template = null) {
  return {
    product:productEvidence(product),
    variants:variants
      .map(variantEvidence)
      .sort((left, right) => String(left.id).localeCompare(String(right.id))),
    template:templateEvidence(template),
  };
}

export function diffProductReviewSnapshots(current = {}, base = null) {
  if (!base) return [];
  const changes = [];
  for (const [field, label] of PRODUCT_FIELDS) {
    const before = base.product?.[field] ?? null;
    const after = current.product?.[field] ?? null;
    if (!equal(before, after)) changes.push({ path:`product.${field}`, label, kind:"modified", before, after });
  }

  const currentVariants = new Map((current.variants || []).map(item => [item.id, item]));
  const baseVariants = new Map((base.variants || []).map(item => [item.id, item]));
  for (const [id, after] of currentVariants) {
    const before = baseVariants.get(id);
    if (!before) changes.push({ path:`variants.${id}`, label:`新增规格：${after.name}`, kind:"added", before:null, after });
    else if (!equal(before, after)) changes.push({ path:`variants.${id}`, label:`规格变更：${after.name}`, kind:"modified", before, after });
  }
  for (const [id, before] of baseVariants) {
    if (!currentVariants.has(id)) changes.push({ path:`variants.${id}`, label:`删除规格：${before.name}`, kind:"removed", before, after:null });
  }
  if (!equal(base.template ?? null, current.template ?? null)) {
    changes.push({
      path:"template",
      label:base.template && current.template ? "AI 商品模板变更" : current.template ? "新增 AI 商品模板" : "移除 AI 商品模板",
      kind:base.template && current.template ? "modified" : current.template ? "added" : "removed",
      before:base.template ?? null,
      after:current.template ?? null,
    });
  }
  return changes;
}

export function attachProductReviewEvidence(products = [], versions = []) {
  const byId = new Map(versions.map(version => [version.id, version]));
  return products.map(product => {
    const current = byId.get(product.current_review_version_id)
      || versions.filter(version => version.product_id === product.id).sort((left, right) => right.version - left.version)[0]
      || null;
    if (!current) return product;
    const base = current.base_version_id ? byId.get(current.base_version_id) || null : null;
    return {
      ...product,
      review_version:{
        ...current,
        base_version:base ? { id:base.id, version:base.version, status:base.status } : null,
        changes:diffProductReviewSnapshots(current.snapshot, base?.snapshot || null),
      },
    };
  });
}

export async function listProductReviewVersions(productIds = []) {
  const ids = Array.from(new Set(productIds.filter(Boolean)));
  if (!ids.length) return [];
  if (configured.database) {
    const encoded = ids.map(id => encodeURIComponent(id)).join(",");
    return await supabaseRequest("product_review_versions", {
      query:`?select=*&product_id=in.(${encoded})&order=product_id.asc,version.desc`,
    }) || [];
  }
  const selected = new Set(ids);
  return (await readLocalDb()).productReviewVersions.filter(version => selected.has(version.product_id));
}

export function createLocalProductReviewVersion(db, product, submittedBy = null) {
  db.productReviewVersions ||= [];
  const existing = db.productReviewVersions
    .filter(version => version.product_id === product.id)
    .sort((left, right) => right.version - left.version);
  if (existing[0]?.status === "pending") throw Object.assign(new Error("商品已经存在待审核版本"), { statusCode:409 });
  const template = (db.productTemplates || [])
    .filter(item => item.product_id === product.id)
    .sort((left, right) => Number(right.version || 0) - Number(left.version || 0))[0] || null;
  const version = {
    id:crypto.randomUUID(),
    product_id:product.id,
    store_id:product.store_id,
    version:Number(existing[0]?.version || 0) + 1,
    base_version_id:existing[0]?.id || null,
    status:"pending",
    snapshot:buildProductReviewSnapshot(
      product,
      (db.productVariants || []).filter(item => item.product_id === product.id),
      template,
    ),
    submitted_by:submittedBy,
    submitted_at:product.submitted_at || new Date().toISOString(),
    reviewed_by:null,
    reviewed_at:null,
    review_reason:null,
  };
  db.productReviewVersions.unshift(version);
  product.current_review_version_id = version.id;
  return version;
}

export function withdrawLocalProductReviewVersion(db, product) {
  const version = (db.productReviewVersions || []).find(item => item.id === product.current_review_version_id);
  if (!version || version.status !== "pending") return null;
  version.status = "withdrawn";
  product.current_review_version_id = version.base_version_id || null;
  return version;
}

export function syncLocalProductReviewTransition(db, before, product, submittedBy = null) {
  if (product.status === "pending_review" && before?.status !== "pending_review") {
    const hasHistory = (db.productReviewVersions || []).some(version => version.product_id === product.id);
    if (!hasHistory && ["active", "rejected"].includes(before?.status)) {
      const template = (db.productTemplates || [])
        .filter(item => item.product_id === product.id)
        .sort((left, right) => Number(right.version || 0) - Number(left.version || 0))[0] || null;
      const baseline = {
        id:crypto.randomUUID(),
        product_id:product.id,
        store_id:product.store_id,
        version:1,
        base_version_id:null,
        status:before.status === "active" ? "approved" : "rejected",
        snapshot:buildProductReviewSnapshot(
          before,
          (db.productVariants || []).filter(item => item.product_id === product.id),
          template,
        ),
        submitted_by:submittedBy,
        submitted_at:before.submitted_at || before.created_at || new Date().toISOString(),
        reviewed_by:before.reviewed_by || null,
        reviewed_at:before.reviewed_at || null,
        review_reason:before.review_reason || null,
      };
      db.productReviewVersions.unshift(baseline);
      product.current_review_version_id = baseline.id;
      if (baseline.status === "approved") product.approved_review_version_id = baseline.id;
    }
    return createLocalProductReviewVersion(db, product, submittedBy);
  }
  if (before?.status === "pending_review" && product.status !== "pending_review") {
    return withdrawLocalProductReviewVersion(db, product);
  }
  return null;
}
