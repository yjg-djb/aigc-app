import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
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
import { accountErasureSql, createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresAccountPersonalDataEraser, installAccountPersonalDataErasure } from "../../server/storage/postgres/account-personal-data-erasure.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";
import { createDesignerPurchaseVersionRepository } from "../../server/storage/postgres/designer-purchase-version-repository.ts";
import { personalDataReportSha256 } from "../../server/storage/postgres/account-personal-data-catalog.ts";

const url = process.env.PERSONAL_TEST_DATABASE_URL;
if (url) { const u = new URL(url); if (!["127.0.0.1", "localhost"].includes(u.hostname) || !/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname)) throw Error("ISOLATED_LOCAL_PERSONAL_DATABASE_REQUIRED"); }
const suite = url ? describe : describe.skip;
const signal = () => new AbortController().signal;
suite.sequential("personal data erasure against the actual server metadata", () => {
  let db: Database, worker: Database;
  const issuer = "https://identity.example.test/realms/ido-consumer", harnesses: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  const root = () => createPostgresAccountErasureRepository(db, { async verify() { /* DOMAIN FIXTURE ONLY, NOT WHOLE-ACCOUNT COVERAGE */ } });
  const eraser = () => createPostgresAccountPersonalDataEraser(worker);
  async function owner() {
    const id = randomUUID(); await createPostgresAccountRepository(db).ensureIdentity({ accountId: id, subject: id, issuer, email: null,
      displayName: "Synthetic owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] }); return id;
  }
  async function claim(who: string) {
    const request = await createPostgresAccountRepository(db).requestDeletion(who, randomUUID(), "synthetic-personal-erasure");
    await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1", [request.id]);
    // The two prerequisite phases are advanced only in this isolated domain fixture.
    let c = await root().claim(); expect(c?.userId).toBe(who); await root().advance(c!);
    c = await root().claim(); await root().advance(c!); c = await root().claim(); expect(c?.nextStep).toBe("database"); return c!;
  }
  async function park(c: AccountErasureClaim) { await root().fail(c, "ACCOUNT_ERASURE_SCOPE_UNREVIEWED"); }
  async function bound<T>(c: AccountErasureClaim, work: (tx: QueryExecutor) => Promise<T>) {
    return worker.run(async tx => {
      await tx.query("set local role ido_account_personal_erasure_worker");
      await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)", [c.userId, c.requestId, c.token]); return work(tx);
    });
  }
  beforeAll(async () => {
    db = createPostgresDatabase({ connectionString: url!, maxConnections: 8 });
    await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql", "utf8"));
    await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db); await installDesignerWorkspaceSchema(db); await installDesignerCart(db);
    await installDesignerOrderInvalidationSchema(db); await installContentRecommendationSchema(db); await installViewingHistorySchema(db);
    await db.query(accountErasureSql); await installAccountPersonalDataErasure(db);
    const login = "personal_worker_" + randomUUID().replaceAll("-", "");
    await db.query(`create role ${login} login noinherit password 'synthetic-personal-worker-only';grant ido_account_personal_erasure_worker to ${login}`);
    const connection = new URL(url!); connection.username = login; connection.password = "synthetic-personal-worker-only";
    worker = createPostgresDatabase({ connectionString: connection.href, maxConnections: 3 });
  });
  afterAll(async () => { for (const h of harnesses) await h.close(); await worker?.close(); await db?.close(); });
  async function seed(who: string, copies = 1) {
    const creation = randomUUID(), session = randomUUID(), address = randomUUID(), notification = randomUUID();
    await db.query("insert into creation_projects(id,user_id,title) values($1,$2,'Synthetic retained work')", [creation, who]);
    await db.query("insert into content_recommendation_sessions(id,viewer_id,personalized,analytics,preference_version) values($1,$2,true,true,1)", [session, who]);
    await db.query("insert into content_recommendation_items(session_id,creation_id,publication_version,position) values($1,$2,0,1)", [session, creation]);
    await db.query("insert into content_recommendation_dismissals(user_id,creation_id) values($1,$2)", [who, creation]);
    await db.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'Synthetic recipient','000','Synthetic address')", [address, who]);
    await db.query("insert into notifications(id,user_id,type,title,data) values($1,$2,'test','Synthetic notice',jsonb_build_object('private','synthetic'))", [notification, who]);
    if (copies > 1) await db.query("insert into notifications(user_id,type,title) select $1,'test','Synthetic notice' from generate_series(1,$2::integer)", [who, copies - 1]);
    await db.query("insert into notification_preferences(user_id) values($1) on conflict do nothing", [who]);
    await db.query("insert into creative_user_profiles(user_id,profile,updated_at) values($1,'{\"private\":\"synthetic\"}',now())", [who]);
    await db.query("insert into viewing_history(user_id,resource_type,resource_id) values($1,'content',$2)", [who, creation]);
    await db.query("insert into account_data_export_jobs(user_id,status,export_payload) values($1,'ready','{\"private\":\"synthetic\"}')", [who]);
    await db.query("insert into account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload) values($1,'update_profile',$2,'synthetic','{\"private\":\"synthetic\"}')", [who, randomUUID()]);
    await db.query("insert into commerce_cart_states(user_id) values($1)", [who]);
    await db.query("insert into designer_cart.receipts(user_id,idempotency_key,fingerprint,result) values($1,$2,repeat('a',64),'{\"private\":\"synthetic\"}')", [who, randomUUID()]);
    return { creation, session, address, notification };
  }
  async function order(who: string, address: string, name = randomUUID()) {
    await db.query(`insert into orders(id,order_no,user_id,address_id,address_snapshot,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint)
      values($1::uuid,$1::text,$2,$3,'{"recipient":"Synthetic recipient","phone":"000"}','cancelled','unpaid',10,10,$4,repeat('a',64))`, [name, who, address, randomUUID()]); return name;
  }
  it("installs explicitly, preserves migration receipts and accepts an identical reinstall", async () => {
    const ledger = (await db.query("select * from app_schema_migrations order by id")).rows;
    await installAccountPersonalDataErasure(db);
    expect((await db.query("select * from app_schema_migrations order by id")).rows).toEqual(ledger);
    expect((await db.query("select rolcanlogin,rolsuper,rolbypassrls from pg_roles where rolname='ido_account_personal_erasure_worker'")).rows[0]).toEqual({ rolcanlogin: false, rolsuper: false, rolbypassrls: false });
  });
  it("actually deletes personal rows, export copies and recommendation children, retaining another owner and anonymous sessions", async () => {
    const who = await owner(), other = await owner(), mine = await seed(who), theirs = await seed(other), anonymous = randomUUID();
    await db.query("insert into content_recommendation_sessions(id,viewer_id,personalized,analytics,preference_version) values($1,null,false,false,1)", [anonymous]);
    await db.query("update account_data_export_jobs set export_payload=jsonb_build_object('synthetic',repeat('x',1048576)) where user_id=$1", [who]);
    const c = await claim(who), result = await eraser().runBatch(c, signal());
    expect(result).toMatchObject({ scope: "personal-workspace-database-rows", complete: true, remainingRows: 0 }); expect(result.removedRows).toBeGreaterThan(10);
    expect(await bound(c, async tx => (await tx.query("select account_erasure.personal_remaining($1::uuid) n", [who])).rows[0]?.n)).toBe("0");
    expect((await db.query("select id from addresses where id=$1", [mine.address])).rows).toEqual([]);
    expect((await db.query("select id from addresses where id=$1", [theirs.address])).rows).toHaveLength(1);
    expect((await db.query("select id from content_recommendation_sessions where id=any($1::uuid[])", [[anonymous, theirs.session]])).rows).toHaveLength(2);
    expect((await db.query("select payload from creation_projects where id=$1", [mine.creation])).rows).toHaveLength(1);
    expect((await db.query("select account_status,identity_subject from profiles where id=$1", [who])).rows[0]).toEqual({ account_status: "deletion_executing", identity_subject: who });
    expect((await db.query("select status from account_deletion_requests where id=$1", [c.requestId])).rows[0]?.status).toBe("executing");
    expect(await eraser().runBatch(c, signal())).toEqual(result); await park(c);
  });
  it("keeps actual order/address snapshots while deleting the ordinary address book", async () => {
    const who = await owner(), data = await seed(who), id = await order(who, data.address);
    const before = (await db.query("select to_jsonb(o)-'address_id' data from orders o where id=$1", [id])).rows[0]?.data;
    const c = await claim(who); expect((await eraser().runBatch(c, signal())).complete).toBe(true);
    expect((await db.query("select address_id,to_jsonb(o)-'address_id' data from orders o where id=$1", [id])).rows[0]).toEqual({ address_id: null, data: before }); await park(c);
  });
  it("does not hide a cross-owner address reference through orders RLS", async () => {
    const who = await owner(), other = await owner(), data = await seed(who); await order(other, data.address);
    const c = await claim(who);
    await expect(eraser().runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_ADDRESS_REFERENCE_CONFLICT" });
    expect((await db.query("select id from notifications where id=$1", [data.notification])).rows).toHaveLength(1); await park(c);
  });
  it("uses a finite batch, resumes without erasing twice, and refuses fake completion while rows remain", async () => {
    const who = await owner(); await seed(who, 230); const c = await claim(who);
    const first = await eraser().runBatch(c, signal()); expect(first).toMatchObject({ complete: false, removedRows: 100 });
    await expect(bound(c, tx => tx.query("update account_erasure.personal_batches set completed_at=clock_timestamp() where request_id=$1", [c.requestId]))).rejects.toThrow("ACCOUNT_ERASURE_PERSONAL_ROWS_REMAIN");
    const second = await eraser().runBatch(c, signal()); expect(second.removedRows).toBe(200);
    const last = await eraser().runBatch(c, signal()); expect(last.complete).toBe(true); expect(last.removedRows).toBe(first.removedRows + first.remainingRows);
    await park(c);
  });
  it("rolls back earlier deletes on an interruption and later resumes through an explicit call", async () => {
    const who = await owner(), data = await seed(who), c = await claim(who), controller = new AbortController();
    const interrupted: Database = { query: worker.query.bind(worker), close: async () => {}, health: worker.health.bind(worker),
      run: work => worker.run(tx => work({ query: async <Row extends object = Record<string, unknown>>(statement: string, args?: readonly unknown[]) => {
        const result = await tx.query<Row>(statement, args); if (statement.startsWith("delete from public.content_recommendation_items")) controller.abort(); return result;
      } })) };
    await expect(createPostgresAccountPersonalDataEraser(interrupted).runBatch(c, controller.signal)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_ABORTED" });
    expect((await db.query("select session_id from content_recommendation_items where session_id=$1", [data.session])).rows).toHaveLength(1);
    expect((await db.query("select * from account_erasure.personal_batches where request_id=$1", [c.requestId])).rows).toEqual([]);
    expect((await eraser().runBatch(c, signal())).complete).toBe(true); await park(c);
  });
  it("rejects expired, wrong-phase and mismatched identity claims without changing personal rows", async () => {
    const who = await owner(), data = await seed(who), c = await claim(who);
    await expect(eraser().runBatch({ ...c, nextStep: "private_data" }, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_CLAIM_INVALID" });
    await expect(eraser().runBatch({ ...c, identity: { ...c.identity, subject: randomUUID() } }, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_AUTHORITY_REQUIRED" });
    await db.query("update account_erasure.jobs set lease_until=now()-interval '1 second' where request_id=$1", [c.requestId]);
    await expect(eraser().runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_AUTHORITY_REQUIRED" });
    expect((await db.query("select id from notifications where id=$1", [data.notification])).rows).toHaveLength(1);
    await db.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null where request_id=$1", [c.requestId]);
  });
  it("refuses an unknown reference before any mutation, instead of relying on a later FK failure", async () => {
    const who = await owner(), data = await seed(who), c = await claim(who);
    await db.query("create table personal_test_unknown(reference uuid references notifications(id))");
    await db.query("insert into personal_test_unknown values($1)", [data.notification]);
    try { await expect(eraser().runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_CATALOG_CHANGED" });
      expect((await db.query("select session_id from content_recommendation_items where session_id=$1", [data.session])).rows).toHaveLength(1);
    } finally { await db.query("drop table personal_test_unknown"); await park(c); }
  });
  it("requires review for a newly added personal-data column or modified guard, without auto-adopting it", async () => {
    const who = await owner(); await seed(who); const c = await claim(who);
    await db.query("alter table notifications add column personal_test_extra jsonb");
    try { await expect(installAccountPersonalDataErasure(db)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_CATALOG_CHANGED" });
      // The runtime checks effective column capabilities before invoking privileged helpers.
      await expect(eraser().runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_SCHEMA_CHANGED" });
    } finally { await db.query("alter table notifications drop column personal_test_extra"); }
    await db.query("alter table notifications disable trigger account_personal_write_guard");
    try { await expect(eraser().runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_SCHEMA_CHANGED" });
      await expect(installAccountPersonalDataErasure(db)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_SCHEMA_CHANGED" });
    } finally { await db.query("alter table notifications enable trigger account_personal_write_guard"); }
    const definition = (await db.query<{ definition: string }>("select pg_get_functiondef('account_erasure.personal_lock_catalog(uuid)'::regprocedure) definition")).rows[0]!.definition;
    await db.query("create or replace function account_erasure.personal_lock_catalog(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin raise exception 'SYNTHETIC_UNVERIFIED_FUNCTION_EXECUTED';end$$");
    try { await expect(eraser().runBatch(c, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PERSONAL_SCHEMA_CHANGED" }); }
    finally { await db.query(definition); await park(c); }
  });
  it("prevents old requests from writing back data and prevents the restricted worker from deleting another owner", async () => {
    const who = await owner(), other = await owner(), data = await seed(who), theirs = await seed(other), c = await claim(who);
    await expect(db.query("insert into creative_user_profiles(user_id,profile,updated_at) values($1,'{}',now()) on conflict(user_id) do update set profile='{}'", [who])).rejects.toThrow("ACCOUNT_ERASURE_PERSONAL_OWNER_FROZEN");
    await expect(db.query("update creative_user_profiles set user_id=$2 where user_id=$1", [who, randomUUID()])).rejects.toThrow("ACCOUNT_ERASURE_PERSONAL_OWNER_FROZEN");
    const login = "personal_api_" + randomUUID().replaceAll("-", "");
    await db.query(`create role ${login} login password 'synthetic-personal-api-only';grant usage on schema public to ${login};grant insert on notifications to ${login}`);
    const conn = new URL(url!); conn.username = login; conn.password = "synthetic-personal-api-only"; const api = createPostgresDatabase({ connectionString: conn.href });
    try {
      await expect(api.run(tx => tx.query("set local role ido_account_personal_erasure_worker"))).rejects.toThrow("permission denied");
      // An ordinary active writer needs no access to the private erasure schema.
      expect(await api.run(async tx => { await tx.query("select set_config('app.account_id',$1,true)", [other]); return (await tx.query("insert into notifications(user_id,type,title) values($1,'test','Synthetic active request')", [other])).rowCount; })).toBe(1);
      await expect(api.run(async tx => { await tx.query("select set_config('app.account_id',$1,true)", [who]); await tx.query("insert into notifications(user_id,type,title) values($1,'test','Synthetic late request')", [who]); })).rejects.toThrow("ACCOUNT_ERASURE_PERSONAL_OWNER_FROZEN");
    } finally { await api.close(); }
    expect(await bound(c, async tx => (await tx.query("delete from notifications where id=$1", [theirs.notification])).rowCount)).toBe(0);
    expect((await db.query("select id from notifications where id=$1", [data.notification])).rows).toHaveLength(1);
    expect((await db.query("select id from notifications where id=$1", [theirs.notification])).rows).toHaveLength(1);
    await park(c);
  });
  it("drains an earlier writer through the profile lock before freezing and deleting its late row", async () => {
    const who = await owner();
    const request = await createPostgresAccountRepository(db).requestDeletion(who, randomUUID(), "synthetic-drain");
    await db.query("update account_deletion_requests set scheduled_for=now()-interval '1 second' where id=$1", [request.id]);
    let release!: () => void, started!: () => void;
    const unblock = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { started = resolve; });
    const writer = db.run(async tx => { await tx.query("select id from profiles where id=$1 for key share", [who]); started(); await unblock;
      await tx.query("insert into notifications(user_id,type,title) values($1,'test','Synthetic earlier writer')", [who]); });
    await ready;
    try { expect(await root().claim()).toBeNull(); } finally { release(); await writer; }
    let c = await root().claim(); expect(c?.userId).toBe(who); await root().advance(c!); c = await root().claim(); await root().advance(c!); c = await root().claim();
    expect((await eraser().runBatch(c!, signal())).complete).toBe(true);
    expect((await db.query("select id from notifications where user_id=$1", [who])).rows).toEqual([]); await park(c!);
  });
  it("keeps reviewed tables locked against concurrent schema changes until the erasure transaction commits", async () => {
    const who = await owner(), other = await owner(), data = await seed(who); const c = await claim(who); let checked = false;
    const locked: Database = { query: worker.query.bind(worker), close: async () => {}, health: worker.health.bind(worker),
      run: work => worker.run(tx => work({ query: async <Row extends object = Record<string, unknown>>(statement: string, args?: readonly unknown[]) => {
        const result = await tx.query<Row>(statement, args);
        if (statement.startsWith("select account_erasure.personal_lock_catalog")) {
          await expect(db.run(async concurrent => { await concurrent.query("set local lock_timeout='100ms'"); await concurrent.query("alter table notifications add column personal_test_race jsonb"); })).rejects.toMatchObject({ code: "55P03" }); checked = true;
          await expect(db.run(async concurrent => { await concurrent.query("set local lock_timeout='100ms'");
            await concurrent.query(`insert into orders(id,order_no,user_id,address_id,status,subtotal,total,idempotency_key,checkout_request_fingerprint)
              values($1::uuid,$1::text,$2,$3,'cancelled',1,1,$4,repeat('a',64))`, [randomUUID(), other, data.address, randomUUID()]);
          })).rejects.toMatchObject({ code: "55P03" });
        }
        return result;
      } })) };
    expect((await createPostgresAccountPersonalDataEraser(locked).runBatch(c, signal())).complete).toBe(true); expect(checked).toBe(true); await park(c);
  });
  it("erases real designer/cart drafts while preserving the separate immutable purchase and conversation sources", async () => {
    const h = await agentAppFixture(db, 300, "hold_for_review_v1", issuer); harnesses.push(h);
    const service = createDesignerSessionService(db, h.policies.creative, { engine: { guideConfigured: true, guideProvider: "synthetic", guideModel: "synthetic", guide: async () => designerGuide() },
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() }, generationEnabled: true });
    const product = randomUUID(), store = randomUUID(), merchant = await owner(), category = randomUUID();
    await db.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$1::text)", [category]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2,'Synthetic store',$1::text,'merchant','active',now()+interval '1 day')", [store, merchant]);
    await db.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'Synthetic product','服装',10,'active')", [product, store, category]);
    const session = (await service.create(h.userId, { idempotencyKey: randomUUID(), template: { id: product, productId: product, title: "Synthetic template", productType: "服装" }, attributes: {} })).item;
    await service.turn(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 1, message: "蓝色夹克，保留口袋", attributes: {} }); await service.runOnce();
    const generation = await service.generate(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: 2, expectedPriceVersion: h.policies.creative.priceVersion });
    await h.runtime().scheduler.runOnce(); const work = await h.runtime().service.get(h.userId, generation.item.id);
    expect(work.state).toBe("completed"); const confirmed = await h.runtime().service.confirm(h.userId, work.id, { ...work.design!, idempotencyKey: randomUUID() });
    const version = await createDesignerPurchaseVersionRepository(db).capture(h.userId, { confirmationId: confirmed.confirmationId,
      generationId: work.id, taskId: work.design!.taskId, taskVersion: work.design!.taskVersion, identitySha256: work.design!.identitySha256 });
    await db.query("insert into designer_workspace.drafts(session_id,user_id,text,attributes,revision,operation_id,fingerprint) values($1,$2,'Synthetic draft','{}',1,$3,repeat('a',64))", [session.id, h.userId, randomUUID()]);
    await db.query("insert into designer_cart.items(id,user_id,design_version_id,quantity,revision) values($1,$2,$3,1,$4)", [randomUUID(), h.userId, version.designVersionId, randomUUID()]);
    await db.query("insert into cart_items(user_id,product_id,quantity) values($1,$2,1)", [h.userId, product]);
    await db.query("insert into product_favorites(user_id,product_id) values($1,$2)", [h.userId, product]);
    const c = await claim(h.userId); expect((await eraser().runBatch(c, signal())).complete).toBe(true);
    for (const table of ["designer_workspace.drafts", "designer_cart.items", "cart_items", "commerce_cart_states", "product_favorites"])
      expect((await db.query(`select user_id from ${table} where user_id=$1`, [h.userId])).rows).toEqual([]);
    expect((await db.query("select id from designer_purchase_versions where id=$1", [version.designVersionId])).rows).toHaveLength(1);
    expect((await db.query("select id from ai_designer_sessions where id=$1", [session.id])).rows).toHaveLength(1);
    expect((await db.query("select report_sha256 from account_erasure.personal_batches where request_id=$1", [c.requestId])).rows[0]?.report_sha256).toBe(personalDataReportSha256); await park(c);
  });
});
