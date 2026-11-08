// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { platformSupervisionMigration } from "../../server/storage/postgres/platform-supervision-migration.ts";
import { managementAccountMigration } from "../../server/storage/postgres/management-account-migration.ts";
import { createPostgresStoreOnboardingRepository } from "../../server/storage/postgres/store-onboarding-repository.ts";
import { createStoreOnboardingService } from "../../server/orchestration/store-onboarding-service.ts";
import { createMerchantCatalogService } from "../../server/orchestration/merchant-catalog-service.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresManagementAccountRepository } from "../../server/storage/postgres/management-account-repository.ts";
import { managementAccountId } from "../../server/context/management-account.ts";
import { normalizeStoreApplication } from "../../server/context/merchant-catalog.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";
import type { StoreOnboardingState } from "../../src/app/features/management/storeOnboardingApi.ts";

const connection = process.env.REGISTRATION_TEST_DATABASE_URL;
(connection ? describe : describe.skip).sequential("independent shop onboarding with real PostgreSQL", () => {
  const url = new URL(connection ?? "postgres://localhost/postgres");
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw Error("LOCAL_TEST_DATABASE_REQUIRED");
  const root = createPostgresDatabase({ connectionString: connection ?? url.href }), name = `onboarding_test_${randomUUID().replaceAll("-", "")}`;
  url.pathname = `/${name}`;
  const db = createPostgresDatabase({ connectionString: url.href });
  const onboard = createStoreOnboardingService(createPostgresStoreOnboardingRepository(db)), accounts = createPostgresManagementAccountRepository(db);
  const repository = createPostgresMerchantCatalogRepository(db, true), governance = createPostgresPlatformGovernanceRepository(db, true), catalog = createMerchantCatalogService(repository, governance);
  const principal = (domain: "store" | "platform"): IdentityPrincipal => {
    const subject = randomUUID(), issuer = `https://identity.example.test/realms/${domain}`;
    return { accountDomain: domain, accountId: managementAccountId(domain, issuer, subject), subject, issuer, email: null, displayName: "Synthetic applicant", avatarUrl: null, role: domain === "store" ? "merchant" : "admin", assuranceLevel: "aal2", authenticationMethods: [] };
  };
  const shop = principal("store"), admin = principal("platform"), reviewer = principal("platform");
  const form = { name: "测试入驻店铺", store_type: "merchant", logo_url: "", description: "真实隔离数据库中的测试店铺", entity_type: "individual", entity_name: "测试主体", contact_name: "测试联系人", contact_phone: "13800138000", product_categories: ["礼物定制"], accept_agreement: true, expected_revision: null as string | null };
  let state: StoreOnboardingState;
  beforeAll(async () => {
    await root.query(`CREATE DATABASE ${name}`);
    await applyPostgresMigrations(db, [...postgresSchemaMigrations, platformSupervisionMigration, managementAccountMigration]);
    for (const [p, role] of [[admin, "super_admin"], [reviewer, "merchant_reviewer"]] as const) {
      await db.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Synthetic reviewer')", [p.accountId, p.issuer, p.subject]);
      await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Synthetic reviewer')", [p.accountId, p.issuer, p.subject]);
      await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$1,'Isolated test bootstrap')", [p.accountId, role]);
    }
  }, 120000);
  afterAll(async () => { await db.close(); await root.query(`DROP DATABASE IF EXISTS ${name}`); await root.close(); });
  const read = async () => await onboard.read(shop) as StoreOnboardingState;
  const review = async (decision: string, p = admin) => { const key = randomUUID(); return catalog.transitionStore(p, state.store!.id, { decision, reason: "测试审核意见", idempotency_key: key }, key); };
  // User-approved 2026-10-29 (3057bc2ce): store accounts sign in with phone and password; onboarding no longer requires aal2.
  it("permits only the independent store identity; registration grants nothing", async () => {
    expect(await read()).toEqual({ store: null, revision: null, authorized: false });
    await expect(accounts.assertAccess(shop)).rejects.toMatchObject({ statusCode: 403 });
    for (const p of [admin, { ...shop, accountDomain: "consumer" as const }, { ...shop, accountId: randomUUID() }]) {
      expect(() => onboard.read(p)).toThrow();
    }
    expect(await onboard.read({ ...shop, assuranceLevel: "aal1" as const })).toEqual({ store: null, revision: null, authorized: false });
    expect(() => onboard.submit(shop, { ...form, role: "admin" }, randomUUID())).toThrow();
  });
  it("submits once under parallel retries and appears in the real platform review queue", async () => {
    const key = randomUUID();
    const results = await Promise.all([onboard.submit(shop, form, key), onboard.submit(shop, form, key)]);
    expect(results[0]).toEqual(results[1]); state = await read();
    expect(state).toMatchObject({ authorized: false, store: { status: "pending" } });
    expect((await db.query("select account_domain from profiles where id=$1", [shop.accountId])).rows[0]).toEqual({ account_domain: "store" });
    expect((await db.query("select * from management_accounts where id=$1", [shop.accountId])).rowCount).toBe(0);
    expect(await catalog.listStoreApplications(admin, { status: "pending", limit: "20" })).toMatchObject({ items: [expect.objectContaining({ id: state.store!.id })] });
    await expect(onboard.submit(shop, { ...form, name: "Changed shop" }, key)).rejects.toMatchObject({ statusCode: 409 });
    await expect(accounts.assertAccess(shop)).rejects.toMatchObject({ statusCode: 403 });
  });
  it("returns rejection reasons and accepts corrected applications with fresh revision", async () => {
    await review("reject"); state = await read();
    expect(state.store).toMatchObject({ status: "rejected", rejection_reason: "测试审核意见" });
    await expect(onboard.submit(shop, form, randomUUID())).rejects.toMatchObject({ statusCode: 409 });
    await onboard.submit(shop, { ...form, expected_revision: state.revision }, randomUUID()); state = await read();
    expect(state.store?.status).toBe("pending");
  });
  it("requires valid qualifications and dual permissions before atomically approving and binding", async () => {
    await expect(review("approve")).rejects.toMatchObject({ code: "STORE_QUALIFICATION_REQUIRED" });
    const key = randomUUID();
    await catalog.updateStoreQualification(admin, state.store!.id, { qualification_type: "经营资质", qualification_number: "SYNTHETIC-QUALIFICATION", qualification_expires_at: new Date(Date.now() + 90 * 86400000).toISOString(), reason: "本地测试资质核验", idempotency_key: key }, key);
    await expect(review("approve", reviewer)).rejects.toMatchObject({ statusCode: 403 });
    expect((await read()).store?.status).toBe("pending");
    expect((await db.query("select * from management_accounts where id=$1", [shop.accountId])).rowCount).toBe(0);
    const approveKey = randomUUID(), request = { decision: "approve", reason: "本地测试审核通过", idempotency_key: approveKey };
    const approvals = await Promise.all([catalog.transitionStore(admin, state.store!.id, request, approveKey), catalog.transitionStore(admin, state.store!.id, request, approveKey)]);
    expect(approvals.map(result => result.replayed).sort()).toEqual([false, true]);
    expect(await catalog.transitionStore(admin, state.store!.id, request, approveKey)).toMatchObject({ replayed: true });
    state = await read(); expect(state.authorized).toBe(true); await accounts.assertAccess(shop);
    expect(await catalog.getMerchantStore(shop)).toMatchObject({ store: { id: state.store!.id } });
    expect((await db.query("select * from platform_admin_audit_events where resource_type='management_account' and resource_id=$1", [shop.accountId])).rowCount).toBe(1);
    await expect(onboard.submit(shop, { ...form, expected_revision: state.revision }, randomUUID())).rejects.toMatchObject({ statusCode: 409 });
  });
  it("never reactivates a suspended account through onboarding or store restoration", async () => {
    await accounts.setStatus(admin.accountId, shop.accountId, "suspended", 1, "本地停用测试", randomUUID());
    await expect(read()).rejects.toMatchObject({ statusCode: 403 });
    await expect(onboard.submit(shop, form, randomUUID())).rejects.toMatchObject({ statusCode: 403 });
    await review("disable"); await review("restore");
    await expect(accounts.assertAccess(shop)).rejects.toMatchObject({ statusCode: 403 });
  });
  it("never converts a legacy APP store owner into a management account", async () => {
    const owner = randomUUID(), id = randomUUID();
    await db.query("insert into profiles(id,display_name) values($1,'Synthetic APP owner')", [owner]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'Legacy APP shop',$1::uuid::text,'merchant','pending',now()+interval '90 days')", [id, owner]);
    const key = randomUUID(); await catalog.transitionStore(admin, id, { decision: "approve", reason: "本地旧账号隔离测试", idempotency_key: key }, key);
    expect((await db.query("select account_domain from profiles where id=$1", [owner])).rows[0]?.account_domain).toBe("consumer");
    expect((await db.query("select * from management_accounts where id=$1", [owner])).rowCount).toBe(0);
  });
  it("accepts one correction per rejected revision and never overwrites it with an old retry", async () => {
    const applicant = principal("store"), initialKey = randomUUID();
    const pending = await onboard.submit(applicant, form, initialKey) as StoreOnboardingState;
    const rejectKey = randomUUID();
    await catalog.transitionStore(admin, pending.store!.id, { decision: "reject", reason: "请补充申请资料", idempotency_key: rejectKey }, rejectKey);
    const rejected = await onboard.read(applicant) as StoreOnboardingState;
    expect(await onboard.submit(applicant, form, initialKey)).toEqual(rejected);
    const requests = Array.from({ length: 4 }, (_, index) => ({ key: randomUUID(), body: { ...form, name: `修正申请 ${index}`, expected_revision: rejected.revision } }));
    const outcomes = await Promise.allSettled(requests.map(request => onboard.submit(applicant, request.body, request.key)));
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    for (const result of outcomes) if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "MANAGEMENT_ACCOUNT_DENIED", statusCode: 409 });
    const winner = requests[outcomes.findIndex(result => result.status === "fulfilled")]!;
    const corrected = await onboard.read(applicant) as StoreOnboardingState;
    expect(corrected).toMatchObject({ authorized: false, store: { id: pending.store!.id, name: winner.body.name, status: "pending", rejection_reason: null } });
    expect(corrected.revision).not.toBe(rejected.revision);
    expect(await onboard.submit(applicant, winner.body, winner.key)).toEqual(corrected);
    await expect(onboard.submit(applicant, form, initialKey)).rejects.toMatchObject({ statusCode: 409 });
    expect(await onboard.read(applicant)).toEqual(corrected);
    expect((await db.query("select count(*)::int n from stores where owner_id=$1", [applicant.accountId])).rows[0]).toEqual({ n: 1 });
    await expect(accounts.assertAccess(applicant)).rejects.toMatchObject({ statusCode: 403 });
  });
  it.each(["independent", "legacy repository"] as const)("requires new qualification verification after corrected submission through %s", async entry => {
    const applicant = principal("store");
    const pending = await onboard.submit(applicant, form, randomUUID()) as StoreOnboardingState;
    const storeId = pending.store!.id;
    const qualify = async () => {
      const key = randomUUID();
      return catalog.updateStoreQualification(admin, storeId, { qualification_type: "经营资质", qualification_number: "SYNTHETIC-RESUBMIT", qualification_expires_at: new Date(Date.now() + 90 * 86400000).toISOString(), reason: "核验本次申请主体", idempotency_key: key }, key);
    };
    await qualify();
    const qualificationBefore = (await db.query("select qualification_type,qualification_number,qualification_expires_at,qualification_verified_at,qualification_updated_by from stores where id=$1", [storeId])).rows[0];
    const rejectKey = randomUUID();
    await catalog.transitionStore(admin, storeId, { decision: "reject", reason: "主体信息需要修正", idempotency_key: rejectKey }, rejectKey);
    const rejected = await onboard.read(applicant) as StoreOnboardingState;
    const corrected = { ...form, entity_name: "修正后的不同经营主体", expected_revision: rejected.revision };
    if (entry === "independent") await onboard.submit(applicant, corrected, randomUUID());
    else await createPostgresMerchantCatalogRepository(db).submitStoreApplication(applicant.accountId, normalizeStoreApplication(corrected));
    expect((await db.query("select qualification_type,qualification_number,qualification_expires_at,qualification_verified_at,qualification_updated_by from stores where id=$1", [storeId])).rows[0]).toEqual(qualificationBefore);
    const approveKey = randomUUID(), approval = { decision: "approve", reason: "审批修正后的申请", idempotency_key: approveKey };
    await expect(catalog.transitionStore(admin, storeId, approval, approveKey)).rejects.toMatchObject({ code: "STORE_QUALIFICATION_REQUIRED", statusCode: 409 });
    await expect(accounts.assertAccess(applicant)).rejects.toMatchObject({ statusCode: 403 });
    expect((await db.query("select count(*)::int n from store_governance_events where store_id=$1 and action='approve'", [storeId])).rows[0]).toEqual({ n: 0 });
    await qualify();
    await catalog.transitionStore(admin, storeId, approval, approveKey);
    expect(await onboard.read(applicant)).toMatchObject({ authorized: true, store: { status: "active", application: { entity_name: corrected.entity_name } } });
    expect((await db.query("select count(*)::int n from store_governance_events where store_id=$1 and action='qualification_update'", [storeId])).rows[0]).toEqual({ n: 2 });
  });
  it("rejects stale review snapshots even when status stays pending, then replays only the original intent", async () => {
    const applicant = principal("store");
    const pending = await onboard.submit(applicant, form, randomUUID()) as StoreOnboardingState;
    const storeId = pending.store!.id;
    const oldDetail = await catalog.getStoreApplicationDetail(admin, storeId);
    expect(oldDetail.review_revision).toMatch(/^[a-f0-9]{64}$/u);
    // Same visible millisecond, distinct database snapshot: do not round revisions through JS Dates.
    await db.query("update stores set updated_at=updated_at+interval '1 microsecond' where id=$1", [storeId]);
    const fresh = await catalog.getStoreApplicationDetail(admin, storeId);
    expect(fresh.review_revision).not.toBe(oldDetail.review_revision);
    const key = randomUUID(), request = { decision: "reject", reason: "审核版本检查", idempotency_key: key, expected_revision: oldDetail.review_revision };
    await expect(catalog.transitionStore(admin, storeId, request, key)).rejects.toMatchObject({ statusCode: 409, code: "STORE_GOVERNANCE_REVISION_CONFLICT" });
    expect((await db.query("select count(*)::int n from store_governance_events where store_id=$1", [storeId])).rows[0]).toEqual({ n: 0 });
    const refreshedRequest = { ...request, expected_revision: fresh.review_revision };
    await catalog.transitionStore(admin, storeId, refreshedRequest, key);
    await expect(catalog.transitionStore(admin, storeId, refreshedRequest, key)).resolves.toMatchObject({ replayed: true });
    await expect(catalog.transitionStore(admin, storeId, request, key)).rejects.toMatchObject({ code: "STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT" });
    const rejected = await onboard.read(applicant) as StoreOnboardingState;
    await onboard.submit(applicant, { ...form, entity_name: "已重新提交的主体", expected_revision: rejected.revision }, randomUUID());
    const staleKey = randomUUID();
    await expect(catalog.transitionStore(admin, storeId, { ...refreshedRequest, idempotency_key: staleKey }, staleKey)).rejects.toMatchObject({ code: "STORE_GOVERNANCE_REVISION_CONFLICT" });
    expect(await onboard.read(applicant)).toMatchObject({ store: { status: "pending", application: { entity_name: "已重新提交的主体" } } });
  });
  it("serializes identical qualification saves and rejects competing edits from an old detail", async () => {
    const applicant=principal("store"),pending=await onboard.submit(applicant,form,randomUUID()) as StoreOnboardingState,storeId=pending.store!.id;
    const detail=await catalog.getStoreApplicationDetail(admin,storeId),key=randomUUID();
    const body={qualification_type:"经营资质",qualification_number:"SNAPSHOT-001",qualification_expires_at:new Date(Date.now()+90*86400000).toISOString(),reason:"核验并发保存测试",idempotency_key:key,expected_revision:detail.review_revision};
    const results=await Promise.all(Array.from({length:6},()=>catalog.updateStoreQualification(admin,storeId,body,key)));
    expect(results.filter(result=>!result.replayed)).toHaveLength(1);
    expect((await db.query("select count(*)::int n from store_governance_events where store_id=$1 and action='qualification_update'",[storeId])).rows[0]).toEqual({n:1});
    const staleKey=randomUUID();
    await expect(catalog.updateStoreQualification(admin,storeId,{...body,qualification_number:"STALE-UPDATE",idempotency_key:staleKey},staleKey)).rejects.toMatchObject({code:"STORE_GOVERNANCE_REVISION_CONFLICT",statusCode:409});
    const fresh=await catalog.getStoreApplicationDetail(admin,storeId);
    await expect(catalog.updateStoreQualification(admin,storeId,{...body,expected_revision:fresh.review_revision},key)).rejects.toMatchObject({code:"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT"});
    const requests=Array.from({length:3},(_,index)=>({...body,idempotency_key:randomUUID(),qualification_number:`FRESH-${index}`,expected_revision:fresh.review_revision}));
    const outcomes=await Promise.allSettled(requests.map(request=>catalog.updateStoreQualification(admin,storeId,request,request.idempotency_key)));
    expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    for(const outcome of outcomes)if(outcome.status==="rejected")expect(outcome.reason).toMatchObject({code:"STORE_GOVERNANCE_REVISION_CONFLICT",statusCode:409});
    const winner=requests[outcomes.findIndex(result=>result.status==="fulfilled")]!;
    expect(await catalog.getStoreApplicationDetail(admin,storeId)).toMatchObject({qualification_number:winner.qualification_number,status:"pending"});
    expect((await db.query("select count(*)::int n from store_governance_events where store_id=$1 and action='qualification_update'",[storeId])).rows[0]).toEqual({n:2});
  });
  async function approvedApplicant() {
    const applicant = principal("store");
    const pending = await onboard.submit(applicant, form, randomUUID()) as StoreOnboardingState;
    const storeId = pending.store!.id, qualificationKey = randomUUID(), approveKey = randomUUID();
    await catalog.updateStoreQualification(admin, storeId, { qualification_type: "经营资质", qualification_number: "SYNTHETIC-STATUS", qualification_expires_at: new Date(Date.now() + 90 * 86400000).toISOString(), reason: "状态并发测试", idempotency_key: qualificationKey }, qualificationKey);
    const approval = { decision: "approve", reason: "状态并发测试", idempotency_key: approveKey };
    await catalog.transitionStore(admin, storeId, approval, approveKey);
    return { applicant, storeId, approval, approveKey };
  }
  it("keeps a disabled store disabled when the old approval request is retried", async () => {
    const { applicant, storeId, approval, approveKey } = await approvedApplicant();
    const disableKey = randomUUID();
    await catalog.transitionStore(admin, storeId, { decision: "disable", reason: "暂停营业测试", idempotency_key: disableKey }, disableKey);
    const outcomes = await Promise.all(Array.from({ length: 4 }, () => catalog.transitionStore(admin, storeId, approval, approveKey)));
    expect(outcomes.every(result => result.replayed)).toBe(true);
    expect(await onboard.read(applicant)).toMatchObject({ authorized: false, store: { status: "disabled" } });
    expect((await db.query("select count(*)::int n from store_governance_events where store_id=$1 and action='approve'", [storeId])).rows[0]).toEqual({ n: 1 });
    expect((await db.query("select count(*)::int n from platform_admin_audit_events where resource_type='management_account' and resource_id=$1", [applicant.accountId])).rows[0]).toEqual({ n: 1 });
  });
  it("keeps account suspension effective across concurrent store restoration and stale status retries", async () => {
    const { applicant, storeId } = await approvedApplicant();
    const disableKey = randomUUID(), restoreKey = randomUUID(), suspendKey = randomUUID();
    await catalog.transitionStore(admin, storeId, { decision: "disable", reason: "恢复并发测试", idempotency_key: disableKey }, disableKey);
    const suspend = () => accounts.setStatus(admin.accountId, applicant.accountId, "suspended", 1, "停用并发测试", suspendKey);
    await Promise.all([
      catalog.transitionStore(admin, storeId, { decision: "restore", reason: "恢复并发测试", idempotency_key: restoreKey }, restoreKey),
      suspend(),
    ]);
    expect((await db.query("select status from stores where id=$1", [storeId])).rows[0]).toEqual({ status: "active" });
    expect((await db.query("select status,version::int from management_accounts where id=$1", [applicant.accountId])).rows[0]).toEqual({ status: "suspended", version: 2 });
    await expect(accounts.assertAccess(applicant)).rejects.toMatchObject({ statusCode: 403 });
    await expect(onboard.read(applicant)).rejects.toMatchObject({ statusCode: 403 });
    await expect(onboard.submit(applicant, form, randomUUID())).rejects.toMatchObject({ statusCode: 403 });
    await expect(accounts.setStatus(admin.accountId, applicant.accountId, "active", 1, "旧版本恢复测试", randomUUID())).rejects.toMatchObject({ statusCode: 409 });
    await accounts.setStatus(admin.accountId, applicant.accountId, "active", 2, "显式恢复账号", randomUUID());
    await suspend();
    expect((await db.query("select status,version::int from management_accounts where id=$1", [applicant.accountId])).rows[0]).toEqual({ status: "active", version: 3 });
    expect(await onboard.read(applicant)).toMatchObject({ authorized: true, store: { status: "active" } });
    expect((await db.query("select count(*)::int n from platform_admin_audit_events where resource_type='management_account' and resource_id=$1", [applicant.accountId])).rows[0]).toEqual({ n: 3 });
  });
  it.each(["read", "submit"] as const)("serializes approval against applicant %s without a deadlock", async operation => {
    const applicant = principal("store");
    const pending = await onboard.submit(applicant, form, randomUUID()) as StoreOnboardingState;
    const storeId = pending.store!.id;
    const qualificationKey = randomUUID();
    await catalog.updateStoreQualification(admin, storeId, { qualification_type: "经营资质", qualification_number: "SYNTHETIC-RACE", qualification_expires_at: new Date(Date.now() + 90 * 86400000).toISOString(), reason: "并发审核测试", idempotency_key: qualificationKey }, qualificationKey);
    let entered!: () => void, release!: () => void;
    const locked = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const observed: Database = { query: (sql, params) => db.query(sql, params), health: () => db.health(), close: async () => {},
      run: work => db.run(tx => work({ query: async <Row extends object>(sql: string, params?: readonly unknown[]) => {
        const result = await tx.query<Row>(sql, params);
        if (sql === "select * from stores where id=$1::uuid for update") { entered(); await gate; }
        return result;
      } })),
    };
    const reviewing = createMerchantCatalogService(createPostgresMerchantCatalogRepository(observed, true), governance);
    const key = randomUUID();
    const approval = Promise.allSettled([reviewing.transitionStore(admin, storeId, { decision: "approve", reason: "并发审核测试", idempotency_key: key }, key)]);
    await locked;
    const application = Promise.allSettled([operation === "read" ? onboard.read(applicant) : onboard.submit(applicant, { ...form, expected_revision: pending.revision }, randomUUID())]);
    try {
      await expect.poll(async () => Number((await db.query("select count(*)::int n from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.datname=current_database() and l.locktype='transactionid' and not l.granted")).rows[0]!.n)).toBeGreaterThan(0);
    } finally { release(); }
    const [approved, result] = await Promise.all([approval, application]);
    expect(approved[0]).toMatchObject({ status: "fulfilled" });
    expect(result[0]).toMatchObject(operation === "read" ? { status: "fulfilled", value: { authorized: true, store: { status: "active" } } } : { status: "rejected", reason: { code: "MANAGEMENT_ACCOUNT_DENIED", statusCode: 409 } });
    expect(await onboard.read(applicant)).toMatchObject({ authorized: true, store: { status: "active" } });
    expect((await db.query("select count(*)::int n from platform_admin_audit_events where resource_type='management_account' and resource_id=$1", [applicant.accountId])).rows[0]).toEqual({ n: 1 });
  });
});
