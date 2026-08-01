import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  configured,
  fashionProductsSeedPath,
  localDbPath,
  RETIRED_PRODUCT_SKUS,
  seedProductsPath,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "../config.mjs";
import { DEFAULT_CATEGORY_ATTRIBUTES, DEFAULT_PRODUCT_CATEGORIES } from "../data/category-schema.seed.mjs";

export async function readLocalDb() {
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
  if (!existsSync(localDbPath)) return { stores: [], products: seedProducts, productMutationIdempotency: [], productCategories:DEFAULT_PRODUCT_CATEGORIES, categoryAttributes:DEFAULT_CATEGORY_ATTRIBUTES, productVariants: [], inventoryMovements: [], productReviews: [], productReviewVersions: [], merchantCatalogTasks: [], merchantCatalogTaskItems: [], merchantFulfillmentTasks: [], merchantFulfillmentTaskItems: [], fulfillmentProductionEvents: [], fulfillmentNotes: [], productTemplates: [], templateUsages: [], manufacturingProfiles: [], designSessions: [], displaySessions: [], workerHeartbeats: [], creations: [], contentComments: [], contentFollows: [], contentReactions: [], contentShareEvents: [], contentInteractionEvents: [], contentReports: [], contentModerationAppeals: [], contentModerationEvents: [], contentPublicationEvents: [], contentPublicationAppeals: [], generations: [], generationAdmissions: [], generationCostEvents: [], aiCreditAccounts: [], aiCreditLedger: [], aiGenerationCreditReservations: [], generationSafetyEvents: [], aiManualTasks: [], aiOperationsEvents: [], scenes: [], favorites: [], cartItems: [], addresses: [], orders: [], orderFulfillments: [], afterSaleRequests: [], afterSaleEvents: [], afterSaleIdempotency: [], afterSaleMessages: [], afterSaleMessageIdempotency: [], afterSaleMessageReads: [], paymentRefunds: [], paymentRefundEvents: [], settlementEntries: [], settlementBatches: [], settlementAdjustments: [], platformAdminRoleAssignments: [], platformAdminTakeoverPlans: [], platformAdminAuditEvents: [], platformAdminBatchActions: [], platformAdminBatchActionItems: [], productGovernanceAppeals: [], productGovernanceEvents: [], policyGovernanceEvents: [], brandRegistry: [], ipLicenseGrants: [], sensitiveTermRules: [], storeGovernanceEvents: [], notifications: [], notificationPreferences: [], searchHistory: [], searchEvents: [], marketExperienceVersions: [], marketExperienceItems: [], accountProfiles: [], accountPreferences: [], accountDataExportJobs: [], accountDeletionRequests: [], accountSecurityEvents: [] };
  const db = JSON.parse(await readFile(localDbPath, "utf8"));
  db.products = mergeSeedProducts(Array.isArray(db.products) && db.products.length ? db.products : seedProducts);
  const defaultCategoriesById = new Map(DEFAULT_PRODUCT_CATEGORIES.map(item => [item.id, item]));
  db.productCategories = (Array.isArray(db.productCategories) && db.productCategories.length ? db.productCategories : DEFAULT_PRODUCT_CATEGORIES)
    .map(item => ({
      ...defaultCategoriesById.get(item.id),
      ...item,
      manufacturing_requirements:item.manufacturing_requirements
        ?? defaultCategoriesById.get(item.id)?.manufacturing_requirements
        ?? {},
    }));
  return { stores: [], products: [], productMutationIdempotency: [], productCategories:DEFAULT_PRODUCT_CATEGORIES, categoryAttributes:DEFAULT_CATEGORY_ATTRIBUTES, productVariants: [], inventoryMovements: [], productReviews: [], productReviewVersions: [], merchantCatalogTasks: [], merchantCatalogTaskItems: [], merchantFulfillmentTasks: [], merchantFulfillmentTaskItems: [], fulfillmentProductionEvents: [], fulfillmentNotes: [], productTemplates: [], templateUsages: [], manufacturingProfiles: [], designSessions: [], displaySessions: [], workerHeartbeats: [], creations: [], contentComments: [], contentFollows: [], contentReactions: [], contentShareEvents: [], contentInteractionEvents: [], contentReports: [], contentModerationAppeals: [], contentModerationEvents: [], contentPublicationEvents: [], contentPublicationAppeals: [], generations: [], generationAdmissions: [], generationCostEvents: [], aiCreditAccounts: [], aiCreditLedger: [], aiGenerationCreditReservations: [], generationSafetyEvents: [], aiManualTasks: [], aiOperationsEvents: [], scenes: [], favorites: [], cartItems: [], addresses: [], orders: [], orderFulfillments: [], afterSaleRequests: [], afterSaleEvents: [], afterSaleIdempotency: [], afterSaleMessages: [], afterSaleMessageIdempotency: [], afterSaleMessageReads: [], paymentRefunds: [], paymentRefundEvents: [], settlementEntries: [], settlementBatches: [], settlementAdjustments: [], platformAdminRoleAssignments: [], platformAdminTakeoverPlans: [], platformAdminAuditEvents: [], platformAdminBatchActions: [], platformAdminBatchActionItems: [], productGovernanceAppeals: [], productGovernanceEvents: [], policyGovernanceEvents: [], brandRegistry: [], ipLicenseGrants: [], sensitiveTermRules: [], storeGovernanceEvents: [], notifications: [], notificationPreferences: [], searchHistory: [], searchEvents: [], marketExperienceVersions: [], marketExperienceItems: [], accountProfiles: [], accountPreferences: [], accountDataExportJobs: [], accountDeletionRequests: [], accountSecurityEvents: [], ...db };
}

export async function writeLocalDb(db) {
  await mkdir(path.dirname(localDbPath), { recursive: true });
  await writeFile(localDbPath, JSON.stringify(db, null, 2), "utf8");
}

export async function writeLocalRecord(collection, record) {
  const db = await readLocalDb();
  db[collection] = [record, ...(db[collection] || [])].slice(0, 500);
  await writeLocalDb(db);
  return record;
}

export async function upsertLocalRecord(collection, record) {
  const db = await readLocalDb();
  const records = [...(db[collection] || [])];
  const index = records.findIndex(item => item.id === record.id);
  if (index >= 0) records[index] = { ...records[index], ...record };
  else records.unshift(record);
  db[collection] = records.slice(0, 500);
  await writeLocalDb(db);
  return record;
}

export async function writeLocalProducts(records) {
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

export async function supabaseRequest(table, { method = "GET", query = "", body, prefer } = {}) {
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
    error.code = payload?.code;
    error.details = payload?.details;
    error.hint = payload?.hint;
    error.expose = false;
    throw error;
  }
  if (response.status === 204) return [];
  const responseText = await response.text();
  if (!responseText.trim()) return [];
  return JSON.parse(responseText);
}

export function supabaseRpc(functionName, body) {
  return supabaseRequest(`rpc/${functionName}`, {
    method: "POST",
    body,
    prefer: "return=representation",
  });
}

export async function persistRecord(table, localCollection, record) {
  if (configured.database) {
    const rows = await supabaseRequest(table, { method: "POST", body: record });
    return rows?.[0] ?? record;
  }
  return writeLocalRecord(localCollection, record);
}

export async function upsertRecord(table, localCollection, record) {
  if (configured.database) {
    const rows = await supabaseRequest(table, {
      method: "POST",
      query: "?on_conflict=id",
      body: record,
      prefer: "resolution=merge-duplicates,return=representation",
    });
    return rows?.[0] ?? record;
  }
  return upsertLocalRecord(localCollection, record);
}
