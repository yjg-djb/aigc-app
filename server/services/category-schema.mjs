import crypto from "node:crypto";

import { configured } from "../config.mjs";
import { readLocalDb, supabaseRequest } from "../repositories/data.mjs";
import { normalizeManufacturingRequirements } from "./manufacturing-bindings.mjs";

export const CATEGORY_ATTRIBUTE_LAYERS = new Set(["sales", "display", "manufacturing", "ai_editable"]);
export const CATEGORY_ATTRIBUTE_VALUE_TYPES = new Set(["text", "select", "number", "boolean"]);

const invalid = message => Object.assign(new Error(message), { statusCode:400 });

function effectiveManufacturingRequirements(category, categories, effective) {
  const chain = effective
    ? categoryAncestors(category, categories).map(id => categories.find(item => item.id === id)).filter(Boolean)
    : [category];
  const merged = { allowed_materials:[], allowed_processes:[], required_limitations:[], required_quality_checks:[] };
  for (const item of chain) {
    const requirements = normalizeManufacturingRequirements(item.manufacturing_requirements);
    if (requirements.allowed_materials.length) merged.allowed_materials = requirements.allowed_materials;
    if (requirements.allowed_processes.length) merged.allowed_processes = requirements.allowed_processes;
    merged.required_limitations = Array.from(new Set([...merged.required_limitations, ...requirements.required_limitations]));
    merged.required_quality_checks = Array.from(new Set([...merged.required_quality_checks, ...requirements.required_quality_checks]));
  }
  return merged;
}

function categoryAncestors(category, categories) {
  const byId = new Map(categories.map(item => [item.id, item]));
  const ancestors = [];
  let current = category;
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    ancestors.unshift(current.id);
    current = current.parent_id ? byId.get(current.parent_id) : null;
  }
  return ancestors;
}

export function assembleCategorySchemas(categories = [], attributes = [], { includeInactive = false, effectiveAttributes = true } = {}) {
  const visibleCategories = categories
    .filter(item => includeInactive || item.status === "active")
    .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
  return visibleCategories.map(category => {
    const ancestorIds = new Set(categoryAncestors(category, categories));
    if (!effectiveAttributes) {
      ancestorIds.clear();
      ancestorIds.add(category.id);
    }
    const resolvedAttributes = attributes
      .filter(attribute => ancestorIds.has(attribute.category_id))
      .filter(attribute => attribute.category_id === category.id || attribute.applies_to_descendants !== false)
      .filter(attribute => includeInactive || attribute.status === "active")
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    return {
      ...category,
      manufacturing_requirements:effectiveManufacturingRequirements(category, categories, effectiveAttributes),
      attributes:resolvedAttributes,
    };
  });
}

export async function listCategorySchemas(options = {}) {
  if (configured.database) {
    const statusQuery = options.includeInactive ? "" : "&status=eq.active";
    const [categories, attributes] = await Promise.all([
      supabaseRequest("product_categories", { query:`?select=*${statusQuery}&order=sort_order.asc,name.asc` }),
      supabaseRequest("category_attributes", { query:`?select=*${statusQuery}&order=sort_order.asc,label.asc` }),
    ]);
    return assembleCategorySchemas(categories || [], attributes || [], options);
  }
  const db = await readLocalDb();
  return assembleCategorySchemas(db.productCategories || [], db.categoryAttributes || [], options);
}

export async function resolveProductCategory(input = {}) {
  const schemas = await listCategorySchemas();
  const categoryId = String(input.category_id || "").trim();
  const categoryName = String(input.category || "").trim();
  const schema = schemas.find(item => item.id === categoryId)
    || schemas.find(item => item.name === categoryName);
  if (!schema) throw invalid("请选择平台已启用的商品类目");
  if (!schema.allows_products) throw invalid("请选择可发布商品的末级类目");
  return schema;
}

export function normalizeCatalogAttributes(input = {}, schema, { requireRequired = false } = {}) {
  const raw = input.catalog_attributes && typeof input.catalog_attributes === "object" && !Array.isArray(input.catalog_attributes)
    ? input.catalog_attributes
    : {};
  const normalized = {};
  for (const definition of schema.attributes || []) {
    const incoming = raw[definition.key];
    const empty = incoming === undefined || incoming === null || String(incoming).trim() === "";
    if (empty) {
      if (requireRequired && definition.required) throw invalid(`请填写${definition.label}`);
      continue;
    }
    if (definition.value_type === "boolean") {
      if (typeof incoming !== "boolean") throw invalid(`${definition.label}需要选择是或否`);
      normalized[definition.key] = incoming;
      continue;
    }
    if (definition.value_type === "number") {
      const value = Number(incoming);
      if (!Number.isFinite(value)) throw invalid(`${definition.label}需要填写有效数字`);
      normalized[definition.key] = value;
      continue;
    }
    const value = String(incoming).trim();
    if (value.length > 160) throw invalid(`${definition.label}不能超过 160 个字符`);
    if (definition.value_type === "select" && definition.options?.length && !definition.options.includes(value)) {
      throw invalid(`${definition.label}不在平台允许的选项中`);
    }
    normalized[definition.key] = value;
  }
  return normalized;
}

export function normalizeCategoryInput(input = {}, current = {}) {
  const name = String(input.name ?? current.name ?? "").trim();
  const slug = String(input.slug ?? current.slug ?? "").trim().toLowerCase();
  const status = String(input.status ?? current.status ?? "active");
  if (name.length < 2 || name.length > 40) throw invalid("类目名称需要填写 2 到 40 个字符");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw invalid("类目标识只能使用小写字母、数字和单个连字符");
  if (!["active", "disabled"].includes(status)) throw invalid("类目状态不正确");
  return {
    id:current.id || crypto.randomUUID(),
    parent_id:input.parent_id ?? current.parent_id ?? null,
    name,
    slug,
    allows_products:input.allows_products ?? current.allows_products ?? true,
    manufacturing_requirements:normalizeManufacturingRequirements(
      input.manufacturing_requirements ?? current.manufacturing_requirements,
    ),
    status,
    sort_order:Number(input.sort_order ?? current.sort_order ?? 0),
    updated_at:new Date().toISOString(),
  };
}

export function normalizeCategoryAttributeInput(input = {}, categoryId, current = {}) {
  const key = String(input.key ?? current.key ?? "").trim();
  const label = String(input.label ?? current.label ?? "").trim();
  const layer = String(input.layer ?? current.layer ?? "display");
  const valueType = String(input.value_type ?? current.value_type ?? "text");
  const options = Array.isArray(input.options ?? current.options)
    ? [...new Set((input.options ?? current.options).map(item => String(item).trim()).filter(Boolean))].slice(0, 50)
    : [];
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) throw invalid("属性键需要使用 2 到 40 位小写字母、数字或下划线");
  if (label.length < 2 || label.length > 40) throw invalid("属性名称需要填写 2 到 40 个字符");
  if (!CATEGORY_ATTRIBUTE_LAYERS.has(layer)) throw invalid("属性层级不正确");
  if (!CATEGORY_ATTRIBUTE_VALUE_TYPES.has(valueType)) throw invalid("属性值类型不正确");
  if (valueType === "select" && options.length === 0) throw invalid("选择型属性至少需要一个选项");
  return {
    id:current.id || crypto.randomUUID(),
    category_id:categoryId,
    key,
    label,
    layer,
    value_type:valueType,
    required:input.required ?? current.required ?? false,
    unit:String(input.unit ?? current.unit ?? "").trim() || null,
    options,
    applies_to_descendants:input.applies_to_descendants ?? current.applies_to_descendants ?? true,
    status:["active", "disabled"].includes(input.status ?? current.status) ? (input.status ?? current.status) : "active",
    sort_order:Number(input.sort_order ?? current.sort_order ?? 0),
    updated_at:new Date().toISOString(),
  };
}
