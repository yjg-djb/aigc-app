import crypto from "node:crypto";
import { configured } from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  upsertLocalRecord,
} from "../repositories/data.mjs";
import { getManufacturingProfile } from "./manufacturing-profiles.mjs";
import { listCategorySchemas, resolveProductCategory } from "./category-schema.mjs";
import { evaluateManufacturingBinding } from "./manufacturing-bindings.mjs";

const ACTIVE_REQUIRED_LISTS = [
  ["fixed_attributes", "固定属性"],
  ["editable_attributes", "可编辑属性"],
];

function invalid(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function normalizeText(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text) throw invalid(`请填写${label}`);
  if (text.length > maxLength) throw invalid(`${label}不能超过 ${maxLength} 个字符`);
  return text;
}

function normalizeList(value, label, limit = 30) {
  const source = Array.isArray(value)
    ? value
    : String(value || "").split(/[\n,，]/);
  const items = Array.from(new Set(
    source
      .map(item => String(item || "").trim())
      .filter(Boolean),
  ));
  if (items.length > limit) throw invalid(`${label}最多填写 ${limit} 项`);
  if (items.some(item => item.length > 80)) {
    throw invalid(`${label}单项不能超过 80 个字符`);
  }
  return items;
}

function normalizeAttributes(value, label, prefix) {
  if (!Array.isArray(value)) return [];
  const items = value.slice(0, 20).flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const attributeLabel = String(item.label || "").trim();
    if (!attributeLabel) return [];
    if (attributeLabel.length > 60) throw invalid(`${label}名称不能超过 60 个字符`);
    const attributeValue = String(item.value || "").trim();
    if (attributeValue.length > 160) throw invalid(`${label}说明不能超过 160 个字符`);
    const options = normalizeList(item.options, `${attributeLabel}选项`, 20);
    return [{
      key: String(item.key || `${prefix}_${index + 1}`).trim().slice(0, 80)
        || `${prefix}_${index + 1}`,
      label: attributeLabel,
      ...(attributeValue ? { value: attributeValue } : {}),
      ...(options.length ? { options } : {}),
    }];
  });
  const labels = items.map(item => item.label);
  if (new Set(labels).size !== labels.length) throw invalid(`${label}名称不能重复`);
  return items;
}

function ensureTemplateCanActivate(record, product, profile) {
  if (product.status !== "active") {
    throw invalid("商品通过平台审核并上架后，模板才能启用", 409);
  }
  if (!product.customizable) {
    throw invalid("当前商品未开启定制能力，不能启用 AI 产品模板", 409);
  }
  if (!profile || profile.status !== "active") {
    throw invalid("请先完整维护并启用店铺制造能力档案", 409);
  }
  for (const [field, label] of ACTIVE_REQUIRED_LISTS) {
    if (!record[field].length) throw invalid(`启用模板前必须填写${label}`);
  }
  const incompleteFixed = record.fixed_attributes
    .filter(item => !item.value)
    .map(item => item.label);
  if (incompleteFixed.length) {
    throw invalid(`固定属性需要写明不可变边界：${incompleteFixed.join("、")}`);
  }
  const incompleteEditable = record.editable_attributes
    .filter(item => !item.options?.length)
    .map(item => item.label);
  if (incompleteEditable.length) {
    throw invalid(`可编辑属性需要写明允许选项：${incompleteEditable.join("、")}`);
  }
  const ruleRequirements = [
    ["allowed_processes", "可用工艺"],
    ["required_materials", "必需材料"],
    ["forbidden_changes", "禁止变更"],
    ["quality_checks", "质检要求"],
  ];
  for (const [field, label] of ruleRequirements) {
    if (!record.manufacturing_rules[field].length) {
      throw invalid(`启用模板前必须填写${label}`);
    }
  }
  const fixedLabels = new Set(record.fixed_attributes.map(item => item.label));
  const overlap = record.editable_attributes
    .map(item => item.label)
    .filter(label => fixedLabels.has(label));
  if (overlap.length) {
    throw invalid(`固定属性与可编辑属性不能冲突：${overlap.join("、")}`);
  }
  const unsupportedProcesses = record.manufacturing_rules.allowed_processes
    .filter(item => !profile.process.includes(item));
  if (unsupportedProcesses.length) {
    throw invalid(`制造档案未声明支持这些工艺：${unsupportedProcesses.join("、")}`, 409);
  }
  const unsupportedMaterials = record.manufacturing_rules.required_materials
    .filter(item => !profile.materials.includes(item));
  if (unsupportedMaterials.length) {
    throw invalid(`制造档案未声明支持这些材料：${unsupportedMaterials.join("、")}`, 409);
  }
}

export function normalizeProductTemplateInput(
  input = {},
  { product, storeId, current = null, profile = null, category = null, variants = [], enforceBinding = false },
) {
  const status = input.status === "active" ? "active" : "draft";
  const record = {
    store_id: storeId,
    product_id: product.id,
    template_key: current?.template_key || `merchant-product:${product.id}`,
    title: normalizeText(input.title || `${product.name}定制模板`, "模板名称", 120),
    category: normalizeText(product.category, "商品分类", 80),
    base_model: normalizeText(input.base_model || input.baseModel, "基础型号", 160),
    fixed_attributes: normalizeAttributes(
      input.fixed_attributes || input.fixedAttributes,
      "固定属性",
      "fixed",
    ),
    editable_attributes: normalizeAttributes(
      input.editable_attributes || input.editableAttributes,
      "可编辑属性",
      "editable",
    ),
    manufacturing_rules: {
      allowed_processes: normalizeList(
        input.manufacturing_rules?.allowed_processes
          || input.manufacturingRules?.allowedProcesses,
        "可用工艺",
      ),
      required_materials: normalizeList(
        input.manufacturing_rules?.required_materials
          || input.manufacturingRules?.requiredMaterials,
        "必需材料",
      ),
      forbidden_changes: normalizeList(
        input.manufacturing_rules?.forbidden_changes
          || input.manufacturingRules?.forbiddenChanges,
        "禁止变更",
      ),
      quality_checks: normalizeList(
        input.manufacturing_rules?.quality_checks
          || input.manufacturingRules?.qualityChecks,
        "质检要求",
      ),
    },
    status,
  };
  if (status === "active") {
    ensureTemplateCanActivate(record, product, profile);
    if (enforceBinding) {
      const binding = evaluateManufacturingBinding({ product, variants, profile, category, template:record });
      if (binding.status !== "ready") {
        throw invalid(`制造绑定未通过：${binding.issues.slice(0, 6).map(issue => issue.message).join("；")}`, 409);
      }
    }
  }
  return record;
}

export async function getProductTemplate(productId, storeId) {
  const items = configured.database
    ? await supabaseRequest("product_templates", {
      query: `?select=*&product_id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}&order=version.desc&limit=1`,
    })
    : (await readLocalDb()).productTemplates
      .filter(item => item.product_id === productId && item.store_id === storeId)
      .sort((a, b) => Number(b.version || 0) - Number(a.version || 0))
      .slice(0, 1);
  return items?.[0] || null;
}

async function getProductVariants(productId) {
  if (configured.database) {
    return await supabaseRequest("product_variants", {
      query:`?select=*&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc`,
    }) || [];
  }
  return (await readLocalDb()).productVariants.filter(item => item.product_id === productId);
}

export async function getProductTemplateBindingContext(product, storeId, overrides = {}) {
  const [template, profile, variants, category] = await Promise.all([
    overrides.template === undefined ? getProductTemplate(product.id, storeId) : overrides.template,
    overrides.profile === undefined ? getManufacturingProfile(storeId) : overrides.profile,
    overrides.variants === undefined ? getProductVariants(product.id) : overrides.variants,
    overrides.category === undefined ? resolveProductCategory(product).catch(() => null) : overrides.category,
  ]);
  return {
    template,
    manufacturingProfile:profile,
    variants,
    category,
    manufacturingBinding:evaluateManufacturingBinding({ product, variants, profile, category, template }),
  };
}

export async function saveProductTemplate(input, product, storeId) {
  const [current, profile, variants, category] = await Promise.all([
    getProductTemplate(product.id, storeId),
    getManufacturingProfile(storeId),
    getProductVariants(product.id),
    resolveProductCategory(product).catch(() => null),
  ]);
  const normalized = normalizeProductTemplateInput(input, {
    product,
    storeId,
    current,
    profile,
    variants,
    category,
    enforceBinding:true,
  });
  const now = new Date().toISOString();
  const record = {
    ...current,
    id: current?.id || crypto.randomUUID(),
    ...normalized,
    version: Number(current?.version || 0) + 1,
    created_at: current?.created_at || now,
    updated_at: now,
  };

  if (configured.database) {
    const rows = current
      ? await supabaseRequest("product_templates", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(current.id)}&product_id=eq.${encodeURIComponent(product.id)}&store_id=eq.${encodeURIComponent(storeId)}`,
        body: record,
        prefer: "return=representation",
      })
      : await supabaseRequest("product_templates", {
        method: "POST",
        body: record,
        prefer: "return=representation",
      });
    return rows?.[0] || record;
  }

  return upsertLocalRecord("productTemplates", record);
}

async function persistTemplateDeactivation(current, storeId, status = "draft") {
  if (!current || current.status !== "active") return current;
  const nextStatus = status === "archived" ? "archived" : "draft";
  const record = {
    ...current,
    status: nextStatus,
    version: Number(current.version || 0) + 1,
    updated_at: new Date().toISOString(),
  };
  if (configured.database) {
    const rows = await supabaseRequest("product_templates", {
      method: "PATCH",
      query: `?id=eq.${encodeURIComponent(current.id)}&store_id=eq.${encodeURIComponent(storeId)}`,
      body: record,
      prefer: "return=representation",
    });
    return rows?.[0] || record;
  }
  return upsertLocalRecord("productTemplates", record);
}

export async function deactivateProductTemplate(productId, storeId, status = "draft") {
  return persistTemplateDeactivation(
    await getProductTemplate(productId, storeId),
    storeId,
    status,
  );
}

export function productTemplateMatchesProfile(template, profile) {
  if (!profile || profile.status !== "active") return false;
  const rules = template?.manufacturing_rules || {};
  const processes = Array.isArray(rules.allowed_processes) ? rules.allowed_processes : [];
  const materials = Array.isArray(rules.required_materials) ? rules.required_materials : [];
  const profileProcesses = Array.isArray(profile.process) ? profile.process : [];
  const profileMaterials = Array.isArray(profile.materials) ? profile.materials : [];
  return processes.every(item => profileProcesses.includes(item))
    && materials.every(item => profileMaterials.includes(item));
}

export async function reconcileProductTemplatesForProfile(storeId, profile) {
  const db = configured.database ? null : await readLocalDb();
  const [activeTemplates, products, categories] = await Promise.all([
    configured.database
      ? supabaseRequest("product_templates", { query:`?select=*&store_id=eq.${encodeURIComponent(storeId)}&status=eq.active` })
      : db.productTemplates.filter(item => item.store_id === storeId && item.status === "active"),
    configured.database
      ? supabaseRequest("products", { query:`?select=*&store_id=eq.${encodeURIComponent(storeId)}` })
      : db.products.filter(item => item.store_id === storeId),
    listCategorySchemas(),
  ]);
  const productIds = Array.from(new Set((activeTemplates || []).map(item => item.product_id)));
  const variants = configured.database
    ? productIds.length
      ? await supabaseRequest("product_variants", { query:`?select=*&product_id=in.(${productIds.map(encodeURIComponent).join(",")})` })
      : []
    : db.productVariants.filter(item => productIds.includes(item.product_id));
  const productById = new Map((products || []).map(item => [item.id, item]));
  const incompatible = (activeTemplates || []).filter(template => {
    const product = productById.get(template.product_id);
    const category = product && ((categories || []).find(item => item.id === product.category_id) || (categories || []).find(item => item.name === product.category));
    const productVariants = (variants || []).filter(item => item.product_id === template.product_id);
    return !product || evaluateManufacturingBinding({ product, variants:productVariants, profile, category, template }).status !== "ready";
  });
  await Promise.all(incompatible.map(template =>
    persistTemplateDeactivation(template, storeId, "draft")));
  return incompatible.length;
}
