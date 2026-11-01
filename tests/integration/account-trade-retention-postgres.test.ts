import { createDesignerOrderAssembly } from "../../server/storage/postgres/designer-order-assembly.ts";
import { createPostgresAccountTradeRetentionRepository } from "../../server/storage/postgres/account-trade-retention-repository.ts";
import { createAccountTradeRetentionService } from "../../server/orchestration/account-trade-retention-service.ts";
import { createDesignerPurchaseQuoteRepository } from "../../server/storage/postgres/designer-purchase-quote.ts";
import { createDesignerOrderDeliveriesRepository } from "../../server/storage/postgres/designer-order-deliveries-repository.ts";
import { createPostgresRetentionExpiryRepository } from "../../server/storage/postgres/account-retention-expiry-repository.ts";
import { createAccountRetentionExpiryService } from "../../server/orchestration/account-retention-expiry-service.ts";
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

const url = process.env.TRADE_RETENTION_TEST_DATABASE_URL;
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
    await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_coordinator') then create role ido_account_erasure_coordinator nologin noinherit;end if;end $$");
    await installAccountArtifactErasureSchema(db); await installAccountPersonalDataErasure(db); await installAccountPurchaseErasure(db);
    await db.query("grant usage on schema account_erasure to ido_account_erasure_coordinator");
    const login = "purchase_worker_" + randomUUID().replaceAll("-", "");
    await db.query(`create role ${login} login noinherit password 'synthetic-purchase-worker-only';grant ido_account_erasure_coordinator,ido_account_purchase_erasure_worker,ido_account_retention_expiry_worker to ${login}`);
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
  async function simpleOrder(buyer:string) {
    const merchant=await owner(),store=randomUUID(),product=randomUUID(),order=randomUUID(),fulfillment=randomUUID(),item=randomUUID();
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2,'Synthetic store',$1::text,'merchant','active',now()+interval '1 day')",[store,merchant]);
    await db.query("insert into products(id,store_id,name,category,base_price,status) values($1,$2,'Synthetic product','clothing',10,'active')",[product,store]);
    await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,address_snapshot,note,cancelled_at)
      values($1::uuid,$1::text,$2,'cancelled','unpaid',10,10,$3,repeat('a',64),$4::jsonb,'Synthetic note',now()-interval '1 day')`,
      [order,buyer,randomUUID(),JSON.stringify({name:'Synthetic recipient',phone:'19900000001',address:'Synthetic address'})]);
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','cancelled',10)",[fulfillment,order,store]);
    await db.query(`insert into order_items(id,order_id,fulfillment_id,product_id,store_id,product_name,unit_price,quantity,line_total,price_version)
      values($1,$2,$3,$4,$5,'Synthetic product',10,1,10,$6)`,[item,order,fulfillment,product,store,randomUUID()]);
    return {order,item};
  }
  it('restricts settled-order contact fields, preserves amounts and other owners, and resumes',async()=>{
    const who=await owner(),other=await owner(),a=await simpleOrder(who),b=await simpleOrder(other);
    const before=(await db.query("select * from orders where id=$1",[b.order])).rows[0];
    const c=await claim(who),service=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map());
    const first=await service.runBatch(c,signal());expect(first).toMatchObject({complete:true,planReady:true,retainedOrders:1,retainedVersions:0});
    const saved=(await db.query<{address_snapshot:unknown;note:string|null;total:string;status:string}>("select address_snapshot,note,total,status from orders where id=$1",[a.order])).rows[0]!;
    expect(saved.note).toBe('');expect(saved.address_snapshot).toHaveProperty('erasureRetention');expect(Number(saved.total)).toBe(10);expect(saved.status).toBe('cancelled');
    const retained=(await db.query<{privacy_payload:unknown;years:boolean}>("select privacy_payload,retain_until=terminal_at+interval '3 years' years from account_erasure.purchase_retained_orders where request_id=$1",[c.requestId])).rows[0]!;
    expect(retained.privacy_payload).toMatchObject({addressSnapshot:{name:'Synthetic recipient'},note:'Synthetic note'});expect(retained.years).toBe(true);
    expect((await db.query("select * from orders where id=$1",[b.order])).rows[0]).toEqual(before);
    expect(await service.runBatch(c,signal())).toEqual(first);await park(c);
  });
  it('rejects unreviewed order metadata before copying or changing customer fields',async()=>{
    const who=await owner(),a=await simpleOrder(who);await db.query("update orders set metadata=jsonb_build_object('privatePhoto','unknown-source') where id=$1",[a.order]);
    const c=await claim(who),service=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map());
    await expect(service.runBatch(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_TRADE_ORDER_METADATA_REVIEW_REQUIRED'});
    expect((await db.query("select 1 from account_erasure.purchase_retained_orders where request_id=$1",[c.requestId])).rowCount).toBe(0);
    expect((await db.query<{note:string}>("select note from orders where id=$1",[a.order])).rows[0]?.note).toBe('Synthetic note');await park(c);
  });
  it('refuses a legacy JSON design reference without a formal final-delivery receipt',async()=>{
    const v=await version(undefined,true),a=await orderReference(v);await db.query("update orders set cancelled_at=now()-interval '1 day' where id=$1",[a.order]);
    const c=await claim(v.h.userId),service=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map([[v.h.object.storage.storageIdentity!,v.h.object.storage]]));
    await expect(service.runBatch(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_TRADE_CUSTOMIZATION_SOURCE_REVIEW_REQUIRED'});
    expect((await db.query("select 1 from designer_purchase_versions where id=$1",[v.record.designVersionId])).rowCount).toBe(1);await park(c);
  });
  it('does not grant the source-erasure worker direct access to retained customer payloads',async()=>{
    await expect(worker.run(async tx=>{await tx.query('set local role ido_account_purchase_erasure_worker');await tx.query('select privacy_payload from account_erasure.purchase_retained_orders');})).rejects.toMatchObject({code:'42501'});
  });
  async function formalOrder(existing?:Awaited<ReturnType<typeof version>>) {
    const v=existing??await version(undefined,true),who=v.h.userId;
    await db.query("update products set customization_schema=jsonb_build_object('commerce_rules',jsonb_build_object('version',1,'mode','fixed','fee_minor',0,'scope','Synthetic customization')) where id=$1",[v.product]);
    const variantId=randomUUID();await db.query("insert into product_variants(id,product_id,name,sku,price,stock) values($1::uuid,$2,'Synthetic SKU',$1::text,10,5)",[variantId,v.product]);
    const line={designVersionId:v.record.designVersionId,variantId,quantity:1};
    const q=await createDesignerPurchaseQuoteRepository(db).quote(who,line);
    const assembled=await createDesignerOrderAssembly(db,v.h.object.storage).create(who,{idempotencyKey:randomUUID(),addressId:null,note:'Synthetic note',lines:[{...line,expectedQuoteVersion:q.quoteVersion}]},signal());
    const order=assembled.orderId,item=(await db.query<{id:string}>('select id from order_items where order_id=$1',[order])).rows[0]!.id;
    expect((await db.query('select metadata from orders where id=$1',[order])).rows[0]?.metadata).toEqual({designer_assembly_version:1});
    await db.query("update orders set status='completed',payment_status='paid',completed_at=now()-interval '1 day' where id=$1",[order]);
    await db.query("update order_fulfillments set status='completed' where order_id=$1",[order]);
    return {...v,order,item};
  }
  it('keeps a verified formal final delivery while detaching the buyer private purchase source',async()=>{
    const v=await formalOrder(),snapshots=(await db.query('select * from designer_order_deliveries where order_id=$1',[v.order])).rows;
    const c=await claim(v.h.userId),service=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map([[v.h.object.storage.storageIdentity!,v.h.object.storage]]));
    expect(await service.runBatch(c,signal())).toMatchObject({complete:true,retainedOrders:1,retainedVersions:1,remainingSources:0});
    expect((await db.query('select 1 from designer_purchase_versions where id=$1',[v.record.designVersionId])).rowCount).toBe(0);
    expect((await db.query('select 1 from designer_delivery_jobs where design_version_id=$1',[v.record.designVersionId])).rowCount).toBe(0);
    expect((await db.query('select * from designer_order_deliveries where order_id=$1',[v.order])).rows).toEqual(snapshots);
    expect((await db.query('select metadata from orders where id=$1',[v.order])).rows[0]?.metadata).toMatchObject({designer_assembly_version:1,erasureRetention:{purpose:'transaction-evidence'}});
    expect((await v.h.object.storage.read(v.copy.objectKey,{signal:signal(),maxBytes:v.copy.byteLength,storageIdentity:v.copy.storageIdentity})).byteLength).toBe(v.copy.byteLength);
    await expect(db.query("update designer_order_deliveries set snapshot_json='{}' where order_id=$1",[v.order])).rejects.toMatchObject({code:'23514'});await park(c);
  });
  it('continues to reject extra metadata even alongside the legitimate assembly version',async()=>{
    const v=await formalOrder();await db.query('update orders set metadata=metadata||$2::jsonb where id=$1',[v.order,JSON.stringify({unexpectedPrivateText:'synthetic'})]);
    const c=await claim(v.h.userId),service=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map([[v.h.object.storage.storageIdentity!,v.h.object.storage]]));
    await expect(service.prepare(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_TRADE_ORDER_METADATA_REVIEW_REQUIRED'});
    expect((await db.query('select 1 from designer_purchase_versions where id=$1',[v.record.designVersionId])).rowCount).toBe(1);await park(c);
  });
  it('refuses an unavailable final copy before detaching any private source',async()=>{
    const v=await formalOrder(),c=await claim(v.h.userId),reader={storageIdentity:v.h.object.storage.storageIdentity,async read(){throw Error('synthetic unavailable');}};
    const service=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map([[reader.storageIdentity!,reader]]));
    await expect(service.runBatch(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_TRADE_COPY_UNCONFIRMED'});
    expect((await db.query('select 1 from designer_purchase_versions where id=$1',[v.record.designVersionId])).rowCount).toBe(1);
    expect((await db.query('select restricted_at from account_erasure.purchase_retained_orders where request_id=$1',[c.requestId])).rows[0]?.restricted_at).toBeNull();await park(c);
  });
  // Domain fixture only: these phase advances set the post-erasure account state. They are
  // not acceptance of whole-account deletion (the root fixture has no full-domain coverage).
  async function completeDomainState(c:AccountErasureClaim){await root().advance(c);const identity=(await root().claim())!;expect(identity.nextStep).toBe('identity');await root().advance(identity);const database=(await root().claim())!;expect(database.nextStep).toBe('database');await root().advance(database);}
  it('physically removes expired restricted contact payloads, preserving future evidence',async()=>{
    const who=await owner(),a=await simpleOrder(who);await db.query("update orders set created_at=now()-interval '4 years 1 day',cancelled_at=now()-interval '4 years' where id=$1",[a.order]);
    const c=await claim(who),trade=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map());expect((await trade.runBatch(c,signal())).complete).toBe(true);await completeDomainState(c);
    const expiry=createAccountRetentionExpiryService(createPostgresRetentionExpiryRepository(worker),new Map());
    expect(await expiry.runOnce(signal())).toMatchObject({expiredContactRecords:1,expiredCopies:0,remainingExpiredContactRecords:0});
    expect((await db.query('select 1 from account_erasure.purchase_retained_orders where request_id=$1',[c.requestId])).rowCount).toBe(0);
    expect((await db.query<{note:string;address_snapshot:unknown}>('select note,address_snapshot from orders where id=$1',[a.order])).rows[0]).toMatchObject({note:'',address_snapshot:{erasureRetention:{purpose:'transaction-evidence'}}});
  });
  it('does not offer a future final-design copy to the expiry capability',async()=>{
    const v=await formalOrder(),c=await claim(v.h.userId),stores=new Map([[v.h.object.storage.storageIdentity!,v.h.object.storage]]);
    expect((await createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),stores).runBatch(c,signal())).complete).toBe(true);
    const before=v.h.object.calls.length;expect(await createAccountRetentionExpiryService(createPostgresRetentionExpiryRepository(worker),stores).runOnce(signal())).toMatchObject({claimedCopies:0,expiredCopies:0});
    expect(v.h.object.calls.slice(before).some(call=>call.operation==='delete')).toBe(false);await park(c);
  });
  it('grants no direct source or retained-payload deletion to the expiry role',async()=>{
    for(const sql of ['select privacy_payload from account_erasure.purchase_retained_orders','delete from designer_order_deliveries'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_retention_expiry_worker');await tx.query(sql);})).rejects.toMatchObject({code:'42501'});
  });
  it('preserves restricted evidence when a late fulfillment becomes unsettled',async()=>{
    const who=await owner(),a=await simpleOrder(who);await db.query("update orders set created_at=now()-interval '4 years 1 day',cancelled_at=now()-interval '4 years' where id=$1",[a.order]);
    const c=await claim(who);expect((await createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map()).runBatch(c,signal())).complete).toBe(true);await completeDomainState(c);
    await db.query("update order_fulfillments set status='processing' where order_id=$1",[a.order]);
    const expiry=createAccountRetentionExpiryService(createPostgresRetentionExpiryRepository(worker),new Map());expect(await expiry.runOnce(signal())).toMatchObject({status:'attention_required',expiredContactRecords:0,reviewRequired:1});
    expect((await db.query('select 1 from account_erasure.purchase_retained_orders where request_id=$1',[c.requestId])).rowCount).toBe(1);
    await db.query("update order_fulfillments set status='cancelled' where order_id=$1",[a.order]);expect((await expiry.runOnce(signal())).expiredContactRecords).toBe(1);
  });
  it('observes an expired shared final copy twice across five actual minutes before removing both receipts',async()=>{
    const v=await formalOrder(),second=await formalOrder(v);await db.query("update orders set created_at=now()-interval '4 years 1 day',completed_at=now()-interval '4 years' where id=any($1::uuid[])",[[v.order,second.order]]);
    let c=await claim(v.h.userId);const stores=new Map([[v.h.object.storage.storageIdentity!,v.h.object.storage]]),trade=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),stores),expiry=createAccountRetentionExpiryService(createPostgresRetentionExpiryRepository(worker),stores);
    expect((await trade.runBatch(c,signal())).complete).toBe(false);
    // Domain fixture supplies a synthetic journal digest, never whole-account acceptance.
    // The real fixed RPC still checks the live coordinator claim and immutable binding.
    expect(await expiry.runOnce(signal())).toMatchObject({claimedCopies:0,remainingExpiredCopies:1,reviewRequired:0});
    expect((await db.query('select first_expiry_absence_at from account_erasure.purchase_retained_versions where request_id=$1',[c.requestId])).rows[0]?.first_expiry_absence_at).toBeNull();
    const recordPlan=(token:string,digest:string)=>worker.run(async tx=>{await tx.query('set local role ido_account_erasure_coordinator');await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true),set_config('app.erasure_issuer',$4,true),set_config('app.erasure_subject',$5,true)",[c.userId,c.requestId,token,c.identity.issuer,c.identity.subject]);await tx.query('select account_erasure.purchase_record_independent_plan($1::uuid,$2::uuid,$3,0)',[c.userId,c.requestId,digest]);});
    await expect(recordPlan(randomUUID(),'a'.repeat(64))).rejects.toThrow('ACCOUNT_ERASURE_RETENTION_PLAN_REJECTED');
    await recordPlan(c.token,'a'.repeat(64));await recordPlan(c.token,'a'.repeat(64));
    await expect(recordPlan(c.token,'b'.repeat(64))).rejects.toThrow('ACCOUNT_ERASURE_RETENTION_PLAN_CHANGED');
    expect((await expiry.runOnce(signal())).expiredCopies).toBe(0);
    const proof=(await db.query<{first_expiry_absence_at:Date;copy_erased_at:Date|null;expiry_next_at:Date}>('select first_expiry_absence_at,copy_erased_at,expiry_next_at from account_erasure.purchase_retained_versions where request_id=$1',[c.requestId])).rows[0]!;
    expect(proof.first_expiry_absence_at).toBeInstanceOf(Date);expect(proof.copy_erased_at).toBeNull();expect(proof.expiry_next_at.getTime()-proof.first_expiry_absence_at.getTime()).toBeGreaterThanOrEqual(300000);
    expect((await db.query('select 1 from designer_purchase_versions where id=$1',[v.record.designVersionId])).rowCount).toBe(1);expect((await db.query('select 1 from designer_order_deliveries where design_version_id=$1',[v.record.designVersionId])).rowCount).toBe(2);
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,proof.expiry_next_at.getTime()-Date.now())+1500));
    expect((await expiry.runOnce(signal())).expiredCopies).toBe(0); // Source still executing; identity/DB closure is not yet proven.
    c=(await root().claim())!;expect(c.userId).toBe(v.h.userId);expect((await trade.runBatch(c,signal())).complete).toBe(true);await completeDomainState(c);
    expect(await expiry.runOnce(signal())).toMatchObject({expiredCopies:1,expiredContactRecords:2,remainingExpiredCopies:0,remainingExpiredContactRecords:0});
    expect((await db.query('select 1 from designer_order_deliveries where design_version_id=$1',[v.record.designVersionId])).rowCount).toBe(0);expect((await db.query('select 1 from account_erasure.purchase_retained_versions where request_id=$1',[c.requestId])).rowCount).toBe(0);
    expect(v.h.object.objects.has(`/synthetic-ai-private/${v.copy.objectKey}`)).toBe(false);
  },380000);
});
