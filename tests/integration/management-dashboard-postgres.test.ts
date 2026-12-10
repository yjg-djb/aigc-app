import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresManagementDashboardRepository } from "../../server/storage/postgres/management-dashboard-repository.ts";
import { createManagementDashboardService } from "../../server/orchestration/management-dashboard-service.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPlatformGovernanceService } from "../../server/orchestration/platform-governance-service.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";

const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite.sequential("management dashboard PostgreSQL isolation", () => {
  let database: Database;
  let service: ReturnType<typeof createManagementDashboardService>;
  const account = randomUUID(), otherAccount = randomUUID(), store = randomUUID(), otherStore = randomUUID();
  const principal: IdentityPrincipal = { accountId: account, subject: account, issuer: "management-test", email: null, displayName: "Store operator", avatarUrl: null, role: "merchant", assuranceLevel: "aal2", authenticationMethods: [{ method: "totp", timestamp: 1 }] };
  const values = (result: Awaited<ReturnType<typeof service.merchant>>) => Object.fromEntries(result.metrics.map(metric => [metric.key, metric.value]));
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: process.env.TEST_DATABASE_URL!, applicationName: "management-dashboard-test" });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    const platform = createPostgresPlatformGovernanceRepository(database);
    await platform.ensurePrincipal(principal); await platform.ensurePrincipal({ ...principal, accountId: otherAccount, subject: otherAccount });
    for (const [id, owner] of [[store, account], [otherStore, otherAccount]]) await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Test store',$3,'merchant','active','2099-01-01')", [id, owner, id]);
    service = createManagementDashboardService(createPostgresManagementDashboardRepository(database));
  }, 120_000);
  afterAll(async () => { await database?.close(); });
  it("returns real zero counts for an empty store", async () => {
    const result = await service.merchant(principal, null);
    expect(result.store_id).toBe(store); expect(result.period).toBe("current_snapshot");
    expect(Object.values(values(result))).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // The to-do counts lead; today's numbers and the qualification expiry come alongside.
    expect(result.metrics.slice(0, 4).map(metric => metric.key)).toEqual(["awaiting_shipment", "open_after_sales", "low_stock", "rejected_products"]);
    expect(result.today).toEqual({ orders: 0, sales: 0, currency: "CNY" });
    expect(result.metrics.every(metric => !/status=|stock|threshold|starts_at/u.test(metric.definition))).toBe(true);
  });
  it("counts only owned products and variants, with no cross-store totals", async () => {
    for (const [id, count] of [[store, 2], [otherStore, 5]] as const) for (let n = 0; n < count; n++) {
      const product = randomUUID();
      await database.query("insert into products(id,store_id,name,base_price,status) values($1,$2,'Dashboard product',10,'active')", [product, id]);
      await database.query("insert into product_variants(id,product_id,name,price,stock,low_stock_threshold) values($1,$2,'S',10,1,2)", [randomUUID(), product]);
    }
    expect(values(await service.merchant(principal, store))).toMatchObject({ products: 2, active_products: 2, low_stock: 2 });
    expect(values(await service.merchant({ ...principal, accountId: otherAccount }, otherStore))).toMatchObject({ products: 5, low_stock: 5 });
  });
  it("rejects a foreign store even for a caller with the admin identity role", async () => {
    await expect(service.merchant(principal, otherStore)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.merchant({ ...principal, role: "admin" }, otherStore)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.merchant({ ...principal, role: "consumer" }, store)).rejects.toMatchObject({ code: "MERCHANT_ROLE_REQUIRED" });
  });
  it("rejects store users on platform services even after MFA", async () => {
    const platform = createPlatformGovernanceService(createPostgresPlatformGovernanceRepository(database));
    await expect(platform.overview(principal)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    const overview = await createPostgresPlatformGovernanceRepository(database).overview() as { queues: Record<string, number>; today: Record<string, unknown> };
    expect(Object.keys(overview.queues)).toEqual([
      "stores",
      "store_renewals",
      "real_name_verifications",
      "creator_certifications",
      "products",
      "crowdfunding",
      "publications",
      "order_reviews",
      "orders",
      "after_sales",
      "platform_after_sales",
      "content",
      "ai",
      "finance",
    ]);
    expect(Object.keys(overview.today).sort()).toEqual(["ai_failures", "ai_generations", "currency", "new_users", "orders", "sales"]);
    for (const key of ["orders", "new_users", "ai_generations", "ai_failures"]) expect(Number.isInteger(overview.today[key])).toBe(true);
    expect(typeof overview.today.sales).toBe("number");
    await expect(platform.createPolicy(principal, "rules", {})).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(platform.changeRole(principal, {})).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
  });
  it("reflects inventory changes immediately", async () => {
    await database.query("update product_variants set stock=20 where product_id in(select id from products where store_id=$1)", [store]);
    expect(values(await service.merchant(principal, store)).low_stock).toBe(0);
  });
  it("audits a platform license approval and makes revocation effective in APP catalog reads", async () => {
    const actorId = randomUUID(), license = randomUUID(), category = randomUUID(), product = randomUUID();
    const actor = { ...principal, accountId: actorId, subject: actorId, role: "admin" as const };
    const repository = createPostgresPlatformGovernanceRepository(database);
    await repository.ensurePrincipal(actor);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_operator','active',$1,'Management policy test')", [actorId]);
    const governance = createPlatformGovernanceService(repository);
    await database.query("insert into product_categories(id,name,slug,status,allows_products) values($1,'Test category',$2,'active',true)", [category, category]);
    await governance.createPolicy(actor, "licenses", { resource_id: license, idempotency_key: randomUUID(), ip_name: "Authorized test IP", licensor_name: "Test rights owner", license_reference: "TEST-001", evidence_object_path: "private/licenses/test.pdf", licensee_store_id: store, channels: ["marketplace"], category_ids: [category], territories: ["CN"], starts_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 86400_000).toISOString(), reason: "Register evidence for integration test" });
    await governance.transitionPolicy(actor, "licenses", license, { status: "active", reason: "Reviewed evidence in integration test", idempotency_key: randomUUID() });
    await database.query("insert into products(id,store_id,category_id,ip_license_id,name,category,base_price,status) values($1,$2,$3,$4,'Licensed test product','Test category',10,'active')", [product, store, category, license]);
    const catalog = createPostgresCatalogReadRepository(database);
    expect((await catalog.listProducts(null, 50)).items.some(item => item.id === product)).toBe(true);
    expect(values(await service.merchant(principal, store)).licenses).toBe(1);
    await governance.transitionPolicy(actor, "licenses", license, { status: "revoked", reason: "Revoke evidence in integration test", idempotency_key: randomUUID() });
    expect((await catalog.listProducts(null, 50)).items.some(item => item.id === product)).toBe(false);
    expect(values(await service.merchant(principal, store)).licenses).toBe(0);
    expect((await database.query("select id from policy_governance_events where actor_id=$1 and resource_id=$2", [actorId, license])).rows).toHaveLength(3);
  });
  it("rejects disabled stores and malformed IDs", async () => {
    const adminId = randomUUID(), key = randomUUID();
    const admin = { ...principal, accountId: adminId, subject: adminId, role: "admin" as const };
    const platform = createPostgresPlatformGovernanceRepository(database);
    await platform.ensurePrincipal(admin);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'merchant_reviewer','active',$1,'Management test authorization') on conflict(user_id,role) do nothing", [adminId]);
    const governance = createMerchantCatalogService(createPostgresMerchantCatalogRepository(database), platform);
    await governance.transitionStore(admin, store, { decision: "disable", reason: "Test store suspension with audit", idempotency_key: key }, key);
    await expect(service.merchant(principal, store)).rejects.toMatchObject({ code: "ACTIVE_STORE_REQUIRED" });
    expect((await database.query("select id from store_governance_events where store_id=$1 and action='disable'", [store])).rows).toHaveLength(1);
    await expect(service.merchant(principal, "invalid")).rejects.toMatchObject({ statusCode: 400 });
  });
});
