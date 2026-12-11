import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPostgresDatabase } from "../../../server/storage/postgres/database.ts";
import { initializePostgresSchemaGate } from "../../../server/storage/postgres/runtime-schema-gate.ts";
import { aiExperienceReleaseMigrations } from "../../../server/candidates/ai-experience-release-migrations.ts";
import { designerOrderIntentsMigrations } from "../../../server/candidates/designer-order-intents-migrations.ts";
import { installAfterSaleEvidenceSchema } from "../../../server/storage/postgres/after-sale-evidence-schema.ts";
import { installAfterSaleStagedEvidenceSchema } from "../../../server/storage/postgres/after-sale-staged-evidence-schema.ts";
import { ACCOUNT_DELETION_RUNTIME_MANIFEST, installDeletionRuntime } from "../../../server/storage/postgres/account-deletion-runtime-schema.ts";
import { installOutputReviewSchema } from "../../../server/storage/postgres/agent-output-review-schema.ts";
import { installExperiencePolicySchema } from "../../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { installAiOperationsSchema } from "../../../server/storage/postgres/ai-operations-schema.ts";
import { installContentMutationReceiptSchema } from "../../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { installContentRecommendationSchema } from "../../../server/storage/postgres/content-recommendation-schema.ts";
import { installContentViewerBlocksSchema } from "../../../server/storage/postgres/content-viewer-blocks-schema.ts";
import { installCreativeMaterialSchema } from "../../../server/storage/postgres/creative-material-migration.ts";
import { installCrowdfundingSchema } from "../../../server/storage/postgres/crowdfunding-schema.ts";
import { installDesignerCart } from "../../../server/storage/postgres/designer-cart-schema.ts";
import { installDesignerGenerationSchema } from "../../../server/storage/postgres/designer-generation-schema.ts";
import { installDesignerOrderInvalidationSchema } from "../../../server/storage/postgres/designer-order-invalidation-schema.ts";
import { installManagedCompanyAssets } from "../../../server/storage/postgres/managed-company-assets-candidate.ts";
import { installMessageCenterSchema } from "../../../server/storage/postgres/message-center-schema.ts";
import { installOrderReviewsSchema } from "../../../server/storage/postgres/order-reviews-schema.ts";
import { installPublicCatalogRuntime } from "../../../server/storage/postgres/public-catalog-runtime-schema.ts";
import { installRefundItemAllocationSchema } from "../../../server/storage/postgres/refund-item-allocation-schema.ts";
import { installSavedCreationsReaderSchema } from "../../../server/storage/postgres/saved-creations-reader-schema.ts";
import { installSavedWorkPurchaseSchema } from "../../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installSavedWorkRetentionSchema } from "../../../server/storage/postgres/saved-work-retention-schema.ts";
import { installViewingHistorySchema } from "../../../server/storage/postgres/viewing-history-schema.ts";
import { installOrderCancelLifecycleOverlay, verifyOrderCancelLifecycleOverlay } from "../../../server/storage/postgres/order-cancel-lifecycle-schema.ts";
import { installTrustGovernanceOverlay } from "../../../server/storage/postgres/trust-governance-schema.ts";
import { installProductLinkGovernanceOverlay } from "../../../server/storage/postgres/product-link-governance-schema.ts";
import { createPostgresCommerceRepository } from "../../../server/storage/postgres/commerce-repository.ts";
import { createPostgresAfterSalesRepository } from "../../../server/storage/postgres/after-sales-repository.ts";
import { createAfterSalesService } from "../../../server/orchestration/after-sales-service.ts";
import { createAfterSalesRoutes } from "../../../server/api/routes/after-sales-routes.ts";
import { createStripeRefundGateway } from "../../../server/engines/refund-gateway.ts";
import { createAfterSaleClient } from "../../../clients/after-sales/client.ts";
import { createPostgresProductGovernanceRepository } from "../../../server/storage/postgres/product-governance-repository.ts";
import { createPostgresSettlementRepository } from "../../../server/storage/postgres/settlement-repository.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../../../server/storage/postgres/alipay-refund-business-repository.ts";
import { createDesignerWorkspaceRepository } from "../../../server/storage/postgres/designer-workspace-repository.ts";
import { createPostgresCatalogReadRepository } from "../../../server/storage/postgres/catalog-read-repository.ts";
import { createPostgresTrustGovernanceRepository, cleanupOrphanTrustFiles } from "../../../server/storage/postgres/trust-governance-repository.ts";
import { createPostgresProductLinkGovernanceRepository } from "../../../server/storage/postgres/product-link-governance-repository.ts";
import { createPostgresDesignerRepository } from "../../../server/storage/postgres/designer-session-repository.ts";
import { createPostgresAiGenerationRepository } from "../../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresContentRepository } from "../../../server/storage/postgres/content-community-repository.ts";
import {
  assertCheckoutTrustRisk,
  evaluateAfterSaleFastRefundTrustRisk,
  evaluateOrderReviewTrustRisk,
  readConsumerIdentityAiQuota,
} from "../../../server/storage/postgres/trust-governance-guards.ts";
import { assertConsumerCanLinkProducts } from "../../../server/storage/postgres/product-link-governance-guards.ts";
import {
  computeChineseIdHashBundle,
  validateChineseIdNumber,
  validateChineseRealName,
  validateTrustPrivateImage,
  validateUnifiedSocialCreditCode,
} from "../../../server/context/trust-governance.ts";
import { decodeProductLinkCursor } from "../../../server/context/product-link-governance.ts";
import { readJsonBody, send } from "../../../server/api/http.mjs";
import { eraseAccountData } from "../../../server/storage/postgres/account-deletion-execution.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const BUNDLE_DIR = resolve(SCRIPT_DIR, "..");
const REPO_ROOT = resolve(BUNDLE_DIR, "../..");
const MANIFEST = JSON.parse(readFileSync(resolve(BUNDLE_DIR, "manifest.json"), "utf8")) as {
  shippedSqlBaseline: string;
  sqlUpgradeOrder: Array<{ step: number; path: string; sha256: string }>;
};

const CONTAINER = process.env.PG16_CONTAINER || "ido-pg16-verify";
const PG_HOST = process.env.PG16_HOST || "127.0.0.1";
const PG_PORT = Number(process.env.PG16_PORT || "55432");
const ADMIN_USER = process.env.PG16_ADMIN_USER || "postgres";
const ADMIN_PASS = process.env.PG16_ADMIN_PASSWORD || "postgres";
const ROLE_PASS = process.env.PG16_ROLE_PASSWORD || "VerifyRolePass_20261210_Local";
const DB_NAME = process.env.PG16_VERIFY_DB || "ido_verify_20261210";
const SHIPPED_REF = MANIFEST.shippedSqlBaseline;
const KEEP_DB = process.argv.includes("--keep-db");

// Synthetic test-only HMAC keys (never real credentials; scoped exclusively to this isolated verification process)
const SYNTH_HMAC_KEY_V1 = `synthetic-verify-hmac-v1-${randomBytes(16).toString("hex")}`;
const SYNTH_HMAC_KEY_V2 = `synthetic-verify-hmac-v2-${randomBytes(16).toString("hex")}`;

const ROLES = {
  web: "ido_consumer_web",
  management: "ido_management_reader",
  operations: "ido_management_operations",
  payment: "ido_alipay_accounting",
  aiWorker: "ido_ai_worker",
  crowdfunding: "ido_crowdfunding_settler",
  deletionWorker: "ido_deletion_worker",
} as const;

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x01, 0x02, 0x03, 0x04,
]);
const PNG_BYTES_2 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x05, 0x06, 0x07, 0x08,
]);

interface CheckResult {
  id: string;
  scope: "ordinary" | "upgrade" | "restricted" | "probe";
  name: string;
  status: "PASS";
  detail: string;
}

const results: CheckResult[] = [];
function record(id: string, scope: CheckResult["scope"], name: string, detail: string) {
  results.push({ id, scope, name, status: "PASS", detail });
  console.log(`  [PASS][${scope}] ${id} ${name}: ${detail}`);
}

function sha256(value: unknown): string {
  const bytes = Buffer.isBuffer(value) || value instanceof Uint8Array
    ? value
    : Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8");
  return createHash("sha256").update(bytes).digest("hex");
}

function readGitFile(ref: string, relPath: string): string {
  return execFileSync("git", ["-C", REPO_ROOT, "show", `${ref}:${relPath}`], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
}

function readWorktreeFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), "utf8");
}

function runPsql(dbName: string, sql: string, vars: Record<string, string> = {}, label = "sql"): void {
  const args = ["exec", "-i", CONTAINER, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", ADMIN_USER, "-d", dbName];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  try {
    execFileSync("docker", args, {
      input: sql,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 20 * 1024 * 1024,
    });
  } catch (err: unknown) {
    const stderr = (err as { stderr?: string })?.stderr ?? String(err);
    throw new Error(`psql failed on ${label} (${dbName}):\n${stderr}`, { cause: err });
  }
}

function defaultVars(dbName: string): Record<string, string> {
  return {
    expected_db: dbName,
    web_role: ROLES.web,
    management_role: ROLES.management,
    operations_role: ROLES.operations,
    operations_verifier: ROLE_PASS,
    payment_role: ROLES.payment,
    ai_worker_role: ROLES.aiWorker,
    crowdfunding_role: ROLES.crowdfunding,
    media_url_prefix: "https://api.verify.invalid/api/ai/agent-media/content?access_token=",
    creative_scope: "a".repeat(64),
    display_scope: "b".repeat(64),
    creative_price: "creative-v1",
    creative_ttl: "3600",
    creative_credits: "1",
    creative_provider: "google",
    creative_model: "gemini-2.5-flash-image",
    creative_undelivered: "release_undelivered_v1",
    retention_ms: "86400000",
    storage_identity: "verify-local-storage",
    source_grant_ttl_ms: "300000",
  };
}

function connUrl(role: string, dbName = DB_NAME): string {
  const pwd = role === ADMIN_USER ? ADMIN_PASS : ROLE_PASS;
  return `postgresql://${role}:${encodeURIComponent(pwd)}@${PG_HOST}:${PG_PORT}/${dbName}`;
}

function buildValidChineseId(prefix17: string): string {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkChars = "10X98765432";
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(prefix17[i]) * weights[i]!;
  return `${prefix17}${checkChars[sum % 11]}`;
}

function buildValidUscc(prefix17: string): string {
  const charset = "0123456789ABCDEFGHJKLMNPQRTUWXY";
  const weights = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += charset.indexOf(prefix17[i]!) * weights[i]!;
  return `${prefix17}${charset[(31 - (sum % 31)) % 31]}`;
}

function makePrincipal(id: string, domain: "consumer" | "store" | "platform", displayName: string) {
  const role: "consumer" | "merchant" | "admin" = domain === "platform" ? "admin" : domain === "store" ? "merchant" : "consumer";
  return {
    accountId: id,
    subject: id,
    issuer: `https://verify.invalid/${domain === "consumer" ? "app" : domain}`,
    email: null,
    displayName,
    avatarUrl: null,
    role,
    accountDomain: domain,
    assuranceLevel: "aal2" as const,
    authenticationMethods: [],
  };
}

async function setMgmtSession(
  tx: { query: <T>(sql: string, params?: readonly unknown[]) => Promise<{ rows: T[] }> },
  actor: string,
  domain: "store" | "platform",
  scope: string,
) {
  const issuer = domain === "store" ? "https://verify.invalid/store" : "https://verify.invalid/platform";
  await tx.query(
    `SELECT set_config('ido.book.actor',$1,true), set_config('ido.book.subject',$1,true),
            set_config('ido.book.issuer',$2,true), set_config('ido.book.domain',$3,true),
            set_config('ido.book.scope',$4,true), set_config('ido.book.auth_time',$5,true),
            set_config('ido.book.assurance','aal2',true)`,
    [actor, issuer, domain, scope, String(Math.floor(Date.now() / 1000))],
  );
}

async function ensureRoles() {
  const admin = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, "postgres") });
  try {
    for (const role of [ROLES.web, ROLES.management, ROLES.payment, ROLES.aiWorker, ROLES.crowdfunding, ROLES.deletionWorker]) {
      await admin.query(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
            CREATE ROLE ${role} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${ROLE_PASS}';
          ELSE
            ALTER ROLE ${role} WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${ROLE_PASS}';
          END IF;
        END $$;
      `);
    }
  } finally {
    await admin.close();
  }
}

const MANAGED_VERIFY_ROLES = [
  ...Object.values(ROLES),
  "ido_display_source_eraser_v1",
  "ido_consumer_action_owner",
  "ido_consumer_checkout_owner",
  "ido_consumer_sync_owner",
  "ido_consumer_write_owner",
];

async function resetDatabases(dbNames: string[], recreateDb: string) {
  for (const name of [...dbNames, recreateDb]) {
    assert.ok(/^ido_verify_[a-z0-9_]+$/u.test(name), `Refusing destructive reset on non-verify database: ${name}`);
  }
  const quoted = dbNames.map((n) => `'${n}'`).join(",");
  runPsql("postgres", `
    SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN (${quoted}) AND pid <> pg_backend_pid();
    ${dbNames.map((n) => `DROP DATABASE IF EXISTS ${n};`).join("\n")}
    ${MANAGED_VERIFY_ROLES.map((r) => `DROP ROLE IF EXISTS ${r};`).join("\n")}
    CREATE DATABASE ${recreateDb};
  `, {}, "resetDatabases");
  await ensureRoles();
}

function findPython(): string {
  for (const cand of ["python3", "python"]) {
    try {
      const out = execFileSync(cand, ["-c", "import sys; print(sys.version_info.major)"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      if (out === "3") return cand;
    } catch { /* try next */ }
  }
  throw new Error("Python 3 is required to extract archived 1a3a8b14a historical deletion runtime");
}

const EXPECTED_HISTORICAL_DELETION_MANIFEST = "e82d18c6b975095f4163ee5aa4dd94fcb71084ef53875551bd1582b5899c5d57";

async function loadHistoricalDeletionRuntime(ref: string): Promise<{
  readonly installDeletionRuntime: typeof installDeletionRuntime;
  readonly cleanup: () => void;
}> {
  const histDir = resolve(REPO_ROOT, `.tmp/hist-${ref.slice(0, 9)}-del-verify-${process.pid}`);
  const tarPath = resolve(REPO_ROOT, `.tmp/hist-${ref.slice(0, 9)}-del-verify-${process.pid}.tar`);
  rmSync(histDir, { recursive: true, force: true });
  rmSync(tarPath, { force: true });
  mkdirSync(histDir, { recursive: true });
  const cleanup = () => {
    rmSync(histDir, { recursive: true, force: true });
    rmSync(tarPath, { force: true });
  };
  try {
    execFileSync("git", ["-C", REPO_ROOT, "archive", "--format=tar", "-o", tarPath, ref, "--", "server"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const py = findPython();
    execFileSync(py, ["-B", "-c", "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')", tarPath, histDir], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    rmSync(tarPath, { force: true });
    const mod = (await import(pathToFileURL(join(histDir, "server/storage/postgres/account-deletion-runtime-schema.ts")).href)) as {
      readonly installDeletionRuntime: typeof installDeletionRuntime;
    };
    return {
      installDeletionRuntime: mod.installDeletionRuntime,
      cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

async function bootstrapBaseDatabase(
  dbName: string,
  withOrderReviews: boolean,
  deletionInstaller: typeof installDeletionRuntime = installDeletionRuntime,
) {
  for (const f of [
    "ido-ai-engine/backend/migrations/0001_phase5_knowledge.sql",
    "ido-ai-engine/backend/migrations/0002_creative_profiles.sql",
    "ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql",
    "ido-ai-engine/backend/migrations/0004_task_queue_index.sql",
    "ido-ai-engine/backend/migrations/0005_model_invocation_allowances.sql",
    "ido-ai-engine/backend/migrations/0006_model_allowance_provisions.sql",
  ]) {
    runPsql(dbName, readWorktreeFile(f), {}, f);
  }
  const db = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, dbName) });
  try {
    await initializePostgresSchemaGate(db, designerOrderIntentsMigrations, "0138_designer_order_intents");
    await installDesignerGenerationSchema(db);
    await installDesignerCart(db);
    await installDesignerOrderInvalidationSchema(db);
    await installManagedCompanyAssets(db);
    await installSavedWorkRetentionSchema(db);
    await installSavedWorkPurchaseSchema(db);
    await initializePostgresSchemaGate(db, aiExperienceReleaseMigrations, "0149_ai_experience_admission");
    await installAfterSaleEvidenceSchema(db);
    await installOutputReviewSchema(db);
    await installExperiencePolicySchema(db);
    await installExperienceRuntime(db);
    await installAiOperationsSchema(db);
    await installContentMutationReceiptSchema(db);
    await installContentRecommendationSchema(db, { grantRole: ROLES.web });
    await installContentViewerBlocksSchema(db, { grantRole: ROLES.web });
    await installCreativeMaterialSchema(db);
    await installCrowdfundingSchema(db);
    await installMessageCenterSchema(db);
    await installRefundItemAllocationSchema(db);
    await installSavedCreationsReaderSchema(db, { grantRole: ROLES.web });
    await installViewingHistorySchema(db);
    if (withOrderReviews) {
      await installOrderReviewsSchema(db, { grantRole: ROLES.web });
    }
    await installPublicCatalogRuntime(db, dbName, ROLES.web);
    if (withOrderReviews) {
      runPsql(dbName, readWorktreeFile("ops/mobile-candidate/mobile-phone-auth.sql"), {}, "mobile-phone-auth.sql");
      runPsql(dbName, readWorktreeFile("ops/mobile-candidate/mobile-native-login-quota.sql"), {}, "mobile-native-login-quota.sql");
      await deletionInstaller(db, dbName, ROLES.web, ROLES.deletionWorker, ROLES.aiWorker);
    } else {
      await db.query(`
        CREATE SCHEMA IF NOT EXISTS account_deletion_runtime;
        CREATE TABLE IF NOT EXISTS account_deletion_runtime.binding(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), web name NOT NULL, worker name NOT NULL, agent name NOT NULL);
        INSERT INTO account_deletion_runtime.binding(web,worker,agent) VALUES('${ROLES.web}','${ROLES.deletionWorker}','${ROLES.aiWorker}') ON CONFLICT DO NOTHING;
      `);
    }
  } finally {
    await db.close();
  }
}

function installBaselineSqls(dbName: string, ref: string, includeDraftsReviews: boolean) {
  const vars = { ...defaultVars(dbName), runtime_role: ROLES.web };
  const files = [
    "ops/consumer-web-runtime-20261206/install-web-consumer-identity.sql",
    "ops/consumer-web-runtime-20261206/install-agent-readiness-metadata.sql",
    "ops/consumer-web-runtime-20261206/install-web-read-paths.sql",
    "ops/consumer-web-runtime-20261206/install-web-consumer-actions.sql",
    "ops/consumer-web-runtime-20261206/install-web-consumer-checkout.sql",
    "ops/consumer-permissions-20261207/checkout-intent-lock.sql",
    "ops/consumer-web-runtime-20261206/install-web-consumer-receipts.sql",
    ...(includeDraftsReviews ? ["ops/consumer-web-runtime-20261206/install-web-drafts-reviews.sql"] : []),
    "ops/consumer-web-runtime-20261206/install-web-crowdfunding.sql",
    "ops/consumer-web-runtime-20261206/install-web-member-messages.sql",
    "ops/consumer-web-runtime-20261206/install-agent-scheduler.sql",
    "ops/consumer-web-runtime-20261206/install-web-viewing-history.sql",
    "ops/consumer-web-runtime-20261206/install-agent-web-media.sql",
    "ops/consumer-web-runtime-20261206/install-agent-web-drafts.sql",
    "ops/consumer-web-runtime-20261206/install-agent-job-operations.sql",
    "ops/consumer-web-runtime-20261206/install-agent-execution.sql",
    "ops/consumer-web-runtime-20261206/install-personal-vehicle-preview.sql",
    "ops/consumer-web-runtime-20261206/install-personal-photo-upload.sql",
    "ops/consumer-web-runtime-20261206/install-designer-admission.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-sessions.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-dialogue.sql",
    "ops/consumer-web-runtime-20261206/install-designer-continuation-input.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-generation.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-results.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-task-read.sql",
    "ops/consumer-web-runtime-20261206/install-designer-funding.sql",
    "ops/consumer-web-runtime-20261206/install-alipay-runtime.sql",
    "ops/consumer-permissions-20261207/accounting-order-expiry.sql",
    "ops/consumer-web-runtime-20261206/install-finance-materialization.sql",
    "ops/consumer-web-runtime-20261206/install-management-book-reads.sql",
    "ops/consumer-permissions-20261207/install.sql",
    "ops/consumer-permissions-20261207/after-sale-loop.sql",
    "ops/consumer-permissions-20261207/store-after-sale-reads.sql",
  ];
  for (const f of files) {
    runPsql(dbName, readGitFile(ref, f), vars, `${ref.slice(0, 9)}:${f}`);
  }
}

async function runOrdinaryPathSuite(ordDbName: string) {
  console.log(`\n=== PART 1: Ordinary DB Path Verification (${ordDbName}) ===`);
  const db = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, ordDbName) });
  const prevSync = process.env.WEB_CONSUMER_IDENTITY_SYNC;
  const prevKey = process.env.TRUST_ID_HMAC_KEY;
  const prevVer = process.env.TRUST_ID_HMAC_KEY_VERSION;
  const prevPrevKeys = process.env.TRUST_ID_HMAC_PREVIOUS_KEYS;
  delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
  process.env.TRUST_ID_HMAC_KEY = SYNTH_HMAC_KEY_V1;
  process.env.TRUST_ID_HMAC_KEY_VERSION = "v1";
  delete process.env.TRUST_ID_HMAC_PREVIOUS_KEYS;

  try {
    await installOrderCancelLifecycleOverlay(db);
    await verifyOrderCancelLifecycleOverlay(db);
    await installAfterSaleStagedEvidenceSchema(db);
    await installTrustGovernanceOverlay(db);
    await installProductLinkGovernanceOverlay(db);

    const ledgerCheck = (await db.query<{ id: string; checksum: string }>(
      "SELECT id, checksum FROM public.app_schema_migrations WHERE id IN ('0093_ai_generation_job_state_authority','0149_ai_experience_admission') ORDER BY id",
    )).rows;
    assert.equal(ledgerCheck[0]?.checksum, "087d3052f8048b89d7b196df283e404d7071be2924a12486c9902740eb19cf17");
    assert.equal(ledgerCheck[1]?.checksum, "c4ccd5b82fb671e5b5a04b7112f5261b51bfaf6e58a8aa9cf74dd86171ef6adc");

    // Seed synthetic ordinary actors, stores, products
    const buyer = randomUUID(), buyer2 = randomUUID(), creator = randomUUID();
    const owner1 = randomUUID(), owner2 = randomUUID(), adminId = randomUUID();
    const store1 = randomUUID(), store2 = randomUUID(), catId = randomUUID();
    const prod1 = randomUUID(), prod2 = randomUUID(), var1 = randomUUID(), pv1 = randomUUID();
    for (const [id, name, domain] of [
      [buyer, "普通买家甲", "consumer"],
      [buyer2, "普通买家乙", "consumer"],
      [creator, "普通创作者", "consumer"],
      [owner1, "普通店主甲", "store"],
      [owner2, "普通店主乙", "store"],
      [adminId, "普通超管", "platform"],
    ] as const) {
      await db.query(
        "INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,$2,$3,$4,'active')",
        [id, `https://verify.invalid/${domain === "consumer" ? "app" : domain}`, domain, name],
      );
    }
    await db.query(
      "INSERT INTO public.stores(id,owner_id,name,slug,store_type,status,commission_rate,settlement_delay_days,qualification_expires_at) VALUES($1,$2,'普通甲店',$3,'merchant','active',0.05,0,now()+interval '180 days'),($4,$5,'普通乙店',$6,'merchant','active',0.05,0,now()+interval '180 days')",
      [store1, owner1, `ord-s1-${store1.slice(0, 8)}`, store2, owner2, `ord-s2-${store2.slice(0, 8)}`],
    );
    await db.query("INSERT INTO public.product_categories(id,name,slug,allows_products,status) VALUES($1,'普通类目',$2,true,'active')", [catId, `ord-cat-${catId.slice(0, 8)}`]);
    await db.query(
      "INSERT INTO public.products(id,store_id,category_id,sku,name,category,base_price,price_version,status,brand_rights_current,ip_rights_current) VALUES($1,$2,$3,'ORD-P1','普通商品1','普通类目',100,$4,'active',true,true),($5,$6,$3,'ORD-P2','普通商品2','普通类目',100,$4,'active',true,true)",
      [prod1, store1, catId, pv1, prod2, store2],
    );
    await db.query("INSERT INTO public.product_variants(id,product_id,name,sku,price,price_version,stock) VALUES($1,$2,'默认','ORD-V1',100,$3,10)", [var1, prod1, pv1]);

    // R2-P0-01: Ordinary unpaid cancel + stock restore + replay
    const oord = randomUUID(), oful = randomUUID();
    await db.query("INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) VALUES($1,'OD-ORD-1',$2,'pending_payment','unpaid',100,100,'CNY',$3,repeat('d',64))", [oord, buyer, randomUUID()]);
    await db.query("INSERT INTO public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal) VALUES($1,$2,$3,'普通甲店','pending_payment',100)", [oful, oord, store1]);
    await db.query("INSERT INTO public.order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) VALUES($1,$2,$3,$4,$5,$6,'普通商品1','ORD-V1',100,2,200,$7)", [randomUUID(), oord, oful, prod1, var1, store1, pv1]);
    const ordCommerce = createPostgresCommerceRepository(db);
    const ck = randomUUID(), cfp = sha256("ord-cancel");
    const c1 = await ordCommerce.cancelPendingOrder(buyer, oord, { reason: "普通安装取消测试", idempotencyKey: ck }, cfp);
    const c2 = await ordCommerce.cancelPendingOrder(buyer, oord, { reason: "普通安装取消测试", idempotencyKey: ck }, cfp);
    assert.equal(c1.item.status, "cancelled");
    assert.equal(c2.replayed, true);
    assert.equal((await db.query<{ stock: number }>("SELECT stock FROM public.product_variants WHERE id=$1", [var1])).rows[0]!.stock, 12);
    record("R2-P0-01", "ordinary", "Ordinary cancelPendingOrder & frozen 0093/0149 checksums", "stock 10->12, replay=true, frozen 0093/0149 checksums intact");

    // Item 02 (ordinary): Staged evidence atomic creation on shipped vs unshipped paid
    const asRepo = createPostgresAfterSalesRepository(db, false);
    const makeOrdOrder = async (amount: number, status: "paid" | "shipped" | "completed") => {
      const oid = randomUUID(), fid = randomUUID(), pid = randomUUID();
      await db.query(
        "INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at,completed_at) VALUES($1,$2,$3,$4,'paid',$5,$5,'CNY',$6,repeat('e',64),now(),CASE WHEN $4='completed' THEN now() ELSE NULL END)",
        [oid, `OD-IT2-${oid.slice(0, 6)}`, buyer, status, amount, randomUUID()],
      );
      await db.query(
        "INSERT INTO public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal,completed_at) VALUES($1,$2,$3,'普通甲店',$4,$5,CASE WHEN $4='completed' THEN now() ELSE NULL END)",
        [fid, oid, store1, status, amount],
      );
      await db.query(
        "INSERT INTO public.payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status,completed_at) VALUES($1,$2,'alipay',$3,$4,$5,'CNY','succeeded',now())",
        [pid, oid, `ali-ord-${pid.slice(0, 8)}`, amount, Math.round(amount * 100)],
      );
      return { oid, fid, pid };
    };
    const shippedOrd = await makeOrdOrder(120, "shipped");
    // New client explicitly sending stagedEvidenceIds: [] on shipped order -> rejected 400 with 0 DB rows!
    await assert.rejects(
      asRepo.create(buyer, { fulfillmentId: shippedOrd.fid, requestType: "refund_only", reasonCode: "quality_issue", reason: "新端无凭证拦截", evidence: {}, stagedEvidenceExplicit: true, idempotencyKey: randomUUID() }, sha256("no-ev")),
      { code: "AFTER_SALE_EVIDENCE_REQUIRED" },
    );
    assert.equal((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.after_sale_requests WHERE fulfillment_id=$1", [shippedOrd.fid])).rows[0]!.c, "0");

    // Legacy installed client (omits staged_evidence_ids) on shipped order -> awaiting_consumer hidden from merchant/platform until photo #1 uploaded!
    const shippedLegacyOrd = await makeOrdOrder(120, "shipped");
    const legacyCase = await asRepo.create(buyer, {
      fulfillmentId: shippedLegacyOrd.fid,
      requestType: "refund_only",
      reasonCode: "quality_issue",
      reason: "旧客户端先建单后传图兼容",
      evidence: {},
      idempotencyKey: randomUUID(),
    }, sha256("legacy-ord"));
    assert.equal(legacyCase.item.status, "awaiting_consumer");
    assert.equal(await asRepo.get(owner1, "merchant", legacyCase.item.id), null, "Legacy awaiting-evidence case must be hidden from merchant get");
    assert.equal((await asRepo.list(owner1, "merchant", { status: "all", orderId: shippedLegacyOrd.oid, cursor: null, limit: 20 })).items.length, 0, "Legacy awaiting-evidence case must be hidden from merchant list");
    assert.equal(await asRepo.get(adminId, "platform", legacyCase.item.id), null, "Legacy awaiting-evidence case must be hidden from platform get");
    assert.equal((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.commerce_outbox WHERE aggregate_id=$1 AND event_type='after_sale.created'", [legacyCase.item.id])).rows[0]!.c, "0");
    await assert.rejects(
      asRepo.transition(buyer, "consumer", legacyCase.item.id, { action: "supplement", note: "试图无图提交", evidence: {}, logistics: {}, approvedAmount: null, idempotencyKey: randomUUID() }, sha256("legacy-supp-deny")),
      { code: "AFTER_SALE_EVIDENCE_REQUIRED" },
    );
    await asRepo.uploadEvidence!(buyer, "consumer", legacyCase.item.id, {
      fileName: "legacy-proof-1.png",
      contentType: "image/png",
      byteLength: PNG_BYTES.byteLength,
      sha256: sha256(PNG_BYTES),
      bytes: new Uint8Array(PNG_BYTES),
      idempotencyKey: randomUUID(),
    }, sha256("legacy-up1"));
    const promotedOrd = await asRepo.get(owner1, "merchant", legacyCase.item.id);
    assert.equal(promotedOrd?.status, "pending_merchant", "First legacy photo upload must atomically promote case to pending_merchant");
    assert.equal((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.commerce_outbox WHERE aggregate_id=$1 AND event_type='after_sale.created'", [legacyCase.item.id])).rows[0]!.c, "1");

    const staged = await asRepo.stageEvidence!(buyer, shippedOrd.fid, {
      fileName: "damage.png",
      contentType: "image/png",
      byteLength: PNG_BYTES.byteLength,
      sha256: sha256(PNG_BYTES),
      bytes: new Uint8Array(PNG_BYTES),
      idempotencyKey: randomUUID(),
    }, sha256("stg-ord"));
    const createdShipped = await asRepo.create(buyer, {
      fulfillmentId: shippedOrd.fid,
      requestType: "refund_only",
      reasonCode: "quality_issue",
      reason: "带暂存图原子建单",
      evidence: { _awaiting_initial_evidence: true, buyer_note: "spoof-check" },
      stagedEvidenceIds: [staged.item.id],
      stagedEvidenceExplicit: true,
      idempotencyKey: randomUUID(),
    }, sha256("with-ev"));
    assert.equal(createdShipped.item.status, "pending_merchant");
    // Server owns _awaiting_initial_evidence: client spoof must be stripped and case remains visible to merchant & platform!
    assert.equal("_awaiting_initial_evidence" in createdShipped.item.consumer_evidence, false, "Client must not inject _awaiting_initial_evidence");
    assert.equal(createdShipped.item.consumer_evidence.buyer_note, "spoof-check");
    const merchantVisibleShipped = await asRepo.get(owner1, "merchant", createdShipped.item.id);
    assert.equal(merchantVisibleShipped?.id, createdShipped.item.id, "Normal case with client spoofed evidence must stay visible to merchant");
    const attachedCount = Number((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.after_sale_evidence WHERE request_id=$1", [createdShipped.item.id])).rows[0]!.c);
    const remainingStaged = Number((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.after_sale_staged_evidence WHERE id=$1", [staged.item.id])).rows[0]!.c);
    assert.equal(attachedCount, 1);
    assert.equal(remainingStaged, 0);
    const paidOrd = await makeOrdOrder(120, "paid");
    const createdPaid = await asRepo.create(buyer, {
      fulfillmentId: paidOrd.fid,
      requestType: "cancel_refund",
      reasonCode: "changed_mind",
      reason: "未发货免传图直退",
      evidence: {},
      idempotencyKey: randomUUID(),
    }, sha256("paid-no-ev"));
    assert.equal(createdPaid.item.status, "approved_pending_refund");
    record("ITEM-02-ORD", "ordinary", "Staged evidence atomic create + legacy compat + flag ownership", "new explicit [] blocked (0 rows); legacy omitted -> awaiting_consumer hidden until photo #1 promotes; spoofed _awaiting_initial_evidence stripped & merchant-visible; new staged attached 1 & cleared; unshipped paid allowed 0");

    // Item 03 (ordinary): IDENTICAL synthetic input as restricted -> 1 free(daily) + 1 purchase bonus + 1 paid(credits) + 1 released daily => 9/10 remaining, AND missing reservations returns 0 regardless of plan_key!
    await db.query(
      "INSERT INTO ai_experience_policy.releases(version,policy,effective_at,actor,reason) VALUES(9101,$1::jsonb,now()-interval '1 minute',$2,'verify') ON CONFLICT(version) DO NOTHING",
      [JSON.stringify({ daily: { total: 20 }, reset: { hour: 4, timezone: "Asia/Shanghai" }, protection: { concurrent: 3, requestsPerMinute: 20, cooldownSeconds: 0 }, purchase: { enabled: true, minimumPaidFen: 100, creation: 2, display: 2, monthlyOrderCap: 10, expiresDays: 30 } }), buyer2],
    );
    const cycStartOrd = new Date(Date.now() - 3600_000).toISOString();
    const cycEndOrd = new Date(Date.now() + 23 * 3600_000).toISOString();
    await db.query("INSERT INTO ai_experience_runtime.cycles(user_id,starts_at,ends_at) VALUES($1,$2::timestamptz,$3::timestamptz) ON CONFLICT(user_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at", [buyer2, cycStartOrd, cycEndOrd]);
    const bonusOrdId = randomUUID();
    await db.query("INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at) VALUES($1,'OD-BONUS-ORD',$2,'paid','paid',100,100,'CNY',$3,repeat('9',64),now())", [bonusOrdId, buyer2, randomUUID()]);
    await db.query("INSERT INTO ai_experience_runtime.grants(order_id,user_id,policy_version,creation,display,granted_at,expires_at,month_key,paid_goods_fen) VALUES($1,$2,9101,2,2,now(),now()+interval '30 days',to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM'),10000)", [bonusOrdId, buyer2]);
    const seedOrdReservation = async (source: "daily" | "purchase" | "credits", state: "consumed" | "released", admittedAtSql = "now()") => {
      const gid = randomUUID();
      await db.run(async (tx) => {
        await tx.query(
          "INSERT INTO ai_experience_runtime.reservations(generation_id,attempt,user_id,feature,source,order_id,policy_version,cycle_start,cycle_end,state,admitted_at) VALUES($1,1,$2,'creation',$3,$4,9101,$5::timestamptz,$6::timestamptz,'reserved',now())",
          [gid, buyer2, source, source === "purchase" ? bonusOrdId : null, cycStartOrd, cycEndOrd],
        );
        await tx.query(
          "INSERT INTO public.ai_generation_jobs(id,user_id,project_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,status,image_url,retryable,completed_at) VALUES($1,$2,$3,'product','mock','m1','live','v','{}'::jsonb,$4,'v1',1,'completed','https://img.verify.invalid/ok.png',false,now())",
          [gid, buyer2, randomUUID(), sha256(`ord-res-${gid}`)],
        );
        await tx.query(`UPDATE ai_experience_runtime.reservations SET state=$1, admitted_at=${admittedAtSql} WHERE generation_id=$2`, [state, gid]);
      });
    };
    await seedOrdReservation("daily", "consumed");
    await seedOrdReservation("purchase", "consumed");
    await seedOrdReservation("credits", "consumed");
    await seedOrdReservation("daily", "released");
    // Previous Asia/Shanghai month daily reservation must be excluded
    await seedOrdReservation("daily", "consumed", "(date_trunc('month', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai') - interval '1 second'");
    const qOrd = await db.run((tx) => readConsumerIdentityAiQuota(tx, buyer2));
    assert.equal(qOrd?.monthly_limit, 10);
    assert.equal(qOrd?.monthly_used, 1);
    assert.equal(qOrd?.monthly_remaining, 9);
    // Missing reservations table must return 0 (NOT fallback to plan_key <> 'paid'!)
    await db.run(async (tx) => {
      await tx.query("SAVEPOINT sp_no_res_ord");
      await tx.query("DROP TABLE ai_experience_runtime.reservations CASCADE");
      await tx.query("INSERT INTO public.ai_credit_accounts(user_id,plan_key,available_credits) VALUES($1,'free',5) ON CONFLICT(user_id) DO UPDATE SET plan_key='free'", [buyer2]);
      assert.equal((await readConsumerIdentityAiQuota(tx, buyer2))?.monthly_used, 0);
      await tx.query("UPDATE public.ai_credit_accounts SET plan_key='paid' WHERE user_id=$1", [buyer2]);
      assert.equal((await readConsumerIdentityAiQuota(tx, buyer2))?.monthly_used, 0);
      await tx.query("ROLLBACK TO SAVEPOINT sp_no_res_ord");
    });
    record("ITEM-03-ORD", "ordinary", "Free monthly AI quota (1 free + 1 bonus + 1 paid => 9/10 & no plan_key fallback)", "1 daily + 1 purchase bonus + 1 credits + 1 released + 1 prev-month daily => 1/10 used (9/10 left); missing reservations => 0 under free & paid plan_key");

    // Items 04 & 05 (ordinary): Versioned HMAC rotation + evidence required + audit view + orphan cleanup + account deletion
    const trustRepo = createPostgresTrustGovernanceRepository(db, false);
    const pBuyer = makePrincipal(buyer, "consumer", "普通买家甲");
    const pBuyer2 = makePrincipal(buyer2, "consumer", "普通买家乙");
    const img = validateTrustPrivateImage("id.png", "image/png", PNG_BYTES);
    const upF = await trustRepo.uploadConsumerFile(pBuyer, "id_front", img, randomUUID(), true);
    const upB = await trustRepo.uploadConsumerFile(pBuyer, "id_back", img, randomUUID(), true);
    const idVal = validateChineseIdNumber(buildValidChineseId("44030519950615001"), new Date("2026-12-10T00:00:00Z"));
    const nmVal = validateChineseRealName("陈明辉");
    const bundleV1 = computeChineseIdHashBundle(idVal.normalized);
    assert.equal(bundleV1.keyVersion, "v1");
    await assert.rejects(
      trustRepo.submitRealName(pBuyer, {
        maskedRealName: nmVal.masked, maskedIdNumber: idVal.masked, idNumberHash: bundleV1.currentHash,
        idHashKeyVersion: bundleV1.keyVersion, compatIdHashes: bundleV1.candidateHashes,
        frontFileId: null, backFileId: null, provider: "manual_review", decision: "pending", providerRef: null, rejectReason: null,
      }),
      { code: "REAL_NAME_EVIDENCE_REQUIRED" },
    );
    const subOrd = (await trustRepo.submitRealName(pBuyer, {
      maskedRealName: nmVal.masked, maskedIdNumber: idVal.masked, idNumberHash: bundleV1.currentHash,
      idHashKeyVersion: bundleV1.keyVersion, compatIdHashes: bundleV1.candidateHashes,
      frontFileId: upF.item.id, backFileId: upB.item.id, provider: "manual_review", decision: "pending", providerRef: null, rejectReason: null,
    })) as { identity: { id: string } };
    // Admin read file writes trust.identity_file.view audit
    const readFile = await trustRepo.adminReadFile(adminId, upF.item.id, "identity");
    assert.equal(readFile?.byte_length, PNG_BYTES.byteLength);
    const viewAudits = Number((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.platform_admin_audit_events WHERE action='trust.identity_file.view' AND resource_id=$1", [upF.item.id])).rows[0]!.c);
    assert.equal(viewAudits, 1);
    // Admin approve writes verification_evidence audit
    const appRes = await trustRepo.adminReviewRealName(adminId, subOrd.identity.id, "approve", "普通库核验通过", 1, randomUUID());
    assert.equal(appRes.replayed, false);
    const revAuditMeta = (await db.query<{ metadata: { verification_evidence?: { front_file_id?: string; id_hash_key_version?: string } } }>(
      "SELECT metadata FROM public.platform_admin_audit_events WHERE action='trust.real_name.approve' AND resource_id=$1 ORDER BY created_at DESC LIMIT 1",
      [subOrd.identity.id],
    )).rows[0]?.metadata;
    assert.equal(revAuditMeta?.verification_evidence?.front_file_id, upF.item.id);
    assert.equal(revAuditMeta?.verification_evidence?.id_hash_key_version, "v1");

    // Rotate HMAC key v1 -> v2 and prove buyer2 submitting the SAME ID is STILL blocked via compat_id_hashes!
    process.env.TRUST_ID_HMAC_KEY = SYNTH_HMAC_KEY_V2;
    process.env.TRUST_ID_HMAC_KEY_VERSION = "v2";
    process.env.TRUST_ID_HMAC_PREVIOUS_KEYS = `v1:${SYNTH_HMAC_KEY_V1}`;
    const bundleV2 = computeChineseIdHashBundle(idVal.normalized);
    assert.notEqual(bundleV2.currentHash, bundleV1.currentHash);
    assert.ok(bundleV2.candidateHashes.includes(bundleV1.currentHash));
    const upF2 = await trustRepo.uploadConsumerFile(pBuyer2, "id_front", img, randomUUID(), true);
    const upB2 = await trustRepo.uploadConsumerFile(pBuyer2, "id_back", img, randomUUID(), true);
    await assert.rejects(
      trustRepo.submitRealName(pBuyer2, {
        maskedRealName: nmVal.masked, maskedIdNumber: idVal.masked, idNumberHash: bundleV2.currentHash,
        idHashKeyVersion: bundleV2.keyVersion, compatIdHashes: bundleV2.candidateHashes,
        frontFileId: upF2.item.id, backFileId: upB2.item.id, provider: "manual_review", decision: "pending", providerRef: null, rejectReason: null,
      }),
      { code: "TRUST_ID_ALREADY_BOUND" },
    );
    // Backdate orphan files of buyer2 and verify cleanupOrphanTrustFiles deletes them while keeping buyer1's referenced files
    await db.query("UPDATE public.trust_private_files SET created_at = now() - interval '48 hours' WHERE owner_id = $1", [buyer2]);
    const cleaned = await cleanupOrphanTrustFiles(db, 24);
    assert.equal(cleaned, 2);
    // Account deletion clears buyer1's PII files & identity while preserving redacted audit events
    const delReqId = randomUUID();
    await db.query("UPDATE public.profiles SET account_status='deletion_executing' WHERE id=$1", [buyer]);
    await db.query(
      "INSERT INTO public.account_deletion_requests(id,user_id,subject_hash,status,requested_at,scheduled_for) VALUES($1,$2,$3,'executing',now()-interval '8 days',now()-interval '1 day')",
      [delReqId, buyer, sha256(`del-sub-${buyer}`)],
    );
    await eraseAccountData(db, delReqId, buyer);
    assert.equal((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.user_identity_verifications WHERE user_id=$1", [buyer])).rows[0]!.c, "0");
    assert.equal((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.trust_private_files WHERE owner_id=$1", [buyer])).rows[0]!.c, "0");
    assert.equal((await db.query<{ c: string }>("SELECT count(*)::text c FROM public.platform_admin_audit_events WHERE resource_id=$1", [subOrd.identity.id])).rows[0]!.c, "1");
    record("ITEM-04/05-ORD", "ordinary", "HMAC rotation, evidence gate, view/approve audit, orphan cleanup, account deletion", "v1->v2 compat dedup blocked; view+approve audits recorded; orphan cleanup=2; deletion scrubbed PII & kept audit");

    // Item 06 (ordinary): Fail-closed multi-product link guard (unauthorized 403, missing schema 503, 0-product allowed)
    await assert.rejects(
      db.run((tx) => assertConsumerCanLinkProducts(tx, buyer2, [prod1])),
      { code: "PRODUCT_LINK_UNAUTHORIZED" },
    );
    // Multi-product where owner1 owns prod1 (allowed) but NOT prod2 (unauthorized) -> whole publish blocked 403!
    await assert.rejects(
      db.run((tx) => assertConsumerCanLinkProducts(tx, owner1, [prod1, prod2])),
      { code: "PRODUCT_LINK_UNAUTHORIZED" },
    );
    // Simulate missing governance table inside a savepoint -> 503 fail-closed, while 0-product still passes!
    await db.run(async (tx) => {
      await tx.query("SAVEPOINT sp_missing_gov");
      await tx.query("DROP TABLE public.store_product_link_policies CASCADE");
      await assert.rejects(
        assertConsumerCanLinkProducts(tx, owner1, [prod1]),
        { code: "PRODUCT_LINK_GOVERNANCE_UNAVAILABLE" },
      );
      await assertConsumerCanLinkProducts(tx, owner1, []);
      await tx.query("ROLLBACK TO SAVEPOINT sp_missing_gov");
    });
    // After dependency restored, original intent succeeds!
    await db.run((tx) => assertConsumerCanLinkProducts(tx, owner1, [prod1]));
    record("ITEM-06-ORD", "ordinary", "Fail-closed product link governance (unauthorized 403 & missing schema 503)", "unauthorized & partial multi-item rejected 403; missing table rejected 503 while 0-product passed; restored retry succeeded");

    // Item 07 (ordinary): Keyset pagination >50 works & >100 authorizations with tied timestamps & mid-page insert
    const linkRepo = createPostgresProductLinkGovernanceRepository(db, false);
    const pOwner1 = makePrincipal(owner1, "store", "普通店主甲");
    const pOwner2 = makePrincipal(owner2, "store", "普通店主乙");
    const tiedTs = "2026-12-09T12:00:00.000000Z";
    const workIds: string[] = [];
    for (let i = 0; i < 55; i += 1) {
      const wid = randomUUID();
      workIds.push(wid);
      await db.query(
        "INSERT INTO public.creation_projects(id,user_id,title,public_title,public_body,visibility,publication_status,related_product_ids,published_at) VALUES($1,$2,$3,$3,'body','public','published',ARRAY[$4::uuid],$5::timestamptz)",
        [wid, creator, i === 50 ? "目标第51条作品-FINDME" : `批量关联作品-${i}`, prod1, i < 10 ? tiedTs : new Date(Date.now() - i * 1000).toISOString()],
      );
    }
    const seenWorks = new Set<string>();
    let wCursor: string | null = null;
    let wPages = 0;
    do {
      const page = await linkRepo.listStoreLinkedCreations(pOwner1, {
        q: "",
        limit: 20,
        cursor: wCursor ? decodeProductLinkCursor(wCursor) : null,
      });
      for (const item of page.items) {
        assert.equal(seenWorks.has(item.creation_id), false, "Duplicate creation across cursor pages");
        seenWorks.add(item.creation_id);
      }
      if (wPages === 0) {
        // Insert a newer work mid-pagination to verify zero duplicates!
        await db.query(
          "INSERT INTO public.creation_projects(id,user_id,title,public_title,public_body,visibility,publication_status,related_product_ids,published_at) VALUES($1,$2,'中途新发布','中途新发布','body','public','published',ARRAY[$3::uuid],now()+interval '10 seconds')",
          [randomUUID(), creator, prod1],
        );
      }
      wCursor = page.next_cursor;
      wPages += 1;
    } while (wCursor && wPages < 10);
    assert.equal(seenWorks.size, 55);
    const searchedWork = await linkRepo.listStoreLinkedCreations(pOwner1, { q: "FINDME", limit: 10, cursor: null });
    assert.equal(searchedWork.items.length, 1);
    const crossStoreWorks = await linkRepo.listStoreLinkedCreations(pOwner2, { q: "FINDME", limit: 10, cursor: null });
    assert.equal(crossStoreWorks.items.length, 0);

    for (let i = 0; i < 105; i += 1) {
      const uid = randomUUID();
      await db.query(
        "INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,'https://verify.invalid/app','consumer',$2,'active')",
        [uid, i === 100 ? "第101位创作者-FIND101" : `申请者-${i}`],
      );
      await db.query(
        "INSERT INTO public.store_product_link_authorizations(id,store_id,product_id,scope,creator_user_id,status,note,created_at) VALUES($1,$2,$3,'product',$4,'pending',$5,$6::timestamptz)",
        [randomUUID(), store1, prod1, uid, `note-${i}`, i < 10 ? tiedTs : new Date(Date.now() - i * 1000).toISOString()],
      );
    }
    const seenAuth = new Set<string>();
    let aCursor: string | null = null;
    let aPages = 0;
    do {
      const page = await linkRepo.listStoreLinkAuthorizations(pOwner1, {
        status: "pending",
        q: "",
        limit: 30,
        cursor: aCursor ? decodeProductLinkCursor(aCursor) : null,
      });
      for (const item of page.items) {
        assert.equal(seenAuth.has(item.id), false, "Duplicate auth across cursor pages");
        seenAuth.add(item.id);
      }
      aCursor = page.next_cursor;
      aPages += 1;
    } while (aCursor && aPages < 10);
    assert.equal(seenAuth.size, 105);
    const searchedAuth = await linkRepo.listStoreLinkAuthorizations(pOwner1, { status: "pending", q: "FIND101", limit: 10, cursor: null });
    assert.equal(searchedAuth.items.length, 1);
    const crossStoreAuth = await linkRepo.listStoreLinkAuthorizations(pOwner2, { status: "all", q: "FIND101", limit: 10, cursor: null });
    assert.equal(crossStoreAuth.items.length, 0);
    record("ITEM-07-ORD", "ordinary", "Keyset pagination >50 creations & >100 auths + search + store isolation", "55 creations & 105 auths paged with 0 dupes (tied timestamps + mid-page insert), FINDME/FIND101 located, store2=0");

    // Item 10 (ordinary): Order-independent 4-entry settlement ledger + uncompleted refund excluded
    const settleRepo = createPostgresSettlementRepository(db, false);
    const seedRefunded = async (completed: boolean, alreadyRefundedBeforeMat: boolean) => {
      const oid = randomUUID(), fid = randomUUID(), pid = randomUUID(), asId = randomUUID(), refId = randomUUID();
      const st = alreadyRefundedBeforeMat ? "refunded" : (completed ? "completed" : "paid");
      await db.query(
        "INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at,completed_at) VALUES($1,$2,$3,$4,$5,100,100,'CNY',$6,repeat('1',64),now()-interval '2 days',CASE WHEN $7 THEN now()-interval '1 day' ELSE NULL END)",
        [oid, `OD-S10-${oid.slice(0, 6)}`, buyer2, st, alreadyRefundedBeforeMat ? "refunded" : "paid", randomUUID(), completed],
      );
      await db.query(
        "INSERT INTO public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal,completed_at) VALUES($1,$2,$3,'普通甲店',$4,100,CASE WHEN $5 THEN now()-interval '1 day' ELSE NULL END)",
        [fid, oid, store1, st, completed],
      );
      await db.query(
        "INSERT INTO public.payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status,completed_at) VALUES($1,$2,'alipay',$3,100,10000,'CNY',$4,now()-interval '2 days')",
        [pid, oid, `ali-s10-${pid.slice(0, 8)}`, alreadyRefundedBeforeMat ? "refunded" : "succeeded"],
      );
      const addRefund = async () => {
        await db.query("UPDATE public.order_fulfillments SET status='refunded' WHERE id=$1", [fid]);
        await db.query("UPDATE public.orders SET status='refunded', payment_status='refunded' WHERE id=$1", [oid]);
        await db.query(
          "INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount,refund_confirmed_at,resolved_at) VALUES($1,$2,$3,$4,$5,$6,'refund_only','refund_confirmed','test','item10',100,100,now(),now())",
          [asId, `AS-S10-${asId.slice(0, 6)}`, oid, fid, buyer2, store1],
        );
        await db.query(
          "INSERT INTO public.payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,completed_at) VALUES($1,$2,$3,$4,$5,'alipay',100,'CNY','succeeded',now())",
          [refId, `RF-S10-${refId.slice(0, 6)}`, asId, oid, pid],
        );
      };
      if (alreadyRefundedBeforeMat) await addRefund();
      return { fid, addRefund };
    };
    const seqA = await seedRefunded(true, false);
    await settleRepo.merchantReport(owner1, { currency: "CNY", entryLimit: 50, batchLimit: 10 });
    await seqA.addRefund();
    const seqB = await seedRefunded(true, true);
    const seqUncomp = await seedRefunded(false, true);
    // Run materialize twice to prove idempotency
    await settleRepo.merchantReport(owner1, { currency: "CNY", entryLimit: 50, batchLimit: 10 });
    await settleRepo.merchantReport(owner1, { currency: "CNY", entryLimit: 50, batchLimit: 10 });

    const fetchLedger = async (fid: string) => (await db.query<{ entry_type: string; amount: string }>(
      "SELECT entry_type, amount::text FROM public.store_settlement_entries WHERE fulfillment_id=$1 ORDER BY entry_type",
      [fid],
    )).rows;
    const ledA = await fetchLedger(seqA.fid);
    const ledB = await fetchLedger(seqB.fid);
    const ledU = await fetchLedger(seqUncomp.fid);
    assert.deepEqual(ledA, [
      { entry_type: "commission", amount: "-5.00" },
      { entry_type: "commission_refund", amount: "5.00" },
      { entry_type: "refund", amount: "-100.00" },
      { entry_type: "sale", amount: "100.00" },
    ]);
    assert.deepEqual(ledB, ledA, "Refund-before-materialize MUST match materialize-before-refund");
    assert.deepEqual(ledU, [], "Uncompleted refund MUST produce 0 settlement entries");
    record("ITEM-10-ORD", "ordinary", "Order-independent 4-entry settlement ledger", "Order A == Order B (4 entries: sale +100, comm -5, refund -100, comm_refund +5, net 0); uncompleted=0 entries");
  } finally {
    if (prevSync === undefined) delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    else process.env.WEB_CONSUMER_IDENTITY_SYNC = prevSync;
    if (prevKey === undefined) delete process.env.TRUST_ID_HMAC_KEY;
    else process.env.TRUST_ID_HMAC_KEY = prevKey;
    if (prevVer === undefined) delete process.env.TRUST_ID_HMAC_KEY_VERSION;
    else process.env.TRUST_ID_HMAC_KEY_VERSION = prevVer;
    if (prevPrevKeys === undefined) delete process.env.TRUST_ID_HMAC_PREVIOUS_KEYS;
    else process.env.TRUST_ID_HMAC_PREVIOUS_KEYS = prevPrevKeys;
    await db.close();
  }
}

async function runNoOrderReviewsSuite(noRevDbName: string) {
  console.log(`\n=== PART 2: DB Without order_item_reviews (${noRevDbName}) ===`);
  const varsNoRev = defaultVars(noRevDbName);
  for (const f of [
    "ops/consumer-web-runtime-20261206/install-web-consumer-identity.sql",
    "ops/consumer-web-runtime-20261206/install-web-read-paths.sql",
    "ops/consumer-web-runtime-20261206/install-web-consumer-actions.sql",
    "ops/consumer-web-runtime-20261206/install-web-consumer-checkout.sql",
    "ops/consumer-permissions-20261207/checkout-intent-lock.sql",
    "ops/consumer-web-runtime-20261206/install-web-consumer-receipts.sql",
    "ops/consumer-web-runtime-20261206/install-web-member-messages.sql",
    "ops/consumer-web-runtime-20261206/install-agent-scheduler.sql",
    "ops/consumer-web-runtime-20261206/install-agent-web-media.sql",
    "ops/consumer-web-runtime-20261206/install-agent-web-drafts.sql",
    "ops/consumer-web-runtime-20261206/install-agent-job-operations.sql",
    "ops/consumer-web-runtime-20261206/install-agent-execution.sql",
    "ops/consumer-web-runtime-20261206/install-personal-vehicle-preview.sql",
    "ops/consumer-web-runtime-20261206/install-personal-photo-upload.sql",
    "ops/consumer-web-runtime-20261206/install-designer-admission.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-sessions.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-dialogue.sql",
    "ops/consumer-web-runtime-20261206/install-designer-continuation-input.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-generation.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-results.sql",
    "ops/consumer-web-runtime-20261206/install-designer-consumer-task-read.sql",
    "ops/consumer-web-runtime-20261206/install-management-book-reads.sql",
  ]) {
    runPsql(noRevDbName, readWorktreeFile(f), varsNoRev, `no_rev:${f}`);
  }
  runPsql(noRevDbName, "CREATE SCHEMA IF NOT EXISTS ido_consumer_writes; COMMENT ON SCHEMA ido_consumer_writes IS 'ido-consumer-writes-v1';", {}, "no_rev:writes");
  runPsql(noRevDbName, "DO $$ BEGIN IF to_regclass('public.order_item_reviews') IS NOT NULL THEN RAISE EXCEPTION 'expected absent'; END IF; END $$;", {}, "no_rev:assert_absent");
  runPsql(noRevDbName, readWorktreeFile("ops/consumer-permissions-20261207/install.sql"), varsNoRev, "no_rev:install#1");
  runPsql(noRevDbName, readWorktreeFile("ops/consumer-permissions-20261207/install.sql"), varsNoRev, "no_rev:install#2");
  const admin = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, noRevDbName) });
  const mgmt = createPostgresDatabase({ connectionString: connUrl(ROLES.management, noRevDbName) });
  try {
    assert.equal((await mgmt.query<{ d: unknown }>("SELECT ido_platform_book.dashboard() AS d")).rows[0]!.d, null);
    const sa = randomUUID();
    await admin.query("INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,'https://verify.invalid/platform','platform','SA','active')", [sa]);
    await admin.query("INSERT INTO public.management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,status) VALUES($1::uuid,'platform',$1::text,'https://verify.invalid/platform','SA','active')", [sa]);
    await admin.query("INSERT INTO public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES($1::uuid,'super_admin','active',$1::uuid,'verify')", [sa]);
    const report = await mgmt.run(async (tx) => {
      await setMgmtSession(tx, sa, "platform", "platform.dashboard.read");
      return (await tx.query<{ d: { pending_order_reviews: number } }>("SELECT ido_platform_book.dashboard() AS d")).rows[0]!.d;
    });
    assert.equal(report.pending_order_reviews, 0);
    record("P1-08-NO-REV", "upgrade", "install.sql idempotent & dashboard() without order_item_reviews", "install.sql applied 2x cleanly; dashboard().pending_order_reviews=0");
  } finally {
    await Promise.all([mgmt.close(), admin.close()]);
  }
}

async function runRestrictedSuite(dbName: string) {
  console.log(`\n=== PART 4: Restricted-Role Full Assertions (${dbName}) ===`);
  const admin = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, dbName) });
  const web = createPostgresDatabase({ connectionString: connUrl(ROLES.web, dbName) });
  const mgmt = createPostgresDatabase({ connectionString: connUrl(ROLES.management, dbName) });
  const ops = createPostgresDatabase({ connectionString: connUrl(ROLES.operations, dbName) });
  const pay = createPostgresDatabase({ connectionString: connUrl(ROLES.payment, dbName) });
  const aiWorker = createPostgresDatabase({ connectionString: connUrl(ROLES.aiWorker, dbName) });

  const prevSync = process.env.WEB_CONSUMER_IDENTITY_SYNC;
  const prevKey = process.env.TRUST_ID_HMAC_KEY;
  const prevVer = process.env.TRUST_ID_HMAC_KEY_VERSION;
  const prevPrevKeys = process.env.TRUST_ID_HMAC_PREVIOUS_KEYS;
  process.env.WEB_CONSUMER_IDENTITY_SYNC = "restricted-v1";
  process.env.TRUST_ID_HMAC_KEY = SYNTH_HMAC_KEY_V1;
  process.env.TRUST_ID_HMAC_KEY_VERSION = "v1";
  delete process.env.TRUST_ID_HMAC_PREVIOUS_KEYS;

  try {
    // Verify EVERY restricted business role is NOSUPERUSER + NOBYPASSRLS
    const roleAudit = (await admin.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ANY($1::text[]) ORDER BY rolname",
      [Object.values(ROLES)],
    )).rows;
    assert.equal(roleAudit.length, Object.values(ROLES).length);
    for (const r of roleAudit) {
      assert.equal(r.rolsuper, false, `${r.rolname} must have rolsuper=false`);
      assert.equal(r.rolbypassrls, false, `${r.rolname} must have rolbypassrls=false`);
    }
    record("RBAC-ROLES", "restricted", "All 7 restricted business roles verified non-super & NOBYPASSRLS", roleAudit.map((r) => `${r.rolname}(super=${r.rolsuper},bypassrls=${r.rolbypassrls})`).join(", "));

    // P1-01 + Item 02: 3 non-ambiguous request_refund signatures (6/7/8-arg, pronargdefaults=0, PUBLIC=false, web=true)
    const refundSigs = (await admin.query<{ args: string; pronargs: number; def_args: number; web_exec: boolean; pub_exec: boolean }>(`
      SELECT pg_get_function_identity_arguments(p.oid) AS args, p.pronargs, p.pronargdefaults AS def_args,
             has_function_privilege('${ROLES.web}', p.oid, 'EXECUTE') AS web_exec,
             has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'ido_after_sale' AND p.proname = 'request_refund'
      ORDER BY p.pronargs
    `)).rows;
    assert.deepEqual(refundSigs.map((r) => r.pronargs), [6, 7, 8]);
    assert.ok(refundSigs.every((r) => r.def_args === 0 && r.web_exec && !r.pub_exec));
    record("P1-01", "restricted", "request_refund overload cleanup (6/7/8-arg)", "3 non-ambiguous overloads, pronargdefaults=0, PUBLIC=false, web=true");

    // P1-06: payment_role column privilege shrink on after_sale_events
    assert.equal((await admin.query<{ p: boolean }>(`SELECT has_column_privilege('${ROLES.payment}', 'public.after_sale_events', 'note', 'SELECT') AS p`)).rows[0]!.p, false);
    assert.equal((await admin.query<{ p: boolean }>(`SELECT has_column_privilege('${ROLES.payment}', 'public.after_sale_events', 'evidence', 'SELECT') AS p`)).rows[0]!.p, false);
    await assert.rejects(pay.query("SELECT note FROM public.after_sale_events LIMIT 1"), { code: "42501" });
    record("P1-06", "restricted", "payment_role privilege shrink", "SELECT(note,evidence)=false & direct query rejected 42501");

    // Seed core synthetic actors, stores, products
    const buyer = randomUUID(), stranger = randomUUID(), cleanBuyer = randomUUID();
    const storeOwner1 = randomUUID(), storeOwner2 = randomUUID();
    const store1 = randomUUID(), store2 = randomUUID();
    const storeStaff1 = randomUUID(), storeStaff2 = randomUUID();
    const adminSuper = randomUUID(), adminMerchRev = randomUUID(), adminAuditor = randomUUID(), adminAiOp = randomUUID(), adminOrderOp = randomUUID(), adminFinOp = randomUUID();
    const categoryId = randomUUID(), prod1 = randomUUID(), prod2 = randomUUID();
    const varActive = randomUUID(), varPausedTest = randomUUID(), varOtherStore = randomUUID();
    const addressId = randomUUID(), addrOwner1 = randomUUID();
    const pv1 = randomUUID(), pv2 = randomUUID();

    for (const [id, name, domain] of [
      [buyer, "测试买家", "consumer"],
      [stranger, "陌生买家", "consumer"],
      [cleanBuyer, "独立买家", "consumer"],
      [storeOwner1, "店主甲", "consumer"],
      [storeOwner2, "店主乙", "consumer"],
      [storeStaff1, "店铺客服甲", "store"],
      [storeStaff2, "店铺客服乙", "store"],
      [adminSuper, "超管", "platform"],
      [adminMerchRev, "商审员", "platform"],
      [adminAuditor, "审计员", "platform"],
      [adminAiOp, "AI运营", "platform"],
      [adminOrderOp, "订单只读运营", "platform"],
      [adminFinOp, "财务售后只读", "platform"],
    ] as const) {
      await admin.query(
        "INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,$2,$3,$4,'active')",
        [id, `https://verify.invalid/${domain === "consumer" ? "app" : domain}`, domain, name],
      );
    }
    await admin.query(
      "INSERT INTO public.account_roles(user_id,role,active,source) VALUES($1,'consumer',true,'v'),($2,'consumer',true,'v'),($3,'consumer',true,'v'),($4,'consumer',true,'v')",
      [buyer, stranger, cleanBuyer, storeOwner1],
    );
    const validUscc = buildValidUscc("91440300MA5D77889");
    await admin.query(
      `INSERT INTO public.stores(id,owner_id,name,slug,store_type,status,commission_rate,settlement_delay_days,qualification_type,qualification_number,qualification_expires_at,application)
       VALUES ($1,$2,'甲店',$3,'merchant','active',0.05,0,'营业执照',$4::text,now()+interval '1 year','{"return_address":{"recipient":"甲仓","phone":"13800000001","address":"深圳市南山区测试路1号"}}'::jsonb),
              ($5,$6,'乙店',$7,'merchant','active',0.08,0,'营业执照',$4::text,now()+interval '1 year','{"return_address":{"recipient":"乙仓","phone":"13800000002","address":"深圳市福田区测试路2号"}}'::jsonb)`,
      [store1, storeOwner1, `s1-${store1.slice(0, 8)}`, validUscc, store2, storeOwner2, `s2-${store2.slice(0, 8)}`],
    );
    for (const [id, domain, name, sid] of [
      [storeStaff1, "store", "店铺客服甲", store1],
      [storeStaff2, "store", "店铺客服乙", store2],
      [adminSuper, "platform", "超管", null],
      [adminMerchRev, "platform", "商审员", null],
      [adminAuditor, "platform", "审计员", null],
      [adminAiOp, "platform", "AI运营", null],
      [adminOrderOp, "platform", "订单只读运营", null],
      [adminFinOp, "platform", "财务售后只读", null],
    ] as const) {
      await admin.query(
        "INSERT INTO public.management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id,status) VALUES($1::uuid,$2,$1::text,$3,$4,$5::uuid,'active')",
        [id, domain, `https://verify.invalid/${domain}`, name, sid],
      );
    }
    for (const [id, role] of [
      [adminSuper, "super_admin"],
      [adminMerchRev, "merchant_reviewer"],
      [adminAuditor, "auditor"],
      [adminAiOp, "ai_operator"],
      [adminOrderOp, "order_operator"],
      [adminFinOp, "finance_operator"],
    ] as const) {
      await admin.query(
        "INSERT INTO public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES($1,$2,'active',$3,'verify')",
        [id, role, adminSuper],
      );
    }
    await admin.query("INSERT INTO public.product_categories(id,name,slug,allows_products,status) VALUES($1,'测试类目',$2,true,'active')", [categoryId, `cat-${categoryId.slice(0, 8)}`]);
    await admin.query(
      `INSERT INTO public.products(id,store_id,category_id,sku,name,category,description,cover_url,base_price,price_version,status,customizable,brand_rights_current,ip_rights_current)
       VALUES ($1,$2,$3,'SKU-P1','冲锋衣','测试类目','防风防水','https://cdn.verify.invalid/cover.png',100,$4,'active',true,true,true),
              ($5,$6,$3,'SKU-P2','乙店商品','测试类目','说明','https://cdn.verify.invalid/c2.png',50,$7,'active',true,true,true)`,
      [prod1, store1, categoryId, pv1, prod2, store2, pv2],
    );
    const skuPhotoPath = `/api/products/${prod1}/photos/sku-only-photo.png`;
    await admin.query(
      `INSERT INTO public.product_variants(id,product_id,name,sku,image_url,attributes,price,price_version,stock,low_stock_threshold,manufacturing_spec)
       VALUES ($1,$2,'黑色 M','V-BLK-M',$3,'{"color":"黑","size":"M"}'::jsonb,100,$4,5,2,'{}'::jsonb),
              ($5,$2,'限量 1 件','V-LAST-1',null,'{"color":"红","size":"L"}'::jsonb,100,$4,1,1,'{}'::jsonb),
              ($6,$7,'乙店规格','V-S2',null,'{"color":"蓝"}'::jsonb,50,$8,10,1,'{}'::jsonb)`,
      [varActive, prod1, skuPhotoPath, pv1, varPausedTest, varOtherStore, prod2, pv2],
    );
    await admin.query(
      "INSERT INTO public.addresses(id,user_id,recipient,phone,province,city,district,detail,is_default) VALUES($1,$2,'收件人','13800001111','广东省','深圳市','南山区','科技园1号',true),($3,$4,'店主收件','13800002222','广东省','深圳市','南山区','科技园2号',true)",
      [addressId, buyer, addrOwner1, storeOwner1],
    );

    // P0-01: Restricted buyer checkout -> cancel_pending -> stock restore + replay + stranger rejected
    const placePayload = (variantId: string, quantity: number, addr = addressId) => JSON.stringify({
      source: "direct",
      addressId: addr,
      items: [{ product_id: prod1, variant_id: variantId, quantity, expected_price_version: pv1, customization: {} }],
    });
    const placedOrderId = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ order_id: string }>("SELECT order_id FROM ido_consumer_checkout.place($1::jsonb,$2,$3)", [placePayload(varActive, 2), randomUUID(), sha256("place1")])).rows[0]!.order_id;
    });
    assert.equal((await admin.query<{ stock: number }>("SELECT stock FROM public.product_variants WHERE id=$1", [varActive])).rows[0]!.stock, 3);
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [stranger]);
      await tx.query("SELECT * FROM ido_consumer_checkout.cancel_pending($1,$2,$3,$4)", [placedOrderId, randomUUID(), sha256("stranger-cancel"), "not mine"]);
    }), { code: "P4213" });
    const ck = randomUUID(), cfp = sha256("cancel1");
    const cr1 = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ order_id: string; replayed: boolean }>("SELECT * FROM ido_consumer_checkout.cancel_pending($1,$2,$3,$4)", [placedOrderId, ck, cfp, "拍错了"])).rows[0]!;
    });
    const cr2 = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ order_id: string; replayed: boolean }>("SELECT * FROM ido_consumer_checkout.cancel_pending($1,$2,$3,$4)", [placedOrderId, ck, cfp, "拍错了"])).rows[0]!;
    });
    assert.equal(cr1.replayed, false);
    assert.equal(cr2.replayed, true);
    assert.equal((await admin.query<{ stock: number }>("SELECT stock FROM public.product_variants WHERE id=$1", [varActive])).rows[0]!.stock, 5);
    record("P0-01", "restricted", "Restricted buyer unpaid cancel", "stock 5->3->5, replay=true, stranger=P4213");

    // P0-02: Paused SKU blocked even after stock restore
    const pauseOrder1 = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ order_id: string }>("SELECT order_id FROM ido_consumer_checkout.place($1::jsonb,$2,$3)", [placePayload(varPausedTest, 1), randomUUID(), sha256("p1")])).rows[0]!.order_id;
    });
    const pausedUpdatedAt = (await admin.query<{ u: string }>("SELECT to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS u FROM public.product_variants WHERE id=$1", [varPausedTest])).rows[0]!.u;
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.variants.manage");
      const r = (await tx.query<{ outcome: string }>(
        "SELECT outcome FROM ido_store_catalog.change_variants($1,$2,$3,$4,$5,$6,$7,$8)",
        ["variant.update", prod1, varPausedTest, pausedUpdatedAt, randomUUID(), sha256("pv"), sha256("pv"), JSON.stringify([{
          name: "限量 1 件", sku: "V-LAST-1", barcode: null, image_url: null, attributes: { color: "红", size: "L" },
          price: 100, stock: 0, low_stock_threshold: 1, weight_grams: null, manufacturing_spec: { sale_paused: true },
        }])],
      )).rows[0]!;
      assert.equal(r.outcome, "ok");
    });
    await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      await tx.query("SELECT * FROM ido_consumer_checkout.cancel_pending($1,$2,$3,$4)", [pauseOrder1, randomUUID(), sha256("cp1"), "expire"]);
    });
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      await tx.query("SELECT order_id FROM ido_consumer_checkout.place($1::jsonb,$2,$3)", [placePayload(varPausedTest, 1), randomUUID(), sha256("p2")]);
    }), { code: "P4206" });
    record("P0-02", "restricted", "Paused SKU blocked after stock restore", "stock restored 0->1 while paused -> 2nd checkout rejected P4206");

    // Helper for paid orders
    const makePaidOrder = async (amount: number, targetStore: string, targetProd: string, targetVar: string, status: "paid" | "shipped" | "completed" = "shipped", targetBuyer = buyer) => {
      const oid = randomUUID(), fid = randomUUID(), oiid = randomUUID(), pid = randomUUID();
      await admin.query(
        `INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at,completed_at)
         VALUES($1,$2,$3,$4,'paid',$5,$5,'CNY',$6,repeat('b',64),now(),CASE WHEN $4='completed' THEN now() ELSE NULL END)`,
        [oid, `OD-${oid.slice(0, 8)}`, targetBuyer, status, amount, randomUUID()],
      );
      await admin.query(
        `INSERT INTO public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal,tracking_carrier,tracking_no,completed_at)
         VALUES($1,$2,$3,$4,$5,$6,'顺丰速运','SF123456789',CASE WHEN $5='completed' THEN now() ELSE NULL END)`,
        [fid, oid, targetStore, targetStore === store1 ? "甲店" : "乙店", status, amount],
      );
      await admin.query(
        `INSERT INTO public.order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version,customization)
         VALUES($1,$2,$3,$4,$5,$6,'测试商品','SKU-1',$7,1,$7,$8,'{"note":"左胸刺绣"}'::jsonb)`,
        [oiid, oid, fid, targetProd, targetVar, targetStore, amount, pv1],
      );
      const provId = `2021000000000001:2088000000000001:${pid.replaceAll("-", "")}`;
      await admin.query(
        `INSERT INTO public.payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status,idempotency_key,request_fingerprint,completed_at)
         VALUES($1,$2,'alipay',$3,$4,$5,'CNY','succeeded',$6,repeat('c',64),now())`,
        [pid, oid, provId, amount, Math.round(amount * 100), randomUUID()],
      );
      return { oid, fid, oiid, pid, provId };
    };

    const stageEvidence = async (targetBuyer: string, fid: string, bytes = PNG_BYTES, name = "ev.png") => web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [targetBuyer]);
      return (await tx.query<{ outcome: string; item: { id: string } }>(
        "SELECT * FROM ido_after_sale.buyer_stage_evidence($1,$2,$3,$4,$5,$6,$7,$8)",
        [fid, name, "image/png", bytes.byteLength, sha256(bytes), bytes, randomUUID(), sha256(`stg-${fid}-${name}-${randomUUID()}`)],
      )).rows[0]!.item.id;
    });

    // Item 02 (restricted): New client explicit empty [] rejected AFTER_SALE_EVIDENCE_REQUIRED (0 rows); legacy omitted/6-arg enters hidden awaiting_consumer until photo #1 promotes to pending_merchant; staged + 8-arg atomic succeeds; unshipped paid allows 0 photos
    const ordA = await makePaidOrder(100, store1, prod1, varActive, "shipped");
    const noEvRes = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ case_id: string | null; outcome: string }>(
        "SELECT * FROM ido_after_sale.request_refund($1,$2,$3,$4,$5,$6,$7,$8::uuid[])",
        [ordA.fid, "quality_issue", "新端无图测试", {}, randomUUID(), sha256("no-img-shipped"), "refund_only", []],
      )).rows[0]!;
    });
    assert.equal(noEvRes.case_id, null);
    assert.equal(noEvRes.outcome, "AFTER_SALE_EVIDENCE_REQUIRED");
    assert.equal((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.after_sale_requests WHERE fulfillment_id=$1", [ordA.fid])).rows[0]!.c, "0");

    // Legacy installed client (6-arg / NULL::uuid[]) on shipped fulfillment -> awaiting_consumer hidden from merchant/platform until first buyer_upload_evidence!
    const ordLegacy = await makePaidOrder(100, store1, prod1, varActive, "shipped", cleanBuyer);
    const legRes = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [cleanBuyer]);
      return (await tx.query<{ case_id: string; outcome: string }>(
        "SELECT * FROM ido_after_sale.request_refund($1,$2,$3,$4,$5,$6)",
        [ordLegacy.fid, "quality_issue", "旧端已发货先建单", {}, randomUUID(), sha256("legacy-shipped-res")],
      )).rows[0]!;
    });
    assert.equal(legRes.outcome, "created");
    const legCaseId = legRes.case_id;
    assert.equal((await admin.query<{ status: string }>("SELECT status FROM public.after_sale_requests WHERE id=$1", [legCaseId])).rows[0]!.status, "awaiting_consumer");
    assert.equal((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.commerce_outbox WHERE aggregate_id=$1 AND event_type='after_sale.created'", [legCaseId])).rows[0]!.c, "0");
    await mgmt.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.orders");
      assert.equal((await tx.query("SELECT id FROM ido_store_book.after_sale_cases WHERE id=$1", [legCaseId])).rows.length, 0);
      await setMgmtSession(tx, adminSuper, "platform", "platform.after_sales.read");
      assert.equal((await tx.query("SELECT id FROM ido_platform_book.after_sale_cases WHERE id=$1", [legCaseId])).rows.length, 0);
      assert.equal((await tx.query("SELECT id FROM ido_platform_book.order_after_sale_summaries WHERE id=$1", [legCaseId])).rows.length, 0);
    });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.fulfillment.manage");
      const revHidden = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_after_sale.review_case($1,'accept','不可见','{}'::jsonb,null,$2,$3,false,'{}'::jsonb,2000)", [legCaseId, randomUUID(), sha256("rev-hidden")])).rows[0]!;
      assert.equal(revHidden.outcome, "missing");
    });
    await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [cleanBuyer]);
      const suppBlocked = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_after_sale.buyer_action($1,'supplement','无图补交','{}'::jsonb,'{}'::jsonb,$2,$3)", [legCaseId, randomUUID(), sha256("supp-blk")])).rows[0]!;
      assert.equal(suppBlocked.outcome, "evidence_required");
      const up1 = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_after_sale.buyer_upload_evidence($1,$2,$3,$4,$5,$6,$7,$8)", [legCaseId, "leg1.png", "image/png", PNG_BYTES.byteLength, sha256(PNG_BYTES), PNG_BYTES, randomUUID(), sha256("leg-up1")])).rows[0]!;
      assert.equal(up1.outcome, "created");
    });
    assert.equal((await admin.query<{ status: string }>("SELECT status FROM public.after_sale_requests WHERE id=$1", [legCaseId])).rows[0]!.status, "pending_merchant");
    assert.equal((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.commerce_outbox WHERE aggregate_id=$1 AND event_type='after_sale.created'", [legCaseId])).rows[0]!.c, "1");
    await mgmt.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.orders");
      assert.equal((await tx.query("SELECT id FROM ido_store_book.after_sale_cases WHERE id=$1", [legCaseId])).rows.length, 1);
      await setMgmtSession(tx, adminSuper, "platform", "platform.after_sales.read");
      assert.equal((await tx.query("SELECT id FROM ido_platform_book.after_sale_cases WHERE id=$1", [legCaseId])).rows.length, 1);
    });
    await admin.query("UPDATE public.after_sale_requests SET status='withdrawn', resolved_at=now() WHERE id=$1", [legCaseId]);

    // Stranger cannot stage or list evidence on buyer's fulfillment
    const strangerStage = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [stranger]);
      return (await tx.query<{ outcome: string; item: unknown }>(
        "SELECT * FROM ido_after_sale.buyer_stage_evidence($1,$2,$3,$4,$5,$6,$7,$8)",
        [ordA.fid, "bad.png", "image/png", PNG_BYTES.byteLength, sha256(PNG_BYTES), PNG_BYTES, randomUUID(), sha256("stranger-stg")],
      )).rows[0]!;
    });
    assert.equal(strangerStage.outcome, "missing");
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [stranger]);
      await tx.query("SELECT * FROM ido_after_sale.buyer_list_staged_evidence($1)", [ordA.fid]);
    }), { code: "P4304" });

    const stgA1 = await stageEvidence(buyer, ordA.fid, PNG_BYTES, "staged1.png");
    const caseA = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ case_id: string; outcome: string }>(
        "SELECT * FROM ido_after_sale.request_refund($1,$2,$3,$4,$5,$6,$7,$8::uuid[])",
        [ordA.fid, "quality_issue", "八参暂存图原子退款申请", { _awaiting_initial_evidence: true, buyer_note: "spoof-check" }, randomUUID(), sha256("r8-a"), "refund_only", [stgA1]],
      )).rows[0]!;
    });
    assert.equal(caseA.outcome, "created");
    const caseAId = caseA.case_id;
    // Restricted DB must strip user-supplied _awaiting_initial_evidence so normal cases cannot be hidden from merchant/platform queues!
    const storedEvA = (await admin.query<{ ev: Record<string, unknown> }>("SELECT consumer_evidence AS ev FROM public.after_sale_requests WHERE id=$1", [caseAId])).rows[0]!.ev;
    assert.equal("_awaiting_initial_evidence" in storedEvA, false, "Restricted SQL must strip client _awaiting_initial_evidence");
    assert.equal(storedEvA.buyer_note, "spoof-check");
    await mgmt.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.orders");
      assert.equal((await tx.query("SELECT id FROM ido_store_book.after_sale_cases WHERE id=$1", [caseAId])).rows.length, 1);
      await setMgmtSession(tx, adminSuper, "platform", "platform.after_sales.read");
      assert.equal((await tx.query("SELECT id FROM ido_platform_book.after_sale_cases WHERE id=$1", [caseAId])).rows.length, 1);
    });
    assert.equal((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.after_sale_evidence WHERE request_id=$1", [caseAId])).rows[0]!.c, "1");
    assert.equal((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.after_sale_staged_evidence WHERE id=$1", [stgA1])).rows[0]!.c, "0");

    // Unshipped paid order allows legacy 6-arg without staged photos
    const ordUnshipped = await makePaidOrder(80, store1, prod1, varActive, "paid", cleanBuyer);
    const caseUnshipped = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [cleanBuyer]);
      return (await tx.query<{ case_id: string; outcome: string }>(
        "SELECT * FROM ido_after_sale.request_refund($1,$2,$3,$4,$5,$6)",
        [ordUnshipped.fid, "not_needed", "未发货免图取消", {}, randomUUID(), sha256("r6-paid")],
      )).rows[0]!;
    });
    assert.equal(caseUnshipped.outcome, "created");
    await admin.query("UPDATE public.after_sale_requests SET status='withdrawn', resolved_at=now() WHERE id=$1", [caseUnshipped.case_id]);
    record("ITEM-02-RES", "restricted", "Atomic staged evidence & unshipped exemption", "shipped w/o evidence -> AFTER_SALE_EVIDENCE_REQUIRED (0 rows); stranger stage=missing & list=P4304; 8-arg atomic attach & staging cleared; paid 6-arg=created");

    // P1-05 & P1-10 + R2-P1-05: Restricted buyer evidence + messages + real createAfterSaleClient + cross-store P4304
    await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      const r2 = (await tx.query<{ outcome: string; item: { id: string } }>(
        "SELECT * FROM ido_after_sale.buyer_upload_evidence($1,$2,$3,$4,$5,$6,$7,$8)",
        [caseAId, "ev2.png", "image/png", PNG_BYTES_2.byteLength, sha256(PNG_BYTES_2), PNG_BYTES_2, randomUUID(), sha256("ev2")],
      )).rows[0]!;
      assert.equal(r2.outcome, "created");
      const listed = (await tx.query<{ id: string }>("SELECT * FROM ido_after_sale.buyer_list_evidence($1)", [caseAId])).rows;
      assert.equal(listed.length, 2);
      const bin = (await tx.query<{ byte_length: number }>("SELECT * FROM ido_after_sale.buyer_read_evidence($1,$2)", [caseAId, r2.item.id])).rows[0]!;
      assert.equal(bin.byte_length, PNG_BYTES_2.byteLength);
      let firstMsgId = "";
      for (let i = 1; i <= 3; i += 1) {
        const posted = (await tx.query<{ outcome: string; item: { id: string } }>(
          "SELECT * FROM ido_after_sale.buyer_post_message($1,$2,$3,$4,$5::jsonb)",
          [caseAId, `买家留言第${i}条`, randomUUID(), sha256(`bm-${i}`), "[]"],
        )).rows[0]!;
        assert.equal(posted.outcome, "created");
        if (i === 1) firstMsgId = posted.item.id;
      }
      const p1 = (await tx.query<{ id: string; cursor_created_at: string }>("SELECT * FROM ido_after_sale.buyer_list_messages($1,$2,$3::timestamptz,$4::uuid)", [caseAId, 2, null, null])).rows;
      const p2 = (await tx.query<{ id: string }>("SELECT * FROM ido_after_sale.buyer_list_messages($1,$2,$3::timestamptz,$4::uuid)", [caseAId, 2, p1[1]!.cursor_created_at, p1[1]!.id])).rows;
      assert.equal(p1.length, 2);
      assert.equal(p2.length, 1);
      const rd = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_after_sale.buyer_mark_read($1,$2,$3,$4)", [caseAId, firstMsgId, randomUUID(), sha256("rd1")])).rows[0]!;
      assert.equal(rd.outcome, "updated");
    });
    // Real createAfterSaleClient HTTP sendMessage + authoritative getMessage under restricted web_role
    {
      const restrictedRepo = createPostgresAfterSalesRepository(web, true);
      const restrictedSvc = createAfterSalesService(restrictedRepo, createStripeRefundGateway({}));
      const routes = createAfterSalesRoutes({
        service: restrictedSvc,
        send,
        readJsonBody: (req) => readJsonBody(req, 65536),
        authenticate: async () => makePrincipal(buyer, "consumer", "测试买家"),
      });
      const srv = createServer((req, res) => {
        void routes({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then((handled) => {
          if (!handled) res.writeHead(404).end("{}");
        }).catch((err: { statusCode?: number; code?: string; message?: string }) => {
          res.writeHead(err.statusCode ?? 500, { "content-type": "application/json" }).end(JSON.stringify({ code: err.code ?? "ERROR", error: String(err.message) }));
        });
      });
      await new Promise<void>((done) => srv.listen(0, "127.0.0.1", done));
      try {
        const port = (srv.address() as { port: number }).port;
        const client = createAfterSaleClient({
          async read(path) {
            const r = await fetch(`http://127.0.0.1:${port}${path}`);
            const t = await r.text();
            if (!r.ok) throw new Error(`GET ${path} ${r.status}: ${t}`);
            return JSON.parse(t);
          },
          async write(path, body, key) {
            const r = await fetch(`http://127.0.0.1:${port}${path}`, {
              method: "POST",
              headers: { "content-type": "application/json", "idempotency-key": key },
              body: JSON.stringify(body),
            });
            const t = await r.text();
            if (!r.ok) throw new Error(`POST ${path} ${r.status}: ${t}`);
            return { data: JSON.parse(t), status: r.status, idempotencyKey: r.headers.get("x-idempotency-key"), idempotencyReplayed: r.headers.get("x-idempotency-replayed") === "true" };
          },
        }, ordA.oid, () => true);
        const sent = await client.sendMessage(caseAId, "真实客户端发送回读验证", randomUUID());
        assert.equal(sent.sender_role, "consumer");
        assert.equal(await restrictedRepo.getMessage(stranger, "consumer", caseAId, sent.id), null);
      } finally {
        await new Promise<void>((done) => srv.close(() => done()));
      }
    }
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [stranger]);
      await tx.query("SELECT * FROM ido_after_sale.buyer_list_evidence($1)", [caseAId]);
    }), { code: "P4304" });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.fulfillment.manage");
      assert.equal((await tx.query("SELECT * FROM ido_after_sale.list_evidence($1)", [caseAId])).rows.length, 2);
    });
    await assert.rejects(ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff2, "store", "store.fulfillment.manage");
      await tx.query("SELECT * FROM ido_after_sale.list_evidence($1)", [caseAId]);
    }), { code: "P4304" });
    record("P1-05/P1-10/R2-P1-05", "restricted", "Buyer collab, HTTP client readback, & cross-store isolation", "2 evidences, 4 messages paginated, stranger & store2 rejected P4304");

    // P1-02: Over-limit return_refund -> receive_return -> approve_inspection -> platform approve -> approved_pending_refund
    const ordB = await makePaidOrder(2500, store1, prod1, varActive, "shipped");
    const stgB = await stageEvidence(buyer, ordB.fid, PNG_BYTES, "ret.png");
    const caseBId = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ case_id: string }>(
        "SELECT case_id FROM ido_after_sale.request_refund($1,$2,$3,$4,$5,$6,$7,$8::uuid[])",
        [ordB.fid, "quality_issue", "大额退货退款", {}, randomUUID(), sha256("r8-b"), "return_refund", [stgB]],
      )).rows[0]!.case_id;
    });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.fulfillment.manage");
      const acc = (await tx.query<{ item: { status: string } }>("SELECT item FROM ido_after_sale.review_case($1,'accept','同意退货','{}'::jsonb,null,$2,$3,false,'{}'::jsonb,2000)", [caseBId, randomUUID(), sha256("accB")])).rows[0]!;
      assert.equal(acc.item.status, "awaiting_consumer_return");
    });
    await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      const sub = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_after_sale.buyer_action($1,'submit_return','已寄回','{}'::jsonb,$2::jsonb,$3,$4)", [caseBId, JSON.stringify({ carrier: "顺丰", tracking_no: "SF999888777" }), randomUUID(), sha256("subB")])).rows[0]!;
      assert.equal(sub.outcome, "updated");
    });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.fulfillment.manage");
      assert.equal((await tx.query<{ item: { status: string } }>("SELECT item FROM ido_after_sale.review_case($1,'receive_return','已签收','{}'::jsonb,null,$2,$3,false,'{}'::jsonb,2000)", [caseBId, randomUUID(), sha256("recB")])).rows[0]!.item.status, "inspecting_return");
      assert.equal((await tx.query<{ item: { status: string } }>("SELECT item FROM ido_after_sale.review_case($1,'approve_inspection','验收通过超额转平台','{}'::jsonb,null,$2,$3,false,'{}'::jsonb,2000)", [caseBId, randomUUID(), sha256("inspB")])).rows[0]!.item.status, "pending_platform");
    });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.orders.manage");
      assert.equal((await tx.query<{ item: { status: string } }>("SELECT item FROM ido_after_sale.review_case($1,'approve','平台准予退款','{}'::jsonb,2500,$2,$3,false,'{}'::jsonb,2000)", [caseBId, randomUUID(), sha256("platB")])).rows[0]!.item.status, "approved_pending_refund");
    });
    record("P1-02", "restricted", "Over-limit return_refund -> return received -> platform approve", "Reached approved_pending_refund cleanly");

    // Item 08 (restricted): Strict platform.after_sales.read vs platform.orders.read separation + 100% dual-mode parity with PLATFORM_PERMISSIONS
    // 1) Synthetic orders.read-only capability scope: sees 0 rows in after_sale_cases, sees ONLY 5-column minimal order_after_sale_summaries, and rejected P4303 on evidence.
    await mgmt.run(async (tx) => {
      await setMgmtSession(tx, adminOrderOp, "platform", "platform.orders.read");
      const rawCases = (await tx.query("SELECT * FROM ido_platform_book.after_sale_cases")).rows;
      assert.equal(rawCases.length, 0, "orders.read-only scope MUST see 0 rows in ido_platform_book.after_sale_cases");
      const summaries = (await tx.query<Record<string, unknown>>("SELECT * FROM ido_platform_book.order_after_sale_summaries WHERE id=$1", [caseAId])).rows;
      assert.equal(summaries.length, 1, "orders.read-only scope MUST see minimal summary in order_after_sale_summaries");
      assert.deepEqual(Object.keys(summaries[0]!).sort(), ["fulfillment_id", "id", "order_id", "status", "updated_at"]);
    });
    // 2) auditor (holds platform.after_sales.read, NOT manage): reads full after_sale_cases & evidence, DENIED review_case!
    await mgmt.run(async (tx) => {
      await setMgmtSession(tx, adminAuditor, "platform", "platform.after_sales.read");
      assert.equal(Number((await tx.query<{ n: string }>("SELECT count(*)::text n FROM ido_management_book.capability('platform.after_sales.read')")).rows[0]!.n), 1);
      const cases = (await tx.query("SELECT id, inspection_note, replacement_tracking_carrier, replacement_tracking_no FROM ido_platform_book.after_sale_cases WHERE id=$1", [caseAId])).rows;
      assert.equal(cases.length, 1);
    });
    const audReview = await ops.run(async (tx) => {
      await setMgmtSession(tx, adminAuditor, "platform", "platform.orders.manage");
      return (await tx.query<{ outcome: string }>(
        "SELECT outcome FROM ido_after_sale.review_case($1,'approve','审计越权审批','{}'::jsonb,100,$2,$3,false,'{}'::jsonb,2000)",
        [caseAId, randomUUID(), sha256("aud-deny")],
      )).rows[0]!;
    });
    assert.equal(audReview.outcome, "forbidden");
    // 3) finance_operator (holds platform.finance.read/manage ONLY, matching PLATFORM_PERMISSIONS & refund-inventory-authorization): DENIED after_sales.read & review_case, ALLOWED finance.read!
    await mgmt.run(async (tx) => {
      await setMgmtSession(tx, adminFinOp, "platform", "platform.after_sales.read");
      assert.equal(Number((await tx.query<{ n: string }>("SELECT count(*)::text n FROM ido_management_book.capability('platform.after_sales.read')")).rows[0]!.n), 0);
      assert.equal((await tx.query("SELECT * FROM ido_platform_book.after_sale_cases")).rows.length, 0);
      await setMgmtSession(tx, adminFinOp, "platform", "platform.finance.read");
      assert.equal(Number((await tx.query<{ n: string }>("SELECT count(*)::text n FROM ido_management_book.capability('platform.finance.read')")).rows[0]!.n), 1);
    });
    const finReview = await ops.run(async (tx) => {
      await setMgmtSession(tx, adminFinOp, "platform", "platform.orders.manage");
      return (await tx.query<{ outcome: string }>(
        "SELECT outcome FROM ido_after_sale.review_case($1,'approve','财务越权审批','{}'::jsonb,100,$2,$3,false,'{}'::jsonb,2000)",
        [caseAId, randomUUID(), sha256("fin-deny")],
      )).rows[0]!;
    });
    assert.equal(finReview.outcome, "forbidden");
    await assert.rejects(ops.run(async (tx) => {
      await setMgmtSession(tx, adminFinOp, "platform", "platform.after_sales.read");
      await tx.query("SELECT * FROM ido_after_sale.list_evidence($1)", [caseAId]);
    }), { code: "P4303" });
    await assert.rejects(ops.run(async (tx) => {
      await setMgmtSession(tx, adminOrderOp, "platform", "platform.orders.read");
      await tx.query("SELECT * FROM ido_after_sale.list_evidence($1)", [caseAId]);
    }), { code: "P4303" });
    record("ITEM-08/B1-PLAT-P0-2", "restricted", "Strict after_sales.read vs orders.read DB view separation & dual-mode parity", "orders.read-only: after_sale_cases=0, order_after_sale_summaries=5 cols, evidence=P4303; auditor: reads detail, review_case=forbidden; finance_operator: finance.read=1, after_sales.read=0, evidence=P4303, review_case=forbidden");

    // Item 10 + P1-07 + R3-P1-07 + B2-PLAT-P1-5 (restricted): Order-independent 4-entry settlement + historical commission rate + exact sales_current()
    const ordOnline = await makePaidOrder(100, store1, prod1, varActive, "completed");
    const ordBackfill = await makePaidOrder(100, store1, prod1, varActive, "completed");
    await pay.query("SELECT ido_finance_runtime.materialize_completed_sales()");
    assert.equal(Number((await admin.query<{ amount: string }>("SELECT amount::text FROM public.store_settlement_entries WHERE source_event_key=$1", [`commission:${ordOnline.fid}`])).rows[0]!.amount), -5);

    // Order-independent test: Order 10B refunded BEFORE materialize_completed_sales() while store rate is still 5%
    const ord10BeforeMat = await makePaidOrder(100, store1, prod1, varActive, "completed");
    await admin.query("UPDATE public.order_fulfillments SET status='refunded' WHERE id=$1", [ord10BeforeMat.fid]);
    const as10B = randomUUID(), rf10B = randomUUID();
    await admin.query(
      "INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount,refund_confirmed_at,resolved_at) VALUES($1,$2,$3,$4,$5,$6,'refund_only','refund_confirmed','test','item10-b',100,100,now(),now())",
      [as10B, `AS-10B-${as10B.slice(0, 6)}`, ord10BeforeMat.oid, ord10BeforeMat.fid, buyer, store1],
    );
    await admin.query(
      "INSERT INTO public.payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,completed_at) VALUES($1,$2,$3,$4,$5,'alipay',100,'CNY','succeeded',now())",
      [rf10B, `RF-10B-${rf10B.slice(0, 6)}`, as10B, ord10BeforeMat.oid, ord10BeforeMat.pid],
    );
    // Uncompleted refund (completed_at IS NULL) must produce 0 entries
    const ord10Uncomp = await makePaidOrder(100, store1, prod1, varActive, "paid");
    await admin.query("UPDATE public.order_fulfillments SET status='refunded' WHERE id=$1", [ord10Uncomp.fid]);
    const as10U = randomUUID(), rf10U = randomUUID();
    await admin.query(
      "INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount,refund_confirmed_at,resolved_at) VALUES($1,$2,$3,$4,$5,$6,'refund_only','refund_confirmed','test','item10-u',100,100,now(),now())",
      [as10U, `AS-10U-${as10U.slice(0, 6)}`, ord10Uncomp.oid, ord10Uncomp.fid, buyer, store1],
    );
    await admin.query(
      "INSERT INTO public.payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,completed_at) VALUES($1,$2,$3,$4,$5,'alipay',100,'CNY','succeeded',now())",
      [rf10U, `RF-10U-${rf10U.slice(0, 6)}`, as10U, ord10Uncomp.oid, ord10Uncomp.pid],
    );
    await pay.query("SELECT ido_finance_runtime.materialize_completed_sales()");
    await pay.query("SELECT ido_finance_runtime.materialize_completed_sales()");
    const led10B = (await admin.query<{ entry_type: string; amount: string }>(
      "SELECT entry_type, amount::text FROM public.store_settlement_entries WHERE fulfillment_id=$1 ORDER BY entry_type",
      [ord10BeforeMat.fid],
    )).rows;
    assert.deepEqual(led10B, [
      { entry_type: "commission", amount: "-5.00" },
      { entry_type: "commission_refund", amount: "5.00" },
      { entry_type: "refund", amount: "-100.00" },
      { entry_type: "sale", amount: "100.00" },
    ]);
    assert.equal((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.store_settlement_entries WHERE fulfillment_id=$1", [ord10Uncomp.fid])).rows[0]!.c, "0");

    // Store commission rate doubles 5% -> 10%: online & backfill partial refunds still reverse EXACTLY +5.00
    await admin.query("UPDATE public.stores SET commission_rate = 0.10 WHERE id = $1", [store1]);
    for (const [idx, amt] of [[1, 33.33], [2, 33.33], [3, 33.34]] as const) {
      const asId = randomUUID(), refId = randomUUID(), outReqNo = `REQ-ONL-${idx}-${refId.slice(0, 8)}`, payloadHash = sha256(outReqNo);
      await admin.query("INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount) VALUES($1,$2,$3,$4,$5,$6,'refund_only','refund_confirmed','test','partial',$7,$7)", [asId, `AS-O-${idx}-${asId.slice(0, 6)}`, ordOnline.oid, ordOnline.fid, buyer, store1, amt]);
      await admin.query("INSERT INTO public.payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,provider_refund_id,amount,currency,status,completed_at) VALUES($1,$2,$3,$4,$5,'alipay',$6,$7,'CNY','succeeded',now())", [refId, `RF-O-${idx}-${refId.slice(0, 6)}`, asId, ordOnline.oid, ordOnline.pid, outReqNo, amt]);
      await admin.query("INSERT INTO public.payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,payload_hash,signature_verified,occurred_at,metadata) VALUES($1,$2,$3,'alipay_candidate_observation','alipay',$4,true,now(),$5::jsonb)", [refId, asId, `obs:${refId}`, payloadHash, JSON.stringify({ kind: "observed", observation: { outRequestNo: outReqNo, payloadHash } })]);
      await pay.query("SELECT ido_alipay_runtime.append_confirmed_refund_entries($1)", [refId]);
    }
    for (const [idx, amt] of [[1, 33.33], [2, 33.33], [3, 33.34]] as const) {
      const asId = randomUUID(), refId = randomUUID();
      await admin.query("INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount) VALUES($1,$2,$3,$4,$5,$6,'refund_only','refund_confirmed','test','backfill',$7,$7)", [asId, `AS-B-${idx}-${asId.slice(0, 6)}`, ordBackfill.oid, ordBackfill.fid, buyer, store1, amt]);
      await admin.query("INSERT INTO public.payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,completed_at) VALUES($1,$2,$3,$4,$5,'alipay',$6,'CNY','succeeded',now())", [refId, `RF-B-${idx}-${refId.slice(0, 6)}`, asId, ordBackfill.oid, ordBackfill.pid, amt]);
    }
    await pay.query("SELECT ido_finance_runtime.materialize_completed_sales()");
    const sumOnline = Number((await admin.query<{ s: string }>("SELECT sum(amount)::text s FROM public.store_settlement_entries WHERE fulfillment_id=$1 AND entry_type='commission_refund'", [ordOnline.fid])).rows[0]!.s);
    const sumBackfill = Number((await admin.query<{ s: string }>("SELECT sum(amount)::text s FROM public.store_settlement_entries WHERE fulfillment_id=$1 AND entry_type='commission_refund'", [ordBackfill.fid])).rows[0]!.s);
    assert.equal(sumOnline, 5);
    assert.equal(sumBackfill, 5);
    const bookCheck = await mgmt.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.finance.read");
      const cur = (await tx.query<{ ok: boolean }>("SELECT ido_management_book.sales_current() AS ok")).rows[0]!.ok;
      const diffs = (await tx.query("SELECT * FROM ido_management_book.commission_refund_discrepancies()")).rows;
      return { cur, diffs };
    });
    assert.equal(bookCheck.cur, true);
    assert.equal(bookCheck.diffs.length, 0);
    record("ITEM-10/P1-07", "restricted", "Order-independent 4-entry settlement & historical 5%->10% commission drift", "Refund-before-materialize=4 entries net 0; uncompleted=0; 3x partial online & backfill=+5.00; sales_current()=true");

    // Item 01 + R3-P1-02 + R4-P1-04 (restricted): Pre-production threshold ¥2000 vs ¥2000.01 + manual review :3 ceiling
    const o2000 = await makePaidOrder(2000.00, store1, prod1, varActive, "paid", cleanBuyer);
    const o200001 = await makePaidOrder(2000.01, store1, prod1, varActive, "paid", cleanBuyer);
    const restAsRepo = createPostgresAfterSalesRepository(web, true);
    const c2000 = await restAsRepo.create(cleanBuyer, { fulfillmentId: o2000.fid, requestType: "cancel_refund", reasonCode: "changed_mind", reason: "2000边界", evidence: {}, idempotencyKey: randomUUID() }, sha256("r2000"));
    const c200001 = await restAsRepo.create(cleanBuyer, { fulfillmentId: o200001.fid, requestType: "cancel_refund", reasonCode: "changed_mind", reason: "2000.01超限", evidence: {}, idempotencyKey: randomUUID() }, sha256("r200001"));
    assert.equal(c2000.item.status, "approved_pending_refund");
    assert.equal(c200001.item.status, "pending_platform");
    await admin.query("UPDATE public.after_sale_requests SET status='withdrawn', resolved_at=now() WHERE id = ANY($1::uuid[])", [[c2000.item.id, c200001.item.id]]);
    // R4-P1-04: single :3 failure row permanently excludes direct refund after cooldown
    const oR4 = await makePaidOrder(15.00, store1, prod1, varActive, "paid", cleanBuyer);
    const sR4 = randomUUID();
    await admin.query("INSERT INTO public.after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount) VALUES($1,$2,$3,$4,$5,$6,'refund_only','approved_pending_refund','test','r4',15,15)", [sR4, `AS-R4-${sR4.slice(0, 6)}`, oR4.oid, oR4.fid, cleanBuyer, store1]);
    await admin.query("INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key,created_at) VALUES($1,$2,'merchant','accept','pending_merchant','approved_pending_refund','同意','{}'::jsonb,$3,now()-interval '1 hour'),($1,null,'system','auto_prepare_refund_failed','approved_pending_refund','approved_pending_refund','第3次失败','{\"attempt\":3,\"needs_manual_review\":true}'::jsonb,$4,now()-interval '30 minutes')", [sR4, storeStaff1, `r4:acc:${sR4}`, `alipay-direct-prep-fail:${sR4}:3`]);
    const bizRepo = createPostgresAlipayRefundBusinessRepository(pay, true);
    const dummyPolicy = { appId: "2021000000000001", sellerId: "2088000000000001", gatewayUrl: "https://openapi.alipay.test/gateway.do", reason: "test", signType: "RSA2" as const, charset: "utf-8" as const, version: "1.0" as const, keyMode: "public_key" as const, signatureKeySha256: "a".repeat(64), signingKeySha256: "b".repeat(64) };
    assert.equal(await bizRepo.authorizeNextDirectMerchantRefund!(dummyPolicy, 2000), null);
    await admin.query("UPDATE public.after_sale_requests SET status='withdrawn', resolved_at=now() WHERE id=$1", [sR4]);
    record("ITEM-01/R3-P1-02/R4-P1-04", "restricted", "Threshold routing ¥2000 vs ¥2000.01 & :3 manual-review ceiling", "¥2000->approved_pending_refund, ¥2000.01->pending_platform, :3 excluded after 30m");

    // P1-09: Multi-store inbox order thread scoped to store1
    const multiOid = randomUUID(), multiF1 = randomUUID(), multiF2 = randomUUID();
    await admin.query("INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) VALUES($1,'OD-MULTI-1',$2,'shipped','paid',150,150,'CNY',$3,repeat('f',64))", [multiOid, buyer, randomUUID()]);
    await admin.query("INSERT INTO public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal,tracking_carrier,tracking_no) VALUES($1,$2,$3,'甲店','shipped',100,'中通快递','ZT111222333'),($4,$2,$5,'乙店','shipped',50,'圆通快递','YT444555666')", [multiF1, multiOid, store1, multiF2, store2]);
    await admin.query("INSERT INTO public.order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version,customization) VALUES($1,$2,$3,$4,$5,$6,'甲店商品','S1',100,1,100,$7,'{\"text\":\"甲店定制\"}'::jsonb),($8,$2,$9,$10,$11,$12,'乙店商品','S2',50,1,50,$13,'{\"text\":\"乙店定制\"}'::jsonb)", [randomUUID(), multiOid, multiF1, prod1, varActive, store1, pv1, randomUUID(), multiF2, prod2, varOtherStore, store2, pv2]);
    const inboxThread = await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.inbox.write");
      const opened = (await tx.query<{ id: string }>("SELECT * FROM ido_management_ops.store_inbox_open_order($1,$2,$3)", [multiOid, randomUUID(), sha256("open-ord")])).rows[0]!;
      await setMgmtSession(tx, storeStaff1, "store", "store.inbox.read");
      return (await tx.query<{ t: { order_context: { total_amount: number; tracking_company: string; items: unknown[] } } }>("SELECT ido_management_ops.store_inbox_thread($1,null) AS t", [opened.id ?? Object.values(opened)[0]])).rows[0]!.t;
    });
    assert.equal(inboxThread.order_context.total_amount, 100);
    assert.equal(inboxThread.order_context.items.length, 1);
    record("P1-09", "restricted", "Multi-store inbox order thread isolation", "store1 saw subtotal=100 & 1 item only");

    // P1-11 + SZN-03 + B2-PLAT-P1-7: Review reply in public view + moderation takedown
    const revId = randomUUID();
    await admin.query("INSERT INTO public.product_reviews(id,product_id,reviewer_name,rating,body,status,published_at) VALUES($1,$2,'测试买家',5,'做工很精细','active',now())", [revId, prod1]);
    await admin.query("INSERT INTO public.order_item_reviews(order_item_id,order_id,user_id,review_id,moderation_status,source_event_key,request_fingerprint) VALUES($1,$2,$3,$4,'active',$5,repeat('1',64))", [ordOnline.oiid, ordOnline.oid, buyer, revId, `rev:${ordOnline.oiid}`]);
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.reviews.reply");
      await tx.query("SELECT * FROM ido_management_ops.store_reviews_reply($1,'感谢支持！')", [revId]);
    });
    const pubRev = (await web.query<Record<string, unknown>>("SELECT * FROM ido_public_catalog.product_reviews WHERE id=$1", [revId])).rows[0]!;
    assert.equal(pubRev.merchant_reply, "感谢支持！");
    assert.equal("merchant_replied_by" in pubRev, false);
    await mgmt.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [adminSuper]);
      await setMgmtSession(tx, adminSuper, "platform", "platform.content.read");
      const qRows = (await tx.query<{ review_id: string; merchant_reply: string }>("SELECT review_id, merchant_reply FROM ido_management_book.read_order_review_moderation_queue($1::uuid,'active',NULL,NULL,20)", [adminSuper])).rows;
      assert.ok(qRows.some((r) => r.review_id === revId && r.merchant_reply === "感谢支持！"));
      await setMgmtSession(tx, adminSuper, "platform", "platform.content.moderate");
      const mod = (await tx.query<{ status: string; moderation_status: string }>("SELECT status, moderation_status FROM ido_management_book.moderate_order_item_review($1::uuid,$2::uuid,'reject','违规下架',$3,$4)", [adminSuper, revId, `td-${revId}`, sha256(`td-${revId}`)])).rows[0]!;
      assert.equal(mod.status, "hidden");
      assert.equal(mod.moderation_status, "rejected");
    });
    record("P1-11/SZN-03/B2-PLAT-P1-7", "restricted", "Public review reply + active review moderation takedown", "merchant_reply visible without internal actor; active->hidden/rejected");

    // P1-12/P2-03 + SZN-04 + P1-15 + SoD + B1-PLAT-P0-4 + B2-PLAT-VIEWS + B2-STORE-LOWSTOCK + R2-mobile_templates + SZN-01/02/05 + B2-PLAT-P1-2
    const varUpdAt = (await admin.query<{ u: string }>("SELECT to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS u FROM public.product_variants WHERE id=$1", [varActive])).rows[0]!.u;
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.variants.manage");
      const noBase = (await tx.query<{ outcome: string }>(
        "SELECT outcome FROM ido_store_catalog.change_variants($1,$2,$3,$4,$5,$6,$7,$8)",
        ["variant.update", prod1, varActive, varUpdAt, randomUUID(), sha256("nb"), sha256("nb"), JSON.stringify([{ name: "黑色 M", sku: "V-BLK-M", barcode: null, image_url: skuPhotoPath, attributes: { color: "黑", size: "M" }, price: 110, stock: 5, low_stock_threshold: 2, weight_grams: null, manufacturing_spec: {} }])],
      )).rows[0]!;
      assert.equal(noBase.outcome, "review_required");
      const staged = (await tx.query<{ outcome: string; item: { review_status: string; review_version_id: string } }>(
        "SELECT outcome, item FROM ido_store_catalog.change_variants($1,$2,$3,$4,$5,$6,$7,$8)",
        ["variant.create", prod1, null, null, randomUUID(), sha256("st1"), sha256("st1"), JSON.stringify([{ name: "候审新品 / L", sku: "V-STAGED-L", barcode: null, image_url: null, attributes: { color: "军绿", size: "L" }, price: 115, stock: 6, low_stock_threshold: 2, weight_grams: 360, manufacturing_spec: {} }])],
      )).rows[0]!;
      assert.equal(staged.outcome, "ok");
      assert.equal(staged.item.review_status, "pending_review");
      await setMgmtSession(tx, adminSuper, "platform", "platform.catalog.review");
      const revOk = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_management_ops.review_product($1,$2,'approve','核验新规格通过',$3,$4)", [prod1, staged.item.review_version_id, randomUUID(), sha256("app-st1")])).rows[0]!;
      assert.equal(revOk.outcome, "ok");
    });
    assert.equal((await web.query<{ ok: boolean }>("SELECT ido_consumer_identity.is_product_photo_in_use($1,$2) AS ok", [store1, skuPhotoPath])).rows[0]!.ok, true);
    assert.equal((await web.query<{ ok: boolean }>("SELECT ido_consumer_identity.is_product_photo_in_use($1,$2) AS ok", [store2, skuPhotoPath])).rows[0]!.ok, false);
    await assert.rejects(web.query("SELECT * FROM public.product_templates LIMIT 1"), { code: "42501" });
    await assert.rejects(ops.run(async (tx) => {
      await setMgmtSession(tx, adminMerchRev, "platform", "platform.directory.manage");
      await tx.query("SELECT outcome FROM ido_management_ops.manage_account($1,$2,$3,$4,$5)", ["register", randomUUID(), JSON.stringify({ domain: "store", issuer: "https://verify.invalid/store", subject: "sub-sod", displayName: "越权开通", storeId: store1, reason: "越权" }), randomUUID(), sha256("sod")]);
    }), { code: "42501" });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminFinOp, "platform", "platform.store_options.read");
      const opts = (await tx.query<{ id: string; name: string }>("SELECT * FROM ido_management_ops.active_store_options()")).rows;
      assert.ok(opts.some((r) => r.id === store1));
      assert.deepEqual(Object.keys(opts[0]!).sort(), ["id", "name"]);
    });
    const wsRepo = createDesignerWorkspaceRepository(web);
    assert.ok((await wsRepo.templates(buyer, new URLSearchParams("mode=recommended"))).items.some((t) => t.id === prod1));
    // SZN-01: order & after-sale message context
    const asCtx = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ v: { orderId?: string } }>("SELECT ido_consumer_messages.context('after-sale',$1,null,null) AS v", [caseAId])).rows[0]!.v;
    });
    assert.equal(asCtx.orderId, ordA.oid);
    // SZN-02: terminal evidence lock
    await admin.query("UPDATE public.after_sale_requests SET status='refund_confirmed', refund_confirmed_at=now(), resolved_at=now() WHERE id=$1", [caseAId]);
    const closedOut = await web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [buyer]);
      return (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_after_sale.buyer_upload_evidence($1,$2,$3,$4,$5,$6,$7,$8)", [caseAId, "late.png", "image/png", PNG_BYTES.byteLength, sha256(PNG_BYTES), PNG_BYTES, randomUUID(), sha256("late-ev")])).rows[0]!.outcome;
    });
    assert.equal(closedOut, "closed");
    // SZN-05 + R-09: All-paused product hidden across catalog, templates, linkability
    const prodAllPaused = randomUUID(), pvPaused = randomUUID();
    await admin.query("INSERT INTO public.products(id,store_id,category_id,sku,name,category,description,cover_url,base_price,price_version,status,customizable,brand_rights_current,ip_rights_current) VALUES($1,$2,$3,'SKU-PAUSED','全停售款','测试类目','停售','https://cdn.verify.invalid/p.png',88,$4,'active',true,true,true)", [prodAllPaused, store1, categoryId, pvPaused]);
    await admin.query("INSERT INTO public.product_variants(id,product_id,name,sku,attributes,price,price_version,stock,low_stock_threshold,manufacturing_spec) VALUES($1,$2,'停售规格','V-P','{}'::jsonb,88,$3,5,1,'{\"sale_paused\":true}'::jsonb)", [randomUUID(), prodAllPaused, pvPaused]);
    const catRepo = createPostgresCatalogReadRepository(web);
    assert.equal((await catRepo.listProducts(null, 50)).items.some((p) => p.id === prodAllPaused), false);
    assert.equal(await catRepo.readProductDetailSnapshot(prodAllPaused, null, 20, null, 10), null);
    record("P1-12/P1-15/SoD/SZN-01..05", "restricted", "Active SKU staging, photo oracle, SoD, zero-PII store options, message context, terminal lock, all-paused hiding", "All 10 assertions passed under restricted roles");

    // Batch 3 + Remediation R-01..R-08 + Items 04 & 05 (restricted): Real-name, HMAC rotation, evidence gate, view/approve audit, creator cert, store renewal, risk guards, RLS
    const pubTrustExec = (await admin.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ido_trust' AND has_function_privilege('public',p.oid,'EXECUTE')")).rows[0]!.n;
    assert.equal(pubTrustExec, 0);
    assert.equal((await admin.query<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE oid='public.trust_ai_quota_settings'::regclass")).rows[0]!.relrowsecurity, true);
    const ownerPols = (await admin.query<{ policyname: string; cmd: string }>("SELECT policyname, cmd FROM pg_policies WHERE schemaname='public' AND policyname IN ('user_identity_verifications_owner','creator_certifications_owner','store_qualification_renewals_submitter','store_product_link_auth_creator')")).rows;
    assert.equal(ownerPols.length, 4);
    assert.ok(ownerPols.every((p) => p.cmd === "SELECT"));
    // R-02: evaluate_after_sale_fast_refund_risk revoked from public, web, ops
    for (const rName of ["public", ROLES.web, ROLES.operations]) {
      assert.equal((await admin.query<{ p: boolean }>("SELECT has_function_privilege($1,'ido_trust.evaluate_after_sale_fast_refund_risk(uuid)','EXECUTE') AS p", [rName])).rows[0]!.p, false);
    }

    const userL1 = randomUUID(), userL2 = randomUUID(), userDup = randomUUID(), userSupp = randomUUID();
    for (const [id, name] of [[userL1, "L1买家"], [userL2, "L2买家"], [userDup, "重复证件号"], [userSupp, "补传证件号"]] as const) {
      await admin.query("INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,'https://verify.invalid/app','consumer',$2,'active')", [id, name]);
      await admin.query("INSERT INTO public.account_roles(user_id,role,active,source) VALUES($1,'consumer',true,'v')", [id]);
    }
    const trustRepo = createPostgresTrustGovernanceRepository(web, false);
    const pL1 = makePrincipal(userL1, "consumer", "L1买家");
    const pL2 = makePrincipal(userL2, "consumer", "L2买家");
    const pDup = makePrincipal(userDup, "consumer", "重复证件号");
    const pSupp = makePrincipal(userSupp, "consumer", "补传证件号");
    const img = validateTrustPrivateImage("id.png", "image/png", PNG_BYTES);
    const upF = await trustRepo.uploadConsumerFile(pL2, "id_front", img, randomUUID(), true);
    const upB = await trustRepo.uploadConsumerFile(pL2, "id_back", img, randomUUID(), true);
    assert.equal(await trustRepo.readConsumerFile(pL1, upF.item.id), null, "Cross-user private ID file read MUST return null");

    const id1 = validateChineseIdNumber(buildValidChineseId("44030519940518001"), new Date("2026-12-10T00:00:00Z"));
    const nm1 = validateChineseRealName("张明远");
    const bundle1 = computeChineseIdHashBundle(id1.normalized);

    // R-01: web_role CANNOT self-approve (42501); missing photos rejected (P4250)
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [userL2]);
      await tx.query("SELECT ido_trust.consumer_submit_real_name($1,$2,$3,$4,$5,'manual_review','approved',NULL,NULL,'v1',$6::text[])", [nm1.masked, id1.masked, bundle1.currentHash, upF.item.id, upB.item.id, bundle1.candidateHashes]);
    }), { code: "42501" });
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [userL2]);
      await tx.query("SELECT ido_trust.consumer_submit_real_name($1,$2,$3,NULL,NULL,'manual_review','pending',NULL,NULL,'v1',$4::text[])", [nm1.masked, id1.masked, bundle1.currentHash, bundle1.candidateHashes]);
    }), { code: "P4250" });

    // Submit valid L2 pending with both photos
    const subL2 = (await trustRepo.submitRealName(pL2, {
      maskedRealName: nm1.masked, maskedIdNumber: id1.masked, idNumberHash: bundle1.currentHash,
      idHashKeyVersion: bundle1.keyVersion, compatIdHashes: bundle1.candidateHashes,
      frontFileId: upF.item.id, backFileId: upB.item.id, provider: "manual_review", decision: "pending", providerRef: null, rejectReason: null,
    })) as { identity: { id: string; status: string } };
    assert.equal(subL2.identity.status, "pending");

    // R-07 + Item 05: ai_operator denied (42501), auditor masked-only (0 rows on ID photo), super_admin reads photo & writes trust.identity_file.view audit
    await assert.rejects(ops.run(async (tx) => {
      await setMgmtSession(tx, adminAiOp, "platform", "platform.trust.read");
      await tx.query("SELECT ido_trust.admin_list_real_name('all', 10)");
    }), { code: "42501" });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminAuditor, "platform", "platform.trust.read");
      assert.ok((await tx.query<{ items: unknown[] }>("SELECT ido_trust.admin_list_real_name('all', 10) AS items")).rows[0]!.items.length >= 1);
      await setMgmtSession(tx, adminAuditor, "platform", "platform.trust.review");
      assert.equal((await tx.query("SELECT * FROM ido_trust.admin_read_file($1::uuid)", [upF.item.id])).rows.length, 0);
    });
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.trust.review");
      assert.equal((await tx.query<{ id: string }>("SELECT id FROM ido_trust.admin_read_file($1::uuid)", [upF.item.id])).rows[0]?.id, upF.item.id);
      const r = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.admin_review_real_name($1::uuid,'approve','核验通过',1,$2::uuid,$3)", [subL2.identity.id, randomUUID(), sha256("rn-app")])).rows[0]!;
      assert.equal(r.outcome, "ok");
    });
    assert.ok(Number((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.platform_admin_audit_events WHERE action='trust.identity_file.view' AND resource_id=$1", [upF.item.id])).rows[0]!.c) >= 1);
    const appMeta = (await admin.query<{ metadata: { verification_evidence?: { front_file_id?: string } } }>("SELECT metadata FROM public.platform_admin_audit_events WHERE action='trust.real_name.approve' AND resource_id=$1 ORDER BY created_at DESC LIMIT 1", [subL2.identity.id])).rows[0]?.metadata;
    assert.equal(appMeta?.verification_evidence?.front_file_id, upF.item.id);

    // Item 05: Incomplete legacy pending record cannot be approved (evidence_missing) until owner supplements photos!
    const incompleteRecId = randomUUID();
    await admin.query("INSERT INTO public.user_identity_verifications(id,user_id,status,masked_real_name,masked_id_number,id_number_hash,provider) VALUES($1,$2,'pending','补*','4403**********0099',$3,'manual_review')", [incompleteRecId, userSupp, sha256("supp-id")]);
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.trust.review");
      const r = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.admin_review_real_name($1::uuid,'approve','缺图强审应拒',1,$2::uuid,$3)", [incompleteRecId, randomUUID(), sha256("missing-ev")])).rows[0]!;
      assert.equal(r.outcome, "evidence_missing");
    });
    const suppF = await trustRepo.uploadConsumerFile(pSupp, "id_front", img, randomUUID(), true);
    const suppB = await trustRepo.uploadConsumerFile(pSupp, "id_back", img, randomUUID(), true);
    await trustRepo.supplementRealNameEvidence(pSupp, suppF.item.id, suppB.item.id);
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.trust.review");
      const r = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.admin_review_real_name($1::uuid,'approve','补图后准予通过',2,$2::uuid,$3)", [incompleteRecId, randomUUID(), sha256("supp-ok")])).rows[0]!;
      assert.equal(r.outcome, "ok");
    });

    // Item 04: Key rotation v1->v2 blocks duplicate ID on userDup under restricted SQL
    process.env.TRUST_ID_HMAC_KEY = SYNTH_HMAC_KEY_V2;
    process.env.TRUST_ID_HMAC_KEY_VERSION = "v2";
    process.env.TRUST_ID_HMAC_PREVIOUS_KEYS = `v1:${SYNTH_HMAC_KEY_V1}`;
    const bundle2 = computeChineseIdHashBundle(id1.normalized);
    const dupF = await trustRepo.uploadConsumerFile(pDup, "id_front", img, randomUUID(), true);
    const dupB = await trustRepo.uploadConsumerFile(pDup, "id_back", img, randomUUID(), true);
    await assert.rejects(
      trustRepo.submitRealName(pDup, {
        maskedRealName: nm1.masked, maskedIdNumber: id1.masked, idNumberHash: bundle2.currentHash,
        idHashKeyVersion: bundle2.keyVersion, compatIdHashes: bundle2.candidateHashes,
        frontFileId: dupF.item.id, backFileId: dupB.item.id, provider: "manual_review", decision: "pending", providerRef: null, rejectReason: null,
      }),
      { code: "TRUST_ID_ALREADY_BOUND" },
    );
    // Cleanup orphan files under restricted operations_role
    await admin.query("UPDATE public.trust_private_files SET created_at = now() - interval '48 hours' WHERE owner_id = $1", [userDup]);
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.trust.review");
      const deleted = (await tx.query<{ n: number }>("SELECT ido_trust.cleanup_orphan_files(24) AS n")).rows[0]!.n;
      assert.equal(deleted, 2);
    });
    // Creator certification + Store renewal + past expiry rejection (R-08)
    const crSub = (await trustRepo.submitCreatorCertification(pL2, { display_title: "首饰设计师", bio: "专注定制首饰设计超过五年，支持来图共创。", specialties: ["首饰"], portfolio_note: "" })) as { creator: { id: string } };
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.trust.review");
      assert.equal((await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.admin_review_creator_cert($1::uuid,'approve','合规通过',1,$2::uuid,$3)", [crSub.creator.id, randomUUID(), sha256("cr-app")])).rows[0]!.outcome, "ok");
    });
    await assert.rejects(ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.profile.edit");
      await tx.query("SELECT ido_trust.store_submit_renewal('company','测试公司',$1,'林工',NULL,now()-interval '1 day','expired')", [validUscc]);
    }), { code: "22023" });
    // Self-dealing checkout block (P4221)
    await assert.rejects(web.run(async (tx) => {
      await tx.query("SELECT set_config('app.account_id',$1,true)", [storeOwner1]);
      await tx.query("SELECT order_id FROM ido_consumer_checkout.place($1::jsonb,$2,$3)", [placePayload(varActive, 1, addrOwner1), randomUUID(), sha256("self-deal")]);
    }), { code: "P4221" });
    // Item 05 (restricted): Real isolated ido_deletion_worker role lifecycle (ready -> claim -> identity_removed -> erase) purges all trust PII + staged after-sale evidence while preserving redacted audit!
    const userDel = randomUUID();
    const pDel = makePrincipal(userDel, "consumer", "注销测试用户");
    await admin.query("INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,'https://verify.invalid/app','consumer','注销测试用户','active')", [userDel]);
    await admin.query("INSERT INTO public.account_roles(user_id,role,active,source) VALUES($1,'consumer',true,'v')", [userDel]);
    const delF = await trustRepo.uploadConsumerFile(pDel, "id_front", img, randomUUID(), true);
    const delB = await trustRepo.uploadConsumerFile(pDel, "id_back", img, randomUUID(), true);
    const idDel = validateChineseIdNumber(buildValidChineseId("44030519960318001"), new Date("2026-12-10T00:00:00Z"));
    const nmDel = validateChineseRealName("周清远");
    const bundleDel = computeChineseIdHashBundle(idDel.normalized);
    const subDel = (await trustRepo.submitRealName(pDel, {
      maskedRealName: nmDel.masked, maskedIdNumber: idDel.masked, idNumberHash: bundleDel.currentHash,
      idHashKeyVersion: bundleDel.keyVersion, compatIdHashes: bundleDel.candidateHashes,
      frontFileId: delF.item.id, backFileId: delB.item.id, provider: "manual_review", decision: "pending", providerRef: null, rejectReason: null,
    })) as { identity: { id: string } };
    await ops.run(async (tx) => {
      await setMgmtSession(tx, adminSuper, "platform", "platform.trust.review");
      assert.equal((await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.admin_review_real_name($1::uuid,'approve','注销前通过',1,$2::uuid,$3)", [subDel.identity.id, randomUUID(), sha256("del-rn-app")])).rows[0]!.outcome, "ok");
    });
    await trustRepo.submitCreatorCertification(pDel, { display_title: "待注销创作者", bio: "测试独立注销服务清理创作者记录和关联授权。", specialties: ["首饰"], portfolio_note: "" });
    await admin.query("INSERT INTO public.user_risk_controls(user_id,restrict_review_direct,risk_note) VALUES($1,true,'del-test') ON CONFLICT(user_id) DO NOTHING", [userDel]);
    await admin.query("INSERT INTO public.store_product_link_authorizations(id,store_id,product_id,scope,creator_user_id,status,note) VALUES($1,$2,$3,'product',$4,'pending','del-link')", [randomUUID(), store1, prod1, userDel]);
    const ordDel = await makePaidOrder(90, store1, prod1, varActive, "completed", userDel);
    await stageEvidence(userDel, ordDel.fid, PNG_BYTES, "del-staged.png");
    const delReqId = randomUUID();
    await admin.query("UPDATE public.profiles SET account_status='deletion_scheduled' WHERE id=$1", [userDel]);
    await admin.query(
      "INSERT INTO public.account_deletion_requests(id,user_id,subject_hash,status,requested_at,scheduled_for) VALUES($1::uuid,$2::uuid,encode(sha256(convert_to(($2::uuid)::text,'UTF8')),'hex'),'scheduled',now()-interval '8 days',now()-interval '1 day')",
      [delReqId, userDel],
    );
    const delWorkerDb = createPostgresDatabase({ connectionString: connUrl(ROLES.deletionWorker, dbName) });
    try {
      await delWorkerDb.query("SELECT account_deletion_runtime.ready()");
      const claimed = (await delWorkerDb.query<{ c: { kind: string; requestId?: string; userId?: string } }>("SELECT account_deletion_runtime.claim() AS c")).rows[0]!.c;
      assert.equal(claimed.kind, "execute", `Expected claim kind=execute, got ${JSON.stringify(claimed)}`);
      assert.equal(claimed.requestId, delReqId);
      assert.equal(claimed.userId, userDel);
      await aiWorker.query("SELECT account_deletion_runtime.identity_removed($1::uuid,$2::uuid,'removed')", [delReqId, userDel]);
      const erased = (await delWorkerDb.query<{ counts: Record<string, number> }>("SELECT account_deletion_runtime.erase($1::uuid,$2::uuid) AS counts", [delReqId, userDel])).rows[0]!.counts;
      assert.ok(Number(erased["public.trust_private_files"]) >= 2, `Expected >=2 trust_private_files erased, got ${JSON.stringify(erased)}`);
      assert.equal(Number(erased["public.user_identity_verifications"]), 1);
      assert.equal(Number(erased["public.creator_certifications"]), 1);
      assert.equal(Number(erased["public.after_sale_staged_evidence"]), 1);
      assert.equal(Number(erased["public.user_risk_controls"]), 1);
      assert.equal(Number(erased["public.store_product_link_authorizations"]), 1);
    } finally {
      await delWorkerDb.close();
    }
    for (const [tbl, col] of [
      ["public.trust_private_files", "owner_id"],
      ["public.user_identity_verifications", "user_id"],
      ["public.creator_certifications", "user_id"],
      ["public.user_risk_controls", "user_id"],
      ["public.store_product_link_authorizations", "creator_user_id"],
      ["public.after_sale_staged_evidence", "owner_id"],
    ] as const) {
      assert.equal((await admin.query<{ c: string }>(`SELECT count(*)::text c FROM ${tbl} WHERE ${col}=$1`, [userDel])).rows[0]!.c, "0", `${tbl} must have 0 rows after ido_deletion_worker.erase`);
    }
    assert.ok(Number((await admin.query<{ c: string }>("SELECT count(*)::text c FROM public.platform_admin_audit_events WHERE resource_id=$1", [subDel.identity.id])).rows[0]!.c) >= 1, "Redacted audit must survive deletion");
    // Also exercise runnable orphan cleanup CLI script directly against upgraded DB
    const cliOut = execFileSync(
      process.execPath,
      ["--experimental-transform-types", resolve(BUNDLE_DIR, "cleanup-orphan-trust-files.mjs"), "--older-than-hours", "24"],
      { encoding: "utf8", env: { ...process.env, DATABASE_URL: connUrl(ADMIN_USER, dbName) } },
    );
    const cliParsed = JSON.parse(cliOut) as { ok: boolean; olderThanHours: number; removedTrustFiles: number; removedStagedEvidence: number };
    assert.equal(cliParsed.ok, true);
    assert.equal(cliParsed.olderThanHours, 24);
    assert.equal(typeof cliParsed.removedTrustFiles, "number");
    record("ITEM-05-DELETION-WORKER", "restricted", "Isolated ido_deletion_worker.erase & orphan cleanup CLI", "ido_deletion_worker ready->claim->identity_removed->erase purged all 6 trust/staged tables (0 rows left), kept audit, cleanup CLI ok");

    record("ITEM-04/05/B3/R-01..08", "restricted", "Trust RLS/RBAC, HMAC rotation, evidence gate & supplement, view/approve audit, orphan cleanup, renewal, anti-abuse", "All restricted trust & risk assertions passed");

    // Item 03 + B4-AI-1..3 + R-04..R-06 (restricted): IDENTICAL 1 free + 1 bonus + 1 paid => 9/10, no plan_key fallback, last-slot concurrency race, failure release, idempotent retry, Shanghai rollover, L2 unlock, dialogue 15/min
    const userQ3 = randomUUID();
    await admin.query("INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,'https://verify.invalid/app','consumer','同数据对拍用户','active')", [userQ3]);
    await admin.query("INSERT INTO public.account_roles(user_id,role,active,source) VALUES($1,'consumer',true,'v')", [userQ3]);
    await admin.query("INSERT INTO public.ai_credit_accounts(user_id,available_credits,reserved_credits,daily_limit,active_limit,cycle_ends_at) VALUES($1,10,0,50,5,now()+interval '30 days'),($2,10,0,50,5,now()+interval '30 days'),($3,10,0,50,5,now()+interval '30 days') ON CONFLICT(user_id) DO UPDATE SET available_credits=10,daily_limit=50,cycle_ends_at=now()+interval '30 days'", [userL1, userL2, userQ3]);
    await admin.query("UPDATE ai_experience_policy.releases SET cancelled_at=now() WHERE cancelled_at IS NULL");
    await admin.query("UPDATE ai_experience_policy.releases SET cancelled_at=now() WHERE version=9201");
    await admin.query(
      "INSERT INTO ai_experience_policy.releases(version,policy,effective_at,actor,reason) VALUES(9201,$1::jsonb,now()-interval '1 minute',$2,'item03 verify')",
      [JSON.stringify({ daily: { total: 20 }, reset: { hour: 4, timezone: "Asia/Shanghai" }, protection: { concurrent: 5, requestsPerMinute: 40, cooldownSeconds: 0 }, purchase: { enabled: true, minimumPaidFen: 100, creation: 2, display: 2, monthlyOrderCap: 10, expiresDays: 30 } }), userL1],
    );
    const cycStartRes = new Date(Date.now() - 3600_000).toISOString();
    const cycEndRes = new Date(Date.now() + 23 * 3600_000).toISOString();
    await admin.query("INSERT INTO ai_experience_runtime.cycles(user_id,starts_at,ends_at) VALUES($1,$4::timestamptz,$5::timestamptz),($2,$4::timestamptz,$5::timestamptz),($3,$4::timestamptz,$5::timestamptz) ON CONFLICT(user_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at", [userL1, userL2, userQ3, cycStartRes, cycEndRes]);
    const bonusOrdRes = randomUUID();
    await admin.query("INSERT INTO public.orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at) VALUES($1,'OD-BONUS-RES',$2,'paid','paid',100,100,'CNY',$3,repeat('8',64),now())", [bonusOrdRes, userQ3, randomUUID()]);
    await admin.query("INSERT INTO ai_experience_runtime.grants(order_id,user_id,policy_version,creation,display,granted_at,expires_at,month_key,paid_goods_fen) VALUES($1,$2,9201,2,2,now(),now()+interval '30 days',to_char(now() AT TIME ZONE 'Asia/Shanghai','YYYY-MM'),10000)", [bonusOrdRes, userQ3]);
    const seedResReservation = async (uid: string, source: "daily" | "purchase" | "credits", state: "consumed" | "released", admittedAtSql = "now()", orderRef: string | null = null) => {
      const gid = randomUUID();
      await admin.run(async (tx) => {
        await tx.query(
          "INSERT INTO ai_experience_runtime.reservations(generation_id,attempt,user_id,feature,source,order_id,policy_version,cycle_start,cycle_end,state,admitted_at) VALUES($1,1,$2,'creation',$3,$4,9201,$5::timestamptz,$6::timestamptz,'reserved',now())",
          [gid, uid, source, orderRef, cycStartRes, cycEndRes],
        );
        await tx.query(
          "INSERT INTO public.ai_generation_jobs(id,user_id,project_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,status,image_url,retryable,completed_at) VALUES($1,$2,$3,'product','mock','m1','live','v','{}'::jsonb,$4,'v1',1,'completed','https://img.verify.invalid/ok.png',false,now())",
          [gid, uid, randomUUID(), sha256(`res-res-${gid}`)],
        );
        await tx.query(`UPDATE ai_experience_runtime.reservations SET state=$1, admitted_at=${admittedAtSql} WHERE generation_id=$2`, [state, gid]);
      });
      return gid;
    };
    // Exact same synthetic set as ITEM-03-ORD: 1 free + 1 purchase bonus + 1 paid credit + 1 released daily + 1 prev Shanghai month daily => EXACT 9/10 remaining!
    await seedResReservation(userQ3, "daily", "consumed");
    await seedResReservation(userQ3, "purchase", "consumed", "now()", bonusOrdRes);
    await seedResReservation(userQ3, "credits", "consumed");
    await seedResReservation(userQ3, "daily", "released");
    await seedResReservation(userQ3, "daily", "consumed", "(date_trunc('month', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai') - interval '1 second'");
    const q3Res = await web.run(async (tx) => readConsumerIdentityAiQuota(tx, userQ3));
    assert.equal(q3Res?.monthly_limit, 10);
    assert.equal(q3Res?.monthly_used, 1);
    assert.equal(q3Res?.monthly_remaining, 9);
    // Missing reservations table under restricted SQL must return 0 regardless of plan_key (no plan_key <> 'paid' fallback!)
    await admin.run(async (tx) => {
      await tx.query("SAVEPOINT sp_no_res_sql");
      await tx.query("DROP TABLE ai_experience_runtime.reservations CASCADE");
      await tx.query("UPDATE public.ai_credit_accounts SET plan_key='free' WHERE user_id=$1", [userQ3]);
      await tx.query("SELECT set_config('app.account_id',$1,true)", [userQ3]);
      assert.equal((await tx.query<{ q: { monthly_used: number } }>("SELECT ido_trust.consumer_ai_quota_status() AS q")).rows[0]!.q.monthly_used, 0);
      await tx.query("UPDATE public.ai_credit_accounts SET plan_key='paid' WHERE user_id=$1", [userQ3]);
      assert.equal((await tx.query<{ q: { monthly_used: number } }>("SELECT ido_trust.consumer_ai_quota_status() AS q")).rows[0]!.q.monthly_used, 0);
      await tx.query("ROLLBACK TO SAVEPOINT sp_no_res_sql");
    });
    // Now fill userL1 to 9/10 and test 2-way CONCURRENT last-slot race (available_credits=0 -> exactly 1 succeeds, 1 fails AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED!)
    for (let i = 0; i < 9; i += 1) await seedResReservation(userL1, "daily", "consumed");
    const qL1 = await web.run(async (tx) => readConsumerIdentityAiQuota(tx, userL1));
    assert.equal(qL1?.monthly_used, 9);
    assert.equal(qL1?.monthly_remaining, 1);
    // Least privilege: ai_worker_role & web_role cannot call internal reserve_generation_funding directly (42501)
    await assert.rejects(aiWorker.query("SELECT ido_agent_runtime.reserve_generation_funding($1,$2,1,'creation')", [userL1, randomUUID()]), { code: "42501" });
    await assert.rejects(web.query("SELECT ido_agent_runtime.reserve_generation_funding($1,$2,1,'creation')", [userL1, randomUUID()]), { code: "42501" });
    await admin.query("UPDATE public.ai_credit_accounts SET available_credits=0 WHERE user_id=$1", [userL1]);
    const commitReserve = async (uid: string, gid: string, kind: "creation" | "display") => admin.run(async (tx) => {
      const src = (await tx.query<{ s: string }>("SELECT ido_agent_runtime.reserve_generation_funding($1,$2,1,$3) AS s", [uid, gid, kind])).rows[0]!.s;
      await tx.query(
        "INSERT INTO public.ai_generation_jobs(id,user_id,project_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits,status,image_url,retryable,completed_at) VALUES($1,$2,$3,$4,'mock','m1','live','v','{}'::jsonb,$5,'v1',1,'completed','https://img.verify.invalid/ok.png',false,now())",
        [gid, uid, randomUUID(), kind === "creation" ? "product" : "wearable", sha256(`race-${gid}`)],
      );
      return src;
    });
    const raceGid1 = randomUUID(), raceGid2 = randomUUID();
    const [race1, race2] = await Promise.allSettled([
      commitReserve(userL1, raceGid1, "creation"),
      commitReserve(userL1, raceGid2, "creation"),
    ]);
    const fulfilled = [race1, race2].filter((r): r is PromiseFulfilledResult<string> => r.status === "fulfilled");
    const rejected = [race1, race2].filter((r): r is PromiseRejectedResult => r.status === "rejected");
    assert.equal(fulfilled.length, 1, `Last-slot 2-way concurrency race must admit EXACTLY 1 reservation, rejected=${JSON.stringify(rejected.map((r) => String(r.reason)))}`);
    assert.equal(fulfilled[0]!.value, "daily");
    assert.equal(rejected.length, 1);
    assert.equal((rejected[0]!.reason as { message?: string }).message, "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED");
    const winnerGid = race1.status === "fulfilled" ? raceGid1 : raceGid2;
    // Same-task duplicate call on winnerGid is rejected (AI_GENERATION_RECEIPT_ALREADY_EXISTS) without double-counting
    await assert.rejects(
      admin.query("SELECT ido_agent_runtime.reserve_generation_funding($1,$2,1,'creation')", [userL1, winnerGid]),
      (err: { message?: string }) => err.message === "AI_GENERATION_RECEIPT_ALREADY_EXISTS",
    );
    assert.equal((await web.run(async (tx) => readConsumerIdentityAiQuota(tx, userL1)))?.monthly_used, 10);
    // Failure release restores remaining slot from 0 -> 1, allowing next daily call to succeed!
    await admin.query("UPDATE ai_experience_runtime.reservations SET state='released' WHERE generation_id=$1", [winnerGid]);
    assert.equal((await web.run(async (tx) => readConsumerIdentityAiQuota(tx, userL1)))?.monthly_remaining, 1);
    const afterReleaseGid = randomUUID();
    assert.equal(await commitReserve(userL1, afterReleaseGid, "creation"), "daily");
    // Now userL1 is back at 10/10 -> restore available_credits=10 -> 11th falls back to paid 'credits'!
    const reserveForJob = async (uid: string, kind: "creation" | "display") => {
      const gid = randomUUID();
      return admin.run(async (tx) => {
        await tx.query("SAVEPOINT test_reserve");
        const src = (await tx.query<{ s: string }>("SELECT ido_agent_runtime.reserve_generation_funding($1,$2,1,$3) AS s", [uid, gid, kind])).rows[0]!.s;
        await tx.query("ROLLBACK TO SAVEPOINT test_reserve");
        return src;
      });
    };
    await admin.query("UPDATE public.ai_credit_accounts SET available_credits=10 WHERE user_id=$1", [userL1]);
    assert.equal(await reserveForJob(userL1, "creation"), "credits", "Paid credits MUST remain usable after L1 free monthly quota is exhausted");
    await admin.query("UPDATE public.ai_credit_accounts SET available_credits=0 WHERE user_id=$1", [userL1]);
    await assert.rejects(
      reserveForJob(userL1, "display"),
      (err: { message?: string }) => err.message === "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED",
    );
    // L2 user with 10 daily reservations STILL gets daily (limit=30)
    for (let i = 0; i < 10; i += 1) await seedResReservation(userL2, "daily", "consumed");
    const srcL2 = await reserveForJob(userL2, "creation");
    assert.equal(srcL2, "daily");
    await admin.query("UPDATE ai_experience_policy.releases SET cancelled_at=now() WHERE version=9201");
    // Dialogue 15/min rate limit (B4-AI-3) under RESTRICTED ido_consumer_web (queue_turn)!
    const designerRepo = createPostgresDesignerRepository(web, true, false);
    const sess = await designerRepo.create(userL2, { idempotencyKey: randomUUID(), template: { id: "tpl-v", title: "测试", productType: "服装", productId: null }, attributes: {} });
    const allowId = `v-allow-${randomUUID().slice(0, 8)}`;
    await admin.query("INSERT INTO public.ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit) VALUES($1,500,now()+interval '1 day',500)", [allowId]);
    for (let i = 0; i < 15; i += 1) {
      await admin.query("INSERT INTO public.ai_designer_turns(id,user_id,session_id,expected_version,fingerprint,message,attributes,input,allowance_id,provider,model,state,claim_token,result,started_at,finished_at,created_at) VALUES($1,$2,$3,1,$4,'hi','{}'::jsonb,'{}'::jsonb,$5,'mock','m1','completed',$6,'{\"reply\":\"ok\"}'::jsonb,clock_timestamp(),clock_timestamp(),clock_timestamp())", [randomUUID(), userL2, sess.item.id, sha256(`turn-${i}`), allowId, randomUUID()]);
    }
    await assert.rejects(
      designerRepo.enqueue(userL2, sess.item.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "第16次", attributes: {} }, { id: allowId, maximumCalls: 500, expiresAt: new Date(Date.now() + 86400_000).toISOString(), dailyUserLimit: 500 }, "mock", "m1", sha256("s")),
      (err: { code?: string; statusCode?: number }) => err.code === "AI_DIALOGUE_RATE_LIMITED" && err.statusCode === 429,
    );
    record("ITEM-03/B4-AI", "restricted", "Free monthly AI quota parity (9/10), concurrency race, release, retry, rollover & dialogue 15/min", "1 free+1 bonus+1 paid => 9/10; missing table=>0; 2-way last-slot race=1/1; idemp retry ok; release restores slot; prev-month excluded; credits fallback; L2=daily; 16th turn=429");

    // Item 06 & Item 07 & B4-LINK-1..5 & B4-SEC-1 (restricted): Fail-closed publish_work + paginated store product-link governance (>50 works, >100 auths)
    await assert.rejects(web.query("SELECT ido_trust.can_link_product($1,$2)", [userL2, prod1]), { code: "42501" });
    const contentRepo = createPostgresContentRepository(web, { publicationGovernanceEnabled: true });
    // Draft saved before unauthorized publish MUST survive 403!
    const draftWorkId = randomUUID();
    const dwVer = Number((await admin.query<{ publication_version: number }>(
      "INSERT INTO public.creation_projects(id,user_id,title,public_title,public_body,content_kind,publication_status,visibility,related_product_ids) VALUES($1,$2,'待发布测试作品','待发布测试作品','正文内容','product','draft','private',ARRAY[$3::uuid]) RETURNING publication_version",
      [draftWorkId, userL2, prod1],
    )).rows[0]!.publication_version);
    await assert.rejects(
      contentRepo.publishRequest(userL2, draftWorkId, {
        fields: {
          creation_id: draftWorkId,
          title: "待发布测试作品",
          body: "正文内容",
          content_kind: "product",
          expected_version: dwVer,
          related_product_ids: [prod1],
        },
      }, randomUUID()),
      { code: "PRODUCT_LINK_UNAUTHORIZED" },
    );
    // Draft still exists in DB & 0-product publish succeeds under restricted web_role!
    assert.equal((await admin.query<{ publication_status: string }>("SELECT publication_status FROM public.creation_projects WHERE id=$1", [draftWorkId])).rows[0]?.publication_status, "draft");
    const draftZeroId = randomUUID();
    const dzVer = Number((await admin.query<{ publication_version: number }>(
      "INSERT INTO public.creation_projects(id,user_id,title,public_title,public_body,content_kind,publication_status,visibility,related_product_ids) VALUES($1,$2,'无商品作品','无商品作品','纯分享','product','draft','private','{}'::uuid[]) RETURNING publication_version",
      [draftZeroId, userL2],
    )).rows[0]!.publication_version);
    const pubZero = await contentRepo.publishRequest(userL2, draftZeroId, {
      fields: {
        creation_id: draftZeroId,
        title: "无商品作品",
        body: "纯分享",
        content_kind: "product",
        expected_version: dzVer,
        related_product_ids: [],
      },
    }, randomUUID());
    assert.ok(["published", "pending_review"].includes(pubZero.item.publication_status));

    // Seed 55 linked creations & 105 link authorizations for store1 -> verify restricted SQL cursor pagination finds #51 and #101 + cross-store isolation!
    const tiedTs = "2026-12-09T10:00:00.000000Z";
    let work51Id = "";
    for (let i = 0; i < 55; i += 1) {
      const wid = randomUUID();
      if (i === 50) work51Id = wid;
      await admin.query(
        "INSERT INTO public.creation_projects(id,user_id,title,public_title,public_body,visibility,publication_status,related_product_ids,published_at) VALUES($1,$2,$3,$3,'body','public','published',ARRAY[$4::uuid],$5::timestamptz)",
        [wid, userL2, i === 50 ? "受限第51条作品-RES51" : `受限关联作品-${i}`, prod1, i < 8 ? tiedTs : new Date(Date.now() - i * 1000).toISOString()],
      );
    }
    let auth101Id = "";
    for (let i = 0; i < 105; i += 1) {
      const uid = randomUUID(), aid = randomUUID();
      if (i === 100) auth101Id = aid;
      await admin.query("INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status) VALUES($1::uuid,$1::text,'https://verify.invalid/app','consumer',$2,'active')", [uid, i === 100 ? "受限第101位创作者-RES101" : `受限申请-${i}`]);
      await admin.query("INSERT INTO public.store_product_link_authorizations(id,store_id,product_id,scope,creator_user_id,status,note,created_at) VALUES($1,$2,$3,'product',$4,'pending',$5,$6::timestamptz)", [aid, store1, prod1, uid, `note-${i}`, i < 8 ? tiedTs : new Date(Date.now() - i * 1000).toISOString()]);
    }
    await ops.run(async (tx) => {
      await setMgmtSession(tx, storeStaff1, "store", "store.profile.read");
      const seenW = new Set<string>();
      let curWAt: string | null = null;
      let curWId: string | null = null;
      let curWNull = false;
      for (let p = 0; p < 10; p += 1) {
        const res = (await tx.query<{ r: { items: Array<{ creation_id: string }>; has_more: boolean; next_cursor_at: string | null; next_cursor_id: string | null } }>(
          "SELECT ido_trust.store_list_linked_creations_page('', $1::timestamptz, $2::uuid, $3, 20) AS r",
          [curWAt, curWId, curWNull],
        )).rows[0]!.r;
        for (const it of res.items) {
          assert.equal(seenW.has(it.creation_id), false);
          seenW.add(it.creation_id);
        }
        if (!res.has_more || !res.next_cursor_id) break;
        curWAt = res.next_cursor_at;
        curWId = res.next_cursor_id;
        curWNull = res.next_cursor_at === null;
      }
      assert.ok(seenW.has(work51Id), "Restricted cursor pagination must find 51st creation");
      const hitW = (await tx.query<{ r: { items: Array<{ creation_id: string }> } }>("SELECT ido_trust.store_list_linked_creations_page('res51', NULL, NULL, false, 10) AS r")).rows[0]!.r;
      assert.equal(hitW.items[0]?.creation_id, work51Id);

      // Unlink 51st creation via storeStaff1
      await setMgmtSession(tx, storeStaff1, "store", "store.profile.edit");
      const unlinked = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.store_unlink_creation_products($1,'解除第51条',$2,$3)", [work51Id, randomUUID(), sha256("ul-51")])).rows[0]!;
      assert.equal(unlinked.outcome, "ok");

      // Paginate 105 authorizations & review 101st
      await setMgmtSession(tx, storeStaff1, "store", "store.profile.read");
      const seenA = new Set<string>();
      let curAAt: string | null = null;
      let curAId: string | null = null;
      for (let p = 0; p < 10; p += 1) {
        const res = (await tx.query<{ r: { items: Array<{ id: string }>; has_more: boolean; next_cursor_at: string | null; next_cursor_id: string | null } }>(
          "SELECT ido_trust.store_list_link_authorizations_page('pending', '', $1::timestamptz, $2::uuid, 30) AS r",
          [curAAt, curAId],
        )).rows[0]!.r;
        for (const it of res.items) {
          assert.equal(seenA.has(it.id), false);
          seenA.add(it.id);
        }
        if (!res.has_more || !res.next_cursor_id) break;
        curAAt = res.next_cursor_at;
        curAId = res.next_cursor_id;
      }
      assert.equal(seenA.size, 105);
      assert.ok(seenA.has(auth101Id));
      await setMgmtSession(tx, storeStaff1, "store", "store.profile.edit");
      const rev101 = (await tx.query<{ outcome: string }>("SELECT outcome FROM ido_trust.store_review_link_authorization($1,'approve','通过第101条',30,1,$2,$3)", [auth101Id, randomUUID(), sha256("rev-101")])).rows[0]!;
      assert.equal(rev101.outcome, "ok");

      // Store 2 sees 0 items when searching RES101
      await setMgmtSession(tx, storeStaff2, "store", "store.profile.read");
      const s2Search = (await tx.query<{ r: { items: unknown[] } }>("SELECT ido_trust.store_list_link_authorizations_page('all', 'res101', NULL, NULL, 10) AS r")).rows[0]!.r;
      assert.equal(s2Search.items.length, 0);
    });
    record("ITEM-06/07/B4-LINK", "restricted", "Fail-closed publish_work + paginated >50 creations & >100 auths + store isolation", "403 blocked unauthorized; 0-product allowed; #51 unlinked; #101 approved; 0 dupes; store2=0");
  } finally {
    if (prevSync === undefined) delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    else process.env.WEB_CONSUMER_IDENTITY_SYNC = prevSync;
    if (prevKey === undefined) delete process.env.TRUST_ID_HMAC_KEY;
    else process.env.TRUST_ID_HMAC_KEY = prevKey;
    if (prevVer === undefined) delete process.env.TRUST_ID_HMAC_KEY_VERSION;
    else process.env.TRUST_ID_HMAC_KEY_VERSION = prevVer;
    if (prevPrevKeys === undefined) delete process.env.TRUST_ID_HMAC_PREVIOUS_KEYS;
    else process.env.TRUST_ID_HMAC_PREVIOUS_KEYS = prevPrevKeys;
    await Promise.allSettled([admin.close(), web.close(), mgmt.close(), ops.close(), pay.close(), aiWorker.close()]);
  }
}

function runOfficialProbe(probeDbName: string) {
  console.log(`\n=== PART 5: Official Permission Probe 81/81 (${probeDbName}) ===`);
  // Seed one synthetic pre-existing foreign store & product (as on a live DB) so dashboard-checks foreign-store isolation assertions have a target row.
  const fOwner = randomUUID(), fStore = randomUUID(), fCat = randomUUID(), fProd = randomUUID(), fPv = randomUUID();
  runPsql(probeDbName, `
    INSERT INTO public.profiles(id,identity_subject,identity_issuer,account_domain,display_name,account_status)
    VALUES('${fOwner}','${fOwner}','https://verify.invalid/app','consumer','Probe Foreign Owner','active');
    INSERT INTO public.stores(id,owner_id,name,slug,store_type,status,qualification_expires_at)
    VALUES('${fStore}','${fOwner}','Probe Foreign Shop','pf-${fStore.slice(0, 8)}','merchant','active',now()+interval '1 year');
    INSERT INTO public.product_categories(id,name,slug,allows_products,status)
    VALUES('${fCat}','Probe Foreign Category','pfc-${fCat.slice(0, 8)}',true,'active');
    INSERT INTO public.products(id,store_id,category_id,sku,name,category,base_price,price_version,status,brand_rights_current,ip_rights_current)
    VALUES('${fProd}','${fStore}','${fCat}','PF-SKU-1','Probe Foreign Jacket','Probe Foreign Category',128,'${fPv}','active',true,true);
  `, {}, "seedProbeForeignProduct");
  const probeCfg = {
    admin: connUrl(ADMIN_USER, probeDbName),
    web: connUrl(ROLES.web, probeDbName),
    management: connUrl(ROLES.management, probeDbName),
    operations: connUrl(ROLES.operations, probeDbName),
  };
  const out = execFileSync(
    process.execPath,
    ["--experimental-transform-types", resolve(REPO_ROOT, "ops/consumer-permissions-20261207/regression/probe.mjs")],
    {
      input: JSON.stringify(probeCfg),
      encoding: "utf8",
      cwd: REPO_ROOT,
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  const parsed = JSON.parse(out) as {
    role: { role: string; rolsuper: boolean; rolbypassrls: boolean };
    checks: Array<{ name: string; status: string }>;
  };
  const passed = parsed.checks.filter((c) => c.status === "passed").length;
  const failed = parsed.checks.filter((c) => c.status !== "passed");
  assert.equal(parsed.role.rolsuper, false);
  assert.equal(parsed.role.rolbypassrls, false);
  assert.equal(failed.length, 0, `Official probe failures: ${JSON.stringify(failed)}`);
  record("OFFICIAL-PROBE", "probe", "ops/consumer-permissions-20261207/regression/probe.mjs", `${passed}/${parsed.checks.length} PASS (role=${parsed.role.role}, rolsuper=${parsed.role.rolsuper}, rolbypassrls=${parsed.role.rolbypassrls})`);
  return { total: parsed.checks.length, passed, role: parsed.role };
}

async function main() {
  const ordDb = `${DB_NAME}_ordinary`;
  const noRevDb = `${DB_NAME}_no_reviews`;
  const probeDb = `${DB_NAME}_probe`;
  const allDbs = [ordDb, noRevDb, probeDb, DB_NAME];

  const versionAdmin = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, "postgres") });
  const pgVersion = (await versionAdmin.query<{ version: string }>("SELECT version()")).rows[0]!.version;
  await versionAdmin.close();
  console.log(`PG16 Server: ${pgVersion}`);
  console.log(`Shipped SQL Baseline: ${SHIPPED_REF}`);

  // PART 1: Ordinary DB
  await resetDatabases(allDbs, ordDb);
  await bootstrapBaseDatabase(ordDb, true);
  await runOrdinaryPathSuite(ordDb);

  // PART 2: DB without order_item_reviews
  await resetDatabases(allDbs, noRevDb);
  await bootstrapBaseDatabase(noRevDb, false);
  await runNoOrderReviewsSuite(noRevDb);

  // PART 3: In-place upgrade from genuine shipped 1a3a8b14a baseline (incl. historical deletion runtime) + 2 idempotent reruns
  console.log(`\n=== PART 3: In-Place Upgrade from ${SHIPPED_REF.slice(0, 9)} + 2 Idempotent Reruns (${DB_NAME}) ===`);
  await resetDatabases(allDbs, DB_NAME);
  const histDeletion = await loadHistoricalDeletionRuntime(SHIPPED_REF);
  try {
    assert.notEqual(
      EXPECTED_HISTORICAL_DELETION_MANIFEST,
      ACCOUNT_DELETION_RUNTIME_MANIFEST,
      "Historical 1a3a8b14a deletion manifest must differ from candidate manifest",
    );
    await bootstrapBaseDatabase(DB_NAME, true, histDeletion.installDeletionRuntime);
  } finally {
    histDeletion.cleanup();
  }
  installBaselineSqls(DB_NAME, SHIPPED_REF, true);

  const inspectAdmin = createPostgresDatabase({ connectionString: connUrl(ADMIN_USER, DB_NAME) });
  const preState = (await inspectAdmin.query<{
    has_trust: boolean;
    has_staged: boolean;
    has_order_as_summary: boolean;
    deletion_manifest: string;
    erase_has_trust: boolean;
  }>(
    `SELECT to_regnamespace('ido_trust') IS NOT NULL AS has_trust,
            to_regclass('public.after_sale_staged_evidence') IS NOT NULL AS has_staged,
            to_regclass('ido_platform_book.order_after_sale_summaries') IS NOT NULL AS has_order_as_summary,
            (SELECT manifest FROM account_deletion_runtime.binding) AS deletion_manifest,
            pg_get_functiondef('account_deletion_runtime.erase(uuid,uuid)'::regprocedure) LIKE '%trust_private_files%' AS erase_has_trust`,
  )).rows[0]!;
  assert.equal(preState.has_trust, false, "Baseline 1a3a8b14a must not have ido_trust yet");
  assert.equal(preState.has_staged, false, "Baseline 1a3a8b14a must not have after_sale_staged_evidence yet");
  assert.equal(preState.has_order_as_summary, false, "Baseline 1a3a8b14a must not have order_after_sale_summaries yet");
  assert.equal(preState.deletion_manifest, EXPECTED_HISTORICAL_DELETION_MANIFEST, "Pre-upgrade DB must carry genuine 1a3a8b14a deletion manifest");
  assert.equal(preState.erase_has_trust, false, "Pre-upgrade 1a3a8b14a erase() must NOT contain candidate trust_private_files cleanup");

  // Save genuine PRE-UPGRADE 1a3a8b14a pg_dump snapshot BEFORE any upgrade SQL (carrying genuine historical erase() & manifest)
  if (KEEP_DB) {
    const preDumpBytes = execFileSync("docker", ["exec", CONTAINER, "pg_dump", "-U", ADMIN_USER, "-Fc", DB_NAME], {
      maxBuffer: 100 * 1024 * 1024,
    });
    const dumpPath = resolve(REPO_ROOT, ".tmp/pre-upgrade-1a3a8b14a.dump");
    mkdirSync(dirname(dumpPath), { recursive: true });
    writeFileSync(dumpPath, preDumpBytes);
  }
  record("UPGRADE-PRE", "upgrade", `Genuine ${SHIPPED_REF.slice(0, 9)} baseline captured (+ authentic pre-upgrade pg_dump)`, JSON.stringify(preState));

  const vars = defaultVars(DB_NAME);
  for (let pass = 1; pass <= 3; pass += 1) {
    for (const entry of MANIFEST.sqlUpgradeOrder) {
      runPsql(DB_NAME, readWorktreeFile(entry.path), vars, `pass${pass}:${entry.path}`);
    }
    record(
      `UPGRADE-PASS-${pass}`,
      "upgrade",
      pass === 1 ? `In-place ${MANIFEST.sqlUpgradeOrder.length}-SQL upgrade (Pass 1)` : `Idempotent ${MANIFEST.sqlUpgradeOrder.length}-SQL rerun (Pass ${pass})`,
      `All ${MANIFEST.sqlUpgradeOrder.length} ordered SQL files succeeded with 0 errors`,
    );
  }

  const postState = (await inspectAdmin.query<{ has_trust: boolean; has_staged: boolean; has_order_as_summary: boolean; trust_fns: number; deletion_manifest: string; erase_has_trust: boolean }>(
    `SELECT to_regnamespace('ido_trust') IS NOT NULL AS has_trust,
            to_regclass('public.after_sale_staged_evidence') IS NOT NULL AS has_staged,
            to_regclass('ido_platform_book.order_after_sale_summaries') IS NOT NULL AS has_order_as_summary,
            (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ido_trust') AS trust_fns,
            (SELECT manifest FROM account_deletion_runtime.binding) AS deletion_manifest,
            pg_get_functiondef('account_deletion_runtime.erase(uuid,uuid)'::regprocedure) LIKE '%trust_private_files%'
              AND pg_get_functiondef('account_deletion_runtime.erase(uuid,uuid)'::regprocedure) LIKE '%after_sale_staged_evidence%' AS erase_has_trust`,
  )).rows[0]!;
  await inspectAdmin.close();
  assert.equal(postState.has_trust, true);
  assert.equal(postState.has_staged, true);
  assert.equal(postState.has_order_as_summary, true);
  assert.equal(postState.deletion_manifest, ACCOUNT_DELETION_RUNTIME_MANIFEST);
  assert.equal(postState.erase_has_trust, true);
  record("UPGRADE-POST", "upgrade", "Post-upgrade schema & account_deletion_runtime.erase verified", JSON.stringify(postState));

  // Snapshot pristine upgraded DB for official probe
  runPsql("postgres", `
    SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${probeDb}', '${DB_NAME}') AND pid <> pg_backend_pid();
    DROP DATABASE IF EXISTS ${probeDb};
    CREATE DATABASE ${probeDb} WITH TEMPLATE ${DB_NAME};
  `, {}, "snapshotProbeDb");

  // PART 4: Restricted-role assertions
  await runRestrictedSuite(DB_NAME);

  // PART 5: Official 81/81 probe
  const probeSummary = runOfficialProbe(probeDb);

  if (!KEEP_DB) {
    runPsql("postgres", `
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN (${allDbs.map((n) => `'${n}'`).join(",")}) AND pid <> pg_backend_pid();
      ${allDbs.map((n) => `DROP DATABASE IF EXISTS ${n};`).join("\n")}
    `, {}, "cleanupDbs");
  }

  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify({
    ok: true,
    pgVersion,
    shippedSqlBaseline: SHIPPED_REF,
    preState,
    postState,
    totalChecks: results.length,
    byScope: {
      ordinary: results.filter((r) => r.scope === "ordinary").length,
      upgrade: results.filter((r) => r.scope === "upgrade").length,
      restricted: results.filter((r) => r.scope === "restricted").length,
      probe: results.filter((r) => r.scope === "probe").length,
    },
    officialProbe: probeSummary,
  }, null, 2));
}

main().catch((err) => {
  console.error("\n[PG16 UPGRADE & RBAC VERIFICATION FAILED]\n", err);
  process.exit(1);
});
