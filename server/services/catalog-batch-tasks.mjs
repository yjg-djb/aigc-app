import crypto from "node:crypto";

import {
  AI_WORKER_DEPLOYMENT_SCOPE,
  CATALOG_TASK_CHUNK_SIZE,
  CATALOG_TASK_LEASE_MS,
  CATALOG_TASK_MAX_ATTEMPTS,
  configured,
} from "../config.mjs";
import {
  readLocalDb,
  supabaseRpc,
  supabaseRequest,
  writeLocalDb,
} from "../repositories/data.mjs";
import { assertProductPublishReady } from "./catalog.mjs";
import { normalizeCatalogAttributes, resolveProductCategory } from "./category-schema.mjs";
import { appendLocalInventoryMovement } from "./inventory.mjs";
import {
  createLocalProductReviewVersion,
  syncLocalProductReviewTransition,
} from "./product-review-versions.mjs";

const TASK_TYPES = new Set(["price_adjust", "stock_adjust", "status_change"]);
const VALUE_OPERATIONS = new Set(["set", "increase", "decrease"]);
const STATUS_OPERATIONS = new Set(["submit_review", "deactivate", "archive"]);
const ROLLBACK_WINDOW_MS = 24 * 60 * 60 * 1000;
const PRODUCT_IMPORT_LIMIT = 200;
const CATALOG_PRODUCT_LIMIT = 1000;
const IMPORT_SKU_PATTERN = /^[A-Za-z0-9._/-]+$/;
const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let localTaskMutationQueue = Promise.resolve();

const invalid = message => Object.assign(new Error(message), { statusCode:400 });
const conflict = message => Object.assign(new Error(message), { statusCode:409 });
const notFound = message => Object.assign(new Error(message), { statusCode:404 });

function isCurrentDeploymentTask(task) {
  return (task?.deployment_scope || AI_WORKER_DEPLOYMENT_SCOPE)
    === AI_WORKER_DEPLOYMENT_SCOPE;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonicalize(value[key])]));
}

function requestFingerprint(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalize(value)), "utf8").digest("hex");
}

function requireIdempotencyKey(value) {
  const key = String(value || "").trim().toLowerCase();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw Object.assign(new Error("批量任务提交标识无效，请刷新任务页后重试"), {
      statusCode:400,
      code:"INVALID_CATALOG_TASK_IDEMPOTENCY_KEY",
      expose:true,
    });
  }
  return key;
}

function idempotencyConflict() {
  return Object.assign(new Error("该批量任务提交标识已用于其他内容，请刷新任务页后重试"), {
    statusCode:409,
    code:"CATALOG_TASK_IDEMPOTENCY_CONFLICT",
    expose:true,
  });
}

function stableItemId(taskId, identity) {
  const value = crypto.createHash("sha256").update(`${taskId}:${identity}`, "utf8").digest("hex").slice(0, 32).split("");
  value[12] = "4";
  value[16] = ["8", "9", "a", "b"][Number.parseInt(value[16], 16) % 4];
  return `${value.slice(0, 8).join("")}-${value.slice(8, 12).join("")}-${value.slice(12, 16).join("")}-${value.slice(16, 20).join("")}-${value.slice(20).join("")}`;
}

function serializeLocalTaskMutation(task) {
  const run = localTaskMutationQueue.then(task, task);
  localTaskMutationQueue = run.catch(() => undefined);
  return run;
}

export function normalizeCatalogTaskInput(input = {}) {
  const taskType = String(input.task_type || "").trim();
  if (!TASK_TYPES.has(taskType)) throw invalid("批量任务类型不正确");
  const productIds = Array.from(new Set(
    (Array.isArray(input.product_ids) ? input.product_ids : [])
      .map(value => String(value || "").trim())
      .filter(Boolean),
  ));
  if (!productIds.length || productIds.length > CATALOG_PRODUCT_LIMIT) throw invalid(`请选择 1 到 ${CATALOG_PRODUCT_LIMIT} 个商品`);
  const operation = String(input.operation || "").trim();
  if (taskType === "status_change") {
    if (!STATUS_OPERATIONS.has(operation)) throw invalid("批量状态操作不正确");
    return { task_type:taskType, product_ids:productIds, operation };
  }
  if (!VALUE_OPERATIONS.has(operation)) throw invalid("批量数值操作不正确");
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 0) throw invalid("批量任务数值必须是非负数字");
  if (taskType === "stock_adjust" && !Number.isInteger(value)) throw invalid("库存调整值必须是整数");
  if (value > (taskType === "stock_adjust" ? 999999 : 99999999)) throw invalid("批量任务数值超过允许范围");
  return { task_type:taskType, product_ids:productIds, operation, value };
}

export function calculateAdjustedValue(current, operation, value, { integer = false } = {}) {
  const next = operation === "set"
    ? value
    : operation === "increase"
      ? Number(current) + value
      : Number(current) - value;
  if (!Number.isFinite(next) || next < 0) throw invalid(integer ? "库存调整后不能小于 0" : "价格调整后不能小于 0");
  if (integer && !Number.isInteger(next)) throw invalid("库存调整后必须是整数");
  return Math.round(next * 100) / 100;
}

async function readStoreProducts(storeId) {
  if (configured.database) {
    return await supabaseRequest("products", {
      query:`?select=*&store_id=eq.${encodeURIComponent(storeId)}&order=created_at.desc`,
    }) || [];
  }
  return (await readLocalDb()).products.filter(item => item.store_id === storeId);
}

async function readProductVariants(productIds) {
  if (!productIds.length) return [];
  if (configured.database) {
    const values = productIds.map(value => encodeURIComponent(value)).join(",");
    return await supabaseRequest("product_variants", {
      query:`?select=*&product_id=in.(${values})&order=created_at.asc`,
    }) || [];
  }
  const selected = new Set(productIds);
  return (await readLocalDb()).productVariants.filter(item => selected.has(item.product_id));
}

async function readProductTemplates(storeId) {
  if (configured.database) {
    return await supabaseRequest("product_templates", {
      query:`?select=id,product_id,status&store_id=eq.${encodeURIComponent(storeId)}`,
    }) || [];
  }
  return (await readLocalDb()).productTemplates.filter(item => item.store_id === storeId);
}

function templateSnapshot(template, nextProductStatus) {
  if (!template) return {};
  const nextTemplateStatus = nextProductStatus === undefined
    ? template.status
    : nextProductStatus === "active"
      ? template.status
      : nextProductStatus === "archived"
        ? "archived"
        : "draft";
  return { _template_id:template.id, _template_status:nextTemplateStatus };
}

async function validateProductForReview(product) {
  assertProductPublishReady(product);
  if (!product.category_id) throw invalid("商品尚未绑定平台类目");
  const schema = await resolveProductCategory(product);
  normalizeCatalogAttributes(product, schema, { requireRequired:true });
}

function failureItem(product, message) {
  return {
    target_type:"product",
    product_id:product.id,
    variant_id:null,
    label:product.name,
    before_value:{},
    after_value:{},
    error_message:message,
  };
}

async function buildTaskItems(normalized, storeId) {
  const allProducts = await readStoreProducts(storeId);
  const templates = await readProductTemplates(storeId);
  const templateByProduct = new Map(templates.filter(item => item.product_id).map(item => [item.product_id, item]));
  const byId = new Map(allProducts.map(item => [item.id, item]));
  const selectedProducts = normalized.product_ids.map(id => byId.get(id)).filter(Boolean);
  const items = normalized.product_ids
    .filter(id => !byId.has(id))
    .map(id => ({
      target_type:"product",
      product_id:id,
      variant_id:null,
      label:id,
      before_value:{},
      after_value:{},
      error_message:"商品不存在或不属于当前店铺",
    }));

  if (normalized.task_type === "stock_adjust") {
    const variants = await readProductVariants(selectedProducts.map(item => item.id));
    const variantsByProduct = new Map();
    for (const variant of variants) {
      const bucket = variantsByProduct.get(variant.product_id) || [];
      bucket.push(variant);
      variantsByProduct.set(variant.product_id, bucket);
    }
    for (const product of selectedProducts) {
      if (product.status === "archived") {
        items.push(failureItem(product, "已归档商品不能调整库存"));
        continue;
      }
      const productVariants = variantsByProduct.get(product.id) || [];
      if (!productVariants.length) {
        items.push(failureItem(product, "商品还没有可调整库存的规格"));
        continue;
      }
      for (const variant of productVariants) {
        try {
          const nextStock = calculateAdjustedValue(variant.stock, normalized.operation, normalized.value, { integer:true });
          if (nextStock > 999999) throw invalid("库存调整后超过 999999");
          items.push({
            target_type:"variant",
            product_id:product.id,
            variant_id:variant.id,
            label:`${product.name} · ${variant.name}`,
            before_value:{ stock:Number(variant.stock) },
            after_value:{ stock:nextStock, updated_at:new Date().toISOString() },
            error_message:null,
          });
        } catch (error) {
          items.push({ ...failureItem(product, error.message), target_type:"variant", variant_id:variant.id, label:`${product.name} · ${variant.name}` });
        }
      }
    }
    return items;
  }

  for (const product of selectedProducts) {
    if (normalized.task_type === "price_adjust") {
      try {
        if (product.status === "pending_review") throw conflict("待审核商品需要先撤回才能改价");
        if (product.status === "archived") throw conflict("已归档商品不能改价");
        const nextPrice = calculateAdjustedValue(product.base_price, normalized.operation, normalized.value);
        if (nextPrice <= 0 || nextPrice > 99999999) throw invalid("价格调整后需要大于 0 且不超过 99999999");
        const nextStatus = product.status === "active" ? "pending_review" : product.status === "rejected" ? "draft" : product.status;
        items.push({
          target_type:"product",
          product_id:product.id,
          variant_id:null,
          label:product.name,
          before_value:{
            base_price:Number(product.base_price),
            status:product.status,
            submitted_at:product.submitted_at || null,
            reviewed_at:product.reviewed_at || null,
            reviewed_by:product.reviewed_by || null,
            review_reason:product.review_reason || null,
            ...templateSnapshot(templateByProduct.get(product.id)),
          },
          after_value:{
            base_price:nextPrice,
            status:nextStatus,
            submitted_at:nextStatus === "pending_review" ? new Date().toISOString() : null,
            reviewed_at:null,
            reviewed_by:null,
            review_reason:null,
            updated_at:new Date().toISOString(),
            ...templateSnapshot(templateByProduct.get(product.id), nextStatus),
          },
          error_message:null,
        });
      } catch (error) {
        items.push(failureItem(product, error.message));
      }
      continue;
    }

    try {
      let nextStatus = product.status;
      if (normalized.operation === "submit_review") {
        if (!["draft", "rejected"].includes(product.status)) throw conflict("只有草稿或已驳回商品可以提交审核");
        await validateProductForReview(product);
        nextStatus = "pending_review";
      } else if (normalized.operation === "deactivate") {
        if (!["active", "pending_review"].includes(product.status)) throw conflict("商品当前不需要下架或撤回");
        nextStatus = "draft";
      } else {
        if (product.status === "archived") throw conflict("商品已经归档");
        nextStatus = "archived";
      }
      items.push({
        target_type:"product",
        product_id:product.id,
        variant_id:null,
        label:product.name,
        before_value:{
          status:product.status,
          submitted_at:product.submitted_at || null,
          reviewed_at:product.reviewed_at || null,
          reviewed_by:product.reviewed_by || null,
          review_reason:product.review_reason || null,
          ...templateSnapshot(templateByProduct.get(product.id)),
        },
        after_value:{
          status:nextStatus,
          submitted_at:nextStatus === "pending_review" ? new Date().toISOString() : null,
          reviewed_at:null,
          reviewed_by:null,
          review_reason:null,
          updated_at:new Date().toISOString(),
          ...templateSnapshot(templateByProduct.get(product.id), nextStatus),
        },
        error_message:null,
      });
    } catch (error) {
      items.push(failureItem(product, error.message));
    }
  }
  return items;
}

function summarizePreflight(items) {
  const issues = items.filter(item => item.error_message).map(item => ({ label:item.label, message:item.error_message }));
  return {
    total_items:items.length,
    eligible_items:items.length - issues.length,
    failed_items:issues.length,
    issues:issues.slice(0, 20),
  };
}

export async function preflightCatalogTask(input, storeId) {
  const normalized = normalizeCatalogTaskInput(input);
  return { input:normalized, ...summarizePreflight(await buildTaskItems(normalized, storeId)) };
}

export function normalizeProductImportInput(input = {}) {
  const items = Array.isArray(input.items) ? input.items : [];
  if (!items.length) throw invalid("没有可导入的商品");
  if (items.length > PRODUCT_IMPORT_LIMIT) throw invalid(`单次最多导入 ${PRODUCT_IMPORT_LIMIT} 个商品`);
  const sourceFormat = ["json", "csv", "manual"].includes(input.source_format)
    ? input.source_format
    : "manual";
  return {
    task_type:"product_import",
    source_format:sourceFormat,
    items:items.map((item, index) => {
      const wrapped = item && typeof item === "object" && !Array.isArray(item) && "data" in item;
      const requestedRow = Number(wrapped ? item.source_row : index + 1);
      return {
        source_row:Number.isInteger(requestedRow) && requestedRow > 0 ? requestedRow : index + 1,
        data:wrapped ? item.data : item,
      };
    }),
  };
}

async function readExistingProductSkus(skus) {
  if (!skus.length) return new Set();
  if (configured.database) {
    const values = skus.map(value => encodeURIComponent(value)).join(",");
    const rows = await supabaseRequest("products", { query:`?select=sku&sku=in.(${values})` }) || [];
    return new Set(rows.map(item => String(item.sku || "")).filter(Boolean));
  }
  return new Set((await readLocalDb()).products.map(item => String(item.sku || "")).filter(Boolean));
}

function importTaskInput(normalized) {
  return {
    task_type:"product_import",
    source_format:normalized.source_format,
    row_count:normalized.items.length,
  };
}

function productImportSnapshot(product) {
  return {
    sku:product.sku || null,
    name:product.name,
    category:product.category,
    category_id:product.category_id || null,
    catalog_attributes:product.catalog_attributes || {},
    resource_type:product.resource_type,
    description:product.description || "",
    cover_url:product.cover_url || "",
    gallery:product.gallery || [],
    base_price:Number(product.base_price),
    currency:product.currency,
    customizable:product.customizable !== false,
    customization_schema:product.customization_schema || {},
    metadata:product.metadata || {},
    status:product.status,
  };
}

async function buildProductImportRows(input, store, prepareProduct) {
  const normalized = normalizeProductImportInput(input);
  const seenRows = new Set();
  const seenSkus = new Set();
  const rows = [];
  for (const source of normalized.items) {
    const raw = source.data;
    const fallbackLabel = `第 ${source.source_row} 行`;
    if (seenRows.has(source.source_row)) {
      rows.push({ ...source, label:fallbackLabel, record:null, error_message:"源文件行号重复" });
      continue;
    }
    seenRows.add(source.source_row);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      rows.push({ ...source, label:fallbackLabel, record:null, error_message:"该行需要是商品对象" });
      continue;
    }
    const sku = String(raw.sku || "").trim();
    const label = String(raw.name || sku || fallbackLabel).trim();
    if (!sku) {
      rows.push({ ...source, label, record:null, error_message:"导入商品必须填写 SKU" });
      continue;
    }
    if (sku.length > 100 || !IMPORT_SKU_PATTERN.test(sku)) {
      rows.push({ ...source, label, record:null, error_message:"SKU 只能包含字母、数字、点、斜杠、下划线和连字符，且不能超过 100 个字符" });
      continue;
    }
    if (seenSkus.has(sku)) {
      rows.push({ ...source, label, record:null, error_message:`文件内 SKU “${sku}”重复` });
      continue;
    }
    seenSkus.add(sku);
    try {
      rows.push({ ...source, label, record:await prepareProduct({ ...raw, sku }), error_message:null });
    } catch (error) {
      rows.push({ ...source, label, record:null, error_message:error instanceof Error ? error.message : "商品数据不正确" });
    }
  }
  const existingSkus = await readExistingProductSkus(rows.filter(item => item.record).map(item => item.record.sku));
  return {
    normalized,
    rows:rows.map(item => existingSkus.has(item.record?.sku)
      ? { ...item, record:null, error_message:`SKU “${item.record.sku}”已存在，未重复导入` }
      : item),
  };
}

export async function preflightProductImport(input, store, prepareProduct) {
  const prepared = await buildProductImportRows(input, store, prepareProduct);
  const failed = prepared.rows.filter(item => item.error_message).length;
  return {
    input:importTaskInput(prepared.normalized),
    total_items:prepared.rows.length,
    eligible_items:prepared.rows.length - failed,
    failed_items:failed,
    rows:prepared.rows.map(item => ({
      source_row:item.source_row,
      label:item.label,
      status:item.error_message ? "failed" : "eligible",
      message:item.error_message,
    })),
  };
}

async function insertTask(task) {
  if (configured.database) {
    try {
      const rows = await supabaseRequest("merchant_catalog_tasks", { method:"POST", body:task, prefer:"return=representation" });
      return rows?.[0] || task;
    } catch (error) {
      if (error?.code !== "23505" || !task.idempotency_key) throw error;
      const existing = await findTaskByIdempotency(task.store_id, task.idempotency_key);
      if (!existing) throw error;
      if (existing.request_fingerprint !== task.request_fingerprint) throw idempotencyConflict();
      return existing;
    }
  }
  const db = await readLocalDb();
  const existing = db.merchantCatalogTasks.find(item => (
    isCurrentDeploymentTask(item)
    && item.store_id === task.store_id
    && item.idempotency_key === task.idempotency_key
  ));
  if (existing) {
    if (existing.request_fingerprint !== task.request_fingerprint) throw idempotencyConflict();
    return existing;
  }
  db.merchantCatalogTasks.unshift(task);
  await writeLocalDb(db);
  return task;
}

async function findTaskByIdempotency(storeId, idempotencyKey) {
  if (configured.database) {
    const rows = await supabaseRequest("merchant_catalog_tasks", {
      query:`?select=*&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&store_id=eq.${encodeURIComponent(storeId)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`,
    });
    return rows?.[0] || null;
  }
  return (await readLocalDb()).merchantCatalogTasks.find(item => (
    isCurrentDeploymentTask(item)
    && item.store_id === storeId
    && item.idempotency_key === idempotencyKey
  )) || null;
}

async function updateTask(taskId, storeId, patch) {
  if (configured.database) {
    const rows = await supabaseRequest("merchant_catalog_tasks", {
      method:"PATCH",
      query:`?id=eq.${encodeURIComponent(taskId)}&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&store_id=eq.${encodeURIComponent(storeId)}`,
      body:{ ...patch, updated_at:new Date().toISOString() },
      prefer:"return=representation",
    });
    if (!rows?.[0]) throw notFound("批量任务不存在");
    return rows[0];
  }
  const db = await readLocalDb();
  const index = db.merchantCatalogTasks.findIndex(item => (
    isCurrentDeploymentTask(item)
    && item.id === taskId
    && item.store_id === storeId
  ));
  if (index < 0) throw notFound("批量任务不存在");
  db.merchantCatalogTasks[index] = { ...db.merchantCatalogTasks[index], ...patch, updated_at:new Date().toISOString() };
  await writeLocalDb(db);
  return db.merchantCatalogTasks[index];
}

async function insertTaskItems(items) {
  if (!items.length) return [];
  if (configured.database) {
    return await supabaseRequest("merchant_catalog_task_items", {
      method:"POST",
      query:"?on_conflict=id",
      body:items,
      prefer:"resolution=ignore-duplicates,return=representation",
    }) || items;
  }
  const db = await readLocalDb();
  const existingIds = new Set(db.merchantCatalogTaskItems.map(item => item.id));
  db.merchantCatalogTaskItems.unshift(...items.filter(item => !existingIds.has(item.id)));
  await writeLocalDb(db);
  return items;
}

async function updateTaskItem(itemId, patch) {
  if (configured.database) {
    const rows = await supabaseRequest("merchant_catalog_task_items", {
      method:"PATCH",
      query:`?id=eq.${encodeURIComponent(itemId)}`,
      body:{ ...patch, updated_at:new Date().toISOString() },
      prefer:"return=representation",
    });
    return rows?.[0] || null;
  }
  const db = await readLocalDb();
  const index = db.merchantCatalogTaskItems.findIndex(item => item.id === itemId);
  if (index < 0) return null;
  db.merchantCatalogTaskItems[index] = { ...db.merchantCatalogTaskItems[index], ...patch, updated_at:new Date().toISOString() };
  await writeLocalDb(db);
  return db.merchantCatalogTaskItems[index];
}

async function applyProductPatch(productId, storeId, patch, reviewContext = {}) {
  if (configured.database) {
    const rows = await supabaseRequest("products", {
      method:"PATCH",
      query:`?id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      body:patch,
      prefer:"return=representation",
    });
    if (!rows?.[0]) throw notFound("商品不存在或不属于当前店铺");
    return rows[0];
  }
  const db = await readLocalDb();
  const index = db.products.findIndex(item => item.id === productId && item.store_id === storeId);
  if (index < 0) throw notFound("商品不存在或不属于当前店铺");
  const before = { ...db.products[index] };
  db.products[index] = { ...db.products[index], ...patch };
  syncLocalProductReviewTransition(db, before, db.products[index], reviewContext.submittedBy || null);
  await writeLocalDb(db);
  return db.products[index];
}

async function applyProductTemplateStatus(templateId, productId, storeId, status) {
  if (!templateId || !status) return null;
  if (configured.database) {
    const rows = await supabaseRequest("product_templates", {
      method:"PATCH",
      query:`?id=eq.${encodeURIComponent(templateId)}&product_id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      body:{ status, updated_at:new Date().toISOString() },
      prefer:"return=representation",
    });
    if (!rows?.[0]) throw notFound("商品 AI 模板不存在");
    return rows[0];
  }
  const db = await readLocalDb();
  const index = db.productTemplates.findIndex(item => item.id === templateId && item.product_id === productId && item.store_id === storeId);
  if (index < 0) throw notFound("商品 AI 模板不存在");
  db.productTemplates[index] = { ...db.productTemplates[index], status, updated_at:new Date().toISOString() };
  await writeLocalDb(db);
  return db.productTemplates[index];
}

async function applyProductSnapshot(productId, storeId, snapshot, reviewContext = {}) {
  const { _template_id:templateId, _template_status:templateStatus, ...productPatch } = snapshot;
  if (productPatch.status === "pending_review") {
    await applyProductTemplateStatus(templateId, productId, storeId, templateStatus);
  }
  const product = await applyProductPatch(productId, storeId, productPatch, reviewContext);
  if (productPatch.status !== "pending_review") {
    await applyProductTemplateStatus(templateId, productId, storeId, templateStatus);
  }
  return product;
}

async function applyVariantPatch(variantId, productId, patch, inventoryContext = {}) {
  if (configured.database) {
    const rows = await supabaseRequest("product_variants", {
      method:"PATCH",
      query:`?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
      body:patch,
      prefer:"return=representation",
    });
    if (!rows?.[0]) throw notFound("商品规格不存在");
    return rows[0];
  }
  const db = await readLocalDb();
  const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
  if (index < 0) throw notFound("商品规格不存在");
  const previousStock = Number(db.productVariants[index].stock || 0);
  db.productVariants[index] = { ...db.productVariants[index], ...patch };
  appendLocalInventoryMovement(db, {
    variant:db.productVariants[index],
    product:db.products.find(item => item.id === productId),
    previousStock,
    newStock:patch.stock,
    ...inventoryContext,
  });
  await writeLocalDb(db);
  return db.productVariants[index];
}

async function createImportedProduct(record, userId) {
  if (configured.database) {
    const rows = await supabaseRequest("products", { method:"POST", body:record, prefer:"return=representation" });
    return rows?.[0] || record;
  }
  const db = await readLocalDb();
  if (db.products.some(item => item.sku && item.sku === record.sku)) throw conflict(`SKU “${record.sku}”已存在，未重复导入`);
  db.products.unshift(record);
  if (record.status === "pending_review") createLocalProductReviewVersion(db, record, userId || null);
  await writeLocalDb(db);
  return record;
}

async function getCatalogTask(taskId, storeId) {
  if (configured.database) {
    const tasks = await supabaseRequest("merchant_catalog_tasks", {
      query:`?select=*&id=eq.${encodeURIComponent(taskId)}&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&store_id=eq.${encodeURIComponent(storeId)}&limit=1`,
    }) || [];
    if (!tasks[0]) return null;
    const items = await supabaseRequest("merchant_catalog_task_items", {
      query:`?select=*&task_id=eq.${encodeURIComponent(taskId)}&order=created_at.asc`,
    }) || [];
    return { ...tasks[0], items };
  }
  const db = await readLocalDb();
  const task = db.merchantCatalogTasks.find(item => (
    isCurrentDeploymentTask(item)
    && item.id === taskId
    && item.store_id === storeId
  ));
  return task ? { ...task, items:db.merchantCatalogTaskItems.filter(item => item.task_id === taskId) } : null;
}

async function enqueueCatalogTask({ store, userId, taskType, taskInput, idempotencyKey, fingerprint, preparedItems }) {
  const enqueue = async () => {
    const existing = await findTaskByIdempotency(store.id, idempotencyKey);
    if (existing && existing.request_fingerprint !== fingerprint) throw idempotencyConflict();
    const now = new Date();
    const initiallyFailed = preparedItems.filter(item => item.error_message).length;
    const hasPending = initiallyFailed < preparedItems.length;
    const task = existing || await insertTask({
      id:crypto.randomUUID(),
      store_id:store.id,
      created_by:userId || null,
      deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      task_type:taskType,
      status:hasPending ? "queued" : "failed",
      input:taskInput,
      total_items:preparedItems.length,
      processed_items:initiallyFailed,
      succeeded_items:0,
      failed_items:initiallyFailed,
      rollback_supported:false,
      rollback_deadline:null,
      started_at:null,
      completed_at:hasPending ? null : now.toISOString(),
      rolled_back_at:null,
      idempotency_key:idempotencyKey,
      request_fingerprint:fingerprint,
      attempt_count:0,
      max_attempts:CATALOG_TASK_MAX_ATTEMPTS,
      chunk_size:CATALOG_TASK_CHUNK_SIZE,
      next_attempt_at:null,
      lease_owner:null,
      lease_expires_at:null,
      last_error:null,
      created_at:now.toISOString(),
      updated_at:now.toISOString(),
    });
    const itemTime = task.created_at || now.toISOString();
    await insertTaskItems(preparedItems.map((item, index) => ({
      id:stableItemId(task.id, `${index}:${item.target_type}:${item.product_id || ""}:${item.variant_id || ""}:${item.source_row || ""}`),
      task_id:task.id,
      source_data:{},
      source_row:null,
      product_id:null,
      variant_id:null,
      ...item,
      status:item.error_message ? "failed" : "pending",
      attempt_count:0,
      processing_started_at:null,
      created_at:itemTime,
      updated_at:itemTime,
    })));
    return await getCatalogTask(task.id, store.id) || { ...task, items:[] };
  };
  return configured.database ? enqueue() : serializeLocalTaskMutation(enqueue);
}

export async function executeProductImportTask(input, store, userId, prepareProduct) {
  const idempotencyKey = requireIdempotencyKey(input?.idempotency_key);
  const normalized = normalizeProductImportInput(input);
  const fingerprint = requestFingerprint(normalized);
  const existing = await findTaskByIdempotency(store.id, idempotencyKey);
  if (existing) {
    if (existing.request_fingerprint !== fingerprint) throw idempotencyConflict();
    return await getCatalogTask(existing.id, store.id) || { ...existing, items:[] };
  }
  const prepared = await buildProductImportRows(input, store, prepareProduct);
  return enqueueCatalogTask({
    store,
    userId,
    taskType:"product_import",
    taskInput:importTaskInput(prepared.normalized),
    idempotencyKey,
    fingerprint,
    preparedItems:prepared.rows.map(row => ({
      target_type:"product",
      product_id:null,
      variant_id:null,
      source_row:row.source_row,
      source_data:{
        input:row.data && typeof row.data === "object" ? row.data : {},
        prepared_record:row.record || null,
      },
      label:row.label,
      before_value:{},
      after_value:row.record ? productImportSnapshot(row.record) : {},
      error_message:row.error_message,
    })),
  });
}

export async function executeCatalogTask(input, store, userId) {
  const idempotencyKey = requireIdempotencyKey(input?.idempotency_key);
  const normalized = normalizeCatalogTaskInput(input);
  const fingerprint = requestFingerprint(normalized);
  const existing = await findTaskByIdempotency(store.id, idempotencyKey);
  if (existing) {
    if (existing.request_fingerprint !== fingerprint) throw idempotencyConflict();
    return await getCatalogTask(existing.id, store.id) || { ...existing, items:[] };
  }
  const preparedItems = await buildTaskItems(normalized, store.id);
  return enqueueCatalogTask({
    store,
    userId,
    taskType:normalized.task_type,
    taskInput:normalized,
    idempotencyKey,
    fingerprint,
    preparedItems,
  });
}

export async function listCatalogTasks(storeId, limit = 20) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  if (configured.database) {
    const tasks = await supabaseRequest("merchant_catalog_tasks", {
      query:`?select=*&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&store_id=eq.${encodeURIComponent(storeId)}&order=created_at.desc&limit=${safeLimit}`,
    }) || [];
    if (!tasks.length) return [];
    const ids = tasks.map(item => encodeURIComponent(item.id)).join(",");
    const items = await supabaseRequest("merchant_catalog_task_items", {
      query:`?select=*&task_id=in.(${ids})&order=created_at.asc`,
    }) || [];
    return tasks.map(task => ({ ...task, items:items.filter(item => item.task_id === task.id) }));
  }
  const db = await readLocalDb();
  return db.merchantCatalogTasks
    .filter(item => isCurrentDeploymentTask(item) && item.store_id === storeId)
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)))
    .slice(0, safeLimit)
    .map(task => ({ ...task, items:db.merchantCatalogTaskItems.filter(item => item.task_id === task.id) }));
}

function valuesMatch(current, expected) {
  return Object.entries(expected).every(([key, value]) => JSON.stringify(current?.[key] ?? null) === JSON.stringify(value ?? null));
}

function retryableCatalogFailure(error) {
  const statusCode = Number(error?.statusCode || 0);
  return !statusCode || statusCode === 408 || statusCode === 429 || statusCode >= 500;
}

async function claimNextCatalogTask(workerId) {
  if (configured.database) {
    const rows = await supabaseRpc("claim_merchant_catalog_task", {
      p_deployment_scope:AI_WORKER_DEPLOYMENT_SCOPE,
      p_worker_id:workerId,
      p_lease_seconds:Math.ceil(CATALOG_TASK_LEASE_MS / 1000),
    });
    return rows?.[0] || null;
  }
  return serializeLocalTaskMutation(async () => {
    const db = await readLocalDb();
    const now = new Date();
    const task = db.merchantCatalogTasks
      .filter(item => (
        isCurrentDeploymentTask(item)
        && (
          item.status === "queued"
          || (item.status === "retry_wait" && (!item.next_attempt_at || Date.parse(item.next_attempt_at) <= now.getTime()))
          || (item.status === "running" && item.lease_expires_at && Date.parse(item.lease_expires_at) < now.getTime())
        )
      ))
      .filter(item => db.merchantCatalogTaskItems.some(entry => entry.task_id === item.id && ["pending", "processing"].includes(entry.status)))
      .sort((left, right) => String(left.next_attempt_at || left.created_at).localeCompare(String(right.next_attempt_at || right.created_at)))[0];
    if (!task) return null;
    db.merchantCatalogTaskItems = db.merchantCatalogTaskItems.map(item => item.task_id === task.id && item.status === "processing"
      ? { ...item, status:"pending", processing_started_at:null, updated_at:now.toISOString() }
      : item);
    const index = db.merchantCatalogTasks.findIndex(item => item.id === task.id);
    db.merchantCatalogTasks[index] = {
      ...task,
      status:"running",
      lease_owner:workerId,
      lease_expires_at:new Date(now.getTime() + CATALOG_TASK_LEASE_MS).toISOString(),
      started_at:task.started_at || now.toISOString(),
      next_attempt_at:null,
      updated_at:now.toISOString(),
    };
    await writeLocalDb(db);
    return db.merchantCatalogTasks[index];
  });
}

async function updateClaimedTask(task, workerId, patch) {
  if (configured.database) {
    const rows = await supabaseRequest("merchant_catalog_tasks", {
      method:"PATCH",
      query:`?id=eq.${encodeURIComponent(task.id)}&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&store_id=eq.${encodeURIComponent(task.store_id)}&lease_owner=eq.${encodeURIComponent(workerId)}`,
      body:{ ...patch, updated_at:new Date().toISOString() },
      prefer:"return=representation",
    });
    if (!rows?.[0]) throw conflict("批量任务租约已失效，请由新 Worker 继续处理");
    return rows[0];
  }
  const db = await readLocalDb();
  const index = db.merchantCatalogTasks.findIndex(item => (
    isCurrentDeploymentTask(item)
    && item.id === task.id
    && item.store_id === task.store_id
    && item.lease_owner === workerId
  ));
  if (index < 0) throw conflict("批量任务租约已失效，请由新 Worker 继续处理");
  db.merchantCatalogTasks[index] = { ...db.merchantCatalogTasks[index], ...patch, updated_at:new Date().toISOString() };
  await writeLocalDb(db);
  return db.merchantCatalogTasks[index];
}

async function extendCatalogTaskLease(task, workerId) {
  return updateClaimedTask(task, workerId, {
    lease_expires_at:new Date(Date.now() + CATALOG_TASK_LEASE_MS).toISOString(),
  });
}

async function listTaskItems(taskId) {
  if (configured.database) {
    return await supabaseRequest("merchant_catalog_task_items", {
      query:`?select=*&task_id=eq.${encodeURIComponent(taskId)}&order=created_at.asc`,
    }) || [];
  }
  return (await readLocalDb()).merchantCatalogTaskItems.filter(item => item.task_id === taskId);
}

async function readCurrentTaskTarget(task, item) {
  if (task.task_type === "product_import") {
    const preparedRecord = item.source_data?.prepared_record;
    if (!preparedRecord?.id) throw invalid("导入任务缺少已预检的商品记录");
    const product = (await readStoreProducts(task.store_id)).find(entry => entry.id === preparedRecord.id);
    return { current:product || null, preparedRecord };
  }
  if (item.target_type === "variant") {
    const variant = (await readProductVariants([item.product_id])).find(entry => entry.id === item.variant_id);
    if (!variant) throw notFound("商品规格不存在");
    return { current:variant };
  }
  const product = (await readStoreProducts(task.store_id)).find(entry => entry.id === item.product_id);
  if (!product) throw notFound("商品不存在或不属于当前店铺");
  const template = (await readProductTemplates(task.store_id)).find(entry => entry.product_id === item.product_id);
  return { current:{ ...product, ...templateSnapshot(template) } };
}

async function processCatalogTaskItem(task, item) {
  const attemptCount = Number(item.attempt_count || 0) + 1;
  await updateTaskItem(item.id, {
    status:"processing",
    attempt_count:attemptCount,
    processing_started_at:new Date().toISOString(),
    error_message:null,
  });
  try {
    const target = await readCurrentTaskTarget(task, item);
    if (task.task_type === "product_import") {
      if (target.current) {
        if (!valuesMatch(target.current, item.after_value)) throw conflict("同一导入商品已存在但内容不一致，已停止重复写入");
      } else {
        await createImportedProduct(target.preparedRecord, task.created_by);
      }
      await updateTaskItem(item.id, {
        product_id:target.preparedRecord.id,
        status:"succeeded",
        processing_started_at:null,
        error_message:null,
      });
      return "succeeded";
    }

    if (!valuesMatch(target.current, item.after_value)) {
      if (!valuesMatch(target.current, item.before_value)) {
        throw conflict("目标在任务执行前已被再次修改，已安全跳过");
      }
      if (item.target_type === "variant") {
        await applyVariantPatch(item.variant_id, item.product_id, item.after_value, {
          source:"catalog_batch",
          reason:"批量库存任务",
          referenceType:"merchant_catalog_task",
          referenceId:task.id,
          createdBy:task.created_by || null,
        });
      } else {
        await applyProductSnapshot(item.product_id, task.store_id, item.after_value, { submittedBy:task.created_by || null });
      }
    }
    await updateTaskItem(item.id, {
      status:"succeeded",
      processing_started_at:null,
      error_message:null,
    });
    return "succeeded";
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "批量操作失败";
    if (retryableCatalogFailure(error) && attemptCount < Number(task.max_attempts || CATALOG_TASK_MAX_ATTEMPTS)) {
      await updateTaskItem(item.id, { status:"pending", processing_started_at:null, error_message:message });
      throw error;
    }
    await updateTaskItem(item.id, { status:"failed", processing_started_at:null, error_message:message });
    return "failed";
  }
}

function summarizeTaskItems(items) {
  const succeeded = items.filter(item => item.status === "succeeded").length;
  const failed = items.filter(item => item.status === "failed").length;
  const pending = items.filter(item => ["pending", "processing"].includes(item.status)).length;
  return { succeeded, failed, pending, processed:succeeded + failed };
}

async function failPendingTaskItems(taskId, message) {
  if (configured.database) {
    await supabaseRequest("merchant_catalog_task_items", {
      method:"PATCH",
      query:`?task_id=eq.${encodeURIComponent(taskId)}&status=in.(pending,processing)`,
      body:{ status:"failed", processing_started_at:null, error_message:message, updated_at:new Date().toISOString() },
      prefer:"return=representation",
    });
    return;
  }
  const db = await readLocalDb();
  db.merchantCatalogTaskItems = db.merchantCatalogTaskItems.map(item => item.task_id === taskId && ["pending", "processing"].includes(item.status)
    ? { ...item, status:"failed", processing_started_at:null, error_message:message, updated_at:new Date().toISOString() }
    : item);
  await writeLocalDb(db);
}

async function deferCatalogTask(task, workerId, error) {
  const message = error instanceof Error ? error.message.slice(0, 500) : "后台任务暂时失败";
  const attemptCount = Number(task.attempt_count || 0) + 1;
  if (attemptCount >= Number(task.max_attempts || CATALOG_TASK_MAX_ATTEMPTS)) {
    await failPendingTaskItems(task.id, `重试次数已用完：${message}`);
    const summary = summarizeTaskItems(await listTaskItems(task.id));
    return updateClaimedTask(task, workerId, {
      status:summary.succeeded ? "partial" : "failed",
      processed_items:summary.processed,
      succeeded_items:summary.succeeded,
      failed_items:summary.failed,
      rollback_supported:summary.succeeded > 0,
      rollback_deadline:summary.succeeded ? new Date(Date.now() + ROLLBACK_WINDOW_MS).toISOString() : null,
      attempt_count:attemptCount,
      last_error:message,
      lease_owner:null,
      lease_expires_at:null,
      completed_at:new Date().toISOString(),
    });
  }
  const delayMs = Math.min(60000, 1000 * 2 ** Math.max(0, attemptCount - 1));
  return updateClaimedTask(task, workerId, {
    status:"retry_wait",
    attempt_count:attemptCount,
    last_error:message,
    next_attempt_at:new Date(Date.now() + delayMs).toISOString(),
    lease_owner:null,
    lease_expires_at:null,
  });
}

export async function recoverStaleCatalogTasks(now = Date.now()) {
  const threshold = new Date(now).toISOString();
  if (configured.database) {
    const tasks = await supabaseRequest("merchant_catalog_tasks", {
      query:`?select=*&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&status=eq.running&lease_expires_at=lt.${encodeURIComponent(threshold)}&order=lease_expires_at.asc&limit=100`,
    }) || [];
    for (const task of tasks) {
      const rows = await supabaseRequest("merchant_catalog_tasks", {
        method:"PATCH",
        query:`?id=eq.${encodeURIComponent(task.id)}&deployment_scope=eq.${encodeURIComponent(AI_WORKER_DEPLOYMENT_SCOPE)}&status=eq.running&lease_expires_at=lt.${encodeURIComponent(threshold)}`,
        body:{ status:"retry_wait", next_attempt_at:threshold, lease_owner:null, lease_expires_at:null, last_error:"Worker 租约过期，任务已自动恢复", updated_at:threshold },
        prefer:"return=representation",
      });
      if (rows?.[0]) {
        await supabaseRequest("merchant_catalog_task_items", {
          method:"PATCH",
          query:`?task_id=eq.${encodeURIComponent(task.id)}&status=eq.processing`,
          body:{ status:"pending", processing_started_at:null, updated_at:threshold },
          prefer:"return=representation",
        });
      }
    }
    return tasks.length;
  }
  return serializeLocalTaskMutation(async () => {
    const db = await readLocalDb();
    const staleIds = new Set(db.merchantCatalogTasks.filter(item => (
      isCurrentDeploymentTask(item)
      && item.status === "running"
      && item.lease_expires_at
      && item.lease_expires_at < threshold
    )).map(item => item.id));
    if (!staleIds.size) return 0;
    db.merchantCatalogTasks = db.merchantCatalogTasks.map(item => staleIds.has(item.id) ? {
      ...item,
      status:"retry_wait",
      next_attempt_at:threshold,
      lease_owner:null,
      lease_expires_at:null,
      last_error:"Worker 租约过期，任务已自动恢复",
      updated_at:threshold,
    } : item);
    db.merchantCatalogTaskItems = db.merchantCatalogTaskItems.map(item => staleIds.has(item.task_id) && item.status === "processing"
      ? { ...item, status:"pending", processing_started_at:null, updated_at:threshold }
      : item);
    await writeLocalDb(db);
    return staleIds.size;
  });
}

export async function processNextCatalogTask({ workerId, onClaim } = {}) {
  const normalizedWorkerId = requireIdempotencyKey(workerId);
  const task = await claimNextCatalogTask(normalizedWorkerId);
  if (!task) return null;
  await onClaim?.(task);
  try {
    const items = (await listTaskItems(task.id))
      .filter(item => item.status === "pending")
      .slice(0, Number(task.chunk_size || CATALOG_TASK_CHUNK_SIZE));
    for (const item of items) {
      await extendCatalogTaskLease(task, normalizedWorkerId);
      await processCatalogTaskItem(task, item);
    }
    const summary = summarizeTaskItems(await listTaskItems(task.id));
    if (summary.pending > 0) {
      const queued = await updateClaimedTask(task, normalizedWorkerId, {
        status:"queued",
        processed_items:summary.processed,
        succeeded_items:summary.succeeded,
        failed_items:summary.failed,
        last_error:null,
        lease_owner:null,
        lease_expires_at:null,
      });
      return { taskId:task.id, status:queued.status, processedItems:summary.processed, totalItems:task.total_items };
    }
    const completedAt = new Date().toISOString();
    const status = summary.succeeded && summary.failed ? "partial" : summary.succeeded ? "completed" : "failed";
    const completed = await updateClaimedTask(task, normalizedWorkerId, {
      status,
      processed_items:summary.processed,
      succeeded_items:summary.succeeded,
      failed_items:summary.failed,
      rollback_supported:summary.succeeded > 0,
      rollback_deadline:summary.succeeded ? new Date(Date.now() + ROLLBACK_WINDOW_MS).toISOString() : null,
      last_error:null,
      lease_owner:null,
      lease_expires_at:null,
      completed_at:completedAt,
    });
    return { taskId:task.id, status:completed.status, processedItems:summary.processed, totalItems:task.total_items };
  } catch (error) {
    await deferCatalogTask(task, normalizedWorkerId, error).catch(() => undefined);
    throw Object.assign(error instanceof Error ? error : new Error("后台批量任务执行失败"), { catalogTaskId:task.id });
  }
}

async function deleteImportedProduct(productId, storeId) {
  if (configured.database) {
    const rows = await supabaseRequest("products", {
      method:"DELETE",
      query:`?id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}`,
      prefer:"return=representation",
    });
    if (!rows?.[0]) throw notFound("导入商品不存在或不属于当前店铺");
    return;
  }
  const db = await readLocalDb();
  const exists = db.products.some(item => item.id === productId && item.store_id === storeId);
  if (!exists) throw notFound("导入商品不存在或不属于当前店铺");
  db.products = db.products.filter(item => item.id !== productId);
  db.productVariants = db.productVariants.filter(item => item.product_id !== productId);
  db.productTemplates = db.productTemplates.filter(item => item.product_id !== productId);
  db.productReviewVersions = db.productReviewVersions.filter(item => item.product_id !== productId);
  db.merchantCatalogTaskItems = db.merchantCatalogTaskItems.map(item => item.product_id === productId ? { ...item, product_id:null } : item);
  await writeLocalDb(db);
}

async function rollbackProductImportTask(task, storeId) {
  const products = await readStoreProducts(storeId);
  const productById = new Map(products.map(item => [item.id, item]));
  let rolledBack = 0;
  let rollbackFailed = 0;
  for (const item of task.items.filter(entry => entry.status === "succeeded")) {
    try {
      const current = productById.get(item.product_id);
      if (!current) throw conflict("导入商品已被删除，无法回滚");
      if (!valuesMatch(current, item.after_value)) throw conflict("导入商品已被再次修改，已跳过回滚");
      await deleteImportedProduct(item.product_id, storeId);
      await updateTaskItem(item.id, { status:"rolled_back", product_id:null, error_message:null });
      rolledBack += 1;
    } catch (error) {
      await updateTaskItem(item.id, { status:"rollback_failed", error_message:error instanceof Error ? error.message : "回滚失败" });
      rollbackFailed += 1;
    }
  }
  const updated = await updateTask(task.id, storeId, {
    status:rollbackFailed ? "partial" : "rolled_back",
    rollback_supported:rollbackFailed > 0,
    rolled_back_at:rolledBack ? new Date().toISOString() : null,
  });
  return { ...updated, rolled_back_items:rolledBack, rollback_failed_items:rollbackFailed };
}

export async function rollbackCatalogTask(taskId, storeId) {
  const tasks = await listCatalogTasks(storeId, 50);
  const task = tasks.find(item => item.id === taskId);
  if (!task) throw notFound("批量任务不存在");
  if (!["completed", "partial"].includes(task.status) || !task.rollback_supported) throw conflict("当前批量任务不能回滚");
  if (!task.rollback_deadline || Date.parse(task.rollback_deadline) < Date.now()) throw conflict("批量任务已超过 24 小时回滚期限");
  if (task.task_type === "product_import") return rollbackProductImportTask(task, storeId);
  const products = await readStoreProducts(storeId);
  const productById = new Map(products.map(item => [item.id, item]));
  const templates = await readProductTemplates(storeId);
  const templateByProduct = new Map(templates.filter(item => item.product_id).map(item => [item.product_id, item]));
  const variants = await readProductVariants(products.map(item => item.id));
  const variantById = new Map(variants.map(item => [item.id, item]));
  let rolledBack = 0;
  let rollbackFailed = 0;
  for (const item of task.items.filter(entry => entry.status === "succeeded")) {
    try {
      const currentTarget = item.target_type === "variant"
        ? variantById.get(item.variant_id)
        : productById.get(item.product_id);
      if (!currentTarget) throw conflict("目标已删除，无法回滚");
      const current = item.target_type === "variant"
        ? currentTarget
        : { ...currentTarget, ...templateSnapshot(templateByProduct.get(item.product_id)) };
      if (!valuesMatch(current, item.after_value)) throw conflict("目标在任务后已被再次修改，已跳过回滚");
      if (item.target_type === "variant") await applyVariantPatch(item.variant_id, item.product_id, { ...item.before_value, updated_at:new Date().toISOString() }, {
        source:"catalog_batch_rollback",
        reason:"回滚批量库存任务",
        referenceType:"merchant_catalog_task",
        referenceId:task.id,
      });
      else await applyProductSnapshot(item.product_id, storeId, { ...item.before_value, updated_at:new Date().toISOString() }, { submittedBy:task.created_by || null });
      await updateTaskItem(item.id, { status:"rolled_back", error_message:null });
      rolledBack += 1;
    } catch (error) {
      await updateTaskItem(item.id, { status:"rollback_failed", error_message:error instanceof Error ? error.message : "回滚失败" });
      rollbackFailed += 1;
    }
  }
  const updated = await updateTask(task.id, storeId, {
    status:rollbackFailed ? "partial" : "rolled_back",
    rollback_supported:rollbackFailed > 0,
    rolled_back_at:rolledBack ? new Date().toISOString() : null,
  });
  return { ...updated, rolled_back_items:rolledBack, rollback_failed_items:rollbackFailed };
}
