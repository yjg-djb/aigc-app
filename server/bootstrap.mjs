import { COMMERCE_CHECKOUT_CAPABILITIES,ORDER_AUTO_RECEIPT_REMINDER_LEAD_DAYS,resolveOrderAutoReceiptDays } from "./context/commerce.ts";
import {createStoreFileAuthority,platformDeliveryItem,storeFileScope} from "./candidates/store-file-authority.ts";
import { createIsolatedServiceIngress } from "./api/isolated-service-ingress.ts";
import { createManagementOperationsAuthorization } from "./api/routes/management-operations-authorization.ts";
import { createPhoneRegistrationRoutes } from "./api/routes/phone-registration-routes.ts";
import { createStoreOnboardingRoutes, isStoreOnboardingRequest } from "./api/routes/store-onboarding-routes.ts";
import { assertStoreApplicant } from "./context/store-onboarding.ts";
import { createStoreOnboardingService } from "./orchestration/store-onboarding-service.ts";
import { createPostgresStoreOnboardingRepository } from "./storage/postgres/store-onboarding-repository.ts";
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
import { createRequestIdentityResolver } from "./api/request-identity.ts";
import { initializeRequestContext, readJsonBody, send, sendError } from "./api/http.mjs";
import { createRouter } from "./api/router.mjs";
import { initializePostgresSchemaGate, readPostgresSchemaGate } from "./storage/postgres/runtime-schema-gate.ts";
import { installAfterSaleStagedEvidenceSchema } from "./storage/postgres/after-sale-staged-evidence-schema.ts";
import { installOrderCancelLifecycleOverlay } from "./storage/postgres/order-cancel-lifecycle-schema.ts";
import { installTrustGovernanceOverlay } from "./storage/postgres/trust-governance-schema.ts";
import { createPostgresTrustGovernanceRepository } from "./storage/postgres/trust-governance-repository.ts";
import { createTrustGovernanceService } from "./orchestration/trust-governance-service.ts";
import { createTrustGovernanceRoutes } from "./api/routes/trust-governance-routes.ts";
import { installProductLinkGovernanceOverlay } from "./storage/postgres/product-link-governance-schema.ts";
import { createPostgresProductLinkGovernanceRepository } from "./storage/postgres/product-link-governance-repository.ts";
import { createProductLinkGovernanceService } from "./orchestration/product-link-governance-service.ts";
import { createProductLinkGovernanceRoutes } from "./api/routes/product-link-governance-routes.ts";
import { createAiGenerationRoutes } from "./api/routes/ai-generation-routes.ts";
import { createCommerceRoutes } from "./api/routes/commerce-routes.ts";
import { createPaymentRoutes } from "./api/routes/payment-routes.ts";
import { createContentCommunityRoutes } from "./api/routes/content-community-routes.ts";
import { createMessageCenterService } from "./orchestration/message-center-service.ts";
import { createMessageCenterRoutes } from "./api/routes/message-center-routes.ts";
import { createMessageCenterRepository } from "./storage/postgres/message-center-repository.ts";
import { createStoreInboxService } from "./orchestration/store-inbox-service.ts";
import { createStoreInboxRoutes } from "./api/routes/store-inbox-routes.ts";
import { createPostgresStoreInboxRepository } from "./storage/postgres/store-inbox-repository.ts";
import { createAfterSalesRoutes } from "./api/routes/after-sales-routes.ts";
import { createRefundItemAllocationRoutes } from "./api/routes/refund-item-allocation-routes.ts";
import { createRefundItemAllocationService } from "./orchestration/refund-item-allocation-service.ts";
import { createPostgresRefundItemAllocationRepository } from "./storage/postgres/refund-item-allocation-repository.ts";
import { createSettlementRoutes } from "./api/routes/settlement-routes.ts";
import { createPlatformGovernanceRoutes } from "./api/routes/platform-governance-routes.ts";
import { createCategoryGovernanceRoutes } from "./api/routes/category-governance-routes.ts";
import { createCategoryGovernanceService } from "./orchestration/category-governance-service.ts";
import { createPostgresCategoryGovernanceRepository } from "./storage/postgres/category-governance-repository.ts";
import { createObservabilityRoutes } from "./api/routes/observability-routes.ts";
import { createAddressRoutes } from "./api/routes/address-routes.mjs";
import { createCartRoutes } from "./api/routes/cart-routes.mjs";
import { createCatalogRoutes } from "./api/routes/catalog-routes.mjs";
import { createPublicCatalogRoutes } from "./api/routes/public-catalog-routes.ts";
import { createAccountRoutes } from "./api/routes/account-routes.ts";
import { createMerchantCatalogRoutes } from "./api/routes/merchant-catalog-routes.ts";
import { createManagementDashboardRoutes } from "./api/routes/management-dashboard-routes.ts";
import { createPlatformSupervisionRoutes } from "./api/routes/platform-supervision-routes.ts";
import { createExperiencePolicyRoutes } from "./api/routes/ai-experience-policy-routes.ts";
import { createExperiencePolicyService } from "./orchestration/ai-experience-policy-service.ts";
import { createPostgresExperiencePolicyRepository } from "./storage/postgres/ai-experience-policy-repository.ts";
import { createAiOperationsRoutes } from "./api/routes/ai-operations-routes.ts";
import { aiOperationsEnabled } from "./candidates/ai-operations-configuration.ts";
import { createAiOperationsService } from "./orchestration/ai-operations-service.ts";
import { createPostgresAiOperationsRepository } from "./storage/postgres/ai-operations-repository.ts";
import { createPlatformSupervisionService } from "./orchestration/platform-supervision-service.ts";
import { createPostgresPlatformSupervisionRepository } from "./storage/postgres/platform-supervision-repository.ts";
import { createManagementAiAuthorization } from "./api/routes/management-ai-authorization.ts";
import { createPlatformAuthorizer } from "./orchestration/platform-authorizer.ts";
import { createManagementDashboardService } from "./orchestration/management-dashboard-service.ts";
import { createPostgresManagementDashboardRepository } from "./storage/postgres/management-dashboard-repository.ts";
import { createProductGovernanceRoutes } from "./api/routes/product-governance-routes.ts";
import { createCreationRoutes } from "./api/routes/creation-routes.mjs";
import { createFavoriteRoutes } from "./api/routes/favorite-routes.mjs";
import { createOrderRoutes } from "./api/routes/order-routes.mjs";
import { createOrderManagementRoutes } from "./api/routes/order-management-routes.mjs";
import { createNotificationRoutes } from "./api/routes/notification-routes.mjs";
import { createSystemRoutes } from "./api/routes/system-routes.mjs";
import { createStoreRoutes } from "./api/routes/store-routes.mjs";
import { createCreationService } from "./orchestration/creation-service.mjs";
import { createAddressService } from "./orchestration/address-service.mjs";
import { createCartService } from "./orchestration/cart-service.mjs";
import { createFavoriteService } from "./orchestration/favorite-service.mjs";
import { createOrderService } from "./orchestration/order-service.mjs";
import { createNotificationService } from "./orchestration/notification-service.mjs";
import { createStoreService } from "./orchestration/store-service.mjs";
import { createCatalogService } from "./orchestration/catalog-service.mjs";
import { createPublicCatalogService } from "./orchestration/public-catalog-service.ts";
import { createAccountService } from "./orchestration/account-service.ts";
import { createMerchantCatalogService } from "./orchestration/merchant-catalog-service.ts";
import { createProductGovernanceService } from "./orchestration/product-governance-service.ts";
import { createProductAssetService } from "./orchestration/product-asset-service.ts";
import { createAiGenerationService } from "./orchestration/ai-generation-service.ts";
import { createCommerceService } from "./orchestration/commerce-service.ts";
import { createPaymentService } from "./orchestration/payment-service.ts";
import { createPaymentQueryScheduler } from "./orchestration/payment-query-scheduler.ts";
import { createContentRecommendationRepository } from "./storage/postgres/content-recommendation-repository.ts";
import { verifyContentRecommendationSchema } from "./storage/postgres/content-recommendation-schema.ts";
import { verifyViewingHistorySchema } from "./storage/postgres/viewing-history-schema.ts";
import { createPostgresViewingHistoryRepository } from "./storage/postgres/viewing-history-repository.ts";
import { createViewingHistoryService } from "./orchestration/viewing-history-service.ts";
import { createViewingHistoryRoutes } from "./api/routes/viewing-history-routes.ts";
import { createPostgresOrderReviewsRepository } from "./storage/postgres/order-reviews-repository.ts";
import { createOrderReviewsService } from "./orchestration/order-reviews-service.ts";
import { createOrderReviewsRoutes } from "./api/routes/order-reviews-routes.ts";
import { crowdfundingWebWorkerMode, crowdfundingSettlementReadiness } from "./candidates/crowdfunding-settlement.ts";
import { commerceMaintenanceReadiness } from "./candidates/commerce-maintenance.ts";
import { verifyCrowdfundingSchema } from "./storage/postgres/crowdfunding-schema.ts";
import { createPostgresCrowdfundingRepository } from "./storage/postgres/crowdfunding-repository.ts";
import { createCrowdfundingService } from "./orchestration/crowdfunding-service.ts";
import { createCrowdfundingRoutes } from "./api/routes/crowdfunding-routes.ts";
import { createContentCommunityService } from "./orchestration/content-community-service.ts";
import { createAfterSalesService } from "./orchestration/after-sales-service.ts";
import { createRefundCommandScheduler } from "./orchestration/refund-command-scheduler.ts";
import { createSettlementService } from "./orchestration/settlement-service.ts";
import { createPlatformGovernanceService } from "./orchestration/platform-governance-service.ts";
import { createObservabilityService } from "./orchestration/observability-service.ts";
import { createCreationRepository } from "./storage/creation-repository.mjs";
import { createAddressRepository } from "./storage/address-repository.mjs";
import { createCartRepository } from "./storage/cart-repository.mjs";
import { createFavoriteRepository } from "./storage/favorite-repository.mjs";
import { createOrderRepository } from "./storage/order-repository.mjs";
import { createNotificationRepository } from "./storage/notification-repository.mjs";
import { createStoreRepository } from "./storage/store-repository.mjs";
import { createCatalogRepository } from "./storage/catalog-repository.mjs";
import { createPostgresCatalogReadRepository } from "./storage/postgres/catalog-read-repository.ts";
import { createPostgresAccountRepository } from "./storage/postgres/account-repository.ts";
import { createPostgresMerchantCatalogRepository } from "./storage/postgres/merchant-catalog-repository.ts";
import { createPostgresProductGovernanceRepository } from "./storage/postgres/product-governance-repository.ts";
import { createPostgresAiGenerationRepository } from "./storage/postgres/ai-generation-repository.ts";
import { createPostgresCommerceRepository } from "./storage/postgres/commerce-repository.ts";
import { createPostgresPaymentRepository } from "./storage/postgres/payment-repository.ts";
import { createPostgresContentRepository } from "./storage/postgres/content-community-repository.ts";
import { createPostgresAfterSalesRepository } from "./storage/postgres/after-sales-repository.ts";
import { createPostgresSettlementRepository } from "./storage/postgres/settlement-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "./storage/postgres/platform-governance-repository.ts";
import { createPostgresObservabilityRepository } from "./storage/postgres/observability-repository.ts";
import { createMemoryAiGenerationRepository } from "./storage/memory/ai-generation-repository.ts";
import { createObjectStorage } from "./engines/object-storage.mjs";
import { createProviderAiEngine } from "./engines/provider-ai-engine.ts";
import { createUnconfiguredPaymentGateway } from "./engines/payment-gateway.mjs";
import { createStripeRefundGateway } from "./engines/refund-gateway.ts";
import { createAlertDeliveryEngine } from "./engines/alert-delivery-engine.ts";
import { createProductAssetStorage } from "./engines/product-asset-storage.ts";
import { normalizeProductAsset } from "./context/product-assets.ts";
import { AI_GENERATION_RECOVERY_INTERVAL_MS,aiGenerationStaleBefore,aiGuideStaleBefore,deriveAiGenerationLeaseSeconds,requireAiImageProvider,requireAiImageTimeoutMs } from "./context/ai-generation.ts";
import { loadObservabilityWorkerConfiguration,loadRefundInventoryRemediationAlertSchedulerConfiguration } from "./context/observability.ts";
import { createJwtIdentityProvider } from "./engines/identity-provider.ts";
import { createManagementIdentityProvider, managementRequestDomain, authenticateManagementIdentity } from "./engines/management-identity.ts";
import { managementAccountMigration } from "./storage/postgres/management-account-migration.ts";
import { createPostgresManagementAccountRepository } from "./storage/postgres/management-account-repository.ts";
import { createManagementAccountService } from "./orchestration/management-account-service.ts";
import { createManagementAccountRoutes } from "./api/routes/management-account-routes.ts";
import { requirePlatformAdmin as assertPlatformAdmin } from "./context/account.ts";
import { createPostgresRuntime, loadPostgresRuntimeConfiguration } from "./bootstrap.ts";
import { API_CONTRACT_VERSION, apiContracts, assertUniqueApiContracts } from "./api/contracts.ts";
import { createJsonLogger } from "./api/observability.ts";
import { createApiServer, resolveApiListenHost } from "./api/server.ts";
import { platformSupervisionMigration } from "./storage/postgres/platform-supervision-migration.ts";
import { postgresSchemaMigrations } from "./storage/postgres/schema-migrations.ts";
import { createPrivateOperationsRuntime, privateOperationsRuntimeMigrations } from "./candidates/private-operations-runtime.ts";
import { validatePrivateOperationsCandidateEnvironment } from "./candidates/private-operations-configuration.mjs";
import { assertAgentAppApiProfileSupported, validateAgentAppApiEnvironment } from "./candidates/agent-app-api-configuration.mjs";
import { selectDesignerOrderHostProfile } from "./candidates/designer-order-host-profile.ts";
import { designerOrderLedger } from "./candidates/designer-order-ledger.ts";
import { createDesignerOrderRuntimeFromEnvironment } from "./candidates/designer-order-resources.ts";
import { managementAppRuntimeMigrations, agentAppRuntimeMigrations, designerAppRuntimeMigrations, tryOnAppRuntimeMigrations, heldAppRuntimeMigrations, tryOnV2AppRuntimeMigrations } from "./candidates/agent-app-migrations.ts";
import { isManagedAgentPath, isAnonymousDesignerTemplateRead, isAnonymousMaterialRead } from "./api/agent-app-routing.ts";
import { assertManagedPublicAiHost, loadAiServiceAdmission } from "./candidates/ai-service-admission.ts";
import { loadAlipayServerConfiguration } from "./candidates/alipay-server-configuration.ts";
import { createAlipayServerRuntime } from "./candidates/alipay-server-runtime.ts";
import {accountingMode,createExternalAlipayRuntime,verifyExternalPaymentLogin} from "./candidates/alipay-accounting-channel.ts";
import { webDeletionBinding } from "./candidates/account-deletion-process-binding.ts";
import { createExternalMobileAuth } from "./candidates/native-identity-channel.ts";
import { loadMobileNativeAuthConfiguration, createMobileNativeAuthRuntime } from "./candidates/mobile-native-auth-runtime.ts";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(serverDir, "..");

function loadEnvFile() {
  if (process.env.SKIP_LOCAL_ENV_FILE === "true") return;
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

const PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT = Object.freeze({ ...process.env });
assertAgentAppApiProfileSupported(PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT);
loadEnvFile();
assertAgentAppApiProfileSupported(process.env);
if (selectDesignerOrderHostProfile(process.env)) validateAgentAppApiEnvironment(process.env, undefined, PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT);

const AI_SERVICE_ADMISSION = loadAiServiceAdmission(process.env);
const APP_RUNTIME_MODE = resolveServerRuntimeMode(process.env.APP_RUNTIME_MODE, process.env.NODE_ENV);
const AI_REAL_USER_TRAFFIC_ALLOWED = isLocalAdapterAllowed(APP_RUNTIME_MODE)
  || /^(1|true|yes)$/iu.test(String(process.env.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED || "").trim());
const POSTGRES_RUNTIME_CONFIGURATION = String(process.env.DATABASE_URL || "").trim()
  ? loadPostgresRuntimeConfiguration(process.env)
  : null;
const MANAGEMENT_SUPERVISION_ENABLED = process.env.MANAGEMENT_SUPERVISION_ENABLED === "true";
const MANAGEMENT_ACCOUNTS_ENABLED = process.env.MANAGEMENT_ACCOUNTS_ENABLED === "true";
if (MANAGEMENT_ACCOUNTS_ENABLED && !MANAGEMENT_SUPERVISION_ENABLED) throw new Error("独立管理账号要求先启用监管迁移");
const postgresRuntime = POSTGRES_RUNTIME_CONFIGURATION
  ? createPostgresRuntime(POSTGRES_RUNTIME_CONFIGURATION,MANAGEMENT_SUPERVISION_ENABLED ? [...postgresSchemaMigrations,platformSupervisionMigration,...(MANAGEMENT_ACCOUNTS_ENABLED?[managementAccountMigration]:[])] : postgresSchemaMigrations)
  : null;
const PORT = Number(process.env.API_PORT || 8787);
const HOST = resolveApiListenHost(process.env.API_HOST);
const API_RATE_LIMIT_WINDOW_MS = Number(process.env.API_RATE_LIMIT_WINDOW_MS || 60000);
const API_RATE_LIMIT_MAX = Number(process.env.API_RATE_LIMIT_MAX || 180);
const API_WRITE_RATE_LIMIT_MAX = Number(process.env.API_WRITE_RATE_LIMIT_MAX || 60);
const API_ACCOUNT_RATE_LIMIT_MAX = Number(process.env.API_ACCOUNT_RATE_LIMIT_MAX || 300);
const API_ACCOUNT_WRITE_RATE_LIMIT_MAX = Number(process.env.API_ACCOUNT_WRITE_RATE_LIMIT_MAX || 60);
const API_ADDRESS_RATE_LIMIT_CEILING = Number(process.env.API_ADDRESS_RATE_LIMIT_CEILING || 1500);
const API_SHUTDOWN_TIMEOUT_MS = Number(process.env.API_SHUTDOWN_TIMEOUT_MS || 30000);
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS || 0);
const APP_RELEASE_SHA = String(process.env.APP_RELEASE_SHA || "").trim();
const APP_SCHEMA_VERSION = String(process.env.APP_SCHEMA_VERSION || "").trim();
const DEPLOYMENT_SCOPE = String(process.env.DEPLOYMENT_SCOPE || process.env.APP_ENV || APP_RUNTIME_MODE).trim().slice(0,63) || "development";
const REQUIRE_ALERT_DELIVERY = String(process.env.REQUIRE_ALERT_DELIVERY || (APP_RUNTIME_MODE === "production" ? "true" : "false")).toLowerCase() === "true";
const REFUND_INVENTORY_REMEDIATION_ALERTS = loadRefundInventoryRemediationAlertSchedulerConfiguration(process.env);
const OBSERVABILITY_WORKER = loadObservabilityWorkerConfiguration(process.env);
const DOUBAO_API_KEY = String(process.env.DOUBAO_API_KEY || "").trim();
const DOUBAO_RESPONSES_ENDPOINT = process.env.DOUBAO_RESPONSES_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/responses";
const DOUBAO_TEXT_MODEL = process.env.DOUBAO_TEXT_MODEL || "doubao-seed-2-1-pro-260628";
const AI_IMAGE_TIMEOUT_MS = requireAiImageTimeoutMs(process.env.AI_IMAGE_TIMEOUT_MS);
const AI_GENERATION_LEASE_SECONDS = deriveAiGenerationLeaseSeconds(AI_IMAGE_TIMEOUT_MS);
const DOUBAO_IMAGE_ENDPOINT = process.env.DOUBAO_IMAGE_ENDPOINT || "https://ark.cn-beijing.volces.com/api/v3/images/generations";
const DOUBAO_IMAGE_MODEL = process.env.DOUBAO_IMAGE_MODEL || "doubao-seedream-5-0-pro-260628";
const DOUBAO_IMAGE_SIZE = process.env.DOUBAO_IMAGE_SIZE || "2K";
const DOUBAO_IMAGE_WATERMARK = String(process.env.DOUBAO_IMAGE_WATERMARK || "false").toLowerCase() === "true";
const OPENAI_API_KEY = String(process.env.OPENAI_API_KEY || "").trim();
const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
const OPENAI_IMAGE_QUALITY = process.env.OPENAI_IMAGE_QUALITY || "low";
const IMAGE_AI_PROVIDER = requireAiImageProvider(process.env.IMAGE_AI_PROVIDER, DOUBAO_API_KEY ? "doubao" : "openai");
const OIDC_ISSUER_URL = String(process.env.OIDC_ISSUER_URL || "").replace(/\/$/,"");
const OIDC_AUDIENCE = String(process.env.OIDC_AUDIENCE || "ido-web").trim();
const OIDC_JWKS_URL = String(process.env.OIDC_JWKS_URL || "").trim();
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
  postgres: Boolean(postgresRuntime),
  identity: Boolean(OIDC_ISSUER_URL && OIDC_AUDIENCE),
};

assertUniqueApiContracts(apiContracts);
const apiLogger = createJsonLogger("atelier-api");

if (requiresCloudDatabase(APP_RUNTIME_MODE) && !configured.postgres) {
  throw new Error(`${APP_RUNTIME_MODE} 运行模式必须配置 DATABASE_URL；业务数据不允许回退本地 JSON`);
}

const identityProvider = configured.identity
  ? createJwtIdentityProvider({
      issuer:OIDC_ISSUER_URL,
      audience:OIDC_AUDIENCE,
      ...(OIDC_JWKS_URL ? { jwksUrl:OIDC_JWKS_URL } : {}),
    })
  : null;

const storeIdentityProvider = createManagementIdentityProvider(process.env,"store");
const platformIdentityProvider = createManagementIdentityProvider(process.env,"platform");
const selectedImageModel = IMAGE_AI_PROVIDER === "doubao" ? DOUBAO_IMAGE_MODEL : OPENAI_IMAGE_MODEL;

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

function localDemoPrincipal() {
  const accountId=DEMO_USER_ID||"10000000-0000-4000-8000-000000000001";
  return{accountId,subject:accountId,issuer:"local-demo",email:null,displayName:"演示管理员",avatarUrl:null,role:"admin",assuranceLevel:"aal2",authenticationMethods:[{method:"demo",timestamp:0}]};
}

const requestIdentityResolver = createRequestIdentityResolver(loadRequestIdentity);

async function authenticateIdentity(req) {
  return requestIdentityResolver.authenticate(req);
}

function isStoreQualificationFileRequest(req) {
  const pathname = new URL(req.url || "/", "http://localhost").pathname;
  const method = String(req.method || "").toUpperCase();
  return (method === "POST" && pathname === "/api/merchant/qualification-files")
    || (method === "GET" && /^\/api\/merchant\/qualification-files\/[^/]+\/content$/u.test(pathname));
}

async function loadRequestIdentity(req) {
  const authorization=String(req.headers.authorization||"");
  const domain = managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method);
  if (domain) {
    const principal = await authenticateManagementIdentity(domain==="store"?storeIdentityProvider:platformIdentityProvider,authorization);
    const previewItem=domain==="platform" && platformDeliveryItem(req.method,new URL(req.url,"http://localhost").pathname);
    if(storeFiles && previewItem){
      if(principal.accountDomain!=="platform" || principal.role!=="admin" || principal.assuranceLevel!=="aal2")
        throw Object.assign(new Error("需要平台管理员双重验证"),{statusCode:403,code:"AAL2_REQUIRED"});
      // The private book reader verifies the active account and order role in its own transaction.
      await storeFiles.platformDelivery(req,principal.accountId,previewItem);
      return principal;
    }
    if(storeFiles && domain==="store" && storeFileScope(req.method,new URL(req.url,"http://localhost").pathname)){
      await storeFiles.uploadStore(req,principal.accountId);
      return principal;
    }
    if (!managementAccountRepository) throw Object.assign(new Error("独立管理账号目录尚未启用"),{statusCode:503,code:"MANAGEMENT_ACCOUNTS_NOT_CONFIGURED",expose:true});
    if (domain === "store" && (isStoreOnboardingRequest(req) || isStoreQualificationFileRequest(req))) assertStoreApplicant(principal);
    else await managementAccountRepository.assertAccess(principal);
    return principal;
  }
  const explicitDemo=PRESENTATION_DEMO_ENABLED&&req.headers["x-zdy-presentation-demo"]==="1";
  if(!authorization&&(explicitDemo||isLocalAdapterAllowed(APP_RUNTIME_MODE)))return localDemoPrincipal();
  if(!identityProvider)throw Object.assign(new Error("身份服务尚未配置"),{statusCode:503,code:"IDENTITY_PROVIDER_NOT_CONFIGURED",retryable:false,expose:true});
  const principal = await identityProvider.authenticate(authorization);
  if (platformSupervisionRepository) await platformSupervisionRepository.assertAccess(principal.accountId);
  return principal;
}

async function requestUser(req) {
  const principal=await authenticateIdentity(req);
  return{id:principal.accountId,email:principal.email,app_metadata:{role:principal.role},user_metadata:{display_name:principal.displayName,avatar_url:principal.avatarUrl}};
}

async function optionalAuthenticateIdentity(req) {
  if (!req.headers.authorization && req.headers["x-zdy-presentation-demo"] !== "1") return null;
  return authenticateIdentity(req);
}

async function requestUserId(req) {
  return (await requestUser(req)).id;
}

async function requirePlatformAdmin(req) {
  assertPlatformAdmin(await authenticateIdentity(req));
  return requestUser(req);
}

async function findManagedStore(user) {
  return storeService.findManaged(user);
}

async function requireStoreManager(req) {
  const user = await requestUser(req);
  const store = await findManagedStore(user);
  if (!store) {
    throw Object.assign(new Error("请先开通店铺并通过平台审核后再管理商品"), { statusCode: 403 });
  }
  return { user, store };
}

async function persistRecord(_table, localCollection, record) {
  return writeLocalRecord(localCollection, record);
}

async function storeProductImage({ dataBase64, contentType }, storeId) {
  const asset=normalizeProductAsset({dataBase64,contentType});
  const objectPath = `stores/${storeId}/products/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${asset.extension}`;
  if(productAssetStorage.configured)return productAssetStorage.store({key:objectPath,contentType:asset.contentType,bytes:asset.bytes});
  if(!isLocalAdapterAllowed(APP_RUNTIME_MODE))return productAssetStorage.store({key:objectPath,contentType:asset.contentType,bytes:asset.bytes});
  const localName = `product-${crypto.randomUUID()}.${asset.extension}`;
  await mkdir(generatedDir, { recursive:true });
  await writeFile(path.join(generatedDir, localName), asset.bytes);
  return { path:`generated/${localName}`, url:`/generated/${localName}` };
}

const creationRepository = createCreationRepository({
  persistRecord,
  readLocalDb,
});
const favoriteRepository = createFavoriteRepository({
  readLocalDb,
  writeLocalDb,
});
const creationService = createCreationService({
  creationRepository,
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
const favoriteService = createFavoriteService({
  favoriteRepository,
  now: () => new Date().toISOString(),
});
const cartRepository = createCartRepository({
  readLocalDb,
  writeLocalDb,
});
const cartService = createCartService({
  cartRepository,
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
const addressRepository = createAddressRepository({
  readLocalDb,
  writeLocalDb,
});
const addressService = createAddressService({
  addressRepository,
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
});
const orderRepository = createOrderRepository({
  createId: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
  orderNumber: () => `OD${Date.now()}`,
  readLocalDb,
  withLocalOrderLock,
  writeLocalDb,
});
const notificationRepository = createNotificationRepository({
  readLocalDb,
  writeLocalDb,
});
const notificationService = createNotificationService({ notificationRepository });
const storeRepository = createStoreRepository({
  localAdapterAllowed: isLocalAdapterAllowed(APP_RUNTIME_MODE),
  readLocalDb,
  writeLocalDb,
});
const storeService = createStoreService({
  createId: () => crypto.randomUUID(),
  createSlug: () => `store-${crypto.randomBytes(6).toString("hex")}`,
  notificationRepository,
  now: () => new Date().toISOString(),
  storeRepository,
});
const catalogRepository = createCatalogRepository({
  readLocalDb,
  writeLocalDb,
  writeLocalProducts,
});
const objectStorage = createObjectStorage({ storeProductImage });
const providerAiEngine = createProviderAiEngine({
  imageProvider:IMAGE_AI_PROVIDER === "doubao" ? "doubao" : "openai",
  imageModel:selectedImageModel,
  imageEndpoint:DOUBAO_IMAGE_ENDPOINT,
  imageApiKey:IMAGE_AI_PROVIDER === "doubao" ? DOUBAO_API_KEY : OPENAI_API_KEY,
  imageSize:DOUBAO_IMAGE_SIZE,
  imageWatermark:DOUBAO_IMAGE_WATERMARK,
  openAiQuality:OPENAI_IMAGE_QUALITY,
  textEndpoint:DOUBAO_RESPONSES_ENDPOINT,
  textModel:DOUBAO_TEXT_MODEL,
  textApiKey:DOUBAO_API_KEY,
  timeoutMs:AI_IMAGE_TIMEOUT_MS,
  allowDemo:PRESENTATION_DEMO_ENABLED,
});
const paymentGateway = createUnconfiguredPaymentGateway();
const refundGateway = createStripeRefundGateway(process.env);
const alertDeliveryEngine = createAlertDeliveryEngine(process.env);
const productAssetStorage = createProductAssetStorage(process.env);
const storeFiles=process.env.MANAGEMENT_READ_SOCKET||process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"
  ? createStoreFileAuthority(process.env.MANAGEMENT_READ_SOCKET) : null;
const catalogService = createCatalogService({
  catalogRepository,
  createId: () => crypto.randomUUID(),
  createSku: () => `SKU-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
  notificationRepository,
  now: () => new Date().toISOString(),
  objectStorage,
});
const publicCatalogService = postgresRuntime
  ? createPublicCatalogService(createPostgresCatalogReadRepository(postgresRuntime.database))
  : null;
const accountService = postgresRuntime
  ? createAccountService(createPostgresAccountRepository(postgresRuntime.database),{ deletionAvailable: () => mobileNativeAuth?.deletionAvailable() ?? false })
  : null;
const platformGovernanceRepository = postgresRuntime
  ? createPostgresPlatformGovernanceRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED)
  : null;
const platformSupervisionRepository = postgresRuntime ? createPostgresPlatformSupervisionRepository(postgresRuntime.database) : null;
const managementAccountRepository = MANAGEMENT_ACCOUNTS_ENABLED && postgresRuntime ? createPostgresManagementAccountRepository(postgresRuntime.database) : null;
const merchantCatalogService = postgresRuntime && platformGovernanceRepository
  ? createMerchantCatalogService(createPostgresMerchantCatalogRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED),platformGovernanceRepository)
  : null;
const productGovernanceRepository = postgresRuntime
  ? createPostgresProductGovernanceRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED)
  : null;
const productGovernanceService = productGovernanceRepository && platformGovernanceRepository
  ? createProductGovernanceService(productGovernanceRepository,platformGovernanceRepository)
  : null;
// Set once crowdfunding is enabled below: campaign covers keep their store photos public.
let crowdfundingPhotoInUse = null;
const productAssetService = productGovernanceRepository
  ? createProductAssetService(productGovernanceRepository,productAssetStorage,{uploadStore:storeFiles?.uploadStore,photoInUse:(storeId,path)=>crowdfundingPhotoInUse?crowdfundingPhotoInUse(storeId,path):Promise.resolve(false)})
  : null;
const aiGenerationService = createAiGenerationService(
  postgresRuntime
    ? createPostgresAiGenerationRepository(postgresRuntime.database)
    : createMemoryAiGenerationRepository(),
  providerAiEngine,
);
const commerceRepository = postgresRuntime
  ? createPostgresCommerceRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED)
  : null;
const commerceService = commerceRepository ? createCommerceService(commerceRepository) : null;
const accountingBinding = accountingMode(process.env,"external");
const remoteAlipay = accountingBinding ? createExternalAlipayRuntime(accountingBinding) : null;
const alipayConfiguration = loadAlipayServerConfiguration(process.env);
if ((remoteAlipay || alipayConfiguration) && (!postgresRuntime || !configured.identity || PRESENTATION_DEMO_ENABLED)) {
  throw Object.assign(new Error("支付宝服务端需要真实数据库和认证环境"), { code: "ALIPAY_SERVER_DATABASE_REQUIRED" });
}
const alipayRuntime = remoteAlipay ?? (alipayConfiguration ? createAlipayServerRuntime({
  database: postgresRuntime.database, merchant: { ...alipayConfiguration.options(), fetcher: globalThis.fetch, timeoutMs: 5000 }, workerId: `alipay-${process.pid}`,
  alerts: { deploymentScope: DEPLOYMENT_SCOPE, providerCode: alertDeliveryEngine.state.providerCode || "unconfigured" },
  maintenance: commerceRepository, authenticate: authenticateIdentity, readJsonBody, send,
}) : null);
// In-app sign-in (password, SMS, first-sign-in registration, SMS password reset): off unless its server-only
// configuration file is named. Its tables are checked before the server listens (startServer).
const externalDeletion = webDeletionBinding(process.env);
const mobileNativeAuthConfiguration = loadMobileNativeAuthConfiguration(process.env);
if ((externalDeletion || mobileNativeAuthConfiguration) && (!postgresRuntime || !configured.identity || PRESENTATION_DEMO_ENABLED)) {
  throw Object.assign(new Error("应用内登录需要真实数据库和认证环境"), { code: "MOBILE_NATIVE_AUTH_DATABASE_REQUIRED" });
}
const mobileNativeAuthReady = externalDeletion
  ? createExternalMobileAuth(process.env,postgresRuntime.database,externalDeletion,TRUST_PROXY_HOPS)
  : mobileNativeAuthConfiguration ? createMobileNativeAuthRuntime({
  configuration: mobileNativeAuthConfiguration, database: postgresRuntime.database, issuer: OIDC_ISSUER_URL, trustedProxyHops: TRUST_PROXY_HOPS, send,
  // The public edge does not route the identity admin API; the runtime sets the internal identity service here.
  ...(process.env.MOBILE_NATIVE_ACCOUNTS_URL ? { accountsBaseUrl: process.env.MOBILE_NATIVE_ACCOUNTS_URL } : {}),
  reportRetention: event => {
    if (event.code === "MOBILE_AUTH_RETENTION_FAILED") apiLogger.warn("mobile_auth_retention_failed", { code: event.code });
    else if (event.counts.batchLimitReached) apiLogger.warn("mobile_auth_retention_backlog", event.counts);
    else apiLogger.info("mobile_auth_retention_completed", event.counts);
  },
  reportDeletion: event => {
    if (event.code === "ACCOUNT_DELETION_FAILED") apiLogger.warn("account_deletion_failed", { requestId: event.requestId, reason: event.reason });
    else if (event.code === "ACCOUNT_DELETION_BLOCKED") apiLogger.info("account_deletion_blocked", { requestId: event.requestId, blockers: event.blockers });
    else if (event.code === "ACCOUNT_DELETION_DEFERRED") apiLogger.info("account_deletion_deferred", { requestId: event.requestId, reason: event.reason });
    else apiLogger.info("account_deletion_completed", { requestId: event.requestId, identity: event.identity, counts: event.counts });
  },
}) : null;
mobileNativeAuthReady?.catch(() => {});  // Awaited (and so reported) by startServer, which then refuses to start.
let mobileNativeAuth = null;
const paymentRepository = postgresRuntime
  ? createPostgresPaymentRepository(postgresRuntime.database,{deploymentScope:DEPLOYMENT_SCOPE,providerCode:alertDeliveryEngine.state.providerCode||"unconfigured"})
  : null;
const paymentService = paymentRepository
  ? createPaymentService(paymentRepository,paymentGateway,commerceRepository ?? undefined)
  : null;
const paymentQueryScheduler = paymentRepository
  ? createPaymentQueryScheduler(paymentRepository,paymentGateway)
  : null;
const recommendationsEnabled = process.env.CONTENT_RECOMMENDATIONS_ENABLED === "true";
if (recommendationsEnabled && !postgresRuntime) throw new Error("CONTENT_RECOMMENDATIONS_DATABASE_REQUIRED");
if (recommendationsEnabled) await verifyContentRecommendationSchema(postgresRuntime.database);
// Approved UI item C: a side table installed by scripts/viewing-history-schema.mjs, off unless enabled.
const viewingHistoryEnabled = process.env.VIEWING_HISTORY_ENABLED === "true";
if (viewingHistoryEnabled && !postgresRuntime) throw new Error("VIEWING_HISTORY_DATABASE_REQUIRED");
if (viewingHistoryEnabled) await verifyViewingHistorySchema(postgresRuntime.database);
const viewingHistoryService = viewingHistoryEnabled ? createViewingHistoryService(createPostgresViewingHistoryRepository(postgresRuntime.database)) : null;
const contentRecommendations = recommendationsEnabled ? createContentRecommendationRepository(postgresRuntime.database) : undefined;
const contentRepository = postgresRuntime && platformGovernanceRepository
  ? createPostgresContentRepository(postgresRuntime.database,{publicationGovernanceEnabled:MANAGEMENT_SUPERVISION_ENABLED})
  : null;
// Crowdfunding phase 1 and community settings (user-approved 2026-11-04): side tables installed by
// scripts/crowdfunding-schema.mjs, off unless enabled; the creator level then follows the platform's thresholds.
const crowdfundingEnabled = process.env.CROWDFUNDING_ENABLED === "true";
const crowdfundingWorkerMode = crowdfundingWebWorkerMode(process.env);
if (crowdfundingEnabled && !contentRepository) throw new Error("CROWDFUNDING_DATABASE_REQUIRED");
if (crowdfundingEnabled) await verifyCrowdfundingSchema(postgresRuntime.database);
const crowdfundingRepository = crowdfundingEnabled ? createPostgresCrowdfundingRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED) : null;
if (crowdfundingRepository) crowdfundingPhotoInUse = (storeId,path) => crowdfundingRepository.campaignPhotoInUse(storeId,path);
const crowdfundingService = crowdfundingRepository
  ? createCrowdfundingService(crowdfundingRepository,principal=>contentRepository.ensurePrincipal(principal),createPlatformAuthorizer(platformGovernanceRepository),{publicPhotoBaseUrl:productAssetStorage.publicPhotoBaseUrl})
  : null;
const contentCommunityService = contentRepository
  ? createContentCommunityService(contentRepository,platformGovernanceRepository,contentRecommendations,crowdfundingService ? { creatorQualified:id=>crowdfundingService.creatorQualified(id) } : undefined)
  : null;
const afterSalesRepository = postgresRuntime
  ? createPostgresAfterSalesRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED)
  : null;
const afterSalesService = afterSalesRepository
  ? createAfterSalesService(afterSalesRepository,refundGateway,platformGovernanceRepository || undefined,alipayRuntime?.refundActions)
  : null;
const afterSalesRoutes = afterSalesService ? createAfterSalesRoutes({service:afterSalesService,authenticate:authenticateIdentity,readJsonBody,send}) : null;
const refundItemAllocationService = postgresRuntime
  ? createRefundItemAllocationService(createPostgresRefundItemAllocationRepository(postgresRuntime.database),platformGovernanceRepository || undefined)
  : null;
const refundCommandScheduler = afterSalesRepository
  ? createRefundCommandScheduler(afterSalesRepository,refundGateway)
  : null;
const settlementService = postgresRuntime
  ? createSettlementService(createPostgresSettlementRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED),platformGovernanceRepository || undefined)
  : null;
const categoryGovernanceService = postgresRuntime && platformGovernanceRepository
  ? createCategoryGovernanceService(createPostgresCategoryGovernanceRepository(postgresRuntime.database),platformGovernanceRepository)
  : null;
const platformGovernanceService = platformGovernanceRepository
  ? createPlatformGovernanceService(platformGovernanceRepository)
  : null;
const observabilityService = postgresRuntime && platformGovernanceRepository
  ? createObservabilityService(createPostgresObservabilityRepository(postgresRuntime.database),platformGovernanceRepository,alertDeliveryEngine,{deploymentScope:DEPLOYMENT_SCOPE,releaseSha:APP_RELEASE_SHA||null,refundInventoryRemediationAlerts:REFUND_INVENTORY_REMEDIATION_ALERTS,worker:OBSERVABILITY_WORKER})
  : null;
const orderService = createOrderService({
  createId: () => crypto.randomUUID(),
  notificationRepository,
  now: () => new Date().toISOString(),
  orderRepository,
});
const isolatedIngress = createIsolatedServiceIngress({
  environment:process.env, payment:remoteAlipay,
  ordinaryRateIdentity:requestIdentityResolver.resolveRateLimitIdentity,
  async verifyToken(req,domain) {
    if(domain)return authenticateManagementIdentity(domain==="store"?storeIdentityProvider:platformIdentityProvider,req.headers.authorization);
    if(!identityProvider)throw Object.assign(new Error("身份服务尚未配置"),{statusCode:503,code:"IDENTITY_PROVIDER_NOT_CONFIGURED"});
    return identityProvider.authenticate(req.headers.authorization);
  },
});
const dispatchApiRoute = createRouter([
  // Development/preparation only until SMS, legal policy, realms and schema are accepted.
  createPhoneRegistrationRoutes({ service: null, send }),
  ...(managementAccountRepository && postgresRuntime ? [createStoreOnboardingRoutes({
    ...createStoreOnboardingService(createPostgresStoreOnboardingRepository(postgresRuntime.database)),
    authenticate: authenticateIdentity, readJsonBody, send,
  })] : []),
  ...(managementAccountRepository && platformGovernanceRepository ? [createManagementAccountRoutes({service:createManagementAccountService(managementAccountRepository,platformGovernanceRepository,{store:String(process.env.STORE_OIDC_ISSUER_URL||"").replace(/\/+$/u,""),platform:String(process.env.PLATFORM_OIDC_ISSUER_URL||"").replace(/\/+$/u,"")}),authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(platformGovernanceRepository ? [createManagementOperationsAuthorization({authenticate:authenticateIdentity,authorize:createPlatformAuthorizer(platformGovernanceRepository).authorize})] : []),
  ...(MANAGEMENT_SUPERVISION_ENABLED && platformSupervisionRepository && platformGovernanceRepository ? [createPlatformSupervisionRoutes({service:createPlatformSupervisionService(platformSupervisionRepository,platformGovernanceRepository),authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(MANAGEMENT_SUPERVISION_ENABLED && postgresRuntime && platformGovernanceRepository ? [createExperiencePolicyRoutes({service:createExperiencePolicyService(createPostgresExperiencePolicyRepository(postgresRuntime.database),platformGovernanceRepository),authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(MANAGEMENT_SUPERVISION_ENABLED && postgresRuntime && platformGovernanceRepository ? [createAiOperationsRoutes({service:createAiOperationsService(createPostgresAiOperationsRepository(postgresRuntime.database),platformGovernanceRepository,aiOperationsEnabled(process.env)),authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(platformGovernanceRepository ? [createManagementAiAuthorization({authenticate:authenticateIdentity,authorize:createPlatformAuthorizer(platformGovernanceRepository).authorize})] : []),
  createSystemRoutes(async () => ({
    ok: true,
    runtimeMode: APP_RUNTIME_MODE,
    configured,
    aiRealUserTrafficAllowed: AI_REAL_USER_TRAFFIC_ALLOWED,
    languageProvider: "doubao",
    languageModel: DOUBAO_TEXT_MODEL,
    imageProvider: IMAGE_AI_PROVIDER,
    imageModel: selectedImageModel,
    paymentConfigured: Boolean(alipayRuntime) || paymentGateway.configured,
    refundConfigured: Boolean(alipayRuntime) || refundGateway.configured,
    alipay: alipayRuntime?.snapshot() ?? { configured: false },
    alertDelivery: alertDeliveryEngine.state,
    objectStorage: { configured:productAssetStorage.configured,provider:productAssetStorage.provider },
    apiContractVersion: API_CONTRACT_VERSION,
    apiContractCount: apiContracts.length,
    checkout: commerceService ? COMMERCE_CHECKOUT_CAPABILITIES : null,
    releaseSha: APP_RELEASE_SHA || null,
    expectedSchemaVersion: APP_SCHEMA_VERSION || null,
    postgres: postgresRuntime
      ? await postgresRuntime.health()
      : { configured:false,reachable:false,database:null,latencyMs:null },
  })),
  ...(accountService ? [createAccountRoutes({
    service:accountService,
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  ...(postgresRuntime ? [createManagementDashboardRoutes({service:createManagementDashboardService(createPostgresManagementDashboardRepository(postgresRuntime.database,MANAGEMENT_ACCOUNTS_ENABLED)),authenticate:authenticateIdentity,send})] : []),
  ...(merchantCatalogService ? [createMerchantCatalogRoutes({
    service:merchantCatalogService,
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  ...(productGovernanceService ? [createProductGovernanceRoutes({
    service:productGovernanceService,
    assetService:productAssetService,
    authenticate:authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  async context => mobileNativeAuth ? mobileNativeAuth.dispatch(context) : false,
  createAiGenerationRoutes({ service:aiGenerationService,realUserTrafficAllowed:AI_REAL_USER_TRAFFIC_ALLOWED,authenticate:authenticateIdentity,readJsonBody,send }),
  ...(alipayRuntime ? (remoteAlipay ? [] : [alipayRuntime.dispatch]) : paymentService ? [createPaymentRoutes({ service:paymentService,authenticate:authenticateIdentity,readJsonBody,send })] : []),
  ...(postgresRuntime ? [createTrustGovernanceRoutes({
    service: createTrustGovernanceService(createPostgresTrustGovernanceRepository(postgresRuntime.database, false, MANAGEMENT_ACCOUNTS_ENABLED), platformGovernanceRepository || undefined),
    authenticate: authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  ...(postgresRuntime ? [createProductLinkGovernanceRoutes({
    service: createProductLinkGovernanceService(createPostgresProductLinkGovernanceRepository(postgresRuntime.database, false, MANAGEMENT_ACCOUNTS_ENABLED)),
    authenticate: authenticateIdentity,
    readJsonBody,
    send,
  })] : []),
  ...(postgresRuntime ? [createMessageCenterRoutes({ service: createMessageCenterService(createMessageCenterRepository(postgresRuntime.database)), authenticate: authenticateIdentity, readJsonBody, send })] : []),
  ...(postgresRuntime ? [createStoreInboxRoutes({ service: createStoreInboxService(createPostgresStoreInboxRepository(postgresRuntime.database)), authenticate: authenticateIdentity, readJsonBody, send })] : []),
  ...(postgresRuntime ? [createOrderReviewsRoutes({ service: createOrderReviewsService(createPostgresOrderReviewsRepository(postgresRuntime.database), platformGovernanceRepository || undefined), authenticate: authenticateIdentity, readJsonBody, send })] : []),
  ...(commerceService ? [createCommerceRoutes({ service:commerceService,authenticate:authenticateIdentity,readJsonBody,send })] : []),
  ...(contentCommunityService ? [createContentCommunityRoutes({ service:contentCommunityService,authenticate:authenticateIdentity,optionalAuthenticate:optionalAuthenticateIdentity,readJsonBody,send })] : []),
  ...(viewingHistoryService ? [createViewingHistoryRoutes({ service:viewingHistoryService,authenticate:authenticateIdentity,send })] : []),
  ...(crowdfundingService ? [createCrowdfundingRoutes({ service:crowdfundingService,authenticate:authenticateIdentity,optionalAuthenticate:optionalAuthenticateIdentity,readJsonBody,send })] : []),
  ...(afterSalesRoutes ? [remoteAlipay ? context => remoteAlipay.withAfterSaleRequest(context.req,()=>afterSalesRoutes(context)) : afterSalesRoutes] : []),
  ...(refundItemAllocationService ? [createRefundItemAllocationRoutes({service:refundItemAllocationService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(settlementService ? [createSettlementRoutes({service:settlementService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(categoryGovernanceService ? [createCategoryGovernanceRoutes({service:categoryGovernanceService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(platformGovernanceService ? [createPlatformGovernanceRoutes({service:platformGovernanceService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(observabilityService ? [createObservabilityRoutes({service:observabilityService,authenticate:authenticateIdentity,readJsonBody,send})] : []),
  ...(publicCatalogService ? [createPublicCatalogRoutes(publicCatalogService,send)] : []),
  ...(PRESENTATION_DEMO_ENABLED ? [
    createCreationRoutes({ creationService, requestUserId }),
    createFavoriteRoutes({ favoriteService, requestUserId }),
    createCartRoutes({ cartService, requestUserId }),
    createAddressRoutes({ addressService, requestUserId }),
    createOrderRoutes({ orderService, requestUserId }),
    createOrderManagementRoutes({ orderService, requirePlatformAdmin, requireStoreManager }),
    createNotificationRoutes({ notificationService, requestUserId }),
    createStoreRoutes({ requirePlatformAdmin, requestUserId, storeService }),
    createCatalogRoutes({ catalogService, requestUser, requirePlatformAdmin, requireStoreManager, storeService }),
  ] : []),
]);

async function handle(req, res) {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method)) await authenticateIdentity(req);
  if (await dispatchApiRoute({ req, res, url })) return;
  return send(res, 404, { message: "接口不存在" });
}

let aiWorkerTimer = null;
let observabilityTimer = null;
let paymentQueryTimer = null;
let refundCommandTimer = null;
let crowdfundingTimer = null;
let crowdfundingBusy = false;
let commerceMaintenanceTimer = null;
let commerceMaintenanceBusy = false;
let aiWorkerBusy = false;
let observabilityBusy = false;
let paymentQueryBusy = false;
let refundCommandBusy = false;
let aiWorkerLastHeartbeat = 0;
let aiWorkerLastRecovery = 0;
function startInlineAiWorker() {
  if (!AI_REAL_USER_TRAFFIC_ALLOWED) return;
  if (String(process.env.AI_INLINE_WORKER || "true").toLowerCase() === "false") return;
  const pollMs = Math.max(250, Number(process.env.AI_WORKER_POLL_MS || 1000));
  const workerId = String(process.env.AI_WORKER_ID || `api-${process.pid}`);
  const tick = async () => {
    if (aiWorkerBusy) return;
    aiWorkerBusy = true;
    try {
      if (Date.now() - aiWorkerLastHeartbeat >= 15_000) {
        await aiGenerationService.heartbeat(workerId);
        aiWorkerLastHeartbeat = Date.now();
      }
      if (Date.now() - aiWorkerLastRecovery >= AI_GENERATION_RECOVERY_INTERVAL_MS) {
        aiWorkerLastRecovery = Date.now();
        try { await aiGenerationService.recoverStale(aiGenerationStaleBefore()); }
        catch (error) { apiLogger.warn("ai_generation_recovery_failed", { workerId,error }); }
        try { const guides=await aiGenerationService.recoverStaleGuides(aiGuideStaleBefore()); if(guides.scanned>0)apiLogger.warn("ai_guide_recovery_completed",{workerId,...guides}); }
        catch (error) { apiLogger.warn("ai_guide_recovery_failed", { workerId,error }); }
      }
      await aiGenerationService.processNext(workerId, AI_GENERATION_LEASE_SECONDS);
    }
    catch (error) { apiLogger.warn("ai_generation_worker_job_failed", { workerId,error }); }
    finally { aiWorkerBusy = false; }
  };
  aiWorkerTimer = setInterval(() => void tick(), pollMs);
  aiWorkerTimer.unref();
  void tick();
}

function startObservabilityWorker(){if(!observabilityService||String(process.env.OBSERVABILITY_INLINE_WORKER||"true").toLowerCase()==="false")return;const workerId=`observability-${process.pid}`,tick=async()=>{if(observabilityBusy)return;observabilityBusy=true;try{await observabilityService.evaluateAndDeliver(workerId);}catch(error){apiLogger.warn("observability_worker_failed",{workerId,error});}finally{observabilityBusy=false;}};void tick();observabilityTimer=setInterval(()=>void tick(),OBSERVABILITY_WORKER.intervalMs);observabilityTimer.unref();}

function startPaymentQueryWorker(){if(!paymentQueryScheduler||!paymentGateway.configured||!paymentGateway.state.configured||String(process.env.PAYMENT_QUERY_INLINE_WORKER||"true").toLowerCase()==="false")return;const interval=Math.max(1_000,Number(process.env.PAYMENT_QUERY_POLL_MS||5_000)),workerId=`payment-query-${process.pid}`,tick=async()=>{if(paymentQueryBusy)return;paymentQueryBusy=true;try{await paymentQueryScheduler.processNext(workerId,60);}catch(error){apiLogger.warn("payment_query_worker_failed",{workerId,error});}finally{paymentQueryBusy=false;}};void tick();paymentQueryTimer=setInterval(()=>void tick(),interval);paymentQueryTimer.unref();}

/** Ends crowdfunding campaigns at their deadline (and unpriced ones after the pricing window); reads never settle. */
function startCrowdfundingWorker(){if(!crowdfundingService||crowdfundingWorkerMode!=="inline")return;const interval=Math.max(10_000,Number(process.env.CROWDFUNDING_SETTLE_POLL_MS||60_000)),tick=async()=>{if(crowdfundingBusy)return;crowdfundingBusy=true;try{const result=await crowdfundingService.settle();if(result.succeeded||result.failed)apiLogger.info("crowdfunding_settled",result);}catch(error){apiLogger.warn("crowdfunding_settle_failed",{error});}finally{crowdfundingBusy=false;}};void tick();crowdfundingTimer=setInterval(()=>void tick(),interval);crowdfundingTimer.unref();}

/** Notification delivery, pending-order expiry, receipt reminders and automatic receipt confirmation.
 * They ran only in server/worker.ts, which the live single-process deployment does not start, so order and after-sale
 * notices were never delivered and shipped orders never completed (review F-006, 2026-11-13). Every batch claims its
 * rows with leases or SKIP LOCKED, so the standalone worker or a second process may run the same work safely.
 * Unlike the workers above this one also starts under a candidate configuration.
 * COMMERCE_MAINTENANCE_INLINE_WORKER=false disables it. */
function startCommerceMaintenanceWorker(){
  if(process.env.COMMERCE_MAINTENANCE_WORKER_MODE==="isolated-v1"){
    if(process.env.COMMERCE_MAINTENANCE_INLINE_WORKER!=="false")throw Error("COMMERCE_MAINTENANCE_OWNER_CONFLICT");
    return;
  }
  if(!commerceRepository||String(process.env.COMMERCE_MAINTENANCE_INLINE_WORKER||"true").toLowerCase()==="false")return;
  const workerId=`commerce-maintenance-${process.pid}`,pollMs=Math.max(1_000,Number(process.env.NOTIFICATION_OUTBOX_POLL_MS||2_000)),receiptDays=resolveOrderAutoReceiptDays(process.env.ORDER_AUTO_RECEIPT_DAYS);
  // 0 disables the stale rule. 72 h: a notice that could not be delivered for three days is no longer news.
  const staleHours=Math.max(0,Math.trunc(Number(process.env.NOTIFICATION_OUTBOX_MAX_AGE_HOURS??72))||0);
  let lastExpiry=0,lastReceipts=0,lastStale=null;
  const guarded=async(event,work)=>{try{return await work();}catch(error){apiLogger.warn(event,{workerId,error});return null;}};
  const tick=async()=>{
    if(commerceMaintenanceBusy)return;commerceMaintenanceBusy=true;
    try{
      // Only a successful retirement opens transactional delivery. Failure must be retried next tick;
      // it must not send the backlog, or stop unrelated content delivery and order maintenance.
      let transactionalDispatchReady=true;
      if(staleHours>0&&(lastStale===null||Date.now()-lastStale>=300_000)){
        const retired=await guarded("notification_outbox_stale_retirement_failed",()=>commerceRepository.retireStaleNotifications(staleHours,workerId));
        transactionalDispatchReady=retired!==null;
        if(retired!==null){
          lastStale=Date.now();
          if(retired>0)apiLogger.warn("notification_outbox_stale_retired",{workerId,count:retired,staleHours});
        }
      }
      for(const [channel,repository] of [["transactional",commerceRepository],["content",contentRepository]]){
        if(!repository||(channel==="transactional"&&!transactionalDispatchReady))continue;
        const result=await guarded("notification_outbox_dispatch_failed",()=>repository.dispatchOutbox(100,workerId));
        if(result?.deadLettered>0)apiLogger.error("notification_outbox_dead_lettered",{workerId,channel,count:result.deadLettered});
      }
      if(!remoteAlipay && Date.now()-lastExpiry>=15_000){lastExpiry=Date.now();await guarded("commerce_pending_order_expiry_failed",()=>commerceRepository.expirePendingOrders(100));}
      if(Date.now()-lastReceipts>=300_000){
        lastReceipts=Date.now();
        const reminded=await guarded("commerce_receipt_reminder_failed",()=>commerceRepository.remindUpcomingReceipts(100,receiptDays,ORDER_AUTO_RECEIPT_REMINDER_LEAD_DAYS));
        const confirmed=await guarded("commerce_receipt_auto_confirmation_failed",()=>commerceRepository.autoConfirmReceipts(100,receiptDays));
        if(reminded||confirmed)apiLogger.info("commerce_receipts_processed",{workerId,reminded,confirmed,receiptDays});
      }
    }finally{commerceMaintenanceBusy=false;}
  };
  void tick();commerceMaintenanceTimer=setInterval(()=>void tick(),pollMs);commerceMaintenanceTimer.unref();
}

function startRefundCommandWorker(){if(!refundCommandScheduler||!refundGateway.configured||String(process.env.REFUND_COMMAND_INLINE_WORKER||"true").toLowerCase()==="false")return;const interval=Math.max(1_000,Number(process.env.REFUND_COMMAND_POLL_MS||5_000)),workerId=`refund-command-${process.pid}`,tick=async()=>{if(refundCommandBusy)return;refundCommandBusy=true;try{await refundCommandScheduler.processNext(workerId,60);}catch(error){apiLogger.warn("refund_command_worker_failed",{workerId,error});}finally{refundCommandBusy=false;}};void tick();refundCommandTimer=setInterval(()=>void tick(),interval);refundCommandTimer.unref();}

export async function startServer(options = {}) {
  let runtime = null;
  let agentApp = null;
  let designerOrders = null;
  if (accountingBinding) await verifyExternalPaymentLogin(postgresRuntime.database,accountingBinding);
  if (mobileNativeAuthReady) mobileNativeAuth = await mobileNativeAuthReady;
  async function stopManagedWorkers(reason) {
    const results = await Promise.allSettled([
      Promise.resolve().then(() => mobileNativeAuth?.stop()),
      Promise.resolve().then(() => alipayRuntime?.stop()),
      Promise.resolve().then(() => agentApp?.shutdown(reason)),
      Promise.resolve().then(() => designerOrders?.close()),
    ]);
    const errors = results.filter(result => result.status === "rejected").map(result => result.reason);
    if (errors.length) throw new AggregateError(errors, "Managed API workers failed to stop");
  }
  try {
    assertAgentAppApiProfileSupported(process.env);
    if (options.privateOperationsCandidate !== undefined && options.agentAppCompanion !== undefined) throw Error("CANDIDATE_API_MODE_CONFLICT");
    const companionConfiguration = options.agentAppCompanion === undefined ? null
      : validateAgentAppApiEnvironment(process.env, options.agentAppCompanion, PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT);
    const orderProfile = selectDesignerOrderHostProfile(PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT);
    if ((orderProfile || selectDesignerOrderHostProfile(process.env)) && !companionConfiguration) throw Error("DESIGNER_ORDER_API_COMPANION_REQUIRED");
    if (options.agentApp !== undefined) {
      if (!companionConfiguration || !options.agentApp || ["handleRequest", "snapshot", "shutdown"].some(key => typeof options.agentApp[key] !== "function")) throw Error("AGENT_APP_API_HOST_INVALID");
      agentApp = options.agentApp;
      if (orderProfile) {
        if (["readiness", "assertCompanionEnvironment"].some(key => typeof agentApp[key] !== "function")) throw Error("AGENT_APP_API_HOST_INVALID");
        await agentApp.assertCompanionEnvironment(PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT);
      }
    }
    assertManagedPublicAiHost(AI_SERVICE_ADMISSION, agentApp, companionConfiguration);
    const candidateConfiguration = companionConfiguration ?? (options.privateOperationsCandidate === undefined ? null
      : validatePrivateOperationsCandidateEnvironment(process.env, options.privateOperationsCandidate, PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT));
    if (candidateConfiguration && (!postgresRuntime || !identityProvider)) {
      throw Object.assign(new Error("Private operations candidate requires PostgreSQL and verified OIDC."), { code: "PRIVATE_OPERATIONS_CANDIDATE_CONFIGURATION_INVALID" });
    }
    const baseMigrations = companionConfiguration ? (PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT.AGENT_APP_TRY_ON_V2_ENABLED==="true" ? tryOnV2AppRuntimeMigrations : PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT.AGENT_APP_HELD_ADJUDICATION_ENABLED==="true" ? heldAppRuntimeMigrations : PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT.AGENT_APP_TRY_ON_ENABLED==="true" ? tryOnAppRuntimeMigrations : PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT.AGENT_APP_DESIGNER_ENABLED==="true" ? designerAppRuntimeMigrations : agentAppRuntimeMigrations)
      : candidateConfiguration ? privateOperationsRuntimeMigrations : postgresSchemaMigrations;
    // The order profile names its exact ledger: 0138 for designer-orders-0138, 0148 for display-products-0148.
    // Hard-coding the 0138 ledger here made every 0148 start refuse (AGENT_APP_API_MIGRATION_REQUIRED, exit 64; 2026-11-07).
    const selectedMigrations = orderProfile ? designerOrderLedger(orderProfile.schema) : companionConfiguration && MANAGEMENT_ACCOUNTS_ENABLED ? managementAppRuntimeMigrations
      : MANAGEMENT_SUPERVISION_ENABLED ? [...baseMigrations, platformSupervisionMigration, ...(MANAGEMENT_ACCOUNTS_ENABLED ? [managementAccountMigration] : [])] : baseMigrations;
    if (companionConfiguration && !(await readPostgresSchemaGate(postgresRuntime.database, selectedMigrations, APP_SCHEMA_VERSION)).compatible) {
      throw Error("AGENT_APP_API_MIGRATION_REQUIRED");
    }
    const migrationResult = postgresRuntime
      ? companionConfiguration ? { applied: [], current: selectedMigrations.map(item => item.id) }
        : await initializePostgresSchemaGate(postgresRuntime.database, selectedMigrations, APP_SCHEMA_VERSION)
      : { applied:[],current:[] };
    if (postgresRuntime && !companionConfiguration && process.env.WEB_CONSUMER_IDENTITY_SYNC !== "restricted-v1") {
      await installAfterSaleStagedEvidenceSchema(postgresRuntime.database);
      await installOrderCancelLifecycleOverlay(postgresRuntime.database);
      await installTrustGovernanceOverlay(postgresRuntime.database);
      await installProductLinkGovernanceOverlay(postgresRuntime.database);
    }
    const databaseSchemaVersion = migrationResult.current.at(-1) || null;
    if (orderProfile) {
      designerOrders = await createDesignerOrderRuntimeFromEnvironment({ environment: PRIVATE_OPERATIONS_BOOTSTRAP_ENVIRONMENT, transports: options.designerOrderTransports });
      if (!designerOrders) throw Error("DESIGNER_ORDER_API_COMPANION_REQUIRED");
    }
    const designerMerchantRoute = designerOrders && MANAGEMENT_ACCOUNTS_ENABLED
      ? designerOrders.createMerchantDeliveryRoute(authenticateIdentity,storeFiles?.delivery,storeFiles?.platformDelivery) : null;
    const privateOperationsRuntime = candidateConfiguration ? await createPrivateOperationsRuntime({
      database: postgresRuntime.database, submissionScope: candidateConfiguration.submissionScope,
      authenticate: async req => {
        const principal = await authenticateIdentity(req);
        await createPlatformAuthorizer(platformGovernanceRepository).authorize(principal,
          req.method === "GET" || req.method === "HEAD" ? "platform.ai.read" : "platform.ai.manage");
        return principal;
      }, readJsonBody, send,
    }) : null;
    runtime = createApiServer({
      port: PORT,
      host: HOST,
      appOrigin: process.env.APP_ORIGIN,
      appEnv: process.env.APP_ENV,
      nodeEnv: process.env.NODE_ENV,
      trustedProxyHops: TRUST_PROXY_HOPS,
      rateLimitWindowMs: API_RATE_LIMIT_WINDOW_MS,
      rateLimitMax: API_RATE_LIMIT_MAX,
      writeRateLimitMax: API_WRITE_RATE_LIMIT_MAX,
      accountRateLimitMax: API_ACCOUNT_RATE_LIMIT_MAX,
      accountWriteRateLimitMax: API_ACCOUNT_WRITE_RATE_LIMIT_MAX,
      addressRateLimitCeiling: API_ADDRESS_RATE_LIMIT_CEILING,
      resolveRateLimitIdentity: isolatedIngress.resolveRateLimitIdentity,
      shutdownTimeoutMs: API_SHUTDOWN_TIMEOUT_MS,
      logger: apiLogger,
      hooks: { initializeRequestContext,send,sendError },
      dispatch: isolatedIngress.before(privateOperationsRuntime ? async (req, res) => {
        if (req.method !== "OPTIONS") {
          const requestUrl = new URL(req.url, "http://127.0.0.1");
          const grantToken = requestUrl.searchParams.get("access_token") ?? "";
          // Machine-to-machine readers validate a hashed, expiring DB grant and owner status.
          // Anonymous recommended templates expose only the eligible public catalogue.
          // Other managed App routes require the consumer JWT here and again inside the host.
          const grantReader = req.method === "GET" && req.headers.authorization === undefined
            && req.headers["x-ido-identity-scope"] === undefined
            && ["/api/ai/agent-media/content", "/api/ai/try-on/person-media/content", "/api/ai/try-on/source-media/content", "/api/ai/designer-reference/content",
              "/api/ai/wearable/source-media/content", "/api/ai/vehicle-product/source-media/content"].includes(requestUrl.pathname)
            && [...requestUrl.searchParams.keys()].join(",") === "access_token"
            && /^[A-Za-z0-9_-]{32,256}$/u.test(grantToken)
            && (requestUrl.pathname !== "/api/ai/designer-reference/content"
              || grantToken.length === 43 && Buffer.from(grantToken, "base64url").toString("base64url") === grantToken);
          if ((isManagedAgentPath(req.url) && !grantReader && !isAnonymousDesignerTemplateRead(req) && !isAnonymousMaterialRead(req)) || managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method)) await authenticateIdentity(req);
        }
        const url = new URL(req.url, `http://${req.headers.host}`);
        if (designerMerchantRoute && await designerMerchantRoute({ req, res, url })) return;
        if (designerOrders) for (const route of designerOrders.routes) if (await route({ req, res, url })) return;
        if (agentApp && isManagedAgentPath(req.url)) { await agentApp.handleRequest(req, res); return; }
        if (await privateOperationsRuntime.handle({ req, res, url })) return;
        await handle(req, res);
      } : handle),
      readiness: async () => {
        const postgresHealth = postgresRuntime ? await postgresRuntime.health() : null;
        const schemaGate = postgresRuntime
          ? await readPostgresSchemaGate(postgresRuntime.database, selectedMigrations, APP_SCHEMA_VERSION)
          : null;
        const databaseSchemaVersion = schemaGate?.databaseSchemaVersion ?? null;
        const schemaCompatible = schemaGate ? schemaGate.compatible : APP_SCHEMA_VERSION ? false : null;
        const workerRelease = postgresRuntime && APP_RELEASE_SHA && AI_REAL_USER_TRAFFIC_ALLOWED
          ? (await postgresRuntime.database.query(`select count(*) filter(where heartbeat_at>now()-interval '2 minutes')::int fresh,count(*) filter(where heartbeat_at>now()-interval '2 minutes' and release_sha is distinct from $2)::int incompatible from ai_worker_heartbeats where deployment_scope=$1`,[DEPLOYMENT_SCOPE,APP_RELEASE_SHA])).rows[0]
          : null;
        const workerReleaseCompatible = workerRelease
          ? Number(workerRelease.fresh) > 0 && Number(workerRelease.incompatible) === 0
          : null;
        const alertDeliveryCompatible = !REQUIRE_ALERT_DELIVERY || alertDeliveryEngine.state.ready;
        const alipay = alipayRuntime?.snapshot() ?? null;
        const crowdfundingSettlement = crowdfundingWorkerMode==="isolated"
          ? await crowdfundingSettlementReadiness(postgresRuntime.database, APP_RELEASE_SHA) : null;
        const commerceMaintenance = process.env.COMMERCE_MAINTENANCE_WORKER_MODE==="isolated-v1" && postgresRuntime
          ? await commerceMaintenanceReadiness(postgresRuntime.database, APP_RELEASE_SHA) : null;
        const orderReadiness = designerOrders ? await designerOrders.readiness() : null;
        const agentReadiness = agentApp ? (typeof agentApp.readiness === "function" ? await agentApp.readiness() : agentApp.snapshot()) : null;
        const ok = (!postgresHealth || postgresHealth.reachable)
          && schemaCompatible !== false
          && workerReleaseCompatible !== false
          && alertDeliveryCompatible
          && (!alipay || alipay.workerReady)
          && (!orderReadiness || orderReadiness.ready);
        // The AI worker is reported in details, never gating: a slow or failing AI pass made
        // readiness 503 and the supervisor stopped the whole stack (login, consoles, orders) on
        // 2026-10-19. AI submissions already refuse on their own while the worker is not ready.
        return {
          ok,
          status: !postgresHealth || postgresHealth.reachable
            ? schemaCompatible === false ? "schema_version_mismatch"
              : workerReleaseCompatible === false ? "worker_release_mismatch"
                : !alertDeliveryCompatible ? "alert_delivery_unavailable" : alipay && !alipay.workerReady ? "alipay_worker_unavailable" : orderReadiness && !orderReadiness.ready ? "designer_orders_unavailable" : "ready"
            : "database_unavailable",
          details: {
            checkout: commerceService ? COMMERCE_CHECKOUT_CAPABILITIES : null,
            releaseSha: APP_RELEASE_SHA || null,
            expectedSchemaVersion: APP_SCHEMA_VERSION || null,
            databaseSchemaVersion,
            schemaCompatible,
            schemaLedgerStatus: schemaGate?.status ?? null,
            workerReleaseCompatible,
            alertDelivery:alertDeliveryEngine.state,
            alertDeliveryRequired:REQUIRE_ALERT_DELIVERY,
            postgres: postgresHealth,
            alipay,
            ...(crowdfundingSettlement ? { crowdfundingSettlement } : {}),
            ...(commerceMaintenance ? { commerceMaintenance } : {}),
            ...(orderReadiness ? { designerOrders: orderReadiness } : {}),
            ...(agentReadiness ? { agentApp: { ...agentApp.snapshot(), ...agentReadiness } } : {}),
          },
        };
      },
      closeResources: async () => {
        if (aiWorkerTimer) { clearInterval(aiWorkerTimer);aiWorkerTimer=null; }
        if (observabilityTimer) { clearInterval(observabilityTimer);observabilityTimer=null; }
        if (paymentQueryTimer) { clearInterval(paymentQueryTimer);paymentQueryTimer=null; }
        if (refundCommandTimer) { clearInterval(refundCommandTimer);refundCommandTimer=null; }
        if (crowdfundingTimer) { clearInterval(crowdfundingTimer);crowdfundingTimer=null; }
        if (commerceMaintenanceTimer) { clearInterval(commerceMaintenanceTimer);commerceMaintenanceTimer=null; }
        try { await stopManagedWorkers("app-api-shutdown"); }
        finally { await (postgresRuntime?.close() ?? Promise.resolve()); }
      },
    });
    if (designerOrders) {
      const stopHttp = runtime.shutdown.bind(runtime);
      let closing;
      runtime.shutdown = signal => closing ??= (async () => {
        // Stop both producers immediately; socket draining alone must not delay cancellation.
        const results = await Promise.allSettled([
          Promise.resolve().then(() => designerOrders.close()),
          Promise.resolve().then(() => agentApp?.shutdown(signal)),
          Promise.resolve().then(() => stopHttp(signal)),
        ]);
        if (results.some(result => result.status === "rejected")) throw Error("DESIGNER_ORDER_API_CLOSE_FAILED");
      })();
    }
    await runtime.start();
    mobileNativeAuth?.startRetention();
    alipayRuntime?.startWorkers();
    startCommerceMaintenanceWorker();
    // User decision 2026-11-13: campaigns must end at their deadline on the live (candidate) deployment too. Live had
    // one campaign, still running, and none past its deadline when this was enabled.
    startCrowdfundingWorker();
    if (!candidateConfiguration) {
      startInlineAiWorker();
      startObservabilityWorker();
      startPaymentQueryWorker();
      startRefundCommandWorker();
    }
    const shutdown = signal => {
      void runtime.shutdown(signal).catch(error => {
        apiLogger.error("server_shutdown_failed", { signal,error });
        process.exitCode = 1;
      });
    };
    if (options.manageSignals !== false) {
      process.once("SIGINT", () => shutdown("SIGINT"));
      process.once("SIGTERM", () => shutdown("SIGTERM"));
    }
    apiLogger.info("runtime_configured", {
      runtimeMode: APP_RUNTIME_MODE,
      imageProvider: IMAGE_AI_PROVIDER,
      imageConfigured: configured.image,
      postgresConfigured: configured.postgres,
      paymentConfigured: Boolean(alipayRuntime) || paymentGateway.configured,
      alertDeliveryReady: alertDeliveryEngine.state.ready,
      apiContractVersion: API_CONTRACT_VERSION,
      releaseSha: APP_RELEASE_SHA || null,
      databaseSchemaVersion,
    });
    return options.returnRuntime === true ? runtime : runtime.server;
  } catch (error) {
    try {
      if (runtime) await runtime.shutdown("startup_failure");
      else { try { await stopManagedWorkers("app-api-startup-failure"); } finally { await (postgresRuntime?.close() ?? Promise.resolve()); } }
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "App API startup and resource cleanup failed", { cause: cleanupError });
    }
    throw error;
  }
}
