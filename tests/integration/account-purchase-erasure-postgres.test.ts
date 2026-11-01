import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Database } from "../../server/core/database.ts";
import type { AccountErasureClaim } from "../../server/context/account-erasure.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installDesignerCart } from "../../server/storage/postgres/designer-cart-schema.ts";
import { installDesignerWorkspaceSchema } from "../../server/storage/postgres/designer-workspace-schema.ts";
import { installDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { installSavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installSavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installMaterialProvenanceSchema } from "../../server/storage/postgres/creative-material-provenance.ts";
import { accountErasureSql, createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { installAccountPersonalDataErasure } from "../../server/storage/postgres/account-personal-data-erasure.ts";
import { installAccountArtifactErasureSchema } from "../../server/storage/postgres/account-artifact-erasure-schema.ts";
import { installAccountPurchaseErasure } from "../../server/storage/postgres/account-purchase-erasure-schema.ts";
import { createPostgresAccountPurchaseErasureRepository } from "../../server/storage/postgres/account-purchase-erasure-repository.ts";
import { createAccountPurchaseErasureService } from "../../server/orchestration/account-purchase-erasure-service.ts";
import { createPostgresAccountArtifactRepository } from "../../server/storage/postgres/account-artifact-erasure-repository.ts";
import { createAccountArtifactErasureService } from "../../server/orchestration/account-artifact-erasure-service.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createDesignerPurchaseVersionRepository } from "../../server/storage/postgres/designer-purchase-version-repository.ts";
import { createDesignerDeliveryJobsRepository } from "../../server/storage/postgres/designer-delivery-jobs-repository.ts";
import { captureDesignerDeliveryCopy } from "../../server/context/designer-delivery-copy.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url = process.env.PURCHASE_ERASURE_TEST_DATABASE_URL;
if (url) { const u = new URL(url); if (!["localhost", "127.0.0.1"].includes(u.hostname) || !/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname)) throw Error("ISOLATED_LOCAL_PURCHASE_DATABASE_REQUIRED"); }
const suite = url ? describe : describe.skip, signal = () => new AbortController().signal;
suite.sequential("unused design sources versus actual order references", () => {
  let db: Database, worker: Database;
  const issuer = "https://identity.example.test/realms/ido-consumer";
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  const root = () => createPostgresAccountErasureRepository(db, { async verify() { /* Only this domain fixture; never production coverage. */ } });
  async function owner() {
    const id = randomUUID(); await createPostgresAccountRepository(db).ensureIdentity({ accountId: id, subject: id, issuer, email: null,
      displayName: "Synthetic owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] }); return id;
  }
  beforeAll(async () => {
    db = createPostgresDatabase({ connectionString: url!, maxConnections: 8 });
    await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql", "utf8"));
    await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db); await installDesignerWorkspaceSchema(db); await installDesignerCart(db);
    await installDesignerOrderInvalidationSchema(db); await installContentRecommendationSchema(db); await installViewingHistorySchema(db);
    await installSavedWorkRetentionSchema(db); await installSavedWorkPurchaseSchema(db); await installCreativeMaterialSchema(db); await installMaterialProvenanceSchema(db);
    await db.query(accountErasureSql);
    await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");
    await installAccountArtifactErasureSchema(db); await installAccountPersonalDataErasure(db); await installAccountPurchaseErasure(db);
    const login = "purchase_worker_" + randomUUID().replaceAll("-", "");
    await db.query(`create role ${login} login noinherit password 'synthetic-purchase-worker-only';grant ido_account_purchase_erasure_worker to ${login}`);
    const connection = new URL(url!); connection.username = login; connection.password = "synthetic-purchase-worker-only";
    worker = createPostgresDatabase({ connectionString: connection.href, maxConnections: 3 });
  });
  afterAll(async () => { for (const fixture of fixtures) await fixture.close(); await worker?.close(); await db?.close(); });
  async function version(existing?: Awaited<ReturnType<typeof agentAppFixture>>, staged = false) {
    const h = existing ?? await agentAppFixture(db, 300, "hold_for_review_v1", issuer); if (!existing) fixtures.push(h);
    const merchant = await owner(), store = randomUUID(), product = randomUUID(), category = randomUUID();
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2,'Synthetic store',$1::text,'merchant','active',now()+interval '1 day')", [store, merchant]);
    await db.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$1::text)", [category]);
    await db.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'Synthetic product','服装',10,'active')", [product, store, category]);
    const service = createDesignerSessionService(db, h.policies.creative, { engine: { guideConfigured: true, guideProvider: "synthetic", guideModel: "synthetic", guide: async () => designerGuide() },
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() }, generationEnabled: true });
    const session = (await service.create(h.userId, { idempotencyKey: randomUUID(), template: { id: product, productId: product, title: "Synthetic template", productType: "服装" }, attributes: {} })).item;
    await service.turn(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "蓝色夹克，保留口袋", attributes: {} }); await service.runOnce();
    const generation = await service.generate(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 2, expectedPriceVersion: h.policies.creative.priceVersion });
    await h.runtime().scheduler.runOnce(); const work = await h.runtime().service.get(h.userId, generation.item.id);
    expect(work.state).toBe("completed"); const confirmed = await h.runtime().service.confirm(h.userId, work.id, { ...work.design!, idempotencyKey: randomUUID() });
    const record = await createDesignerPurchaseVersionRepository(db).capture(h.userId, { confirmationId: confirmed.confirmationId, generationId: work.id,
      taskId: work.design!.taskId, taskVersion: work.design!.taskVersion, identitySha256: work.design!.identitySha256 });
    const source = await createDesignerPurchaseVersionRepository(db).resolve(h.userId, record.designVersionId), asset = source.source.asset;
    const copy = captureDesignerDeliveryCopy({ userId: h.userId, designVersionId: record.designVersionId, sourceSha256: record.sourceSha256,
      storageIdentity: asset.storageIdentity!, sha256: asset.sha256, byteLength: asset.byteLength, contentType: asset.contentType });
    if (staged) {
      const jobs = createDesignerDeliveryJobsRepository(db), attempt = await jobs.begin(h.userId, record.designVersionId);
      const bytes = await h.object.storage.read(asset.objectKey, { maxBytes: asset.byteLength, storageIdentity: asset.storageIdentity, signal: signal() });
      await h.object.storage.writeDesignerDeliveryCopy(copy, bytes, { signal: signal() }); await jobs.complete(attempt, copy);
    }
    return { h, record, copy, asset, product, store };
  }
  async function claim(who: string) {
    const request = await createPostgresAccountRepository(db).requestDeletion(who, randomUUID(), "synthetic-unused-design");
    await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1", [request.id]);
    const c = await root().claim(); expect(c?.userId).toBe(who); return c!;
  }
  const eraser = (h: Awaited<ReturnType<typeof agentAppFixture>>) => createAccountPurchaseErasureService(createPostgresAccountPurchaseErasureRepository(worker), new Map([[h.object.storage.storageIdentity!, h.object.storage]]));
  async function park(c: AccountErasureClaim) { await root().fail(c, "ACCOUNT_ERASURE_SCOPE_UNREVIEWED"); }
  async function orderReference(v: Awaited<ReturnType<typeof version>>, buyer = v.h.userId) {
    const order = randomUUID(), fulfillment = randomUUID(), item = randomUUID();
    await db.run(async tx => {
      await tx.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint)
        values($1::uuid,$1::text,$2,'cancelled','unpaid',10,10,$3,repeat('a',64))`, [order, buyer, randomUUID()]);
      await tx.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','cancelled',10)", [fulfillment, order, v.store]);
      await tx.query(`insert into order_items(id,order_id,fulfillment_id,product_id,store_id,product_name,unit_price,quantity,line_total,price_version,customization)
        values($1,$2,$3,$4,$5,'Synthetic product',10,1,10,$6,jsonb_build_object('designer_purchase',jsonb_build_object('designVersionId',$7::text,'quoteVersion',repeat('a',64))))`,
        [item, order, fulfillment, v.product, v.store, randomUUID(), v.record.designVersionId]);
    }); return { order, item };
  }
  it("installs without startup migration and composes with the personal-data and artifact modules", async () => {
    const before = (await db.query("select * from app_schema_migrations order by id")).rows; await installAccountPurchaseErasure(db);
    expect((await db.query("select * from app_schema_migrations order by id")).rows).toEqual(before);
  });
  it("preserves an actual order reference and never issues a deletion for its copy", async () => {
    const v = await version(undefined, true); await orderReference(v); const c = await claim(v.h.userId);
    const before = v.h.object.calls.length;
    expect(await eraser(v.h).runBatch(c, signal())).toMatchObject({ scope: "unused-designer-purchase-sources", complete: true, retainedVersions: 1, removedVersions: 0 });
    expect(v.h.object.calls.slice(before).some(call => call.operation === "delete")).toBe(false);
    expect(v.h.object.objects.has(`/synthetic-ai-private/${v.copy.objectKey}`)).toBe(true); expect((await db.query("select id from designer_purchase_versions where id=$1", [v.record.designVersionId])).rows).toHaveLength(1); await park(c);
  });
  it("blocks a new order reference after the owner has been frozen", async () => {
    const v = await version(); const c = await claim(v.h.userId);
    await expect(orderReference(v)).rejects.toThrow("ACCOUNT_ERASURE_PURCHASE_SOURCE_FROZEN");
    await expect(orderReference(v, await owner())).rejects.toThrow("ACCOUNT_ERASURE_PURCHASE_SOURCE_FROZEN"); await park(c);
  });
  it("does not use an expired or uncertain copy attempt as proof that writes stopped", async () => {
    const v = await version(); const jobs = createDesignerDeliveryJobsRepository(db, 1), attempt = await jobs.begin(v.h.userId, v.record.designVersionId);
    await new Promise(resolve => setTimeout(resolve, 1100)); const c = await claim(v.h.userId);
    await expect(eraser(v.h).runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PURCHASE_WRITERS_UNCONFIRMED" });
    // Terminal bookkeeping remains possible after freezing, but is not a stopped-writer proof.
    expect(await jobs.fail(attempt, "uncertain")).toBe(true);
    await expect(eraser(v.h).runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PURCHASE_WRITERS_UNCONFIRMED" });
    expect(v.h.object.calls.some(call => call.operation === "delete")).toBe(false); await park(c);
  });
  it("waits for an unsubmitted order intent instead of discarding a possibly live checkout", async () => {
    const v = await version(); await db.query("insert into designer_order_intents(user_id,idempotency_key,request_fingerprint,payload) values($1,$2,repeat('a',64),'{\"synthetic\":true}')", [v.h.userId, randomUUID()]);
    const c = await claim(v.h.userId), result = await eraser(v.h).runBatch(c, signal());
    expect(result.complete).toBe(false); expect(Date.parse(result.nextCheckAt!)).toBeGreaterThan(Date.now()); expect(v.h.object.calls.some(call => call.operation === "delete")).toBe(false); await park(c);
  });
  it("rejects false deletion and a missing original store without accepting a proof", async () => {
    const v = await version(undefined, true), c = await claim(v.h.userId); v.h.object.controls.retainOnDelete = true;
    await expect(eraser(v.h).runBatch(c, signal())).rejects.toThrow();
    expect((await db.query("select first_at,absent_at from account_erasure.purchase_objects where request_id=$1", [c.requestId])).rows[0]).toEqual({ first_at: null, absent_at: null });
    await expect(createAccountPurchaseErasureService(createPostgresAccountPurchaseErasureRepository(worker), new Map()).runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PURCHASE_ORIGINAL_STORE_REQUIRED" });
    await park(c);
  });
  it("ordinary API authority cannot assume the erasure role or delete an immutable source", async () => {
    const v = await version(), login = "purchase_api_" + randomUUID().replaceAll("-", ""); let c: AccountErasureClaim | undefined;
    await db.query(`create role ${login} login password 'synthetic-purchase-api-only';grant usage on schema public,saved_work to ${login};grant select,delete on designer_purchase_versions to ${login};grant select on profiles,ai_private_results,saved_work.private_results,saved_work.assets to ${login}`);
    const conn = new URL(url!); conn.username = login; conn.password = "synthetic-purchase-api-only"; const api = createPostgresDatabase({ connectionString: conn.href });
    try {
      await expect(api.run(tx => tx.query("set local role ido_account_purchase_erasure_worker"))).rejects.toThrow("permission denied");
      await expect(api.run(async tx => { await tx.query("select set_config('app.account_id',$1,true)", [v.h.userId]); await tx.query("delete from designer_purchase_versions where id=$1", [v.record.designVersionId]); })).rejects.toThrow("DESIGNER_PURCHASE_VERSION_IMMUTABLE");
      c = await claim(v.h.userId); const frozen = c;
      // A frozen-owner RLS policy already hides this row; it cannot become delete authority.
      expect(await api.run(async tx => { await tx.query("select set_config('app.account_id',$1,true)", [frozen.userId]); return (await tx.query("delete from designer_purchase_versions where id=$1", [v.record.designVersionId])).rowCount; })).toBe(0);
    } finally { await api.close(); if (c) await park(c); }
  });
  it("treats case variants of a UUID in legacy order metadata as a real hold", async () => {
    const v = await version(undefined, true), order = randomUUID();
    await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,metadata)
      values($1::uuid,$1::text,$2,'cancelled','unpaid',10,10,$3,repeat('a',64),jsonb_build_object('legacy',jsonb_build_object('version',$4::text)))`,
      [order, v.h.userId, randomUUID(), v.record.designVersionId.toUpperCase()]);
    const c = await claim(v.h.userId);
    expect(await eraser(v.h).runBatch(c, signal())).toMatchObject({ complete: true, retainedVersions: 1, removedVersions: 0 });
    expect(v.h.object.objects.has(`/synthetic-ai-private/${v.copy.objectKey}`)).toBe(true);
    await park(c);
  });
  it("rejects unknown dependencies and altered privileged functions before any object deletion", async () => {
    const v = await version(), c = await claim(v.h.userId);
    await db.query("create table purchase_test_hold(id uuid references designer_purchase_versions(id))");
    try { await expect(eraser(v.h).runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PURCHASE_CATALOG_CHANGED" }); }
    finally { await db.query("drop table purchase_test_hold"); }
    const definition = (await db.query<{ d: string }>("select pg_get_functiondef('account_erasure.purchase_lock(uuid)'::regprocedure) d")).rows[0]!.d;
    await db.query("create or replace function account_erasure.purchase_lock(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin raise exception 'SYNTHETIC_UNVERIFIED_FUNCTION_EXECUTED';end$$");
    try { await expect(eraser(v.h).runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PURCHASE_SCHEMA_CHANGED" }); }
    finally { await db.query(definition); }
    expect(v.h.object.calls.some(call => call.operation === "delete")).toBe(false); await park(c);
  });
  it("observes absence twice across five real minutes before removing unused versions and unblocking private originals", async () => {
    const v = await version(undefined, true), second = await version(v.h), other = await version(undefined, true);
    for (const [key, value] of other.h.object.objects) v.h.object.objects.set(key, value);
    await db.query("insert into designer_cart.items(id,user_id,design_version_id,quantity,revision) values($1,$2,$3,1,$4)", [randomUUID(), v.h.userId, v.record.designVersionId, randomUUID()]);
    await db.query("insert into designer_cart.receipts(user_id,idempotency_key,fingerprint,result) values($1,$2,repeat('a',64),'{\"private\":\"synthetic\"}')", [v.h.userId, randomUUID()]);
    // Seed a genuinely expired input under the pre-existing input clock, then restore it before erasure.
    // The erasure proof clock is never replaced; its five-minute interval below is real.
    const clock = (await db.query<{ d: string }>("select pg_get_functiondef('public.designer_order_intent_now()'::regprocedure) d")).rows[0]!.d;
    try {
      await db.query("create or replace function public.designer_order_intent_now() returns timestamptz language sql volatile as $$select clock_timestamp()-interval '1 hour'$$");
      await db.query("insert into designer_order_intents(user_id,idempotency_key,request_fingerprint,payload) values($1,$2,repeat('b',64),'{\"private\":\"synthetic expired intent\"}')", [v.h.userId, randomUUID()]);
    } finally { await db.query(clock); }
    const c = await claim(v.h.userId), cleanup = eraser(v.h), artifacts = createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db), { materials: new Map(), privateResults: new Map([[v.h.object.storage.storageIdentity!, v.h.object.storage]]) });
    await expect(artifacts.runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_ARTIFACT_TRADE_REVIEW_REQUIRED" });
    const copyKey = `/synthetic-ai-private/${v.copy.objectKey}`, lateCopy = v.h.object.objects.get(copyKey)!;
    const first = await cleanup.runBatch(c, signal()); expect(first).toMatchObject({ complete: false, removedVersions: 0, retainedVersions: 0, objectsConfirmed: 0 });
    expect(v.h.object.objects.has(`/synthetic-ai-private/${v.copy.objectKey}`)).toBe(false); expect(v.h.object.objects.has(`/synthetic-ai-private/${v.asset.objectKey}`)).toBe(true);
    expect(v.h.object.objects.has(`/synthetic-ai-private/${other.copy.objectKey}`)).toBe(true);
    expect((await db.query("select id from designer_purchase_versions where user_id=$1", [v.h.userId])).rows).toHaveLength(2);
    expect((await db.query("select user_id from designer_order_intents where user_id=$1 and order_id is null", [v.h.userId])).rows).toEqual([]);
    v.h.object.objects.set(copyKey, lateCopy); // previously admitted late PUT, removed again by the second real check
    const due = (await db.query<{ due: Date }>("select max(next_at) due from account_erasure.purchase_objects where request_id=$1", [c.requestId])).rows[0]!.due.toISOString();
    await root().defer(c, due);
    // No mocked erasure clock or disabled guards. The real PostgreSQL time requirement must elapse.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(due) - Date.now()) + 100));
    const resumed = await root().claim(); expect(resumed?.requestId).toBe(c.requestId);
    expect(await cleanup.runBatch(resumed!, signal())).toMatchObject({ complete: true, removedVersions: 2, retainedVersions: 0, objectsConfirmed: 2 });
    for (const table of ["designer_purchase_versions", "designer_delivery_jobs", "designer_cart.items", "designer_cart.receipts"])
      expect((await db.query(`select user_id from ${table} where user_id=$1`, [v.h.userId])).rows).toEqual([]);
    expect((await db.query("select * from account_erasure.purchase_objects where request_id=$1", [c.requestId])).rows).toEqual([]);
    expect((await artifacts.runBatch(resumed!, signal())).complete).toBe(false); // its own second absence check is still required
    expect(v.h.object.objects.has(`/synthetic-ai-private/${v.asset.objectKey}`)).toBe(false); expect(v.h.object.objects.has(`/synthetic-ai-private/${second.asset.objectKey}`)).toBe(false);
    expect(v.h.object.objects.has(`/synthetic-ai-private/${other.copy.objectKey}`)).toBe(true);
    expect((await db.query("select status from account_deletion_requests where id=$1", [c.requestId])).rows[0]?.status).toBe("executing");
    await park(resumed!);
  }, 330_000);
});
