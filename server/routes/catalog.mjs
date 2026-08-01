import crypto from "node:crypto";
import {
  findManagedStore,
  requestUser,
  requestUserId,
  requirePlatformPermission,
  requireStoreManager,
} from "../auth.mjs";
import { configured, PRESENTATION_DEMO_ENABLED } from "../config.mjs";
import { pathId, readJsonBody, send } from "../http.mjs";
import { readLocalDb, supabaseRequest, writeLocalDb } from "../repositories/data.mjs";
import {
  assertManagedProduct,
  assertProductPublishReady,
  assertVariantIdentifiersAvailable,
  makeStoreSlug,
  normalizeProduct,
  normalizeProductPatch,
  normalizeProductVariant,
  normalizeVariantGeneration,
  normalizeMerchantStoreProfile,
  normalizeStoreApplication,
  PRODUCT_REVIEWED_FIELDS,
  variantAttributeSignature,
} from "../services/catalog.mjs";
import { storeProductImage } from "../services/generation.mjs";
import {
  getManufacturingProfile,
  saveManufacturingProfile,
} from "../services/manufacturing-profiles.mjs";
import {
  deactivateProductTemplate,
  getProductTemplateBindingContext,
  reconcileProductTemplatesForProfile,
  saveProductTemplate,
} from "../services/product-templates.mjs";
import {
  listCategorySchemas,
  normalizeCatalogAttributes,
  normalizeCategoryAttributeInput,
  normalizeCategoryInput,
  resolveProductCategory,
} from "../services/category-schema.mjs";
import {
  executeCatalogTask,
  executeProductImportTask,
  listCatalogTasks,
  preflightCatalogTask,
  preflightProductImport,
  rollbackCatalogTask,
} from "../services/catalog-batch-tasks.mjs";
import {
  appendLocalInventoryMovement,
  listInventoryAlerts,
  listInventoryMovements,
} from "../services/inventory.mjs";
import {
  attachProductReviewEvidence,
  createLocalProductReviewVersion,
  diffProductReviewSnapshots,
  listProductReviewVersions,
  syncLocalProductReviewTransition,
} from "../services/product-review-versions.mjs";
import {
  getStoreQualificationState,
  isStoreQualificationCurrent,
} from "../services/store-qualification.mjs";
import {
  decodeReviewCursor,
  isProductCommerceSchemaError,
  normalizeReviewPageSize,
  publicProductDetail,
  requireCommerceProductId,
} from "../services/checkout-consistency.mjs";
import {
  assertPolicyAllowsSubmission,
  assertProductRightsEligibility,
  evaluateSensitivePolicy,
  hasCurrentProductRights,
  normalizePolicyText,
  productPolicyText,
  sensitivePolicyAssessmentRecord,
} from "../services/policy-governance.mjs";
import {
  createLocalProductMutationReceipt,
  findLocalProductMutationReplay,
  normalizeProductMutationError,
  productMutationRequestFingerprint,
  productMutationStateConflict,
  requireProductMutationIdempotencyKey,
} from "../services/product-mutation-idempotency.mjs";
import {
  decodePlatformQueueCursor,
  encodePlatformQueueCursor,
  normalizePlatformQueuePageSize,
  paginatePlatformQueue,
} from "../services/platform-queue-pagination.mjs";
import {
  isStoreGovernanceReadSchemaUnavailable,
  platformStoreGovernanceDetailRecord,
  platformStoreGovernanceEventRecord,
  platformStoreGovernanceQueueRecord,
  qualificationStateForStore,
  requireDatabaseStoreGovernanceId,
  storeGovernanceReadError,
} from "../services/store-governance-read-model.mjs";

async function storeGovernanceRpc(name,body) {
  try {
    return await supabaseRequest(`rpc/${name}`,{ method:"POST",body }) || [];
  } catch (cause) {
    if (isStoreGovernanceReadSchemaUnavailable(cause)) {
      throw storeGovernanceReadError("商家治理数据正在升级，请稍后重试",503,"STORE_GOVERNANCE_SCHEMA_UNAVAILABLE");
    }
    throw cause;
  }
}

async function loadStoreGovernanceDetail(storeId) {
  if (configured.database) {
    const databaseId=requireDatabaseStoreGovernanceId(storeId);
    const rows=await storeGovernanceRpc("get_platform_store_governance_detail_v1",{ p_store_id:databaseId });
    return rows[0] ? platformStoreGovernanceDetailRecord(rows[0]) : null;
  }
  const store=(await readLocalDb()).stores.find(item => String(item.id) === String(storeId));
  return store ? platformStoreGovernanceDetailRecord(store) : null;
}

async function loadStoreGovernanceQueue({ status,qualification,cursor,limit }) {
  if (configured.database) {
    const rows=await storeGovernanceRpc("list_platform_store_governance_v1",{
      p_status:status,
      p_qualification:qualification,
      p_before_at:cursor?.at || null,
      p_before_id:cursor?.id || null,
      p_limit:limit + 1,
    });
    const page=rows.slice(0,limit).map(platformStoreGovernanceQueueRecord);
    return { items:page,hasMore:rows.length > limit,last:page.at(-1) || null };
  }
  const rows=(await readLocalDb()).stores
    .filter(item => item.status === status && (!qualification || qualificationStateForStore(item) === qualification))
    .map(platformStoreGovernanceQueueRecord);
  return paginatePlatformQueue(rows,{ cursor,limit,getAt:item => item.updated_at });
}

async function loadStoreGovernanceHistory({ storeId,cursor,limit }) {
  if (configured.database) {
    const databaseId=requireDatabaseStoreGovernanceId(storeId);
    const rows=await storeGovernanceRpc("list_platform_store_governance_events_v1",{
      p_store_id:databaseId,
      p_before_at:cursor?.at || null,
      p_before_id:cursor?.id || null,
      p_limit:limit + 1,
    });
    const page=rows.slice(0,limit).map(platformStoreGovernanceEventRecord);
    return { items:page,hasMore:rows.length > limit,last:page.at(-1) || null };
  }
  const rows=(await readLocalDb()).storeGovernanceEvents
    .filter(item => String(item.store_id) === String(storeId))
    .map(platformStoreGovernanceEventRecord);
  return paginatePlatformQueue(rows,{ cursor,limit,getAt:item => item.created_at });
}

function publicProductRecord(product) {
  const {
    brand_registry:ignoredBrand,
    ip_license_grants:ignoredLicense,
    policy_rule_ids:ignoredRuleIds,
    policy_decision:ignoredDecision,
    stores,
    ...safe
  } = product;
  void ignoredBrand; void ignoredLicense; void ignoredRuleIds; void ignoredDecision;
  return {
    ...safe,
    stores:stores ? {
      id:stores.id,
      name:stores.name,
      store_type:stores.store_type,
    } : null,
  };
}

const PRODUCT_REVIEW_QUEUE_SCHEMA_ERROR_CODES = new Set(["PGRST202","PGRST204","PGRST205","42P01","42703","42883"]);
const PRODUCT_REVIEW_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PRODUCT_REVIEW_STATUSES = new Set(["pending_review","active","rejected","suspended"]);
const REVIEW_VERSION_STATUSES = new Set(["pending","approved","rejected","withdrawn"]);

function productReviewQueueError(message,statusCode,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function isProductReviewQueueSchemaUnavailable(cause) {
  const code=String(cause?.code || "");
  const message=String(cause?.message || "");
  return PRODUCT_REVIEW_QUEUE_SCHEMA_ERROR_CODES.has(code)
    || (/list_platform_product_reviews_v1|product review queue/i.test(message) && /does not exist|schema cache/i.test(message));
}

function normalizeProductReviewWriteError(error) {
  const policyError=normalizeProductMutationError(error);
  if (policyError !== error) return policyError;
  const message=String(error?.message || "");
  const definitions=[
    ["PRODUCT_BATCH_IDEMPOTENCY_CONFLICT","批量审核标识已用于其他操作",409],
    ["PRODUCT_REVIEW_VERSION_CHANGED","商品审核版本已经变化，请刷新后重新核对",409],
    ["PRODUCT_REVIEW_VERSION_NOT_FOUND","商品审核版本不存在或已经变化",409],
    ["PRODUCT_REVIEW_STORE_NOT_ACTIVE","商品所属店铺不是正常营业状态",409],
    ["PRODUCT_REVIEW_NOT_FOUND","商品不存在",404],
    ["PRODUCT_REVIEW_BATCH_INPUT_INVALID","批量审核参数不完整，单次最多处理 50 件商品",400],
    ["PRODUCT_REVIEW_INPUT_INVALID","商品审核参数不完整",400],
  ];
  const definition=definitions.find(([code]) => message.includes(code));
  return definition
    ? productReviewQueueError(definition[1],definition[2],definition[0])
    : error;
}

function requireDatabaseProductReviewId(value,label="商品") {
  const id=String(value || "");
  if (!PRODUCT_REVIEW_UUID_PATTERN.test(id)) {
    throw productReviewQueueError(`${label}标识不正确`,400,"PRODUCT_REVIEW_ID_INVALID");
  }
  return id;
}

function reviewQueueText(value,maxLength,{ required=false }={}) {
  const text=String(value ?? "").trim();
  if (required && !text) throw productReviewQueueError("商品审核队列数据不完整",503,"PRODUCT_REVIEW_QUEUE_INVALID");
  return text.slice(0,maxLength) || null;
}

function publicReviewVersion(value,baseValue=null) {
  if (!value) return null;
  if (typeof value !== "object" || Array.isArray(value)
    || !value.id || !value.product_id || !REVIEW_VERSION_STATUSES.has(String(value.status || ""))
    || !value.snapshot || typeof value.snapshot !== "object" || Array.isArray(value.snapshot)) {
    throw productReviewQueueError("商品审核版本数据不完整",503,"PRODUCT_REVIEW_QUEUE_INVALID");
  }
  const base=baseValue && typeof baseValue === "object" && !Array.isArray(baseValue)
    ? baseValue
    : value.base_version && typeof value.base_version === "object" && !Array.isArray(value.base_version)
      ? value.base_version
      : null;
  const changes=Array.isArray(value.changes)
    ? value.changes
    : diffProductReviewSnapshots(value.snapshot,base?.snapshot || null);
  return {
    id:String(value.id),
    product_id:String(value.product_id),
    store_id:String(value.store_id || ""),
    version:Number(value.version || 0),
    base_version_id:value.base_version_id ? String(value.base_version_id) : null,
    status:String(value.status),
    snapshot:value.snapshot,
    submitted_at:value.submitted_at || null,
    reviewed_at:value.reviewed_at || null,
    review_reason:reviewQueueText(value.review_reason,2000),
    base_version:base?.id ? { id:String(base.id),version:Number(base.version || 0),status:String(base.status || "withdrawn") } : null,
    changes:changes.slice(0,200).map(change => ({
      path:String(change?.path || "").slice(0,240),
      label:String(change?.label || "").slice(0,240),
      kind:["added","modified","removed"].includes(change?.kind) ? change.kind : "modified",
      before:change?.before ?? null,
      after:change?.after ?? null,
    })),
  };
}

function publicProductGovernanceAppeal(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.status !== "pending") return null;
  if (!value.id || !value.product_id || !value.store_id) {
    throw productReviewQueueError("商品申诉数据不完整",503,"PRODUCT_REVIEW_QUEUE_INVALID");
  }
  return {
    id:String(value.id),
    product_id:String(value.product_id),
    store_id:String(value.store_id),
    reason:reviewQueueText(value.reason,2000,{ required:true }),
    status:"pending",
    created_at:value.created_at,
    updated_at:value.updated_at,
  };
}

function publicProductReviewQueueRecord(row,{ internal=false }={}) {
  if (!row || typeof row !== "object" || Array.isArray(row) || !PRODUCT_REVIEW_STATUSES.has(String(row.status || ""))) {
    throw productReviewQueueError("商品审核队列数据不完整",503,"PRODUCT_REVIEW_QUEUE_INVALID");
  }
  const store=row.store_summary || row.stores || null;
  const appeal=publicProductGovernanceAppeal(
    row.active_appeal || row.governance_appeals?.find(item => item?.status === "pending") || null,
  );
  const safe={
    id:reviewQueueText(row.id,64,{ required:true }),
    store_id:row.store_id ? String(row.store_id) : null,
    sku:reviewQueueText(row.sku,160),
    name:reviewQueueText(row.name,120,{ required:true }),
    category:reviewQueueText(row.category,80,{ required:true }),
    resource_type:["product","template","element"].includes(row.resource_type) ? row.resource_type : "product",
    description:reviewQueueText(row.description,2000),
    cover_url:reviewQueueText(row.cover_url,2048),
    base_price:Number(row.base_price || 0),
    currency:reviewQueueText(row.currency,16) || "CNY",
    customizable:row.customizable !== false,
    status:String(row.status),
    created_at:row.created_at,
    updated_at:row.updated_at || row.created_at,
    submitted_at:row.submitted_at || null,
    reviewed_at:row.reviewed_at || null,
    review_reason:reviewQueueText(row.review_reason,2000),
    governance_reason:reviewQueueText(row.governance_reason,2000),
    governed_at:row.governed_at || null,
    current_review_version_id:row.current_review_version_id ? String(row.current_review_version_id) : null,
    review_version:publicReviewVersion(row.review_version,row.base_review_version),
    governance_appeals:appeal ? [appeal] : [],
    stores:store && typeof store === "object" && !Array.isArray(store) ? {
      id:store.id ? String(store.id) : undefined,
      name:reviewQueueText(store.name,160) || undefined,
      store_type:["brand","creator","merchant"].includes(store.store_type) ? store.store_type : undefined,
      status:reviewQueueText(store.status,32) || undefined,
    } : null,
  };
  if (!Number.isFinite(safe.base_price) || !safe.updated_at) {
    throw productReviewQueueError("商品审核队列数据不完整",503,"PRODUCT_REVIEW_QUEUE_INVALID");
  }
  return internal ? {
    ...safe,
    category_id:row.category_id ? String(row.category_id) : null,
    brand_id:row.brand_id ? String(row.brand_id) : null,
    ip_license_id:row.ip_license_id ? String(row.ip_license_id) : null,
    policy_decision:["allow","monitor","review","block"].includes(row.policy_decision) ? row.policy_decision : "allow",
  } : safe;
}

async function listProductReviewQueueFromDatabase({ status,productId=null,cursor=null,limit }) {
  try {
    return await supabaseRequest("rpc/list_platform_product_reviews_v1",{
      method:"POST",
      body:{
        p_status:status,
        p_product_id:productId,
        p_before_at:cursor?.at || null,
        p_before_id:cursor?.id || null,
        p_limit:limit,
      },
    }) || [];
  } catch (cause) {
    if (isProductReviewQueueSchemaUnavailable(cause)) {
      throw productReviewQueueError("商品审核队列正在升级，请稍后重试",503,"PRODUCT_REVIEW_QUEUE_SCHEMA_UNAVAILABLE");
    }
    throw cause;
  }
}

async function loadProductReviewQueueProduct(productId,{ internal=false }={}) {
  const rows=await listProductReviewQueueFromDatabase({ status:"all",productId,limit:1 });
  return rows[0] ? publicProductReviewQueueRecord(rows[0],{ internal }) : null;
}

function isPresentationDemoRequest(req) {
  return PRESENTATION_DEMO_ENABLED && req.headers["x-zdy-presentation-demo"] === "1";
}

async function listLocalPublicProducts() {
  const db = await readLocalDb();
  const activeStoreIds = new Set(db.stores.filter(store => isStoreQualificationCurrent(store)).map(store => store.id));
  return db.products
    .filter(product => product.status === "active"
      && (!product.store_id || activeStoreIds.has(product.store_id))
      && hasCurrentProductRights(product,(db.brandRegistry || []).find(item => item.id === product.brand_id),(db.ipLicenseGrants || []).find(item => item.id === product.ip_license_id)))
    .map(product => publicProductRecord({
      ...product,
      product_variants:db.productVariants.filter(variant => variant.product_id === product.id),
    }));
}

async function prepareMerchantProduct(input, store) {
  const record = normalizeProduct(
    await normalizeProductCatalogInput(input, { requireRequired:input.status === "pending_review" }),
    store,
  );
  if (record.status === "pending_review") {
    const assessment = assertPolicyAllowsSubmission(await evaluateSensitivePolicy({ scope:"product",text:productPolicyText(record) }));
    await assertProductRightsEligibility(record, store.id);
    record.policy_decision = assessment.decision;
    record.policy_rule_ids = assessment.ruleIds;
    record.policy_version = assessment.policyVersion;
    record.policy_matched_count = assessment.matchedCount;
    record.policy_rule_ids_truncated = assessment.ruleIdsTruncated;
  }
  return record;
}

function policyAssessmentPatch(assessment) {
  return {
    policy_decision:assessment.decision,
    policy_rule_ids:assessment.ruleIds,
    policy_version:assessment.policyVersion,
    policy_matched_count:assessment.matchedCount,
    policy_rule_ids_truncated:assessment.ruleIdsTruncated,
  };
}

async function prepareDatabaseBatchReviewPolicyItems(reviewItems) {
  const rows=await supabaseRequest("rpc/get_product_review_policy_inputs_v1",{
    method:"POST",body:{p_items:reviewItems},
  }) || [];
  const requested=new Map(reviewItems.map(item => [item.product_id,item.review_version_id]));
  if (rows.length !== reviewItems.length || rows.some(row => (
    requested.get(String(row?.product_id || "")) !== String(row?.review_version_id || "")
    || !row?.snapshot?.product || typeof row.snapshot.product !== "object"
  ))) {
    throw Object.assign(new Error("部分商品状态或审核版本已经变化，请刷新后重试"),{
      statusCode:409,code:"PRODUCT_REVIEW_VERSION_CHANGED",expose:true,
    });
  }
  const normalizedByProduct=new Map(rows.map(row => [String(row.product_id),
    normalizePolicyText(productPolicyText(row.snapshot.product)),
  ]));
  const assessments=await supabaseRequest("rpc/evaluate_sensitive_policy_batch_v1",{
    method:"POST",
    body:{
      p_scope:"product",
      p_items:reviewItems.map(item => ({
        item_key:item.product_id,
        normalized_text:normalizedByProduct.get(item.product_id),
      })),
    },
  }) || [];
  const assessmentByProduct=new Map(assessments.map(row => [
    String(row?.item_key || ""),sensitivePolicyAssessmentRecord(row),
  ]));
  if (assessmentByProduct.size !== reviewItems.length
    || reviewItems.some(item => !assessmentByProduct.has(item.product_id))) {
    throw Object.assign(new Error("商品策略批量评估结果不完整"),{
      statusCode:503,code:"POLICY_ENFORCEMENT_READ_MODEL_INVALID",expose:true,
    });
  }
  return reviewItems.map(item => ({
    ...item,
    normalized_policy_text:normalizedByProduct.get(item.product_id),
    ...policyAssessmentPatch(assessmentByProduct.get(item.product_id)),
  }));
}

async function listProductGovernanceAppeals(productIds) {
  if (!productIds.length) return [];
  if (configured.database) {
    return await supabaseRequest("product_governance_appeals", {
      query:`?select=*&product_id=in.(${productIds.map(id => encodeURIComponent(id)).join(",")})&order=created_at.desc`,
    }) || [];
  }
  const db = await readLocalDb();
  const ids = new Set(productIds.map(String));
  return (db.productGovernanceAppeals || []).filter(item => ids.has(String(item.product_id)));
}

function attachProductGovernanceAppeals(products, appeals) {
  const byProduct = new Map();
  for (const appeal of appeals) {
    const items = byProduct.get(appeal.product_id) || [];
    items.push(appeal);
    byProduct.set(appeal.product_id, items);
  }
  return products.map(product => ({ ...product, governance_appeals:byProduct.get(product.id) || [] }));
}

async function normalizeProductCatalogInput(input, { requireRequired = false } = {}) {
  try {
    const schema = await resolveProductCategory(input);
    return {
      ...input,
      category_id:schema.id,
      category:schema.name,
      catalog_attributes:normalizeCatalogAttributes(input, schema, { requireRequired }),
    };
  } catch (error) {
    if (!requireRequired && !input.category_id && String(input.category || "").trim()) {
      return {
        ...input,
        category_id:null,
        catalog_attributes:input.catalog_attributes && typeof input.catalog_attributes === "object"
          ? input.catalog_attributes
          : {},
      };
    }
    throw error;
  }
}

export async function handleCatalogRoutes(req, res, url) {
  if (url.pathname === "/api/product-categories" && req.method === "GET") {
    const items = (await listCategorySchemas()).filter(item => item.allows_products);
    return send(res, 200, { items });
  }
  if (url.pathname === "/api/admin/product-categories" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.catalog.read");
    return send(res, 200, { items:await listCategorySchemas({ includeInactive:true, effectiveAttributes:false }) });
  }
  if (url.pathname === "/api/admin/product-categories" && req.method === "POST") {
    await requirePlatformPermission(req, "platform.catalog.manage");
    const body = await readJsonBody(req);
    const category = { ...normalizeCategoryInput(body), created_at:new Date().toISOString() };
    const attributes = Array.isArray(body.attributes)
      ? body.attributes.map(item => ({ ...normalizeCategoryAttributeInput(item, category.id), created_at:new Date().toISOString() }))
      : [];
    if (configured.database) {
      const rows = await supabaseRequest("product_categories", { method:"POST", body:category, prefer:"return=representation" });
      if (attributes.length) await supabaseRequest("category_attributes", { method:"POST", body:attributes, prefer:"return=minimal" });
      return send(res, 201, { ...(rows?.[0] || category), attributes });
    }
    const db = await readLocalDb();
    db.productCategories.unshift(category);
    db.categoryAttributes.unshift(...attributes);
    await writeLocalDb(db);
    return send(res, 201, { ...category, attributes });
  }
  const adminCategoryRoute = url.pathname.match(/^\/api\/admin\/product-categories\/([^/]+)$/);
  if (adminCategoryRoute && req.method === "PATCH") {
    await requirePlatformPermission(req, "platform.catalog.manage");
    const categoryId = decodeURIComponent(adminCategoryRoute[1]);
    const body = await readJsonBody(req);
    const currentSchemas = await listCategorySchemas({ includeInactive:true, effectiveAttributes:false });
    const current = currentSchemas.find(item => item.id === categoryId);
    if (!current) throw Object.assign(new Error("商品类目不存在"), { statusCode:404 });
    const category = normalizeCategoryInput(body, current);
    const attributes = Array.isArray(body.attributes)
      ? body.attributes.map(item => normalizeCategoryAttributeInput(item, category.id, current.attributes?.find(existing => existing.id === item.id) || {}))
      : null;
    if (configured.database) {
      const rows = await supabaseRequest("product_categories", { method:"PATCH", query:`?id=eq.${encodeURIComponent(categoryId)}`, body:category, prefer:"return=representation" });
      for (const attribute of attributes || []) {
        if (current.attributes?.some(item => item.id === attribute.id && item.category_id === categoryId)) {
          await supabaseRequest("category_attributes", { method:"PATCH", query:`?id=eq.${encodeURIComponent(attribute.id)}&category_id=eq.${encodeURIComponent(categoryId)}`, body:attribute, prefer:"return=minimal" });
        } else {
          await supabaseRequest("category_attributes", { method:"POST", body:{ ...attribute, created_at:new Date().toISOString() }, prefer:"return=minimal" });
        }
      }
      return send(res, 200, { ...(rows?.[0] || category), attributes:attributes || current.attributes || [] });
    }
    const db = await readLocalDb();
    const index = db.productCategories.findIndex(item => item.id === categoryId);
    if (index < 0) throw Object.assign(new Error("商品类目不存在"), { statusCode:404 });
    const manufacturingChanged = JSON.stringify(current.manufacturing_requirements || {})
      !== JSON.stringify(category.manufacturing_requirements || {});
    db.productCategories[index] = { ...db.productCategories[index], ...category };
    if (attributes) {
      db.categoryAttributes = db.categoryAttributes.filter(item => item.category_id !== categoryId);
      db.categoryAttributes.unshift(...attributes);
    }
    if (manufacturingChanged) {
      const descendantIds = new Set([categoryId]);
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const item of db.productCategories) {
          if (item.parent_id && descendantIds.has(item.parent_id) && !descendantIds.has(item.id)) {
            descendantIds.add(item.id);
            expanded = true;
          }
        }
      }
      const productIds = new Set(db.products.filter(item => descendantIds.has(item.category_id)).map(item => item.id));
      const now = new Date().toISOString();
      db.productTemplates = db.productTemplates.map(template => (
        template.status === "active" && productIds.has(template.product_id)
          ? { ...template, status:"draft", version:Number(template.version || 0) + 1, updated_at:now }
          : template
      ));
    }
    await writeLocalDb(db);
    return send(res, 200, { ...db.productCategories[index], attributes:attributes || current.attributes || [] });
  }
  if (url.pathname === "/api/merchant/catalog-tasks" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, { items:await listCatalogTasks(store.id, url.searchParams.get("limit")) });
  }
  if (url.pathname === "/api/merchant/catalog-tasks/preflight" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, await preflightCatalogTask(await readJsonBody(req), store.id));
  }
  if (url.pathname === "/api/merchant/catalog-tasks" && req.method === "POST") {
    const { user, store } = await requireStoreManager(req);
    return send(res, 202, await executeCatalogTask(await readJsonBody(req), store, user.id));
  }
  const catalogTaskRollbackRoute = url.pathname.match(/^\/api\/merchant\/catalog-tasks\/([^/]+)\/rollback$/);
  if (catalogTaskRollbackRoute && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, await rollbackCatalogTask(decodeURIComponent(catalogTaskRollbackRoute[1]), store.id));
  }
  if (url.pathname === "/api/merchant/inventory-alerts" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, await listInventoryAlerts(store.id));
  }
  if (url.pathname === "/api/merchant/inventory-movements" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, { items:await listInventoryMovements(store.id, url.searchParams.get("limit")) });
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
    await requirePlatformPermission(req, "platform.merchant.read");
    const status=url.searchParams.get("status") || "pending";
    const qualification=url.searchParams.get("qualification") || null;
    if (!["pending","active","rejected","disabled"].includes(status)) {
      throw storeGovernanceReadError("商家治理队列状态不正确",400,"STORE_GOVERNANCE_STATUS_INVALID");
    }
    if (qualification && (!["current","expiring","expired","missing"].includes(qualification) || status !== "active")) {
      throw storeGovernanceReadError("资质队列类型不正确",400,"STORE_GOVERNANCE_QUALIFICATION_INVALID");
    }
    const scope=`store-governance:${status}:${qualification || "all"}`;
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),scope);
    const page=await loadStoreGovernanceQueue({ status,qualification,cursor,limit });
    const nextCursor=page.hasMore && page.last
      ? encodePlatformQueueCursor({ scope,at:page.last.updated_at,id:page.last.id })
      : null;
    return send(res,200,{ items:page.items,has_more:page.hasMore,next_cursor:nextCursor });
  }
  const governanceHistoryRoute=url.pathname.match(/^\/api\/admin\/store-applications\/([^/]+)\/history$/);
  if (governanceHistoryRoute && req.method === "GET") {
    await requirePlatformPermission(req,"platform.merchant.read");
    const storeId=decodeURIComponent(governanceHistoryRoute[1]);
    const scope=`store-governance-history:${storeId}`;
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),scope);
    const page=await loadStoreGovernanceHistory({ storeId,cursor,limit });
    const nextCursor=page.hasMore && page.last
      ? encodePlatformQueueCursor({ scope,at:page.last.created_at,id:page.last.id })
      : null;
    return send(res,200,{ items:page.items,has_more:page.hasMore,next_cursor:nextCursor });
  }
  const governanceDetailRoute=url.pathname.match(/^\/api\/admin\/store-applications\/([^/]+)$/);
  if (governanceDetailRoute && req.method === "GET") {
    await requirePlatformPermission(req,"platform.merchant.read");
    const store=await loadStoreGovernanceDetail(decodeURIComponent(governanceDetailRoute[1]));
    if (!store) throw storeGovernanceReadError("店铺申请不存在",404,"STORE_GOVERNANCE_NOT_FOUND");
    return send(res,200,store);
  }
  const qualificationRoute = url.pathname.match(/^\/api\/admin\/store-applications\/([^/]+)\/qualification$/);
  if (qualificationRoute && req.method === "PATCH") {
    const storeId = decodeURIComponent(qualificationRoute[1]);
    const { user:admin } = await requirePlatformPermission(req, "platform.merchant.govern");
    const body = await readJsonBody(req);
    const qualificationType = String(body.qualification_type || "").trim();
    const qualificationNumber = String(body.qualification_number || "").trim();
    const reason = String(body.reason || "").trim();
    const expiresAt = new Date(String(body.qualification_expires_at || ""));
    const idempotencyKey = String(body.idempotency_key || "").trim();
    if (qualificationType.length < 2 || qualificationNumber.length < 4 || reason.length < 4 || !idempotencyKey || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw Object.assign(new Error("请完整填写资质类型、编号、未来到期日和更新依据"), { statusCode:400 });
    }
    const sourceEventKey = `store-qualification:${admin.id}:${idempotencyKey}`;
    let updated;
    if (configured.database) {
      const databaseStoreId=requireDatabaseStoreGovernanceId(storeId);
      try {
        await supabaseRequest("rpc/update_store_qualification_idempotent", { method:"POST", body:{
          p_store_id:databaseStoreId,
          p_actor_id:admin.id,
          p_qualification_type:qualificationType,
          p_qualification_number:qualificationNumber,
          p_expires_at:expiresAt.toISOString(),
          p_reason:reason,
          p_source_event_key:sourceEventKey,
        } });
      } catch (error) {
        if (String(error?.message || "").includes("STORE_QUALIFICATION_IDEMPOTENCY_CONFLICT")) {
          throw Object.assign(new Error("幂等键已用于其他资质更新"), { statusCode:409, code:"STORE_QUALIFICATION_IDEMPOTENCY_CONFLICT" });
        }
        throw error;
      }
      updated=await loadStoreGovernanceDetail(databaseStoreId);
    } else {
      const db = await readLocalDb();
      const replay = db.storeGovernanceEvents.find(item => item.source_event_key === sourceEventKey);
      if (replay) {
        if (replay.store_id !== storeId || replay.action !== "qualification_update") throw Object.assign(new Error("幂等键已用于其他资质更新"), { statusCode:409 });
        const replayStore = db.stores.find(item => item.id === storeId);
        return send(res,200,replayStore ? platformStoreGovernanceDetailRecord(replayStore) : null);
      }
      const index = db.stores.findIndex(item => item.id === storeId);
      if (index < 0) throw Object.assign(new Error("店铺不存在"), { statusCode:404 });
      const now = new Date().toISOString();
      const before = { qualification_type:db.stores[index].qualification_type || null, qualification_number:db.stores[index].qualification_number || null, qualification_expires_at:db.stores[index].qualification_expires_at || null };
      db.stores[index] = { ...db.stores[index], qualification_type:qualificationType, qualification_number:qualificationNumber, qualification_expires_at:expiresAt.toISOString(), qualification_verified_at:now, qualification_updated_by:admin.id, updated_at:now };
      updated = db.stores[index];
      db.storeGovernanceEvents.unshift({ id:crypto.randomUUID(), store_id:storeId, actor_id:admin.id, action:"qualification_update", from_status:updated.status, to_status:updated.status, reason, source_event_key:sourceEventKey, metadata:{ before, after:{ qualification_type:qualificationType, qualification_number:qualificationNumber, qualification_expires_at:expiresAt.toISOString() } }, created_at:now });
      db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(), actor_id:admin.id, permission:"platform.merchant.govern", action:"store.qualification_update", resource_type:"store", resource_id:storeId, source_event_key:`${sourceEventKey}:audit`, reason, before_state:before, after_state:{ qualification_type:qualificationType, qualification_number:qualificationNumber, qualification_expires_at:expiresAt.toISOString() }, metadata:{}, created_at:now });
      if (updated.owner_id) db.notifications.unshift({ id:crypto.randomUUID(), user_id:updated.owner_id, type:"store_governance", title:"店铺资质有效期已更新", body:`${updated.name} 的资质有效期已更新至 ${expiresAt.toLocaleDateString("zh-CN")}。`, data:{ store_id:storeId, decision:"qualification_update", qualification_expires_at:expiresAt.toISOString() }, is_read:false, created_at:now });
      await writeLocalDb(db);
    }
    if (!updated) throw Object.assign(new Error("店铺不存在"), { statusCode:404 });
    return send(res,200,platformStoreGovernanceDetailRecord(updated));
  }
  if (url.pathname.startsWith("/api/admin/store-applications/") && req.method === "PATCH") {
    const storeId = pathId(url.pathname, "/api/admin/store-applications/");
    const body = await readJsonBody(req);
    if (!["approve", "reject", "disable", "restore"].includes(body.decision)) throw Object.assign(new Error("商家治理操作不正确"), { statusCode: 400 });
    const { user:admin } = await requirePlatformPermission(
      req,
      ["approve", "reject"].includes(body.decision)
        ? "platform.merchant.review"
        : "platform.merchant.govern",
    );
    const reason = String(body.reason || "").trim();
    if (["reject", "disable", "restore"].includes(body.decision) && reason.length < 4) throw Object.assign(new Error("请填写至少 4 个字的明确原因"), { statusCode: 400 });
    const idempotencyKey = String(body.idempotency_key || "").trim();
    if (!idempotencyKey) throw Object.assign(new Error("缺少操作幂等键"), { statusCode:400 });
    const current=configured.database
      ? await loadStoreGovernanceDetail(storeId)
      : (await readLocalDb()).stores.find(item => item.id === storeId);
    if (!current) throw Object.assign(new Error("店铺申请不存在"), { statusCode: 404 });
    if (["approve", "restore"].includes(body.decision) && !["current", "expiring"].includes(getStoreQualificationState(current))) {
      throw Object.assign(new Error("请先补全有效商家资质，再通过审核或恢复营业"), { statusCode:409, code:"STORE_QUALIFICATION_REQUIRED" });
    }
    const expectedStatus = { approve:"pending", reject:"pending", disable:"active", restore:"disabled" }[body.decision];
    if (current.status !== expectedStatus) throw Object.assign(new Error("店铺状态已变化，请刷新后重试"), { statusCode: 409, code:"STORE_GOVERNANCE_STATE_CONFLICT" });
    const approved = body.decision === "approve";
    const nextStatus = approved || body.decision === "restore" ? "active" : body.decision === "disable" ? "disabled" : "rejected";
    const now = new Date().toISOString();
    const patch = {
      status: nextStatus,
      rejection_reason:body.decision === "reject" ? reason : null,
      suspension_reason:body.decision === "disable" ? reason : null,
      suspended_at:body.decision === "disable" ? now : null,
      restored_at:body.decision === "restore" ? now : current.restored_at || null,
      reviewed_at:["approve", "reject"].includes(body.decision) ? now : current.reviewed_at,
      reviewed_by: admin.id,
      updated_at: now,
    };
    let updated;
    if (configured.database) {
      try {
        await supabaseRequest("rpc/transition_store_governance_idempotent", { method:"POST", body:{
          p_store_id:storeId,
          p_actor_id:admin.id,
          p_action:body.decision,
          p_reason:reason,
          p_source_event_key:`store-governance:${admin.id}:${idempotencyKey}`,
        } });
      } catch (error) {
        if (String(error?.message || "").includes("STORE_GOVERNANCE_STATE_CONFLICT")) {
          throw Object.assign(new Error("店铺状态已变化，请刷新后重试"), { statusCode:409, code:"STORE_GOVERNANCE_STATE_CONFLICT" });
        }
        if (String(error?.message || "").includes("STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT")) {
          throw Object.assign(new Error("幂等键已用于其他商家治理操作"), { statusCode:409, code:"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT" });
        }
        throw error;
      }
      updated=await loadStoreGovernanceDetail(storeId);
      if (!updated) throw Object.assign(new Error("店铺状态已变化，请刷新后重试"), { statusCode:409 });
    } else {
      const db = await readLocalDb();
      const sourceEventKey = `store-governance:${admin.id}:${idempotencyKey}`;
      const existingEvent = db.storeGovernanceEvents.find(item => item.source_event_key === sourceEventKey);
      if (existingEvent) {
        if (existingEvent.store_id !== storeId || existingEvent.action !== body.decision) throw Object.assign(new Error("幂等键已用于其他商家治理操作"), { statusCode:409 });
        const replayStore=db.stores.find(item => item.id === storeId);
        return send(res,200,replayStore ? platformStoreGovernanceDetailRecord(replayStore) : null);
      }
      const index = db.stores.findIndex(item => item.id === storeId && item.status === expectedStatus);
      if (index < 0) throw Object.assign(new Error("店铺状态已变化，请刷新后重试"), { statusCode: 409 });
      db.stores[index] = { ...db.stores[index], ...patch };
      updated = db.stores[index];
      db.storeGovernanceEvents.unshift({ id:crypto.randomUUID(), store_id:storeId, actor_id:admin.id, action:body.decision, from_status:expectedStatus, to_status:nextStatus, reason, source_event_key:sourceEventKey, created_at:now });
      db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(), actor_id:admin.id, permission:["approve", "reject"].includes(body.decision) ? "platform.merchant.review" : "platform.merchant.govern", action:`store.${body.decision}`, resource_type:"store", resource_id:storeId, source_event_key:`${sourceEventKey}:audit`, reason, before_state:{ status:expectedStatus }, after_state:{ status:nextStatus }, created_at:now });
      if (current.owner_id) db.notifications.unshift({ id:crypto.randomUUID(), user_id:current.owner_id, type:"store_governance", title:approved ? "店铺申请已通过" : body.decision === "reject" ? "店铺申请需要修改" : body.decision === "disable" ? "店铺已被平台停用" : "店铺已恢复营业", body:approved ? `${current.name} 已开通，可以开始管理商品。` : reason, data:{ store_id:current.id, decision:body.decision, status:nextStatus }, is_read:false, created_at:now });
      await writeLocalDb(db);
    }
    return send(res,200,platformStoreGovernanceDetailRecord(updated));
  }
  if (url.pathname === "/api/admin/product-reviews" && req.method === "GET") {
    await requirePlatformPermission(req, "platform.catalog.read");
    const status = url.searchParams.get("status") || "pending_review";
    if (!["pending_review", "active", "rejected", "suspended"].includes(status)) {
      throw Object.assign(new Error("商品审核状态不正确"), { statusCode: 400 });
    }
    const scope=`product-reviews:${status}`;
    const limit=normalizePlatformQueuePageSize(url.searchParams.get("limit"));
    const cursor=decodePlatformQueueCursor(url.searchParams.get("cursor"),scope);
    let items;
    let hasMore=false;
    if (configured.database) {
      if (cursor) requireDatabaseProductReviewId(cursor.id,"游标商品");
      items = await listProductReviewQueueFromDatabase({ status,cursor,limit:limit + 1 });
      hasMore=(items || []).length > limit;
    } else {
      const db = await readLocalDb();
      const filtered=db.products
        .filter(item => item.status === status)
        .map(item => ({ ...item, stores: db.stores.find(store => store.id === item.store_id) || null }));
      const page=paginatePlatformQueue(filtered,{ cursor,limit,getAt:item => item.updated_at || item.created_at });
      items=page.items;
      hasMore=page.hasMore;
    }
    const fetched=items || [];
    const products=fetched.slice(0,limit);
    let responseItems;
    if (configured.database) {
      responseItems=products.map(item => publicProductReviewQueueRecord(item));
    } else {
      const withEvidence=attachProductReviewEvidence(products,await listProductReviewVersions(products.map(item => item.id)));
      const withAppeals=attachProductGovernanceAppeals(withEvidence,await listProductGovernanceAppeals(products.map(item => item.id)));
      responseItems=withAppeals.map(item => publicProductReviewQueueRecord(item));
    }
    return send(res, 200, {
      items:responseItems,
      has_more:hasMore,
      next_cursor:hasMore && products.length ? encodePlatformQueueCursor({ scope,at:products.at(-1).updated_at || products.at(-1).created_at,id:products.at(-1).id }) : null,
    });
  }
  if (url.pathname === "/api/admin/product-reviews/batch" && req.method === "POST") {
    const { user:admin } = await requirePlatformPermission(req, "platform.catalog.review");
    const body = await readJsonBody(req);
    const decision = String(body.decision || "");
    const reason = String(body.reason || "").trim();
    const idempotencyKey = String(body.idempotency_key || "").trim();
    const reviewItems = Array.isArray(body.items) ? body.items.slice(0, 51).map(item => ({ product_id:String(item?.product_id || ""), review_version_id:String(item?.review_version_id || "") })) : [];
    if (!["approve","reject"].includes(decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode:400 });
    if (!idempotencyKey || reviewItems.length < 1 || reviewItems.length > 50 || reviewItems.some(item => !item.product_id || !item.review_version_id)) throw Object.assign(new Error("批量审核参数不完整，单次最多处理 50 件商品"), { statusCode:400 });
    if (decision === "reject" && reason.length < 4) throw Object.assign(new Error("批量驳回时请填写明确原因"), { statusCode:400 });
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ decision, reason, items:reviewItems })).digest("hex");
    if (configured.database) {
      requireDatabaseProductReviewId(idempotencyKey,"批量审核标识");
      let result;
      try {
        const databaseItems=decision === "approve"
          ? await prepareDatabaseBatchReviewPolicyItems(reviewItems)
          : reviewItems;
        result = await supabaseRequest("rpc/review_product_versions_batch_idempotent_v2", { method:"POST", body:{ p_actor_id:admin.id, p_decision:decision, p_reason:reason || null, p_items:databaseItems, p_idempotency_key:idempotencyKey, p_request_fingerprint:fingerprint } });
      } catch (error) {
        throw normalizeProductReviewWriteError(error);
      }
      const batchId = Array.isArray(result) ? result[0] : result;
      const [batches, items] = await Promise.all([
        supabaseRequest("platform_admin_batch_actions", { query:`?select=*&id=eq.${encodeURIComponent(batchId)}&limit=1` }),
        supabaseRequest("platform_admin_batch_action_items", { query:`?select=*&batch_id=eq.${encodeURIComponent(batchId)}&order=created_at.asc` }),
      ]);
      return send(res, 200, { batch:batches?.[0], items:items || [] });
    }
    const db = await readLocalDb();
    db.platformAdminBatchActions ||= [];
    db.platformAdminBatchActionItems ||= [];
    db.platformAdminAuditEvents ||= [];
    const replay = db.platformAdminBatchActions.find(item => item.actor_id === admin.id && item.idempotency_key === idempotencyKey);
    if (replay) {
      if (replay.request_fingerprint !== fingerprint) throw Object.assign(new Error("幂等键已用于其他批量审核"), { statusCode:409 });
      return send(res, 200, { batch:replay, items:db.platformAdminBatchActionItems.filter(item => item.batch_id === replay.id) });
    }
    const batch = { id:crypto.randomUUID(), actor_id:admin.id, action:`product_review_${decision}`, idempotency_key:idempotencyKey, request_fingerprint:fingerprint, status:"running", total_count:reviewItems.length, succeeded_count:0, failed_count:0, input:reviewItems, created_at:new Date().toISOString(), completed_at:null };
    const resultItems = [];
    for (const item of reviewItems) {
      try {
        const productIndex = db.products.findIndex(product => product.id === item.product_id && product.status === "pending_review");
        if (productIndex < 0) throw new Error("商品状态已变化");
        const product = db.products[productIndex];
        if (String(product.current_review_version_id || "") !== item.review_version_id) throw new Error("审核版本已变化");
        const store = db.stores.find(row => row.id === product.store_id);
        if (store?.status !== "active") throw new Error("商品所属店铺不是正常营业状态");
        if (decision === "approve") {
          assertProductPublishReady(product);
          const assessment=assertPolicyAllowsSubmission(await evaluateSensitivePolicy({
            scope:"product",text:productPolicyText(product),
          }));
          await assertProductRightsEligibility(product, product.store_id);
          Object.assign(product,policyAssessmentPatch(assessment));
        }
        const version = db.productReviewVersions.find(row => row.id === item.review_version_id && row.product_id === item.product_id && row.status === "pending");
        if (!version) throw new Error("审核版本已变化");
        const now = new Date().toISOString();
        version.status = decision === "approve" ? "approved" : "rejected";
        version.reviewed_at = now; version.reviewed_by = admin.id; version.review_reason = reason || null;
        db.products[productIndex] = { ...product, status:decision === "approve" ? "active" : "rejected", reviewed_at:now, reviewed_by:admin.id, review_reason:reason || null, updated_at:now, ...(decision === "approve" ? { approved_review_version_id:version.id } : {}) };
        resultItems.push({ id:crypto.randomUUID(), batch_id:batch.id, resource_type:"product", resource_id:item.product_id, status:"succeeded", error_message:null, created_at:now });
        batch.succeeded_count += 1;
        if (store?.owner_id) db.notifications.unshift({ id:crypto.randomUUID(), user_id:store.owner_id, type:"product_review", title:decision === "approve" ? "商品审核已通过" : "商品审核需要修改", body:decision === "approve" ? `《${product.name}》已上架到市场。` : reason, data:{ product_id:product.id, decision }, is_read:false, created_at:now });
      } catch (error) {
        resultItems.push({ id:crypto.randomUUID(), batch_id:batch.id, resource_type:"product", resource_id:item.product_id, status:"failed", error_message:String(error?.message || "处理失败"), created_at:new Date().toISOString() });
        batch.failed_count += 1;
      }
    }
    batch.status = batch.failed_count === 0 ? "completed" : batch.succeeded_count === 0 ? "failed" : "partial";
    batch.completed_at = new Date().toISOString();
    db.platformAdminBatchActions.unshift(batch);
    db.platformAdminBatchActionItems.unshift(...resultItems);
    db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(), actor_id:admin.id, permission:"platform.catalog.review", action:`product_review.batch_${decision}`, resource_type:"product_batch", resource_id:batch.id, source_event_key:idempotencyKey, reason, before_state:{}, after_state:{ total:batch.total_count, succeeded:batch.succeeded_count, failed:batch.failed_count }, metadata:{}, created_at:batch.completed_at });
    await writeLocalDb(db);
    return send(res, 200, { batch, items:resultItems });
  }
  if (url.pathname.startsWith("/api/admin/product-governance/") && req.method === "PATCH") {
    const { user:admin } = await requirePlatformPermission(req, "platform.catalog.manage");
    const productId = pathId(url.pathname, "/api/admin/product-governance/");
    if (configured.database) requireDatabaseProductReviewId(productId);
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    const reason = String(body.reason || "").trim();
    const sourceEventKey = String(body.idempotency_key || "").trim();
    const appealId = body.appeal_id ? String(body.appeal_id) : null;
    if (!["force_offline","restore","appeal_reject"].includes(action) || reason.length < 4 || !sourceEventKey) throw Object.assign(new Error("商品治理操作、原因或幂等键不正确"), { statusCode:400 });
    if (configured.database && appealId) requireDatabaseProductReviewId(appealId,"申诉");
    let updated;
    if (configured.database) {
      await supabaseRequest("rpc/transition_product_governance_idempotent", { method:"POST", body:{ p_product_id:productId, p_actor_id:admin.id, p_action:action, p_reason:reason, p_source_event_key:sourceEventKey, p_appeal_id:appealId } });
      updated = await loadProductReviewQueueProduct(productId);
    } else {
      const db = await readLocalDb();
      db.productGovernanceEvents ||= []; db.productGovernanceAppeals ||= []; db.platformAdminAuditEvents ||= [];
      const replay = db.productGovernanceEvents.find(item => item.source_event_key === sourceEventKey);
      if (replay) {
        if (replay.product_id !== productId || replay.action !== action) throw Object.assign(new Error("幂等键已用于其他商品治理操作"), { statusCode:409 });
        const replayProduct=db.products.find(item => item.id === productId);
        if (!replayProduct) throw Object.assign(new Error("商品不存在"), { statusCode:404 });
        const withStore={ ...replayProduct,stores:db.stores.find(store => store.id === replayProduct.store_id) || null };
        const withEvidence=attachProductReviewEvidence([withStore],db.productReviewVersions || []);
        const withAppeal=attachProductGovernanceAppeals(withEvidence,db.productGovernanceAppeals || []);
        return send(res,200,publicProductReviewQueueRecord(withAppeal[0]));
      }
      const index = db.products.findIndex(item => item.id === productId);
      const current = db.products[index];
      if (!current || (action === "force_offline" ? current.status !== "active" : current.status !== "suspended")) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode:409 });
      const nextStatus = action === "restore" ? "active" : action === "force_offline" ? "suspended" : "suspended";
      if (appealId) {
        const appealIndex = db.productGovernanceAppeals.findIndex(item => item.id === appealId && item.product_id === productId && item.status === "pending");
        if (appealIndex < 0) throw Object.assign(new Error("申诉状态已变化，请刷新后重试"), { statusCode:409 });
        db.productGovernanceAppeals[appealIndex] = { ...db.productGovernanceAppeals[appealIndex], status:action === "restore" ? "approved" : "rejected", reviewed_by:admin.id, reviewed_at:new Date().toISOString(), resolution_note:reason, updated_at:new Date().toISOString() };
      }
      const now = new Date().toISOString();
      updated = { ...current, status:nextStatus, governance_reason:action === "force_offline" ? reason : action === "restore" ? null : current.governance_reason, governed_at:now, governed_by:admin.id, updated_at:now };
      db.products[index] = updated;
      db.productGovernanceEvents.unshift({ id:crypto.randomUUID(), product_id:productId, store_id:current.store_id, actor_id:admin.id, actor_role:"platform", action, from_status:current.status, to_status:nextStatus, reason, source_event_key:sourceEventKey, metadata:{ appeal_id:appealId }, created_at:now });
      db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(), actor_id:admin.id, permission:"platform.catalog.manage", action:`product.${action}`, resource_type:"product", resource_id:productId, source_event_key:`${sourceEventKey}:audit`, reason, before_state:{ status:current.status }, after_state:{ status:nextStatus }, metadata:{ appeal_id:appealId }, created_at:now });
      const store = db.stores.find(item => item.id === current.store_id);
      if (store?.owner_id) db.notifications.unshift({ id:crypto.randomUUID(), user_id:store.owner_id, type:"product_governance", title:action === "force_offline" ? "商品已被平台下架" : action === "restore" ? "商品已恢复上架" : "商品申诉未通过", body:reason, data:{ product_id:productId, action, status:nextStatus }, is_read:false, created_at:now });
      await writeLocalDb(db);
    }
    if (!updated) throw Object.assign(new Error("商品不存在"), { statusCode:404 });
    if (configured.database) return send(res,200,updated);
    const appeals = await listProductGovernanceAppeals([productId]);
    const localState=await readLocalDb();
    const withStore={ ...updated,stores:localState.stores.find(store => store.id === updated.store_id) || null };
    return send(res,200,publicProductReviewQueueRecord(attachProductGovernanceAppeals([withStore],appeals)[0]));
  }
  if (url.pathname.startsWith("/api/admin/product-reviews/") && req.method === "PATCH") {
    const { user:admin } = await requirePlatformPermission(req, "platform.catalog.review");
    const productId = pathId(url.pathname, "/api/admin/product-reviews/");
    if (configured.database) requireDatabaseProductReviewId(productId);
    const body = await readJsonBody(req);
    if (!["approve", "reject"].includes(body.decision)) throw Object.assign(new Error("审核决定不正确"), { statusCode: 400 });
    const reviewVersionId = String(body.review_version_id || "").trim();
    if (!reviewVersionId) throw Object.assign(new Error("缺少当前审核版本，请刷新后重试"), { statusCode: 400 });
    if (configured.database) requireDatabaseProductReviewId(reviewVersionId,"审核版本");
    const reason = String(body.reason || "").trim();
    if (body.decision === "reject" && reason.length < 4) throw Object.assign(new Error("驳回时请填写明确原因"), { statusCode: 400 });
    let current = configured.database ? await loadProductReviewQueueProduct(productId,{ internal:true }) : null;
    let localDb = null;
    if (!configured.database) {
      localDb = await readLocalDb();
      const product = localDb.products.find(item => item.id === productId);
      current = product ? { ...product, stores: localDb.stores.find(store => store.id === product.store_id) || null } : null;
    }
    if (!current) throw Object.assign(new Error("商品不存在"), { statusCode: 404 });
    if (current.status !== "pending_review") throw Object.assign(new Error("只有待审核商品可以处理"), { statusCode: 409 });
    if (String(current.current_review_version_id || "") !== reviewVersionId) {
      throw Object.assign(new Error("商品审核版本已经变化，请刷新后重新核对"), { statusCode: 409 });
    }
    if (current.stores?.status !== "active") throw Object.assign(new Error("商品所属店铺不是正常营业状态"), { statusCode: 409 });
    let reviewAssessment=null;
    let normalizedReviewPolicyText="";
    if (body.decision === "approve") {
      assertProductPublishReady(current);
      const reviewProduct=current.review_version?.snapshot?.product || current;
      normalizedReviewPolicyText=normalizePolicyText(productPolicyText(reviewProduct));
      reviewAssessment=assertPolicyAllowsSubmission(await evaluateSensitivePolicy({
        scope:"product",text:normalizedReviewPolicyText,
      }));
      await assertProductRightsEligibility(current, current.store_id);
    }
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
      try {
        await supabaseRequest("rpc/review_product_version_v2", {
          method:"POST",
          body:{
            p_product_id:productId,
            p_review_version_id:reviewVersionId,
            p_decision:body.decision,
            p_reason:reason || null,
            p_admin_id:admin.id,
            p_normalized_policy_text:normalizedReviewPolicyText,
            p_policy_decision:reviewAssessment?.decision || "allow",
            p_policy_rule_ids:reviewAssessment?.ruleIds || [],
            p_policy_matched_count:reviewAssessment?.matchedCount || 0,
            p_policy_rule_ids_truncated:reviewAssessment?.ruleIdsTruncated || false,
            p_policy_version:reviewAssessment?.policyVersion || null,
          },
        });
      } catch (error) {
        throw normalizeProductReviewWriteError(error);
      }
      updated = await loadProductReviewQueueProduct(productId);
      if (!updated) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode: 409 });
    } else {
      const index = localDb.products.findIndex(item => item.id === productId && item.status === "pending_review");
      if (index < 0) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode: 409 });
      const version = localDb.productReviewVersions.find(item => item.id === reviewVersionId && item.product_id === productId);
      if (!version || version.status !== "pending") throw Object.assign(new Error("商品审核版本已经变化，请刷新后重新核对"), { statusCode:409 });
      version.status = approved ? "approved" : "rejected";
      version.reviewed_at = patch.reviewed_at;
      version.reviewed_by = admin.id;
      version.review_reason = patch.review_reason;
      localDb.products[index] = {
        ...localDb.products[index],...patch,
        ...(approved ? policyAssessmentPatch(reviewAssessment) : {}),
      };
      if (approved) localDb.products[index].approved_review_version_id = version.id;
      updated = localDb.products[index];
      if (current.stores?.owner_id) localDb.notifications.unshift({ id:crypto.randomUUID(), user_id:current.stores.owner_id, type:"product_review", title:approved ? "商品审核已通过" : "商品审核需要修改", body:approved ? `《${current.name}》已上架到市场。` : reason, data:{ product_id:current.id, decision:body.decision }, is_read:false, created_at:new Date().toISOString() });
      await writeLocalDb(localDb);
    }
    if (configured.database) return send(res,200,updated);
    const evidence = await listProductReviewVersions([updated.id]);
    return send(res,200,publicProductReviewQueueRecord(attachProductReviewEvidence([{ ...updated,stores:current.stores }],evidence)[0]));
  }
  const publicProductDetailRoute = url.pathname.match(/^\/api\/products\/([^/]+)\/detail$/);
  if (publicProductDetailRoute && req.method === "GET") {
    const productId = requireCommerceProductId(decodeURIComponent(publicProductDetailRoute[1]));
    const reviewLimit = normalizeReviewPageSize(url.searchParams.get("reviewLimit"));
    const reviewCursor = decodeReviewCursor(url.searchParams.get("reviewCursor"));
    let product;
    let reviews = [];
    let summary = null;

    if (configured.database) {
      let products;
      let usedLocalFallback = false;
      try {
        products = await supabaseRequest("products", {
          query:`?select=*,product_variants(*),stores!inner(id,name,store_type,status,qualification_expires_at),brand_registry(status,owner_store_id),ip_license_grants(status,licensee_store_id,starts_at,expires_at,brand_id,category_ids,evidence_object_path)&id=eq.${encodeURIComponent(productId)}&status=eq.active&stores.status=eq.active&limit=1`,
        });
      } catch (error) {
        if (!isProductCommerceSchemaError(error)) throw error;
        if (!isPresentationDemoRequest(req)) throw error;
        const db = await readLocalDb();
        const localProduct = db.products.find(item => String(item.id) === productId && item.status === "active");
        const localStore = localProduct?.store_id ? db.stores.find(item => item.id === localProduct.store_id) : null;
        products = localProduct ? [{
          ...localProduct,
          product_variants:db.productVariants.filter(variant => variant.product_id === localProduct.id),
          stores:localStore,
        }] : [];
        usedLocalFallback = true;
      }
      const candidate = products?.[0];
      if (candidate
        && (usedLocalFallback ? (!candidate.store_id || isStoreQualificationCurrent(candidate.stores)) : isStoreQualificationCurrent(candidate.stores))
        && hasCurrentProductRights(candidate, candidate.brand_registry, candidate.ip_license_grants)) {
        product = publicProductRecord(candidate);
      }
      if (product) {
        const cursorFilter = reviewCursor
          ? `&or=${encodeURIComponent(`(published_at.lt.${reviewCursor.at},and(published_at.eq.${reviewCursor.at},id.lt.${reviewCursor.id}))`)}`
          : "";
        try {
          if (usedLocalFallback) throw Object.assign(new Error("product_reviews schema fallback"), { code:"PGRST205" });
          reviews = await supabaseRequest("product_reviews", {
            query:`?select=id,rating,body,reviewer_name,published_at&product_id=eq.${encodeURIComponent(productId)}&status=eq.active${cursorFilter}&order=published_at.desc,id.desc&limit=${reviewLimit + 1}`,
          }) || [];
          summary = await supabaseRequest("rpc/get_product_review_summary", {
            method:"POST",
            body:{ p_product_id:productId },
          });
        } catch (error) {
          if (!isProductCommerceSchemaError(error)) throw error;
          reviews = [];
          summary = { average:0, total:0 };
        }
      }
    } else {
      const db = await readLocalDb();
      const candidate = db.products.find(item => String(item.id) === productId && item.status === "active");
      const store = candidate?.store_id ? db.stores.find(item => item.id === candidate.store_id) : null;
      if (candidate && (!candidate.store_id || isStoreQualificationCurrent(store)) && hasCurrentProductRights(candidate,(db.brandRegistry || []).find(item => item.id === candidate.brand_id),(db.ipLicenseGrants || []).find(item => item.id === candidate.ip_license_id))) {
        product = publicProductRecord({
          ...candidate,
          product_variants:(db.productVariants || []).filter(variant => variant.product_id === candidate.id),
          stores:store,
        });
      }
      if (product) {
        const allReviews = (db.productReviews || [])
          .filter(review => review.product_id === productId && review.status === "active")
          .sort((left, right) => right.published_at.localeCompare(left.published_at) || right.id.localeCompare(left.id));
        const cursorIndex = reviewCursor
          ? allReviews.findIndex(review => review.published_at === reviewCursor.at && review.id === reviewCursor.id)
          : -1;
        const pageStart = reviewCursor ? Math.max(0, cursorIndex + 1) : 0;
        reviews = allReviews.slice(pageStart, pageStart + reviewLimit + 1);
        summary = allReviews.length ? {
          average:Number((allReviews.reduce((sum, review) => sum + Number(review.rating), 0) / allReviews.length).toFixed(1)),
          total:allReviews.length,
        } : { average:0, total:0 };
      }
    }
    if (!product) {
      throw Object.assign(new Error("商品不存在或当前不可购买"), { statusCode:404, code:"PRODUCT_NOT_FOUND", expose:true });
    }
    return send(res, 200, publicProductDetail(product, reviews, summary, reviewLimit));
  }
  if (url.pathname === "/api/products" && req.method === "GET") {
    let items;
    if (configured.database) {
      let usedLocalFallback = false;
      try {
        items = await supabaseRequest("products", { query: "?select=*,product_variants(*),stores!inner(id,name,store_type,status,qualification_expires_at),brand_registry(status,owner_store_id),ip_license_grants(status,licensee_store_id,starts_at,expires_at,brand_id,category_ids,evidence_object_path)&status=eq.active&stores.status=eq.active&order=created_at.desc" });
      } catch (error) {
        if (!isProductCommerceSchemaError(error)) throw error;
        if (!isPresentationDemoRequest(req)) throw error;
        items = await listLocalPublicProducts();
        usedLocalFallback = true;
      }
      if (!usedLocalFallback) {
        items = (items || []).filter(product => isStoreQualificationCurrent(product.stores) && hasCurrentProductRights(product, product.brand_registry, product.ip_license_grants)).map(publicProductRecord);
      }
    } else {
      items = await listLocalPublicProducts();
    }
    return send(res, 200, { items: items || [] });
  }
  if (url.pathname === "/api/merchant/store" && req.method === "GET") {
    const store = await findManagedStore(await requestUser(req));
    return send(res, 200, { store });
  }
  if (url.pathname === "/api/merchant/store" && req.method === "PATCH") {
    const { user, store } = await requireStoreManager(req);
    const patch = normalizeMerchantStoreProfile(await readJsonBody(req), store);
    if (configured.database) {
      const rows = await supabaseRequest("stores", {
        method: "PATCH",
        query: `?id=eq.${encodeURIComponent(store.id)}&owner_id=eq.${encodeURIComponent(user.id)}&status=eq.active`,
        body: patch,
        prefer: "return=representation",
      });
      if (!rows?.[0]) throw Object.assign(new Error("店铺状态已经变化，请刷新后重试"), { statusCode: 409 });
      return send(res, 200, { store: rows[0] });
    }
    const db = await readLocalDb();
    const index = db.stores.findIndex(item => item.id === store.id && item.owner_id === user.id && item.status === "active");
    if (index >= 0) {
      db.stores[index] = { ...db.stores[index], ...patch };
      await writeLocalDb(db);
      return send(res, 200, { store: db.stores[index] });
    }
    return send(res, 200, { store: { ...store, ...patch } });
  }
  if (url.pathname === "/api/merchant/manufacturing-profile" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    return send(res, 200, { profile: await getManufacturingProfile(store.id) });
  }
  if (url.pathname === "/api/merchant/manufacturing-profile" && req.method === "PUT") {
    const { store } = await requireStoreManager(req);
    const profile = await saveManufacturingProfile(await readJsonBody(req), store.id);
    return send(
      res,
      200,
      {
        profile,
        templatesDeactivated: await reconcileProductTemplatesForProfile(store.id, profile),
      },
    );
  }
  if (url.pathname === "/api/merchant/products" && req.method === "GET") {
    const { store } = await requireStoreManager(req);
    const items = configured.database
      ? await supabaseRequest("products", { query: `?select=*&store_id=eq.${encodeURIComponent(store.id)}&order=updated_at.desc` })
      : (await readLocalDb()).products.filter(item => item.store_id === store.id);
    const products = items || [];
    const withEvidence = attachProductReviewEvidence(products, await listProductReviewVersions(products.map(item => item.id)));
    return send(res, 200, { items:attachProductGovernanceAppeals(withEvidence, await listProductGovernanceAppeals(products.map(item => item.id))) });
  }
  const merchantAppealRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/appeals$/);
  if (merchantAppealRoute && req.method === "POST") {
    const { user, store } = await requireStoreManager(req);
    const productId = decodeURIComponent(merchantAppealRoute[1]);
    const product = await assertManagedProduct(productId, store.id);
    const body = await readJsonBody(req);
    const reason = String(body.reason || "").trim();
    const sourceEventKey = String(body.idempotency_key || "").trim();
    if (product.status !== "suspended" || reason.length < 4 || !sourceEventKey) throw Object.assign(new Error("当前商品不能申诉，或申诉说明不完整"), { statusCode:409 });
    let appeal;
    if (configured.database) {
      const result = await supabaseRequest("rpc/submit_product_governance_appeal_idempotent", { method:"POST", body:{ p_product_id:productId, p_store_id:store.id, p_actor_id:user.id, p_reason:reason, p_source_event_key:sourceEventKey } });
      const appealId = Array.isArray(result) ? result[0] : result;
      const rows = await supabaseRequest("product_governance_appeals", { query:`?select=*&id=eq.${encodeURIComponent(appealId)}&limit=1` });
      appeal = rows?.[0];
    } else {
      const db = await readLocalDb();
      db.productGovernanceAppeals ||= []; db.productGovernanceEvents ||= [];
      const replay = db.productGovernanceEvents.find(item => item.source_event_key === sourceEventKey);
      if (replay) {
        if (replay.product_id !== productId || replay.action !== "appeal_submit") throw Object.assign(new Error("幂等键已用于其他申诉"), { statusCode:409 });
        return send(res, 200, db.productGovernanceAppeals.find(item => item.id === replay.metadata?.appeal_id));
      }
      if (db.productGovernanceAppeals.some(item => item.product_id === productId && item.status === "pending")) throw Object.assign(new Error("该商品已有待处理申诉"), { statusCode:409 });
      const now = new Date().toISOString();
      appeal = { id:crypto.randomUUID(), product_id:productId, store_id:store.id, submitted_by:user.id, reason, status:"pending", reviewed_by:null, reviewed_at:null, resolution_note:null, created_at:now, updated_at:now };
      db.productGovernanceAppeals.unshift(appeal);
      db.productGovernanceEvents.unshift({ id:crypto.randomUUID(), product_id:productId, store_id:store.id, actor_id:user.id, actor_role:"merchant", action:"appeal_submit", from_status:"suspended", to_status:"suspended", reason, source_event_key:sourceEventKey, metadata:{ appeal_id:appeal.id }, created_at:now });
      await writeLocalDb(db);
    }
    return send(res, 200, appeal);
  }
  const merchantTemplateRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/template$/);
  if (merchantTemplateRoute && (req.method === "GET" || req.method === "PUT")) {
    const { store } = await requireStoreManager(req);
    const productId = decodeURIComponent(merchantTemplateRoute[1]);
    const product = await assertManagedProduct(productId, store.id);
    if (req.method === "GET") {
      const context = await getProductTemplateBindingContext(product, store.id);
      return send(res, 200, {
        product,
        ...context,
      });
    }
    if (["pending_review","suspended"].includes(product.status)) {
      throw Object.assign(new Error(product.status === "suspended" ? "商品已被平台强制下架，请先申诉并等待复核" : "审核版本已锁定，请先撤回审核再修改 AI 商品模板"), { statusCode:409 });
    }
    const template = await saveProductTemplate(await readJsonBody(req), product, store.id);
    return send(res, 200, {
      product,
      ...await getProductTemplateBindingContext(product, store.id, { template }),
    });
  }
  const merchantVariantRoute = url.pathname.match(/^\/api\/merchant\/products\/([^/]+)\/variants(?:\/([^/]+))?$/);
  if (merchantVariantRoute) {
    const { user, store } = await requireStoreManager(req);
    const productId = decodeURIComponent(merchantVariantRoute[1]);
    const variantId = merchantVariantRoute[2] ? decodeURIComponent(merchantVariantRoute[2]) : "";
    const managedProduct = await assertManagedProduct(productId, store.id);
    const loadExistingVariants = async () => configured.database
      ? (await supabaseRequest("product_variants", { query: `?select=*&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc` }) || [])
      : (await readLocalDb()).productVariants.filter(item => item.product_id === productId);
    const loadSalesAttributes = async () => {
      if (!managedProduct.category_id) return [];
      const schemas = await listCategorySchemas({ effectiveAttributes:true });
      const schema = schemas.find(item => item.id === managedProduct.category_id);
      return (schema?.attributes || []).filter(attribute => attribute.layer === "sales");
    };
    const validateSalesAttributeValues = async attributes => {
      const salesAttributes = await loadSalesAttributes();
      if (!salesAttributes.length) return;
      const allowed = new Map(salesAttributes.map(attribute => [attribute.key, attribute]));
      for (const key of Object.keys(attributes || {})) {
        if (!allowed.has(key)) throw Object.assign(new Error(`销售属性“${key}”不属于当前平台类目`), { statusCode:400 });
      }
      for (const attribute of salesAttributes) {
        const value = String(attributes?.[attribute.key] || "").trim();
        if (attribute.required && !value) {
          throw Object.assign(new Error(`请填写规格销售属性“${attribute.label}”`), { statusCode:400 });
        }
        if (value && attribute.options.length && !attribute.options.includes(value)) {
          throw Object.assign(new Error(`“${attribute.label}”不在平台允许的选项中`), { statusCode:400 });
        }
      }
    };
  
    if (req.method === "GET" && !variantId) {
      return send(res, 200, { items: await loadExistingVariants() });
    }

    if (["pending_review","suspended"].includes(managedProduct.status)) {
      throw Object.assign(new Error(managedProduct.status === "suspended" ? "商品已被平台强制下架，请先申诉并等待复核" : "审核版本已锁定，请先撤回审核再修改商品规格"), { statusCode:409 });
    }

    if (req.method === "POST" && variantId === "generate") {
      const body = await readJsonBody(req);
      const salesAttributes = await loadSalesAttributes();
      if (salesAttributes.length) {
        const rawAxes = Array.isArray(body.axes) ? body.axes : [];
        const axesByKey = new Map(rawAxes.map(axis => [String(axis?.key || "").trim(), axis]));
        for (const axis of rawAxes) {
          if (!salesAttributes.some(attribute => attribute.key === String(axis?.key || "").trim())) {
            throw Object.assign(new Error(`销售属性“${String(axis?.label || axis?.key || "")}”不属于当前平台类目`), { statusCode:400 });
          }
        }
        for (const attribute of salesAttributes) {
          const axis = axesByKey.get(attribute.key);
          if (attribute.required && !axis) {
            throw Object.assign(new Error(`规格组合缺少必填销售属性“${attribute.label}”`), { statusCode:400 });
          }
          const values = Array.isArray(axis?.values) ? axis.values.map(value => String(value).trim()) : [];
          if (attribute.options.length && values.some(value => !attribute.options.includes(value))) {
            throw Object.assign(new Error(`“${attribute.label}”包含平台未允许的选项`), { statusCode:400 });
          }
        }
      }
      const candidates = normalizeVariantGeneration(body, productId);
      const existing = await loadExistingVariants();
      const existingSignatures = new Set(existing.map(item => variantAttributeSignature(item.attributes)).filter(Boolean));
      const records = [];
      for (const candidate of candidates) {
        const signature = variantAttributeSignature(candidate.attributes);
        if (signature && existingSignatures.has(signature)) continue;
        assertVariantIdentifiersAvailable([...existing, ...records], candidate);
        existingSignatures.add(signature);
        records.push({
          id:crypto.randomUUID(),
          ...candidate,
          created_at:new Date().toISOString(),
        });
      }
      if (records.length && configured.database) {
        const rows = await supabaseRequest("product_variants", {
          method:"POST",
          body:records,
          prefer:"return=representation",
        });
        await deactivateProductTemplate(productId, store.id, "draft");
        return send(res, 201, { items:rows || records, skipped:candidates.length - records.length });
      }
      if (records.length) {
        const db = await readLocalDb();
        db.productVariants.push(...records);
        records.forEach(record => appendLocalInventoryMovement(db, {
          variant:record,
          product:managedProduct,
          previousStock:null,
          newStock:record.stock,
          source:"variant_generation",
          reason:"批量生成商品规格",
          createdBy:user.id,
        }));
        await writeLocalDb(db);
        await deactivateProductTemplate(productId, store.id, "draft");
      }
      return send(res, records.length ? 201 : 200, {
        items:records,
        skipped:candidates.length - records.length,
      });
    }
  
    if (req.method === "POST" && !variantId) {
      const candidate = normalizeProductVariant(await readJsonBody(req), productId);
      await validateSalesAttributeValues(candidate.attributes);
      assertVariantIdentifiersAvailable(await loadExistingVariants(), candidate);
      const record = {
        id: crypto.randomUUID(),
        ...candidate,
        created_at: new Date().toISOString(),
      };
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", { method: "POST", body: record, prefer: "return=representation" });
        await deactivateProductTemplate(productId, store.id, "draft");
        return send(res, 201, rows?.[0] ?? record);
      }
      const db = await readLocalDb();
      db.productVariants.push(record);
      appendLocalInventoryMovement(db, {
        variant:record,
        product:managedProduct,
        previousStock:null,
        newStock:record.stock,
        source:"manual",
        reason:"新增商品规格",
        createdBy:user.id,
      });
      await writeLocalDb(db);
      await deactivateProductTemplate(productId, store.id, "draft");
      return send(res, 201, record);
    }
  
    if (req.method === "PATCH" && variantId) {
      const patch = normalizeProductVariant(await readJsonBody(req), productId);
      await validateSalesAttributeValues(patch.attributes);
      assertVariantIdentifiersAvailable(await loadExistingVariants(), patch, variantId);
      if (configured.database) {
        const rows = await supabaseRequest("product_variants", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          body: patch,
          prefer: "return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
        await deactivateProductTemplate(productId, store.id, "draft");
        return send(res, 200, rows[0]);
      }
      const db = await readLocalDb();
      const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
      if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode: 404 });
      const previousStock = Number(db.productVariants[index].stock || 0);
      db.productVariants[index] = { ...db.productVariants[index], ...patch };
      appendLocalInventoryMovement(db, {
        variant:db.productVariants[index],
        product:managedProduct,
        previousStock,
        newStock:patch.stock,
        source:"manual",
        reason:"商家编辑规格库存",
        createdBy:user.id,
      });
      await writeLocalDb(db);
      await deactivateProductTemplate(productId, store.id, "draft");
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
        appendLocalInventoryMovement(db, {
          variant:db.productVariants[index],
          product:managedProduct,
          previousStock:db.productVariants[index].stock,
          newStock:null,
          source:"manual",
          reason:"删除商品规格",
          createdBy:user.id,
        });
        db.productVariants.splice(index, 1);
        await writeLocalDb(db);
      }
      await deactivateProductTemplate(productId, store.id, "draft");
      return send(res, 200, { id: variantId });
    }
    return send(res, 405, { message: "规格接口不支持当前操作" });
  }
  if (url.pathname.startsWith("/api/merchant/products/") && req.method === "PATCH") {
    const { user, store } = await requireStoreManager(req);
    const productId = pathId(url.pathname, "/api/merchant/products/");
    const body = await readJsonBody(req);
    const idempotencyKey = requireProductMutationIdempotencyKey(body.idempotency_key);
    const expectedUpdatedAt = String(body.expected_updated_at || "").trim();
    const fingerprint = productMutationRequestFingerprint({
      action:"update",
      storeId:store.id,
      productId,
      payload:body,
    });
    if (configured.database) {
      try {
        const replay = await supabaseRequest("rpc/get_merchant_product_mutation_replay_v2", {
          method:"POST",
          body:{
            p_actor_id:user.id,
            p_store_id:store.id,
            p_action:"update",
            p_idempotency_key:idempotencyKey,
            p_request_fingerprint:fingerprint,
          },
        });
        if (replay) {
          if (replay.status && replay.status !== "active") {
            await deactivateProductTemplate(
              productId,
              store.id,
              replay.status === "archived" ? "archived" : "draft",
            );
          }
          return send(res, 200, replay);
        }
      } catch (error) {
        throw normalizeProductMutationError(error);
      }
    } else {
      const replay = findLocalProductMutationReplay(
        (await readLocalDb()).productMutationIdempotency,
        {
          actorId:user.id,
          storeId:store.id,
          action:"update",
          idempotencyKey,
          fingerprint,
        },
      );
      if (replay) {
        if (replay.status && replay.status !== "active") {
          await deactivateProductTemplate(
            productId,
            store.id,
            replay.status === "archived" ? "archived" : "draft",
          );
        }
        return send(res, 200, replay);
      }
    }
    const currentProduct = await assertManagedProduct(productId, store.id);
    if (currentProduct.status === "suspended") throw Object.assign(new Error("商品已被平台强制下架，请先提交申诉并等待平台处理"), { statusCode:409 });
    if (!expectedUpdatedAt || currentProduct.updated_at !== expectedUpdatedAt) {
      throw productMutationStateConflict();
    }
    const {
      idempotency_key:ignoredIdempotencyKey,
      expected_updated_at:ignoredExpectedUpdatedAt,
      ...mutationBody
    } = body;
    void ignoredIdempotencyKey;
    void ignoredExpectedUpdatedAt;
    const catalogInput = await normalizeProductCatalogInput(
      { ...currentProduct, ...mutationBody, catalog_attributes:mutationBody.catalog_attributes ?? currentProduct.catalog_attributes },
      { requireRequired:mutationBody.status === "pending_review" },
    );
    const normalizedBody = {
      ...mutationBody,
      ...((mutationBody.category_id || currentProduct.category_id || mutationBody.catalog_attributes) ? {
        category_id:catalogInput.category_id,
        category:catalogInput.category,
        catalog_attributes:catalogInput.catalog_attributes,
      } : {}),
    };
    const patch = normalizeProductPatch(normalizedBody, store);
    const nextProduct = { ...currentProduct, ...patch };
    const contentChanged = Object.keys(mutationBody).some(key => PRODUCT_REVIEWED_FIELDS.has(key));
    if (currentProduct.status === "pending_review" && contentChanged && nextProduct.status === "pending_review") {
      throw Object.assign(new Error("待审核商品不能直接修改，请先撤回为草稿"), { statusCode: 409 });
    }
    if (currentProduct.status === "active" && contentChanged && nextProduct.status === "active") {
      throw Object.assign(new Error("已上架商品修改后必须重新提交审核"), { statusCode: 409 });
    }
    if (nextProduct.status === "pending_review") {
      assertProductPublishReady(nextProduct);
      const assessment = assertPolicyAllowsSubmission(await evaluateSensitivePolicy({ scope:"product",text:productPolicyText(nextProduct) }));
      await assertProductRightsEligibility(nextProduct, store.id);
      patch.policy_decision = assessment.decision;
      patch.policy_rule_ids = assessment.ruleIds;
      patch.policy_version = assessment.policyVersion;
      patch.policy_matched_count = assessment.matchedCount;
      patch.policy_rule_ids_truncated = assessment.ruleIdsTruncated;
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
      try {
        const result = await supabaseRequest("rpc/update_merchant_product_idempotent_v2", {
          method:"POST",
          body:{
            p_actor_id:user.id,
            p_store_id:store.id,
            p_product_id:productId,
            p_idempotency_key:idempotencyKey,
            p_request_fingerprint:fingerprint,
            p_expected_updated_at:expectedUpdatedAt,
            p_patch:patch,
            p_normalized_policy_text:nextProduct.status === "pending_review"
              ? normalizePolicyText(productPolicyText(nextProduct))
              : "",
          },
        });
        const updated = Array.isArray(result) ? result[0] : result;
        if (patch.status && patch.status !== "active") {
          await deactivateProductTemplate(
            productId,
            store.id,
            patch.status === "archived" ? "archived" : "draft",
          );
        }
        return send(res, 200, updated);
      } catch (error) {
        throw normalizeProductMutationError(error);
      }
    }
    const db = await readLocalDb();
    const index = db.products.findIndex(item => item.id === productId && item.store_id === store.id);
    if (index < 0) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode: 404 });
    const before = { ...db.products[index] };
    db.products[index] = { ...db.products[index], ...patch };
    syncLocalProductReviewTransition(db, before, db.products[index], user.id);
    db.productMutationIdempotency.unshift(createLocalProductMutationReceipt({
      actorId:user.id,
      storeId:store.id,
      action:"update",
      idempotencyKey,
      fingerprint,
      productId,
      responsePayload:db.products[index],
    }));
    db.productMutationIdempotency = db.productMutationIdempotency.slice(0, 1000);
    await writeLocalDb(db);
    if (patch.status && patch.status !== "active") {
      await deactivateProductTemplate(
        productId,
        store.id,
        patch.status === "archived" ? "archived" : "draft",
      );
    }
    return send(res, 200, db.products[index]);
  }
  if (url.pathname === "/api/products/assets" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    return send(res, 201, await storeProductImage(await readJsonBody(req, 9 * 1024 * 1024), store.id));
  }
  if (url.pathname === "/api/products" && req.method === "POST") {
    const { user, store } = await requireStoreManager(req);
    const body = await readJsonBody(req);
    const idempotencyKey = requireProductMutationIdempotencyKey(body.idempotency_key);
    const fingerprint = productMutationRequestFingerprint({
      action:"create",
      storeId:store.id,
      payload:body,
    });
    if (configured.database) {
      try {
        const replay = await supabaseRequest("rpc/get_merchant_product_mutation_replay_v2", {
          method:"POST",
          body:{
            p_actor_id:user.id,
            p_store_id:store.id,
            p_action:"create",
            p_idempotency_key:idempotencyKey,
            p_request_fingerprint:fingerprint,
          },
        });
        if (replay) return send(res, 200, replay);
      } catch (error) {
        throw normalizeProductMutationError(error);
      }
    } else {
      const replay = findLocalProductMutationReplay(
        (await readLocalDb()).productMutationIdempotency,
        {
          actorId:user.id,
          storeId:store.id,
          action:"create",
          idempotencyKey,
          fingerprint,
        },
      );
      if (replay) return send(res, 200, replay);
    }
    const { idempotency_key:ignoredIdempotencyKey, ...productInput } = body;
    void ignoredIdempotencyKey;
    const record = await prepareMerchantProduct(productInput, store);
    if (configured.database) {
      try {
        const result = await supabaseRequest("rpc/create_merchant_product_idempotent_v2", {
          method:"POST",
          body:{
            p_actor_id:user.id,
            p_store_id:store.id,
            p_idempotency_key:idempotencyKey,
            p_request_fingerprint:fingerprint,
            p_product:record,
            p_normalized_policy_text:record.status === "pending_review"
              ? normalizePolicyText(productPolicyText(record))
              : "",
          },
        });
        return send(res, 201, Array.isArray(result) ? result[0] : result);
      } catch (error) {
        throw normalizeProductMutationError(error);
      }
    }
    const db = await readLocalDb();
    db.products.unshift(record);
    if (record.status === "pending_review") createLocalProductReviewVersion(db, record, user.id);
    db.productMutationIdempotency.unshift(createLocalProductMutationReceipt({
      actorId:user.id,
      storeId:store.id,
      action:"create",
      idempotencyKey,
      fingerprint,
      productId:record.id,
      responsePayload:record,
    }));
    db.productMutationIdempotency = db.productMutationIdempotency.slice(0, 1000);
    await writeLocalDb(db);
    return send(res, 201, record);
  }
  if (url.pathname === "/api/products/import/preflight" && req.method === "POST") {
    const { store } = await requireStoreManager(req);
    const prepareProduct = item => prepareMerchantProduct(item,store);
    return send(res, 200, await preflightProductImport(await readJsonBody(req), store, prepareProduct));
  }
  if (url.pathname === "/api/products/import" && req.method === "POST") {
    const { user, store } = await requireStoreManager(req);
    const prepareProduct = item => prepareMerchantProduct(item,store);
    return send(res, 202, await executeProductImportTask(await readJsonBody(req), store, user.id, prepareProduct));
  }
  return false;
}
