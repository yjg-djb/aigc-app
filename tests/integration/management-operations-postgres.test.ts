import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresSettlementRepository } from "../../server/storage/postgres/settlement-repository.ts";
import { createSettlementService } from "../../server/orchestration/settlement-service.ts";
import { createPlatformAuthorizer } from "../../server/orchestration/platform-authorizer.ts";
import { createManagementOperationsAuthorization } from "../../server/api/routes/management-operations-authorization.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
const suite = process.env.TEST_DATABASE_URL ? describe : describe.skip;
suite.sequential("management role enforcement with PostgreSQL", () => {
  let db: Database, platform: ReturnType<typeof createPostgresPlatformGovernanceRepository>;
  const person = (): IdentityPrincipal => { const id = randomUUID(); return { accountId: id, subject: id, issuer: "management-operations-test", email: null, displayName: "Operations test", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [{ method: "totp", timestamp: 1 }] }; };
  const finance = person(), auditor = person(), order = person(), unassigned = person();
  const check = (actor: IdentityPrincipal, path: string, method = "GET") => createManagementOperationsAuthorization({ authenticate: async () => actor, authorize: createPlatformAuthorizer(platform).authorize })({ req: { method } as IncomingMessage, url: new URL(path, "http://local") });
  beforeAll(async () => { db = createPostgresDatabase({ connectionString: process.env.TEST_DATABASE_URL! }); await applyPostgresMigrations(db, postgresSchemaMigrations); platform = createPostgresPlatformGovernanceRepository(db); const bootstrap = person(); await platform.ensurePrincipal(bootstrap); await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Test bootstrap') on conflict(user_id,role) do nothing", [bootstrap.accountId]); for (const actor of [finance, auditor, order, unassigned]) await platform.ensurePrincipal(actor); for (const [id, role] of [[finance.accountId, "finance_operator"], [auditor.accountId, "auditor"], [order.accountId, "order_operator"]]) await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$1,'Role test fixture')", [id, role]); }, 120000);
  afterAll(async () => { await db?.close(); });
  it("rejects an identity admin without the required database role", async () => { await expect(check(unassigned, "/api/admin/settlement-batches", "POST")).rejects.toMatchObject({ statusCode: 403 }); });
  it("allows real finance reads, keeps auditing read-only and separates after-sales", async () => {
    await check(finance, "/api/admin/settlement-batches"); await expect(createSettlementService(createPostgresSettlementRepository(db),platform).listBatches(finance, { status: "all", cursor: null, limit: 20 })).resolves.toMatchObject({ items: expect.any(Array) });
    await check(auditor, "/api/admin/settlement-adjustments"); await expect(check(auditor, "/api/admin/settlement-adjustments", "POST")).rejects.toMatchObject({ statusCode: 403 });
    await check(order, "/api/admin/after-sales/id/actions", "POST"); await expect(check(order, "/api/admin/settlement-batches", "POST")).rejects.toMatchObject({ statusCode: 403 });
    await expect(check(finance, "/api/admin/after-sales/id/actions", "POST")).rejects.toMatchObject({ statusCode: 403 });
  });
  it("enforces MFA and immediately observes role revocation", async () => {
    await expect(check({ ...finance, assuranceLevel: "aal1" }, "/api/admin/settlement-batches")).rejects.toMatchObject({ statusCode: 403 });
    await db.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1", [finance.accountId]);
    await expect(check(finance, "/api/admin/settlement-batches")).rejects.toMatchObject({ statusCode: 403 });
  });
  it("requires financial permission before a refund can be scheduled from after-sales", async () => {
    const service = createAfterSalesService(createPostgresAfterSalesRepository(db), { provider: "stripe", configured: false, async requestRefund() { throw new Error("No provider calls allowed in test"); }, verifyWebhook() { return { ignored: true }; } }, platform);
    const key = randomUUID();
    await expect(service.transition(order, "platform", randomUUID(), { action: "prepare_refund", note: "Test refund permissions", idempotency_key: key }, key)).rejects.toMatchObject({ statusCode: 403, code: "PLATFORM_PERMISSION_DENIED" });
  });
});
