// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alipayAppKeys, alipayPlatformKeys } from "../fixtures/alipay-app.ts";
import { createServer,request as httpRequest,type IncomingMessage,type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations, tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createDesignerSessionService } from "../../server/candidates/designer-session-service.ts";
import { createPostgresConfirmedDesignRepository } from "../../server/storage/postgres/confirmed-design-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { resolveDesignerPurchaseSource, type DesignerPurchaseSelection } from "../../server/storage/postgres/designer-purchase-source.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";
import { installDesignerPurchaseVersionCandidate } from "../../server/candidates/designer-purchase-version-migrations.ts";
import { createDesignerPurchaseVersionRepository } from "../../server/storage/postgres/designer-purchase-version-repository.ts";
import { createDesignerDeliveryCopyService } from "../../server/orchestration/designer-delivery-copy-service.ts";
import { installDesignerDeliveryJobsCandidate } from "../../server/candidates/designer-delivery-jobs-migrations.ts";
import { createDesignerDeliveryJobsRepository } from "../../server/storage/postgres/designer-delivery-jobs-repository.ts";
import { createDesignerDeliveryJobsService } from "../../server/candidates/designer-delivery-jobs-service.ts";
import { createDesignerDeliveryInventory } from "../../server/storage/postgres/designer-delivery-inventory.ts";
import { createDesignerDeliveryInventoryService } from "../../server/orchestration/designer-delivery-inventory-service.ts";
import { createDesignerPurchaseSelectionRepository } from "../../server/storage/postgres/designer-purchase-selection.ts";
import { createDesignerPurchaseQuoteRepository } from "../../server/storage/postgres/designer-purchase-quote.ts";
import { createDesignerPurchaseCheckoutRepository } from "../../server/storage/postgres/designer-purchase-checkout.ts";
import { installDesignerOrderDeliveriesCandidate } from "../../server/candidates/designer-order-deliveries-migrations.ts";
import { createDesignerOrderDeliveriesRepository } from "../../server/storage/postgres/designer-order-deliveries-repository.ts";
import { createDesignerOrderAssembly } from "../../server/storage/postgres/designer-order-assembly.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createDesignerOrderSubmissionService } from "../../server/candidates/designer-order-submission-service.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { installDesignerOrderIntentsCandidate } from "../../server/candidates/designer-order-intents-migrations.ts";
import { createDesignerOrderIntentsService } from "../../server/candidates/designer-order-intents-service.ts";
import { createDesignerOrderIntentRoutes } from "../../server/api/routes/designer-order-intent-routes.ts";
import { createDesignerOrderRuntimeCandidate } from "../../server/candidates/designer-order-runtime.ts";
import { createConfiguredDesignerOrderRuntime,createDesignerOrderRuntimeFromEnvironment } from "../../server/candidates/designer-order-resources.ts";
import { agentAppResourceFixture } from "../fixtures/agent-app-resources.ts";
import { inspectDesignerOrderResources } from "../../server/candidates/designer-order-resource-check.ts";
import { startDesignerOrderApiHost, startConfiguredDesignerOrderApiHost } from "../../server/candidates/designer-order-api-host.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";
import { designerOrderApiCompanionEnvironment } from "../fixtures/designer-order-api-companion.ts";
import { validateAgentAppApiEnvironment } from "../../server/candidates/agent-app-api-configuration.mjs";
import { isolatedProcessEnvironment } from "../../scripts/postgres-verification-policy.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import { startAgentAppHost, type AgentAppHostResources } from "../../server/candidates/agent-app-host.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { createPostgresTryOnPersonMediaRepository } from "../../server/storage/postgres/try-on-person-media-repository.ts";
import { createTryOnPersonMediaService } from "../../server/orchestration/try-on-person-media-service.ts";
import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";
import { startAgentAppExperience } from "../../server/candidates/agent-app-experience-entry.mjs";
import { managementAccountId } from "../../server/context/management-account.ts";
import { createDesignerMerchantDeliveryService } from "../../server/candidates/designer-merchant-delivery-service.ts";
import { readMerchantDesign } from "../../src/app/features/orders/merchantDesignDownloadApi.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createRuntimeReadinessRepository, assessRuntimeReadiness } from "../../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";
import { createDesignerPurchaseClient } from "../../apps/mobile/src/shared/ai/designerPurchaseClient.ts";
import { createDesignerOrderClient } from "../../apps/mobile/src/shared/commerce/designerOrderClient.ts";
import { createAlipayServerRuntime } from "../../server/candidates/alipay-server-runtime.ts";
import { createAlipayCandidateFixture } from "../fixtures/alipay-candidate.ts";
import { createDesignerPurchaseService } from "../../server/candidates/designer-purchase-service.ts";
import { installDesignerCart } from "../../server/storage/postgres/designer-cart-schema.ts";
import { installSavedWorkRetentionSchema, SAVED_WORK_EXPIRY } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installSavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installDesignerOrderInvalidationSchema, verifyDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";
import * as cartSchema from "../../server/storage/postgres/designer-cart-schema.ts";
import * as savedPurchaseSchema from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { inspectDesignerPurchaseSchema } from "../../server/candidates/designer-purchase-schema-check.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("confirmed Designer purchase source in PostgreSQL", () => {
  let database: Database, admin: Database;
  let legacyTarget: Awaited<ReturnType<typeof orderBindingSetup>>, legacyDonor: Awaited<ReturnType<typeof orderBindingSetup>>;
  const name = `purchase_source_${randomUUID().replaceAll("-", "")}`, cleanups: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, managementAppRuntimeMigrations);
    await installDesignerPurchaseVersionCandidate(database);
    await installDesignerDeliveryJobsCandidate(database);
    // Genuine pre-0137 data: independent legacy FKs permit this bad reference.
    legacyTarget = await orderBindingSetup(); legacyDonor = await orderBindingSetup();
    await database.query("update order_items set fulfillment_id=(select id from order_fulfillments where order_id=$1) where id=$2",[legacyTarget.orderId,legacyDonor.lines[0]!.orderItemId]);
    await installDesignerOrderDeliveriesCandidate(database);
    await installDesignerOrderIntentsCandidate(database);
  }, 60000);
  afterAll(async () => {
    for (const close of cleanups.reverse()) await close();
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });

  async function setup(merchant = true, existing?: { store: string; product: string }, remainingMs?: number) {
    const h = await agentAppFixture(database); cleanups.push(h.close);
    if (remainingMs !== undefined) {
      const create = h.creative.createTask.getMockImplementation()!, read = h.creative.task.getMockImplementation()!, times = new Map<string, string>();
      h.creative.createTask.mockImplementation(async (user, input) => {
        const task = await create(user, input), updatedAt = new Date(Date.now() - 3600000 + remainingMs).toISOString();
        times.set(task.taskId, updatedAt); return { ...task, updatedAt };
      });
      h.creative.task.mockImplementation(async id => ({ ...await read(id), updatedAt: times.get(id)! }));
    }
    const store = existing?.store ?? randomUUID(), product = existing?.product ?? randomUUID(), category = randomUUID();
    if (merchant && !existing) {
      await database.query("insert into product_categories(id,name,slug) values($1::uuid,'服装',$1)", [category]);
      await database.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1::uuid,$2::uuid,'原店铺',$1,'merchant','active',clock_timestamp()+interval '1 day')", [store, h.userId]);
      await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'原商品','服装',10,'active')", [product, store, category]);
    }
    const service = createDesignerSessionService(database, h.policies.creative, {
      engine: { guideConfigured: true, guideProvider: "synthetic", guideModel: "synthetic", guide: async () => designerGuide() },
      allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() }, generationEnabled: true,
    });
    const session = (await service.create(h.userId, { idempotencyKey: randomUUID(), template: {
      id: product, title: "客户端名称不能覆盖商家来源", productType: "服装", ...(merchant ? { productId: product } : {}),
    }, attributes: {} })).item;
    async function generate(version = 1, confirm = true): Promise<DesignerPurchaseSelection> {
      await service.turn(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: version, message: "蓝色夹克，保留口袋", attributes: {} });
      await service.runOnce();
      const generated = await service.generate(h.userId, session.id, { idempotencyKey: randomUUID(), expectedVersion: version + 1, expectedPriceVersion: h.policies.creative.priceVersion });
      await h.runtime().scheduler.runOnce();
      const task = await h.runtime().service.get(h.userId, generated.item.id);
      expect(task.state).toBe("completed"); expect(task.design).not.toBeNull();
      const choice = { generationId: task.id, ...task.design!, idempotencyKey: randomUUID() };
      const confirmationId = confirm ? (await createPostgresConfirmedDesignRepository(database).confirm(h.userId, choice)).confirmationId : randomUUID();
      return { confirmationId, generationId: choice.generationId, taskId: choice.taskId, taskVersion: choice.taskVersion, identitySha256: choice.identitySha256 };
    }
    const choice = await generate();
    return { h, product, store, session, choice, generate, service,
      resolve: (selection = choice, user = h.userId) => database.run(tx => resolveDesignerPurchaseSource(tx, user, selection)) };
  }

  async function workerSetup(h:Awaited<ReturnType<typeof agentAppFixture>>, captured:Readonly<Record<string,string|undefined>>={}) {
    const closed=vi.fn(),unavailable=async():Promise<never>=>{throw Error("SYNTHETIC_MEDIA_UNAVAILABLE");};
    const environment={...agentAppHostEnvironment(h.policies),...designerOrderHostProfileEnvironment(),
      CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:"local-acceptance-only",AGENT_APP_WORKER_STALE_MS:"120000",...captured};
    const resources:AgentAppHostResources={...h.runtimeOptions(),preflight:async()=>{},close:async()=>{closed();},
      designer:{engine:{guideConfigured:true,guideProvider:"synthetic",guideModel:"synthetic",guide:async()=>designerGuide()},
        allowance:{id:randomUUID(),maximumCalls:10,dailyUserLimit:10,expiresAt:new Date(Date.now()+3600000).toISOString()},generationEnabled:true},
      tryOn:{sources:createPostgresTryOnSourceRepository(database),media:{readSource:unavailable,materialize:unavailable,resolveModel:unavailable},
        personal:createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(database),h.object.storage,
          {scopeHash:"a".repeat(64),policyVersion:"synthetic-v1",reviewPersonal:unavailable},
          {retentionMs:3600000,uploadTtlMs:60000,consentVersion:"synthetic-v1",imageValidator:{validate:unavailable}}),sourceGrants:{readGrant:unavailable}},
    };
    async function boot(overrides:Partial<AgentAppHostResources>={}) {
      const host=await startAgentAppHost({environment,openResources:async()=>({...resources,...overrides}),logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn()}});
      cleanups.push(()=>host.shutdown());return host;
    }
    return {boot,closed};
  }
  it("runs creative work automatically on the explicit 0138 worker host and stops on ledger drift",async()=>{
    const h=await agentAppFixture(database);cleanups.push(h.close);const t=await workerSetup(h),host=await t.boot();
    const request=(path:string,body?:unknown)=>fetch(`http://127.0.0.1:${host.address.port}${path}`,{
      method:body===undefined?"GET":"POST",headers:{Authorization:`Bearer ${h.userId}`,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
    try {
      await expect.poll(()=>host.snapshot().status).toBe("ready");expect(host.snapshot().schema).toBe("0138_designer_order_intents");
      const input=h.createInput();expect((await request("/api/ai/agent-tasks/creative",input)).status).toBe(202);
      await expect.poll(async()=>(await h.runtime().service.get(h.userId,input.idempotencyKey)).state,{timeout:8000}).toBe("completed");
      expect((await request("/api/health/ready")).status).toBe(200);
      await database.query("insert into app_schema_migrations(id,checksum) values('9999_worker_drift',$1)",["a".repeat(64)]);
      try {
        expect((await request("/api/health/ready")).status).toBe(503);
        await expect.poll(()=>host.snapshot().status).toBe("degraded");
        expect((await request("/api/ai/agent-tasks/creative",h.createInput())).status).toBe(503);
        expect(h.creative.createTask).toHaveBeenCalledOnce();
        expect((await database.query("select id from app_schema_migrations where id='9999_worker_drift'")).rowCount).toBe(1);
      } finally {await database.query("delete from app_schema_migrations where id='9999_worker_drift'");}
      await expect.poll(()=>host.snapshot().status).toBe("ready");
    } finally {await host.shutdown();}
    expect(t.closed).toHaveBeenCalledOnce();
  });
  it("rejects an incomplete ledger before any 0138 worker preflight or task execution",async()=>{
    const h=await agentAppFixture(database);cleanups.push(h.close);const t=await workerSetup(h),preflight=vi.fn();
    const head=(await database.query("select id,checksum from app_schema_migrations where id='0138_designer_order_intents'")).rows[0]!;
    await database.query("delete from app_schema_migrations where id=$1",[head.id]);
    try {
      await expect(t.boot({preflight})).rejects.toMatchObject({code:"AI_AGENT_APP_HOST_START_FAILED"});
      expect(preflight).not.toHaveBeenCalled();expect(h.creative.createTask).not.toHaveBeenCalled();
      expect((await database.query("select id from app_schema_migrations where id=$1",[head.id])).rowCount).toBe(0);
    } finally {await database.query("insert into app_schema_migrations(id,checksum) values($1,$2)",[head.id,head.checksum]);}
    expect(t.closed).toHaveBeenCalledOnce();
  });
  it("rejects generic worker injection on the 0138 worker host and closes once",async()=>{
    const h=await agentAppFixture(database);cleanups.push(h.close);const t=await workerSetup(h),createGenericWorker=vi.fn(()=>({runOnce:vi.fn()}));
    await expect(t.boot({createGenericWorker})).rejects.toMatchObject({code:"AI_AGENT_APP_HOST_START_FAILED"});
    expect(createGenericWorker).not.toHaveBeenCalled();expect(t.closed).toHaveBeenCalledOnce();
  });
  it("waits for an in-flight 0138 scheduler cleanup before closing resources",async()=>{
    const h=await agentAppFixture(database);cleanups.push(h.close);const t=await workerSetup(h);
    let enter!:()=>void,release!:()=>void;
    const entered=new Promise<void>(resolve=>{enter=resolve;}),pending=new Promise<void>(resolve=>{release=resolve;});
    const host=await t.boot({pruneMediaGrants:async()=>{enter();await pending;return 0;}});
    try {
      await entered;const stopping=host.shutdown();expect(host.shutdown()).toBe(stopping);
      // Give premature asynchronous cleanup a chance to run while the scheduler is held.
      await new Promise(resolve=>setTimeout(resolve,25));
      expect(host.snapshot().status).toBe("stopping");expect(t.closed).not.toHaveBeenCalled();
    }
    finally {release();await host.shutdown();}
    expect(t.closed).toHaveBeenCalledOnce();expect(host.snapshot().status).toBe("stopped");
  });
  it("retains bound delivery copies when the real 0138 worker host cleans revoked originals", async () => {
    const t = await orderBindingSetup(); await t.bind();
    const before = (await t.rows()).rows;
    const snapshots = before.map(row => JSON.parse(String(row.snapshot_json)));
    for (const snapshot of snapshots) await createPostgresPrivateResultRepository(database).revoke(t.h.userId, snapshot.source.generationId);
    await t.h.runtime().scheduler.runOnce();
    for (const snapshot of snapshots) expect((await database.query("select state from ai_private_cleanup_jobs where generation_id=$1", [snapshot.source.generationId])).rows).toHaveLength(0);
    // Respect the immutable revocation timestamp and the real 60-second cleanup grace period.
    await new Promise(resolve => setTimeout(resolve, 61000));
    const worker=await workerSetup(t.h),host=await worker.boot();
    try {
    await expect.poll(async()=>(await database.query("select count(*)::int n from ai_private_cleanup_jobs where generation_id=any($1::uuid[]) and state='absence_observed'",[snapshots.map(snapshot=>snapshot.source.generationId)])).rows[0]!.n,{timeout:8000}).toBe(snapshots.length);
    for (const snapshot of snapshots) {
      await expect(t.h.object.storage.read(snapshot.source.asset.objectKey, { signal: new AbortController().signal, maxBytes: snapshot.copy.byteLength, storageIdentity: snapshot.copy.storageIdentity })).rejects.toThrow();
      await expect(t.h.object.storage.remove(snapshot.copy.objectKey, new AbortController().signal, snapshot.copy.storageIdentity)).rejects.toMatchObject({ code: "AI_PRIVATE_CLEANUP_RETAINED_OBJECT" });
      const bytes = await t.h.object.storage.read(snapshot.copy.objectKey, { signal: new AbortController().signal, maxBytes: snapshot.copy.byteLength, storageIdentity: snapshot.copy.storageIdentity });
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(snapshot.copy.sha256);
      expect((await database.query("select state from ai_private_cleanup_jobs where generation_id=$1", [snapshot.source.generationId])).rows[0]).toEqual({ state: "absence_observed" });
    }
    expect((await t.rows()).rows).toEqual(before);
    } finally {await host.shutdown();}
    expect(worker.closed).toHaveBeenCalledOnce();
  }, 90000);
  it("resolves persisted merchant origin and the exact confirmed asset without creating commerce state", async () => {
    const t = await setup();
    const counts = () => database.query("select (select count(*) from creation_projects)::text creations,(select count(*) from cart_items)::text carts,(select count(*) from orders)::text orders");
    const before = await counts(), source = await t.resolve();
    expect(source).toMatchObject({ ...t.choice, userId: t.h.userId, sessionId: t.session.id, sessionVersion: 2, productId: t.product, storeId: t.store,
      asset: { generationId: t.choice.generationId, userId: t.h.userId } });
    expect(source).not.toHaveProperty("creationId"); expect(source).not.toHaveProperty("price");
    expect(source.asset).not.toHaveProperty("url");
    const extra = { ...t.choice, creationId: randomUUID(), price: 0, url: "https://synthetic.invalid/untrusted" };
    expect(await t.resolve(extra)).toEqual(source);
    expect((await counts()).rows).toEqual(before.rows);
    expect(await t.resolve()).toEqual(source);
  });

  it("keeps two generations of one SKU distinct after the session advances", async () => {
    const t = await setup(), first = await t.resolve(), secondChoice = await t.generate(2);
    expect(secondChoice.generationId).not.toBe(t.choice.generationId);
    expect(await t.resolve()).toEqual(first);
    expect(await t.resolve(secondChoice)).toMatchObject({ ...secondChoice, sessionVersion: 3, productId: t.product, storeId: t.store });
    await expect(t.resolve({ ...t.choice, confirmationId: secondChoice.confirmationId })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it("retains historical origin when mutable session labels change", async () => {
    const t = await setup(), first = await t.resolve();
    await database.query("update ai_designer_sessions set template=jsonb_set(template,'{productId}',to_jsonb($2::text)) where id=$1::uuid", [t.session.id, randomUUID()]);
    expect(await t.resolve()).toEqual(first);
  });

  it("rejects another account and unconfirmed generations", async () => {
    const t = await setup();
    await expect(t.resolve(t.choice, t.h.foreign)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    const unconfirmed = await t.generate(2, false);
    await expect(t.resolve(unconfirmed)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it.each(["taskId", "taskVersion", "identitySha256"] as const)("rejects changed selection %s", async key => {
    const t = await setup();
    const changed = { ...t.choice, [key]: key === "taskVersion" ? t.choice.taskVersion + 1 : key === "taskId" ? randomUUID() : "a".repeat(64) };
    await expect(t.resolve(changed)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_CONFLICT" });
  });

  it("does not invent a merchant origin for local templates", async () => {
    const t = await setup(false);
    await expect(t.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_MERCHANT_SOURCE_REQUIRED" });
  });

  it("does not reinterpret a non-Designer generation as a merchant creation", async () => {
    const t = await setup(), input = t.h.createInput();
    expect((await t.h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    await t.h.runtime().scheduler.runOnce();
    const task = await t.h.runtime().service.get(t.h.userId, input.idempotencyKey);
    expect(task.state).toBe("completed");
    const choice = { generationId: task.id, ...task.design!, idempotencyKey: randomUUID() };
    const confirmation = await createPostgresConfirmedDesignRepository(database).confirm(t.h.userId, choice);
    await expect(t.resolve({ ...choice, confirmationId: confirmation.confirmationId })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it("rejects revoked results and inactive accounts", async () => {
    const t = await setup();
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(t.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    const other = await setup();
    await database.query("update profiles set account_status='suspended' where id=$1::uuid", [other.h.userId]);
    await expect(other.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it("holds the private-result revocation lock for the caller's capture transaction", async () => {
    const t = await setup();
    await database.run(async tx => {
      await resolveDesignerPurchaseSource(tx, t.h.userId, t.choice);
      await expect(database.run(async competing => {
        await competing.query("set local lock_timeout='200ms'");
        const bound: Database = { query: (sql, params) => competing.query(sql, params), run: work => work(competing),
          health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_CONNECTION"); } };
        await createPostgresPrivateResultRepository(bound).revoke(t.h.userId, t.choice.generationId);
      })).rejects.toMatchObject({ code: "55P03" });
    });
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(t.resolve()).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  it.each(["template", "version", "fingerprint", "brief"])("rejects inconsistent %s evidence returned by the database boundary", async fault => {
    const t = await setup();
    await expect(database.run(tx => {
      const corrupt: QueryExecutor = { async query<Row extends object>(sql: string, params?: readonly unknown[]) {
        const result = await tx.query<Record<string, unknown>>(sql, params);
        if (!sql.startsWith("select d.session_id")) return result as { rows: Row[]; rowCount: number };
        const rows = structuredClone(result.rows);
        const row = rows[0]!, snapshot = row.snapshot as { template: { productId: string } };
        if (fault === "template") snapshot.template.productId = randomUUID();
        if (fault === "version") row.session_version = 900;
        if (fault === "fingerprint") row.command_fingerprint = "a".repeat(64);
        if (fault === "brief") row.brief_json = "{}";
        return { rows: rows as Row[], rowCount: result.rowCount };
      } };
      return resolveDesignerPurchaseSource(corrupt, t.h.userId, t.choice);
    })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_CONFLICT" });
  });

  it("persists one stable version across concurrent captures and reconnects", async () => {
    const t = await setup(), repo = createDesignerPurchaseVersionRepository(database);
    const captures = await Promise.all(Array.from({ length: 6 }, () => repo.capture(t.h.userId, t.choice)));
    expect(captures.filter(c => !c.replayed)).toHaveLength(1);
    expect(new Set(captures.map(c => c.designVersionId)).size).toBe(1);
    const receipt = captures[0]!;
    expect(receipt.designVersionId).not.toBe(t.choice.generationId);
    expect(receipt.designVersionId).not.toBe(t.choice.confirmationId);
    expect(receipt).not.toHaveProperty("creationId");
    const address = new URL(url!); address.pathname = `/${name}`;
    const connected = createPostgresDatabase({ connectionString: address.toString() });
    try {
      expect(await createDesignerPurchaseVersionRepository(connected).resolve(t.h.userId, receipt.designVersionId))
        .toMatchObject({ designVersionId: receipt.designVersionId, sourceSha256: receipt.sourceSha256, source: await t.resolve() });
    } finally { await connected.close(); }
  });

  it("keeps two confirmed versions of one SKU separate without overwriting the first", async () => {
    const t = await setup(), repo = createDesignerPurchaseVersionRepository(database);
    const first = await repo.capture(t.h.userId, t.choice), original = await repo.resolve(t.h.userId, first.designVersionId);
    const nextChoice = await t.generate(2), next = await repo.capture(t.h.userId, nextChoice);
    expect(next.designVersionId).not.toBe(first.designVersionId);
    expect(await repo.resolve(t.h.userId, first.designVersionId)).toEqual(original);
    expect(await repo.capture(t.h.userId, t.choice)).toEqual({ ...first, replayed: true });
    expect((await repo.resolve(t.h.userId, next.designVersionId)).source).toMatchObject({ sessionVersion: 3, productId: t.product });
  });

  it("rejects capture/read by another owner and version mismatch without writing rows", async () => {
    const t = await setup(), repo = createDesignerPurchaseVersionRepository(database), receipt = await repo.capture(t.h.userId, t.choice);
    const before = (await database.query("select id from designer_purchase_versions")).rows;
    await expect(repo.capture(t.h.foreign, t.choice)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    await expect(repo.resolve(t.h.foreign, receipt.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
    await expect(repo.capture(t.h.userId, { ...t.choice, taskVersion: t.choice.taskVersion + 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_CONFLICT" });
    expect((await database.query("select id from designer_purchase_versions")).rows).toEqual(before);
  });

  it("rolls back a capture with its caller transaction and can retry without a partial version", async () => {
    const t = await setup(), failed = Error("synthetic capture rollback");
    await expect(database.run(async tx => {
      const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(), close: async () => {} };
      await createDesignerPurchaseVersionRepository(bound).capture(t.h.userId, t.choice);
      throw failed;
    })).rejects.toBe(failed);
    expect((await database.query("select id from designer_purchase_versions where confirmation_id=$1", [t.choice.confirmationId])).rows).toEqual([]);
    expect((await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, t.choice)).replayed).toBe(false);
  });

  it("database guards prevent rewriting, deleting or forging version sources", async () => {
    const t = await setup(), repo = createDesignerPurchaseVersionRepository(database), receipt = await repo.capture(t.h.userId, t.choice);
    await expect(database.query("update designer_purchase_versions set source_sha256=$2 where id=$1", [receipt.designVersionId, "a".repeat(64)])).rejects.toMatchObject({ code: "23514" });
    await expect(database.query("delete from designer_purchase_versions where id=$1", [receipt.designVersionId])).rejects.toMatchObject({ code: "23514" });
    const forged = JSON.stringify({ ...await t.resolve(), storeId: randomUUID() });
    await expect(database.query(`insert into designer_purchase_versions(id,user_id,confirmation_id,generation_id,source_json,source_sha256)
      values($1,$2,$3,$4,$5,$6)`, [randomUUID(), t.h.userId, t.choice.confirmationId, t.choice.generationId, forged,
      createHash("sha256").update(forged).digest("hex")])).rejects.toMatchObject({ code: "23514" });
    expect((await repo.resolve(t.h.userId, receipt.designVersionId)).source.storeId).toBe(t.store);
  });

  it("persistent receipts cannot revive revoked sources on read or replay", async () => {
    const t = await setup(), repo = createDesignerPurchaseVersionRepository(database), receipt = await repo.capture(t.h.userId, t.choice);
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(repo.resolve(t.h.userId, receipt.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    await expect(repo.capture(t.h.userId, t.choice)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    expect((await database.query("select id from designer_purchase_versions where id=$1", [receipt.designVersionId])).rows).toHaveLength(1);
  });

  it("stages one independent object per persisted version across concurrent attempts without commerce writes", async () => {
    const t = await setup(), versions = createDesignerPurchaseVersionRepository(database);
    const version = await versions.capture(t.h.userId, t.choice);
    const service = createDesignerDeliveryCopyService(versions, t.h.object.storage);
    const counts = () => database.query("select (select count(*) from cart_items)::text carts,(select count(*) from orders)::text orders");
    const before = await counts();
    const copies = await Promise.all(Array.from({ length: 4 }, () => service.stage(t.h.userId, version.designVersionId, new AbortController().signal)));
    expect(copies.every(copy => JSON.stringify(copy) === JSON.stringify(copies[0]))).toBe(true);
    expect(copies[0]).toMatchObject({ designVersionId: version.designVersionId, sourceSha256: version.sourceSha256, state: "staged" });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(1);
    expect((await counts()).rows).toEqual(before.rows);
    await expect(service.stage(t.h.foreign, version.designVersionId, new AbortController().signal)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
  });

  it.each(["after-read", "after-write"])("source revocation %s prevents a staging receipt and any subsequent retry", async point => {
    const t = await setup(), versions = createDesignerPurchaseVersionRepository(database), version = await versions.capture(t.h.userId, t.choice);
    const storage = t.h.object.storage, revoke = () => createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    const service = createDesignerDeliveryCopyService(versions, { ...storage,
      async read(...args) { const bytes = await storage.read(...args); if (point === "after-read") await revoke(); return bytes; },
      async writeDesignerDeliveryCopy(...args) { const receipt = await storage.writeDesignerDeliveryCopy(...args); if (point === "after-write") await revoke(); return receipt; },
    });
    await expect(service.stage(t.h.userId, version.designVersionId, new AbortController().signal)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(point === "after-write" ? 1 : 0);
    await expect(createDesignerDeliveryCopyService(versions, storage).stage(t.h.userId, version.designVersionId, new AbortController().signal)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    expect(t.h.object.calls.some(call => call.operation === "delete")).toBe(false);
  });

  it("explicitly recovers an uncertain PUT with fresh PostgreSQL authorization", async () => {
    const t = await setup(), versions = createDesignerPurchaseVersionRepository(database), version = await versions.capture(t.h.userId, t.choice);
    const stage = () => createDesignerDeliveryCopyService(createDesignerPurchaseVersionRepository(database), t.h.object.storage)
      .stage(t.h.userId, version.designVersionId, new AbortController().signal);
    t.h.object.controls.losePutResponse = true;
    await expect(stage()).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE" });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(1);
    t.h.object.controls.losePutResponse = false;
    expect(await stage()).toMatchObject({ designVersionId: version.designVersionId, state: "staged" });
    const puts = t.h.object.calls.filter(call => call.operation === "put" && call.request.path.includes("designer-delivery-copies/"));
    expect(puts).toHaveLength(2); expect(puts.every(call => call.request.headers["if-none-match"] === "*")).toBe(true);
  });

  async function jobSetup() {
    const t = await setup(), versions = createDesignerPurchaseVersionRepository(database), version = await versions.capture(t.h.userId, t.choice);
    const jobs = createDesignerDeliveryJobsRepository(database);
    const row = async () => (await database.query("select * from designer_delivery_jobs where design_version_id=$1", [version.designVersionId])).rows[0];
    return { ...t, version, jobs, row };
  }
  it("allows one active attempt per version under concurrency and preserves it across repository restart", async () => {
    const t = await jobSetup();
    const outcomes = await Promise.allSettled(Array.from({ length: 5 }, () => t.jobs.begin(t.h.userId, t.version.designVersionId)));
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(result => result.status === "rejected").every(result => result.reason.code === "DESIGNER_DELIVERY_ATTEMPT_BUSY")).toBe(true);
    await expect(createDesignerDeliveryJobsRepository(database).begin(t.h.userId, t.version.designVersionId)).rejects.toMatchObject({ code: "DESIGNER_DELIVERY_ATTEMPT_BUSY" });
    expect(await t.row()).toMatchObject({ state: "copying", attempt: 1 });
  });
  it("reclaims an interrupted expired attempt and fences both late success and late failure", async () => {
    const t = await jobSetup(), short = createDesignerDeliveryJobsRepository(database, 1);
    const old = await short.begin(t.h.userId, t.version.designVersionId);
    await database.query("select pg_sleep(1.1)");
    const next = await t.jobs.begin(t.h.userId, t.version.designVersionId);
    expect(next.attempt).toBe(2); expect(next.token).not.toBe(old.token);
    await expect(t.jobs.complete(old, old.copy)).rejects.toMatchObject({ code: "DESIGNER_DELIVERY_ATTEMPT_CONFLICT" });
    expect(await t.jobs.fail(old, "uncertain")).toBe(false);
    expect(await t.row()).toMatchObject({ state: "copying", token: next.token, attempt: 2 });
    expect(await t.jobs.fail(next, "uncertain")).toBe(true);
  });
  it("records an uncertain persisted PUT and safely retries with a new generation token", async () => {
    const t = await jobSetup(), stage = () => createDesignerDeliveryJobsService(database, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal);
    t.h.object.controls.losePutResponse = true;
    await expect(stage()).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE" });
    expect(await t.row()).toMatchObject({ state: "uncertain", attempt: 1 });
    t.h.object.controls.losePutResponse = false;
    expect(await stage()).toMatchObject({ state: "staged", attempt: 2 });
    expect(await t.row()).toMatchObject({ state: "staged", attempt: 2 });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(1);
  });
  it("records a known pre-write failure separately from uncertain writes", async () => {
    const t = await jobSetup(), storage = t.h.object.storage;
    const service = createDesignerDeliveryJobsService(database, { ...storage, read: async () => { throw Error("SYNTHETIC_READ_FAILURE"); } });
    await expect(service.stage(t.h.userId, t.version.designVersionId, new AbortController().signal)).rejects.toThrow("SYNTHETIC_READ_FAILURE");
    expect(await t.row()).toMatchObject({ state: "failed", attempt: 1 });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(0);
  });
  it("keeps an actually copied object recoverable when database completion fails", async () => {
    const t = await jobSetup();
    const failing: Database = { ...database, run: work => database.run(tx => work({ query: (sql, params) => {
      if (sql.includes("set state='staged'")) throw Error("SYNTHETIC_COMMIT_FAILURE");
      return tx.query(sql, params);
    } })) };
    await expect(createDesignerDeliveryJobsService(failing, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal)).rejects.toThrow("SYNTHETIC_COMMIT_FAILURE");
    expect(await t.row()).toMatchObject({ state: "uncertain", attempt: 1 });
    expect(await createDesignerDeliveryJobsService(database, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal)).toMatchObject({ state: "staged", attempt: 2 });
  });
  it("cannot complete or start a new attempt after revocation, but records the failure", async () => {
    const t = await jobSetup(), attempt = await t.jobs.begin(t.h.userId, t.version.designVersionId);
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(t.jobs.complete(attempt, attempt.copy)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    await expect(database.query("update designer_delivery_jobs set state='staged' where design_version_id=$1", [t.version.designVersionId])).rejects.toMatchObject({ code: "23514" });
    expect(await t.jobs.fail(attempt, "uncertain")).toBe(true);
    await expect(t.jobs.begin(t.h.userId, t.version.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });
  it("rejects receipt substitution, immutable task changes and deletion", async () => {
    const t = await jobSetup(), attempt = await t.jobs.begin(t.h.userId, t.version.designVersionId);
    expect(() => t.jobs.complete(attempt, { ...attempt.copy, sourceSha256: "0".repeat(64) })).toThrow();
    await expect(database.query("update designer_delivery_jobs set copy_json='{}' where design_version_id=$1", [t.version.designVersionId])).rejects.toMatchObject({ code: "23514" });
    await expect(database.query("delete from designer_delivery_jobs where design_version_id=$1", [t.version.designVersionId])).rejects.toMatchObject({ code: "23514" });
    await expect(t.jobs.begin(t.h.foreign, t.version.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
  });
  it("hides another owner's task inventory from a non-bypass database role", async () => {
    const t = await jobSetup(); await t.jobs.begin(t.h.userId, t.version.designVersionId);
    const role = `delivery_reader_${randomUUID().replaceAll("-", "")}`;
    await database.query(`create role ${role} nologin nosuperuser nobypassrls`);
    try {
      await database.query(`grant select on designer_delivery_jobs to ${role}`);
      const read = (user: string) => database.run(async tx => {
        await tx.query(`set local role ${role}`); await tx.query("select set_config('app.account_id',$1,true)", [user]);
        return (await tx.query("select design_version_id from designer_delivery_jobs where design_version_id=$1", [t.version.designVersionId])).rows;
      });
      expect(await read(t.h.userId)).toHaveLength(1); expect(await read(t.h.foreign)).toHaveLength(0);
    } finally { await database.query(`drop owned by ${role}`); await database.query(`drop role ${role}`); }
  });
  it("does not downgrade a committed staged record when the completion response is lost", async () => {
    const t = await jobSetup();
    const uncertain: Database = { ...database, async run(work) {
      let completing = false;
      const result = await database.run(tx => work({ query: (sql, params) => {
        if (sql.includes("set state='staged'")) completing = true;
        return tx.query(sql, params);
      } }));
      if (completing) throw Error("SYNTHETIC_COMMITTED_RESPONSE_LOST");
      return result;
    } };
    await expect(createDesignerDeliveryJobsService(uncertain, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal)).rejects.toThrow("SYNTHETIC_COMMITTED_RESPONSE_LOST");
    expect(await t.row()).toMatchObject({ state: "staged", attempt: 1 });
    expect(await createDesignerDeliveryJobsService(database, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal)).toMatchObject({ state: "staged", attempt: 2 });
  });
  it("surfaces both the copy error and a failure to record it without claiming a terminal state", async () => {
    const t = await jobSetup();
    const failing: Database = { ...database, run: work => database.run(tx => work({ query: (sql, params) => {
      if (sql.includes("set state=$6")) throw Error("SYNTHETIC_BOOKKEEPING_FAILURE");
      return tx.query(sql, params);
    } })) };
    t.h.object.controls.losePutResponse = true;
    let caught: unknown;
    try { await createDesignerDeliveryJobsService(failing, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal); }
    catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(AggregateError);
    const error = caught as AggregateError;
    expect(error.errors).toHaveLength(2); expect(error.errors[0]).toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE" });
    expect(error.errors[1]).toMatchObject({ message: "SYNTHETIC_BOOKKEEPING_FAILURE" });
    expect(await t.row()).toMatchObject({ state: "copying", attempt: 1 });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(1);
  });
  it("fences an actual late object writer after a replacement attempt has completed", async () => {
    const t = await jobSetup(), old = await createDesignerDeliveryJobsRepository(database, 1).begin(t.h.userId, t.version.designVersionId);
    const storage = t.h.object.storage;
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { started = resolve; });
    const delayed = createDesignerDeliveryCopyService(createDesignerPurchaseVersionRepository(database), { ...storage,
      async writeDesignerDeliveryCopy(...args) { started(); await gate; return storage.writeDesignerDeliveryCopy(...args); },
    }).stage(t.h.userId, t.version.designVersionId, new AbortController().signal);
    try {
      await ready; await database.query("select pg_sleep(1.1)");
      expect(await createDesignerDeliveryJobsService(database, storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal)).toMatchObject({ state: "staged", attempt: 2 });
    } finally { release(); }
    const late = await delayed;
    await expect(t.jobs.complete(old, late)).rejects.toMatchObject({ code: "DESIGNER_DELIVERY_ATTEMPT_CONFLICT" });
    expect(await t.jobs.fail(old, "uncertain")).toBe(false);
    expect(await t.row()).toMatchObject({ state: "staged", attempt: 2 });
    expect([...t.h.object.objects.keys()].filter(key => key.includes("designer-delivery-copies/"))).toHaveLength(1);
    expect(t.h.object.calls.some(call => call.operation === "delete")).toBe(false);
  });

  it("paginates task inventory with an explicit owner boundary and bounded validated cursors", async () => {
    const t = await jobSetup(), ids = [t.version.designVersionId];
    await t.jobs.begin(t.h.userId, t.version.designVersionId);
    for (const version of [2, 3]) {
      const choice = await t.generate(version), saved = await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, choice);
      ids.push(saved.designVersionId); await t.jobs.begin(t.h.userId, saved.designVersionId);
    }
    const inventory = createDesignerDeliveryInventory(database, t.h.userId), first = await inventory.page(undefined, 1);
    const second = await inventory.page(first.nextCursor!, 1), third = await inventory.page(second.nextCursor!, 1);
    expect([...first.items, ...second.items, ...third.items].map(item => item.copy.designVersionId)).toEqual(ids.sort());
    expect(third.nextCursor).toBeNull();
    expect((await createDesignerDeliveryInventory(database, t.h.foreign).page(undefined, 20)).items).toHaveLength(0);
    expect(await createDesignerDeliveryInventory(database, t.h.foreign).current(t.version.designVersionId)).toBeNull();
    expect(() => inventory.page(undefined, 21)).toThrow(); expect(() => inventory.page("not-a-uuid", 1)).toThrow();
  });
  it("audits an independent object after source revocation without changing task state or authorizing a retry", async () => {
    const t = await jobSetup();
    await createDesignerDeliveryJobsService(database, t.h.object.storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal);
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    const before = await t.row(), inventory = createDesignerDeliveryInventory(database, t.h.userId);
    const report = await createDesignerDeliveryInventoryService(inventory, t.h.object.storage).inspect(undefined, 10, new AbortController().signal);
    expect(report.items).toEqual([{ designVersionId: t.version.designVersionId, attempt: 1, state: "staged", observation: "present_verified" }]);
    expect(await t.row()).toEqual(before);
    await expect(t.jobs.begin(t.h.userId, t.version.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    expect(t.h.object.calls.some(call => call.operation === "delete")).toBe(false);
  });
  it("skips live writers and never treats a missing target after a known failure as deletable", async () => {
    const t = await jobSetup(), attempt = await t.jobs.begin(t.h.userId, t.version.designVersionId);
    const inspector = createDesignerDeliveryInventoryService(createDesignerDeliveryInventory(database, t.h.userId), t.h.object.storage);
    const before = t.h.object.calls.length;
    expect((await inspector.inspect(undefined, 10, new AbortController().signal)).items[0]?.observation).toBe("skipped_active");
    expect(t.h.object.calls).toHaveLength(before);
    await t.jobs.fail(attempt, "failed");
    expect((await inspector.inspect(undefined, 10, new AbortController().signal)).items[0]).toMatchObject({ state: "failed", observation: "read_unverified", failureCode: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE" });
    expect(await t.row()).toMatchObject({ state: "failed", attempt: 1 });
  });
  it("discards a successful object observation when another attempt begins during the read", async () => {
    const t = await jobSetup(), storage = t.h.object.storage;
    await createDesignerDeliveryJobsService(database, storage).stage(t.h.userId, t.version.designVersionId, new AbortController().signal);
    const inspector = createDesignerDeliveryInventoryService(createDesignerDeliveryInventory(database, t.h.userId), { ...storage,
      async read(...args) { const bytes = await storage.read(...args); await t.jobs.begin(t.h.userId, t.version.designVersionId); return bytes; },
    });
    expect((await inspector.inspect(undefined, 10, new AbortController().signal)).items[0]?.observation).toBe("task_changed");
    expect(await t.row()).toMatchObject({ state: "copying", attempt: 2 });
  });

  async function variantFor(product: string, stock = 5) {
    const id = randomUUID();
    await database.query("insert into product_variants(id,product_id,name,sku,price,stock) values($1::uuid,$2,'M 蓝色',$1::text,12,$3)", [id,product,stock]);
    return id;
  }
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } });
  it("binds two confirmed versions of one SKU to distinct purchase selections without commerce writes", async () => {
    const t = await jobSetup(), variantId = await variantFor(t.product), selections = createDesignerPurchaseSelectionRepository(database);
    const second = await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, await t.generate(2));
    const before = (await database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts")).rows;
    const a = await selections.resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId, quantity: 2 });
    const b = await selections.resolve(t.h.userId, { designVersionId: second.designVersionId, variantId, quantity: 2 });
    expect(a).toMatchObject({ designVersionId: t.version.designVersionId, sourceSha256: t.version.sourceSha256, productId: t.product, storeId: t.store, variantId, quantity: 2 });
    expect(a.selectionKey).not.toBe(b.selectionKey);
    expect(a).not.toHaveProperty("price"); expect(a).not.toHaveProperty("creationId"); expect(a).not.toHaveProperty("asset");
    expect((await selections.resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId, quantity: 3 })).selectionKey).toBe(a.selectionKey);
    expect((await database.query("select stock from product_variants where id=$1", [variantId])).rows[0]).toEqual({ stock: 5 });
    expect((await database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts")).rows).toEqual(before);
  });
  it("requires a matching SKU when variants exist and rejects inadequate stock", async () => {
    const t = await jobSetup(), selections = createDesignerPurchaseSelectionRepository(database), designVersionId = t.version.designVersionId;
    expect(await selections.resolve(t.h.userId, { designVersionId, variantId: null, quantity: 1 })).toMatchObject({ variantId: null });
    const variantId = await variantFor(t.product, 2), other = await setup(), foreignVariant = await variantFor(other.product);
    await expect(selections.resolve(t.h.userId, { designVersionId, variantId: null, quantity: 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VARIANT_REQUIRED" });
    await expect(selections.resolve(t.h.userId, { designVersionId, variantId: foreignVariant, quantity: 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VARIANT_UNAVAILABLE" });
    await expect(selections.resolve(t.h.userId, { designVersionId, variantId, quantity: 3 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" });
    await expect(selections.resolve(t.h.foreign, { designVersionId, variantId, quantity: 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
  });
  it("validates quantity and captures input before asynchronous work", async () => {
    const t = await jobSetup(), selections = createDesignerPurchaseSelectionRepository(database);
    for (const quantity of [0, -1, 1.5, 100, NaN, Infinity]) expect(() => selections.resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId: null, quantity })).toThrow();
    const mutable = { designVersionId: t.version.designVersionId, variantId: null, quantity: 1 }, pending = selections.resolve(t.h.userId, mutable);
    mutable.designVersionId = randomUUID(); mutable.quantity = 99;
    expect(await pending).toMatchObject({ designVersionId: t.version.designVersionId, quantity: 1 });
  });
  it("cannot override historical origin through input fields or revive a revoked design", async () => {
    const t = await jobSetup(), selections = createDesignerPurchaseSelectionRepository(database);
    const input = { designVersionId: t.version.designVersionId, variantId: null, quantity: 1, productId: randomUUID(), storeId: randomUUID(), price: 0 };
    expect(await selections.resolve(t.h.userId, input)).toMatchObject({ productId: t.product, storeId: t.store });
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(selections.resolve(t.h.userId, input)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });
  it.each([
    "update products set status='archived' where id=$1",
    "update products set customizable=false where id=$1",
    "update products set brand_rights_current=false where id=$1",
    "update products set ip_rights_current=false where id=$1",
    "update stores set status='disabled' where id=$1",
    "update stores set qualification_expires_at=clock_timestamp()-interval '1 second' where id=$1",
    "update product_categories set status='disabled' where id=(select category_id from products where id=$1)",
  ])("rechecks current eligibility independently of historical generation: %s", async sql => {
    const t = await jobSetup(), rollback = Error("rollback synthetic eligibility change");
    // Staged changes are visible to this transaction. Roll back without inventing
    // governance evidence or disabling deferred audit constraints.
    await expect(database.run(async tx => {
      await tx.query(sql, [sql.startsWith("update stores") ? t.store : t.product]);
      await expect(createDesignerPurchaseSelectionRepository(scoped(tx)).resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId: null, quantity: 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE" });
      throw rollback;
    })).rejects.toBe(rollback);
  });
  it("holds product/store/category and selected stock locks through the caller transaction", async () => {
    const t = await jobSetup(), variantId = await variantFor(t.product);
    await database.run(async tx => {
      await createDesignerPurchaseSelectionRepository(scoped(tx)).resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId, quantity: 1 });
      for (const [sql, id] of [
        ["update products set status='archived' where id=$1", t.product],
        ["update stores set status='disabled' where id=$1", t.store],
        ["update product_variants set stock=0 where id=$1", variantId],
        ["update product_categories set status='disabled' where id=(select category_id from products where id=$1)", t.product],
      ]) await expect(database.run(async competing => {
        await competing.query("set local lock_timeout='100ms'"); await competing.query(sql!, [id]);
      })).rejects.toMatchObject({ code: "55P03" });
    });
    await database.query("update product_variants set stock=0 where id=$1", [variantId]);
    await expect(createDesignerPurchaseSelectionRepository(database).resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId, quantity: 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" });
  });
  it("does not let a concurrent new SKU invalidate a base-product selection inside its transaction", async () => {
    const t = await jobSetup();
    await database.run(async tx => {
      await createDesignerPurchaseSelectionRepository(scoped(tx)).resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId: null, quantity: 1 });
      await expect(database.run(async competing => {
        await competing.query("set local lock_timeout='100ms'");
        await competing.query("insert into product_variants(id,product_id,name,price,stock) values($1,$2,'new',12,3)", [randomUUID(), t.product]);
      })).rejects.toMatchObject({ code: "55P03" });
    });
  });
  it("rechecks a qualification deadline after waiting for a selected SKU lock", async () => {
    const t = await jobSetup(), variantId = await variantFor(t.product), rollback = Error("rollback temporary deadline");
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { started = resolve; });
    const holder = database.run(async tx => { await tx.query("select id from product_variants where id=$1 for update", [variantId]); started(); await gate; });
    await ready;
    try {
      await expect(database.run(async tx => {
        await tx.query("update stores set qualification_expires_at=clock_timestamp()+interval '0.1 second' where id=$1", [t.store]);
        const timer = setTimeout(release, 350);
        try {
          await expect(createDesignerPurchaseSelectionRepository(scoped(tx)).resolve(t.h.userId, { designVersionId: t.version.designVersionId, variantId, quantity: 1 })).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE" });
        } finally { clearTimeout(timer); release(); }
        throw rollback;
      })).rejects.toBe(rollback);
    } finally { release(); await holder; }
  });

  async function configureRules(product: string, rules: unknown = { version: 1, mode: "fixed", fee_minor: 125, scope: "商家已配置定制范围" }) {
    await database.query("update products set customization_schema=jsonb_build_object('commerce_rules',$2::jsonb),shipping_fee=2.50 where id=$1", [product,JSON.stringify(rules)]);
  }
  it("serves authenticated purchase context and authoritative quotes through the gated runtime without commerce writes", async () => {
    const t=await setup(),variantId=await variantFor(t.product);await configureRules(t.product);
    let principal=submissionPrincipal(t.h.userId);
    const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),
      openResources:async()=>({database,reader:t.h.object.storage,authenticate:async()=>principal,preflight:async()=>{},close:async()=>{}})});
    const server=createServer((req,res)=>{void (async()=>{
      for(const route of runtime!.routes)if(await route({req,res,url:new URL(req.url!,"http://localhost")}))return;
      res.writeHead(404);res.end();
    })();});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/`;
    const post=(path:string,body:unknown)=>fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    const counts=()=>database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts,(select count(*) from designer_delivery_jobs)::text jobs");
    const before=(await counts()).rows;
    try {
      const responses=await Promise.all([post("purchase-context",t.choice),post("purchase-context",t.choice)]);
      expect(responses.map(response=>response.status)).toEqual([200,200]);
      expect(responses[0]!.headers.get("cache-control")).toBe("no-store");
      const a=await responses[0]!.json(),b=await responses[1]!.json();expect(a).toEqual(b);
      expect(a.context).toEqual({designVersionId:expect.any(String),confirmationId:t.choice.confirmationId,productId:t.product,storeId:t.store,
        variants:[{id:variantId,name:"M 蓝色"}],variantRequired:true,validity:"quote_required"});
      const input={designVersionId:a.context.designVersionId,variantId,quantity:2};
      const summaryInput = { designVersionId: input.designVersionId };
      const summaryResponse = await post("purchase-summary", summaryInput);
      expect(summaryResponse.status).toBe(200); expect(summaryResponse.headers.get("cache-control")).toBe("no-store");
      expect(await summaryResponse.json()).toEqual({ summary: { ...summaryInput, currency: "CNY", amountUnit: "CNY_fen", unitPriceMinor: 1325, customizationFeeMinor: 125, priceKind: "exact", validity: "quote_required" } });
      expect((await post("purchase-summary", { ...summaryInput, unitPriceMinor: 0 })).status).toBe(400);
      // A sold-out lower UUID must not hide the remaining available SKU; reference price adds the saved fee.
      const secondVariant = randomUUID();
      await database.query("insert into product_variants(id,product_id,name,price,stock) values($1,$2,'L',15,2)", [secondVariant, t.product]);
      await database.query("update product_variants set stock=0 where id=$1", [variantId]);
      expect(await (await post("purchase-summary", summaryInput)).json()).toMatchObject({ summary: { unitPriceMinor: 1625, priceKind: "from" } });
      await database.query("update product_variants set stock=0 where id=$1", [secondVariant]);
      expect(await (await post("purchase-summary", summaryInput)).json()).toMatchObject({ code: "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" });
      await database.query("delete from product_variants where id=$1", [secondVariant]);
      await database.query("update product_variants set stock=5 where id=$1", [variantId]);
      const response=await post("purchase-quote",input);expect(response.status).toBe(200);
      const {quote}=await response.json();expect(quote).toMatchObject({totalMinor:2900,amountUnit:"CNY_fen",quantity:2,validity:"revalidate_on_submission"});
      for(const key of ["sourceSha256","selectionKey","objectKey","source","identityJson"])expect(quote).not.toHaveProperty(key);
      expect((await post("purchase-context",{...t.choice,productId:randomUUID()})).status).toBe(400);
      expect((await post("purchase-quote",{...input,totalMinor:1})).status).toBe(400);
      expect((await post("purchase-quote",{...input,quantity:6})).status).toBe(409);
      await configureRules(t.product,{version:1,mode:"fixed",fee_minor:150,scope:"商家新配置"});
      const changed=await (await post("purchase-quote",input)).json();expect(changed.quote.totalMinor).toBe(2950);expect(changed.quote.quoteVersion).not.toBe(quote.quoteVersion);
      const foreign=await setup();principal=submissionPrincipal(foreign.h.userId);
      expect((await post("purchase-context",t.choice)).status).toBeGreaterThanOrEqual(400);
      expect((await post("purchase-quote",input)).status).toBe(404);
      expect((await post("purchase-summary",summaryInput)).status).toBe(404);
      principal=submissionPrincipal(t.h.userId);await database.query("update profiles set account_status='suspended' where id=$1",[t.h.userId]);
      expect((await post("purchase-context",t.choice)).status).toBe(403);
      expect((await counts()).rows).toEqual(before);
      expect((await database.query("select stock from product_variants where id=$1",[variantId])).rows[0]).toEqual({stock:5});
    } finally {await runtime!.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  it("quotes the exact version and SKU from locked merchant rules using minor units without commerce writes", async () => {
    const t = await jobSetup(), variantId = await variantFor(t.product); await configureRules(t.product);
    const input = { designVersionId: t.version.designVersionId, variantId, quantity: 2, price: 0, rules: { mode: "included" } };
    const quotes = createDesignerPurchaseQuoteRepository(database), before = (await database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts")).rows;
    const quote = await quotes.quote(t.h.userId, input);
    expect(quote).toMatchObject({ designVersionId: t.version.designVersionId, variantId, quantity: 2, currency: "CNY", amountUnit: "CNY_fen",
      basePriceMinor: 1200, customizationFeeMinor: 125, unitPriceMinor: 1325, subtotalMinor: 2650, shippingFeeMinor: 250, totalMinor: 2900, validity: "revalidate_on_submission" });
    expect((await quotes.quote(t.h.userId, input)).quoteVersion).toBe(quote.quoteVersion);
    expect((await database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts")).rows).toEqual(before);
    expect((await database.query("select stock from product_variants where id=$1", [variantId])).rows[0]).toEqual({ stock: 5 });
  });
  it("changes quote identity with design version, quantity and merchant rules even without catalog price-version changes", async () => {
    const t = await jobSetup(); await configureRules(t.product);
    const quotes = createDesignerPurchaseQuoteRepository(database), input = { designVersionId: t.version.designVersionId, variantId: null, quantity: 1 };
    const first = await quotes.quote(t.h.userId, input);
    expect((await quotes.quote(t.h.userId, { ...input, quantity: 2 })).quoteVersion).not.toBe(first.quoteVersion);
    const second = await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, await t.generate(2));
    expect((await quotes.quote(t.h.userId, { ...input, designVersionId: second.designVersionId })).quoteVersion).not.toBe(first.quoteVersion);
    await configureRules(t.product, { version: 1, mode: "fixed", fee_minor: 150, scope: "商家已配置定制范围" });
    const changed = await quotes.quote(t.h.userId, input);
    expect(changed.catalogPriceVersion).toBe(first.catalogPriceVersion); expect(changed.quoteVersion).not.toBe(first.quoteVersion);
    await configureRules(t.product, { version: 1, mode: "fixed", fee_minor: 150, scope: "修改后的商家支持范围" });
    expect((await quotes.quote(t.h.userId, input)).quoteVersion).not.toBe(changed.quoteVersion);
  });
  it("binds actual SKU price, catalog version, shipping and delivery terms in the quote fingerprint", async () => {
    const t = await jobSetup(), variantId = await variantFor(t.product); await configureRules(t.product);
    const quotes = createDesignerPurchaseQuoteRepository(database), input = { designVersionId: t.version.designVersionId, variantId, quantity: 1 };
    let previous = await quotes.quote(t.h.userId, input);
    for (const sql of [
      "update product_variants set price=12.01 where id=$1",
      "update product_variants set price_version=gen_random_uuid() where id=$1",
      "update products set shipping_fee=3.00 where id=$1",
      "update products set delivery_max_days=20 where id=$1",
      "update products set shipping_method='另一配送方式' where id=$1",
    ]) {
      await database.query(sql, [sql.startsWith("update product_variants") ? variantId : t.product]);
      const current = await quotes.quote(t.h.userId, input);
      expect(current.quoteVersion).not.toBe(previous.quoteVersion); previous = current;
    }
  });
  it.each([null, { version: 1, mode: "disabled", fee_minor: 0, scope: "" }, { version: 1, mode: "area", fee_minor: 1, scope: "unsupported" }])("fails closed when stored customization rules cannot authorize pricing: %j", async rules => {
    const t = await jobSetup(); await configureRules(t.product, rules);
    await expect(createDesignerPurchaseQuoteRepository(database).quote(t.h.userId, { designVersionId: t.version.designVersionId, variantId: null, quantity: 1 })).rejects.toMatchObject({ code: rules && rules.mode === "area" ? "AI_DESIGNER_PURCHASE_RULES_INVALID" : "AI_DESIGNER_PURCHASE_RULES_REQUIRED" });
  });
  it("does not return a quote for another user, revoked source or unsupported currency", async () => {
    const t = await jobSetup(); await configureRules(t.product);
    const quotes = createDesignerPurchaseQuoteRepository(database), input = { designVersionId: t.version.designVersionId, variantId: null, quantity: 1 };
    await expect(quotes.quote(t.h.foreign, input)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
    await database.query("update products set currency='USD' where id=$1", [t.product]);
    await expect(quotes.quote(t.h.userId, input)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_CURRENCY_UNSUPPORTED" });
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(quotes.quote(t.h.userId, input)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });

  async function checkoutSetup(quantities = [1, 2]) {
    const t = await jobSetup(), variantId = await variantFor(t.product, Math.max(5, ...quantities)); await configureRules(t.product);
    const second = await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, await t.generate(2));
    const quotes = createDesignerPurchaseQuoteRepository(database);
    const lines = await Promise.all([t.version.designVersionId, second.designVersionId].map(async (designVersionId, index) => {
      const input = { designVersionId, variantId, quantity: quantities[index]! };
      return { ...input, expectedQuoteVersion: (await quotes.quote(t.h.userId, input)).quoteVersion };
    }));
    return { ...t, lines, variantId, checkout: createDesignerPurchaseCheckoutRepository(database) };
  }
  it("keeps different designs distinct but aggregates the same SKU inventory and line shipping", async () => {
    const t = await checkoutSetup([3, 3]);
    await expect(t.checkout.prepare(t.h.userId, t.lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" });
    await database.query("update product_variants set stock=6 where id=$1", [t.variantId]);
    const before = (await database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts")).rows;
    const prepared = await t.checkout.prepare(t.h.userId, t.lines);
    expect(prepared.lines).toHaveLength(2); expect(new Set(prepared.lines.map(line => line.selectionKey)).size).toBe(2);
    expect(prepared).toMatchObject({ subtotalMinor: 7950, shippingFeeMinor: 500, totalMinor: 8450, amountUnit: "CNY_fen" });
    expect((await database.query("select stock from product_variants where id=$1", [t.variantId])).rows[0]).toEqual({ stock: 6 });
    expect((await database.query("select (select count(*) from orders)::text orders,(select count(*) from cart_items)::text carts")).rows).toEqual(before);
  });
  it("produces stable preparation for reversed line order under concurrent single and multi-line requests", async () => {
    const t = await checkoutSetup(), forward = await t.checkout.prepare(t.h.userId, t.lines);
    const pending = Array.from({ length: 6 }, (_, index) => t.checkout.prepare(t.h.userId, index % 2 ? [...t.lines].reverse() : t.lines));
    const single = createDesignerPurchaseQuoteRepository(database).quote(t.h.userId, t.lines[0]!);
    expect((await Promise.all(pending)).every(result => result.checkoutVersion === forward.checkoutVersion)).toBe(true);
    expect((await single).quoteVersion).toBe(t.lines[0]!.expectedQuoteVersion);
  });
  it("rejects stale rule quotes and exact quote substitution before any business write", async () => {
    const t = await checkoutSetup();
    await expect(t.checkout.prepare(t.h.userId, t.lines.map(line => ({ ...line, expectedQuoteVersion: "0".repeat(64) })))).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_QUOTE_CHANGED" });
    await configureRules(t.product, { version: 1, mode: "fixed", fee_minor: 300, scope: "新商家规则" });
    await expect(t.checkout.prepare(t.h.userId, t.lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_QUOTE_CHANGED" });
    expect((await database.query("select stock from product_variants where id=$1", [t.variantId])).rows[0]).toEqual({ stock: 5 });
  });
  it("bounds input and rejects duplicate design/SKU rows rather than changing shipping semantics", async () => {
    const t = await checkoutSetup(), first = t.lines[0]!;
    for (const lines of [[], Array.from({ length: 51 }, () => first), [first, first], [{ ...first, expectedQuoteVersion: "" }], [{ ...first, quantity: 100 }]]) {
      expect(() => t.checkout.prepare(t.h.userId, lines)).toThrow();
    }
    const mutable = t.lines.map(line => ({ ...line })), pending = t.checkout.prepare(t.h.userId, mutable);
    mutable[0]!.quantity = 99; mutable[0]!.expectedQuoteVersion = "0".repeat(64); mutable.reverse();
    expect((await pending).lines.map(line => line.quantity).sort()).toEqual([1, 2]);
  });
  it("retains locks for a caller transaction and rechecks changed stock after it ends", async () => {
    const t = await checkoutSetup(), rollback = Error("synthetic caller rollback");
    await expect(database.run(async tx => {
      await createDesignerPurchaseCheckoutRepository(scoped(tx)).prepare(t.h.userId, t.lines);
      await expect(database.run(async competing => {
        await competing.query("set local lock_timeout='100ms'"); await competing.query("update product_variants set stock=0 where id=$1", [t.variantId]);
      })).rejects.toMatchObject({ code: "55P03" });
      await tx.query("update product_variants set stock=stock-3 where id=$1", [t.variantId]);
      throw rollback;
    })).rejects.toBe(rollback);
    expect((await database.query("select stock from product_variants where id=$1", [t.variantId])).rows[0]).toEqual({ stock: 5 });
    await database.query("update product_variants set stock=2 where id=$1", [t.variantId]);
    await expect(t.checkout.prepare(t.h.userId, t.lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" });
  });
  it("rejects another owner's versions and revoked sources before producing a bundle", async () => {
    const t = await checkoutSetup();
    await expect(t.checkout.prepare(t.h.foreign, t.lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(t.checkout.prepare(t.h.userId, t.lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });
  it("handles different SKUs of one design independently without combining their stock", async () => {
    const t = await jobSetup(); await configureRules(t.product);
    const a = await variantFor(t.product, 2), b = await variantFor(t.product, 3), quotes = createDesignerPurchaseQuoteRepository(database);
    const lines = await Promise.all([a,b].map(async (variantId, index) => {
      const input = { designVersionId: t.version.designVersionId, variantId, quantity: index + 2 };
      return { ...input, expectedQuoteVersion: (await quotes.quote(t.h.userId, input)).quoteVersion };
    }));
    expect((await createDesignerPurchaseCheckoutRepository(database).prepare(t.h.userId, lines)).lines).toHaveLength(2);
  });
  it("rejects aggregate SKU quantities above 99 even when each design line is valid", async () => {
    const t = await checkoutSetup([50, 50]);
    await expect(t.checkout.prepare(t.h.userId, t.lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_QUANTITY_INVALID" });
  });
  it("rejects bundle money overflow even when individual line amounts fit", async () => {
    const t = await checkoutSetup([1, 1]);
    await database.query("update product_variants set price=5000000000.00 where id=$1", [t.variantId]);
    const quotes = createDesignerPurchaseQuoteRepository(database);
    const lines = await Promise.all(t.lines.map(async line => ({ ...line, expectedQuoteVersion: (await quotes.quote(t.h.userId, line)).quoteVersion })));
    await expect(t.checkout.prepare(t.h.userId, lines)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_AMOUNT_INVALID" });
  });
  it("orders cross-product locks consistently for opposite selections by two accounts in one store", async () => {
    const first = await setup(), secondProduct = randomUUID(); await configureRules(first.product);
    await database.query(`insert into products(id,store_id,category_id,name,category,base_price,status,customization_schema)
      select $2,store_id,category_id,'另一商品',category,20,'active',customization_schema from products where id=$1`, [first.product,secondProduct]);
    const second = await setup(true, { product: secondProduct, store: first.store });
    const versions = createDesignerPurchaseVersionRepository(database), quotes = createDesignerPurchaseQuoteRepository(database);
    const makeLines = async (t: Awaited<ReturnType<typeof setup>>, nextProduct: string) => {
      const a = await versions.capture(t.h.userId, t.choice);
      // Exercise two actual generation snapshots in one user's session. The
      // generate operation re-resolves the catalog origin after this fixture edit.
      await database.query("update ai_designer_sessions set template=jsonb_set(template,'{productId}',to_jsonb($2::text)) where id=$1", [t.session.id,nextProduct]);
      const b = await versions.capture(t.h.userId, await t.generate(2));
      return Promise.all([a,b].map(async saved => {
        const line = { designVersionId: saved.designVersionId, variantId: null, quantity: 1 };
        return { ...line, expectedQuoteVersion: (await quotes.quote(t.h.userId,line)).quoteVersion };
      }));
    };
    const a = await makeLines(first, secondProduct), b = await makeLines(second, first.product);
    const checkout = createDesignerPurchaseCheckoutRepository(database);
    const outcomes = await Promise.all([checkout.prepare(first.h.userId,a), checkout.prepare(second.h.userId,[...b].reverse()),
      checkout.prepare(first.h.userId,[...a].reverse()), checkout.prepare(second.h.userId,b)]);
    expect(outcomes.map(result => result.lines.map(line => line.productId))).toEqual(Array.from({ length: 4 }, () => [first.product,secondProduct].sort()));
    expect(outcomes[0]!.checkoutVersion).toBe(outcomes[2]!.checkoutVersion);
    expect(outcomes[1]!.checkoutVersion).toBe(outcomes[3]!.checkoutVersion);
  });

  async function orderBindingSetup() {
    const t = await checkoutSetup(), orderId = randomUUID(), fulfillmentId = randomUUID();
    const prepared = await t.checkout.prepare(t.h.userId,t.lines), money = (minor: number) => `${Math.floor(minor/100)}.${String(minor%100).padStart(2,"0")}`;
    for (const line of t.lines) await createDesignerDeliveryJobsService(database,t.h.object.storage).stage(t.h.userId,line.designVersionId,new AbortController().signal);
    await database.query(`insert into orders(id,order_no,user_id,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint)
      values($1,$2,$3,$4,$5,$6,$7,$8)`, [orderId,`SYNTHETIC-${orderId}`,t.h.userId,money(prepared.subtotalMinor),money(prepared.shippingFeeMinor),money(prepared.totalMinor),randomUUID(),"f".repeat(64)]);
    await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,subtotal) values($1,$2,$3,'synthetic',$4)", [fulfillmentId,orderId,t.store,money(prepared.subtotalMinor)]);
    const lines: import("../../server/storage/postgres/designer-order-deliveries-repository.ts").DesignerOrderDeliveryLine[] = [];
    for (const quote of prepared.lines) {
      const orderItemId = randomUUID();
      await database.query(`insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,unit_price,quantity,customization,line_total,price_version)
        values($1,$2,$3,$4,$5,$6,'synthetic',$7,$8,$9::jsonb,$10,$11)`, [orderItemId,orderId,fulfillmentId,quote.productId,quote.variantId,quote.storeId,money(quote.unitPriceMinor),quote.quantity,
        JSON.stringify({ designer_purchase: { designVersionId: quote.designVersionId, quoteVersion: quote.quoteVersion } }),money(quote.subtotalMinor),quote.catalogPriceVersion]);
      lines.push({ orderItemId,designVersionId: quote.designVersionId,variantId: quote.variantId,quantity: quote.quantity,expectedQuoteVersion: quote.quoteVersion });
    }
    const rows = () => database.query("select * from designer_order_deliveries where order_id=$1 order by order_item_id",[orderId]);
    const bind = () => createDesignerOrderDeliveriesRepository(database,t.h.object.storage).bind(t.h.userId,orderId,lines,new AbortController().signal);
    return { ...t, orderId, lines, bind, rows };
  }
  async function merchantDeliverySetup() {
    const t=await orderBindingSetup();await t.bind();
    const issuer="https://store.synthetic.invalid",subject=randomUUID(),accountId=managementAccountId("store",issuer,subject);
    const principal:IdentityPrincipal={...submissionPrincipal(accountId),accountDomain:"store",role:"merchant",issuer,subject};
    await database.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'store',$2,$3,'Synthetic fulfillment manager')",[accountId,issuer,subject]);
    await database.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) values($1,'store',$2,$3,'Synthetic fulfillment manager',$4)",[accountId,issuer,subject,t.store]);
    const pay=async()=>{await database.query("update orders set status='paid',payment_status='paid' where id=$1",[t.orderId]);await database.query("update order_fulfillments set status='paid' where order_id=$1",[t.orderId]);};
    return {...t,principal,pay};
  }
  it("delivers only paid order copies to their independent store, including after original revocation",async()=>{
    const t=await merchantDeliverySetup(),read=vi.fn((...args:Parameters<typeof t.h.object.storage.read>)=>t.h.object.storage.read(...args));
    const service=createDesignerMerchantDeliveryService(database,{storageIdentity:t.h.object.storage.storageIdentity,read});
    const item=t.lines[0]!.orderItemId,signal=new AbortController().signal;
    await expect(service.read(t.principal,item,signal)).rejects.toMatchObject({statusCode:404});expect(read).not.toHaveBeenCalled();
    await t.pay();
    for(const p of [{...t.principal,accountDomain:"consumer" as const},{...t.principal,accountDomain:"platform" as const},{...t.principal,subject:randomUUID()}])await expect(service.read(p,item,signal)).rejects.toMatchObject({statusCode:404});await expect(service.read({...t.principal,assuranceLevel:"aal1" as const},item,signal)).resolves.toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1); // the aal1 store read above (no aal2 since 3057bc2ce, user-approved 2026-10-29)
    const snapshots=(await t.rows()).rows.map(row=>JSON.parse(String(row.snapshot_json)) as {orderItemId:string;source:{generationId:string};copy:{objectKey:string;sha256:string}});
    for(const snapshot of snapshots)await createPostgresPrivateResultRepository(database).revoke(t.h.userId,snapshot.source.generationId);
    for(const snapshot of snapshots){const result=await service.read(t.principal,snapshot.orderItemId,signal);expect(createHash("sha256").update(result.bytes).digest("hex")).toBe(snapshot.copy.sha256);expect(Object.keys(result).sort()).toEqual(["bytes","contentType"]);}
    await database.query("update management_accounts set status='suspended' where id=$1",[t.principal.accountId]);
    const calls=read.mock.calls.length;await expect(service.read(t.principal,item,signal)).rejects.toMatchObject({statusCode:404});expect(read).toHaveBeenCalledTimes(calls);
  });
  it.each(["account","refund"])("discards copied bytes when %s authority is revoked during object IO",async change=>{
    const t=await merchantDeliverySetup();await t.pay();
    const service=createDesignerMerchantDeliveryService(database,{storageIdentity:t.h.object.storage.storageIdentity,read:async(...args)=>{
      const bytes=await t.h.object.storage.read(...args);
      if(change==="account")await database.query("update management_accounts set status='suspended' where id=$1",[t.principal.accountId]);
      else await database.query("update orders set status='refunded',payment_status='refunded' where id=$1",[t.orderId]);
      return bytes;
    }});
    await expect(service.read(t.principal,t.lines[0]!.orderItemId,new AbortController().signal)).rejects.toMatchObject({statusCode:404});
  });
  it("denies another independently registered store and corrupt delivery bytes",async()=>{
    const t=await merchantDeliverySetup();await t.pay();
    const subject=randomUUID(),accountId=managementAccountId("store",t.principal.issuer,subject),storeId=randomUUID();
    await database.query("insert into stores(id,name,slug,store_type,status) values($1,'Other store',$1::uuid::text,'merchant','active')",[storeId]);
    await database.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'store',$2,$3,'Other manager')",[accountId,t.principal.issuer,subject]);
    await database.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) values($1,'store',$2,$3,'Other manager',$4)",[accountId,t.principal.issuer,subject,storeId]);
    const read=vi.fn(async()=>new Uint8Array([0])),service=createDesignerMerchantDeliveryService(database,{storageIdentity:t.h.object.storage.storageIdentity,read});
    await expect(service.read({...t.principal,accountId,subject},t.lines[0]!.orderItemId,new AbortController().signal)).rejects.toMatchObject({statusCode:404});
    expect(read).not.toHaveBeenCalled();
    await expect(service.read(t.principal,t.lines[0]!.orderItemId,new AbortController().signal)).rejects.toMatchObject({statusCode:404});
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("serves paid merchant design bytes through the gated runtime without exposing a storage URL",async()=>{
    const t=await merchantDeliverySetup();await t.pay();
    const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),openResources:async()=>({database,reader:t.h.object.storage,authenticate:async()=>submissionPrincipal(t.h.userId),preflight:async()=>{},close:async()=>{}})});
    const route=runtime!.createMerchantDeliveryRoute(async()=>t.principal);
    const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://localhost")}).then(handled=>{if(!handled){res.statusCode=404;res.end();}});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try{
      const url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/merchant/order-items/${t.lines[0]!.orderItemId}/design-content`;
      const result=await fetch(url);expect(result.status).toBe(200);expect(result.headers.get("cache-control")).toBe("private, no-store");expect(result.headers.get("x-content-type-options")).toBe("nosniff");expect((await result.arrayBuffer()).byteLength).toBeGreaterThan(0);
      await database.query("update orders set status='refunded',payment_status='refunded' where id=$1",[t.orderId]);
      const denied=await fetch(url);expect(denied.status).toBe(404);expect(await denied.text()).not.toContain("designer-delivery-copies/");
    }finally{await runtime!.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  it("downloads through the actual web client and signed store JWT over HTTP, denying unpaid and refunded orders",async()=>{
    const t=await merchantDeliverySetup(),fixture=agentAppResourceFixture(url!,t.principal.issuer);
    const identity=createJwtIdentityProvider({issuer:fixture.environment.OIDC_ISSUER_URL!,audience:fixture.environment.OIDC_AUDIENCE!,jwksUrl:fixture.environment.OIDC_JWKS_URL!,accountDomain:"store",fetch:fixture.transports.identity});
    const read=vi.fn((...args:Parameters<typeof t.h.object.storage.read>)=>t.h.object.storage.read(...args));
    const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),openResources:async()=>({database,reader:{storageIdentity:t.h.object.storage.storageIdentity,read},authenticate:async()=>submissionPrincipal(t.h.userId),preflight:async()=>{},close:async()=>{}})});
    const route=runtime!.createMerchantDeliveryRoute(req=>identity.authenticate(req.headers.authorization));
    const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://localhost")}).then(handled=>{if(!handled){res.statusCode=404;res.end();}});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}`,nativeFetch=globalThis.fetch;
    // Only substitute the browser's relative URL resolution; requests and body streaming use real loopback HTTP.
    const transport=vi.spyOn(globalThis,"fetch").mockImplementation((input,init)=>{
      if(typeof input!=="string"||!/^\/api\/merchant\/order-items\/[0-9a-f-]+\/design-content$/u.test(input))throw Error("Unexpected download destination");
      return nativeFetch(origin+input,init);
    });
    const item=t.lines[0]!.orderItemId,scope={accessToken:fixture.token(t.principal.subject,{acr:"2"}),isCurrent:()=>true};
    const download=(token=scope.accessToken)=>readMerchantDesign(item,{...scope,accessToken:token},new AbortController().signal);
    try{
      await expect(download()).rejects.toMatchObject({status:404});expect(read).not.toHaveBeenCalled();
      await t.pay();
      await expect(download(fixture.token(t.principal.subject,{acr:"2",aud:"foreign-audience"}))).rejects.toMatchObject({status:401});
      // Since 3057bc2ce (user-approved 2026-10-29) the store signs in without a one-time code: acr 1 downloads its paid copy.
      await expect(download(fixture.token(t.principal.subject,{acr:"1"}))).resolves.toMatchObject({filename:expect.stringMatching(new RegExp(`^order-design-${item}\.`))});
      await expect(download(fixture.token(randomUUID(),{acr:"2"}))).rejects.toMatchObject({status:404});
      expect(read).toHaveBeenCalledTimes(1);
      const snapshots=await t.rows(),snapshot=JSON.parse(String(snapshots.rows.find(row=>row.order_item_id===item)!.snapshot_json)) as {copy:{sha256:string;byteLength:number}};
      const file=await download();
      expect(file.filename).toBe(`order-design-${item}.${file.extension}`);
      expect(file.blob.size).toBe(snapshot.copy.byteLength);
      expect(createHash("sha256").update(new Uint8Array(await file.blob.arrayBuffer())).digest("hex")).toBe(snapshot.copy.sha256);
      expect(read).toHaveBeenCalledTimes(2);
      await database.query("update orders set status='refunded',payment_status='refunded' where id=$1",[t.orderId]);
      await expect(download()).rejects.toMatchObject({status:404});expect(read).toHaveBeenCalledTimes(2);
      expect((await t.rows()).rows).toEqual(snapshots.rows);
      expect(transport.mock.calls.every(([,init])=>init?.cache==="no-store"&&init.redirect==="error"&&init.credentials==="omit")).toBe(true);
    }finally{transport.mockRestore();await runtime!.close();await fixture.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  async function assemblySetup() {
    const t=await checkoutSetup(), addressId=randomUUID();
    for (const line of t.lines) await createDesignerDeliveryJobsService(database,t.h.object.storage).stage(t.h.userId,line.designVersionId,new AbortController().signal);
    await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','00000000000','synthetic address')",[addressId,t.h.userId]);
    const input={idempotencyKey:randomUUID(),addressId,note:"synthetic",lines:t.lines};
    const create=(request=input)=>createDesignerOrderAssembly(database,t.h.object.storage).create(t.h.userId,request,new AbortController().signal);
    const state=()=>database.query(`select (select count(*)::int from orders where user_id=$1) orders,
      (select count(*)::int from designer_order_deliveries where user_id=$1) snapshots,
      (select count(*)::int from inventory_movements where created_by=$1 and source='checkout') movements,
      (select stock from product_variants where id=$2) stock`,[t.h.userId,t.variantId]);
    return {...t,input,create,state};
  }
  const submissionPrincipal=(accountId:string):IdentityPrincipal=>({accountId,accountDomain:"consumer",issuer:"https://synthetic.invalid",subject:accountId,role:"consumer",email:null,displayName:"synthetic",avatarUrl:null,assuranceLevel:"aal2",authenticationMethods:[]});
  it.each([
    ["price", "AI_DESIGNER_PURCHASE_QUOTE_CHANGED"],
    ["stock", "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE"],
    ["address", "AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE"],
  ] as const)("leaves no intent after an initial %s rejection and accepts a newly reviewed purchase", async (changed, code) => {
    const t = await assemblySetup(), principal = submissionPrincipal(t.h.userId);
    const service = createDesignerOrderIntentsService(database, t.h.object.storage);
    if (changed === "price") await configureRules(t.product, { version: 1, mode: "fixed", fee_minor: 300, scope: "updated merchant price" });
    if (changed === "stock") await database.query("update product_variants set stock=0 where id=$1", [t.variantId]);
    if (changed === "address") await database.query("delete from addresses where id=$1", [t.input.addressId]);
    await expect(service.prepare(principal, t.input, t.input.idempotencyKey)).rejects.toMatchObject({ code });
    expect(await service.inspect(principal, t.input.idempotencyKey)).toBeNull();
    expect((await service.recent(principal)).items).toEqual([]);
    expect((await t.state()).rows[0]).toMatchObject({ orders: 0, snapshots: 0, movements: 0, stock: changed === "stock" ? 0 : 5 });

    if (changed === "stock") await database.query("update product_variants set stock=5 where id=$1", [t.variantId]);
    const addressId = changed === "address" ? randomUUID() : t.input.addressId;
    if (changed === "address") await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','00000000000','newly chosen address')", [addressId, t.h.userId]);
    const quotes = createDesignerPurchaseQuoteRepository(database);
    const lines = await Promise.all(t.lines.map(async line => ({ ...line, expectedQuoteVersion: (await quotes.quote(t.h.userId, line)).quoteVersion })));
    const next = { ...t.input, idempotencyKey: randomUUID(), addressId, lines };
    if (changed === "price") expect(next.lines[0]!.expectedQuoteVersion).not.toBe(t.input.lines[0]!.expectedQuoteVersion);
    expect(await service.prepare(principal, next, next.idempotencyKey)).toMatchObject({ state: "prepared", order: null });
    expect((await t.state()).rows[0]).toMatchObject({ orders: 0, movements: 0, stock: 5 });
    const receipt = await service.commit(principal, next.idempotencyKey, new AbortController().signal);
    expect(receipt).toMatchObject({ state: "resolved", order: { status: "pending_payment", paymentStatus: "unpaid" } });
    expect(await service.commit(principal, next.idempotencyKey, new AbortController().signal)).toEqual(receipt);
    expect((await t.state()).rows[0]).toMatchObject({ orders: 1, stock: 2 });
    expect(await service.inspect(principal, t.input.idempotencyKey)).toBeNull();
  });
  it.each([false,true])("prepares missing production copies on HTTP commit and recovers the original intent after storage failure=%s",async(failFirst)=>{
    const t=await checkoutSetup(),addressId=randomUUID(),key=randomUUID();
    await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','00000000000','synthetic address')",[addressId,t.h.userId]);
    let failing=failFirst;
    const write=vi.fn(async(...args:Parameters<typeof t.h.object.storage.writeDesignerDeliveryCopy>)=>{
      if(failing)throw Error("synthetic private storage credential must not escape");
      return t.h.object.storage.writeDesignerDeliveryCopy(...args);
    });
    const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),
      openResources:async()=>({database,reader:t.h.object.storage,deliveryStorage:{storageIdentity:t.h.object.storage.storageIdentity,read:(...args)=>t.h.object.storage.read(...args),writeDesignerDeliveryCopy:write},
        authenticate:async()=>submissionPrincipal(t.h.userId),preflight:async()=>{},close:async()=>{}})});
    const server=createServer((req,res)=>{void(async()=>{for(const route of runtime!.routes)if(await route({req,res,url:new URL(req.url!,"http://localhost")}))return;res.writeHead(404);res.end();})();});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
    const post=(suffix:string,body:unknown)=>fetch(base+suffix,{method:"POST",headers:{"content-type":"application/json","idempotency-key":key},body:JSON.stringify(body)});
    try {
      const input={idempotencyKey:key,addressId,note:"synthetic",lines:t.lines};
      expect((await post("",input)).status).toBe(200);expect(write).not.toHaveBeenCalled();
      expect((await database.query("select count(*)::int count from designer_delivery_jobs where user_id=$1",[t.h.userId])).rows[0]).toEqual({count:0});
      if(failFirst){
        const failure=await post(`/${key}/commit`,{});expect(failure.status).toBe(503);
        const body=await failure.text();expect(body).toContain("AI_DESIGNER_ORDER_DELIVERY_PREPARATION_UNAVAILABLE");expect(body).not.toContain("credential");
        expect((await database.query("select count(*)::int count from orders where user_id=$1",[t.h.userId])).rows[0]).toEqual({count:0});
        expect((await database.query("select stock from product_variants where id=$1",[t.variantId])).rows[0]).toEqual({stock:5});
        expect(await (await fetch(`${base}/${key}`)).json()).toMatchObject({intent:{state:"prepared"}});failing=false;
      }
      const response=await post(`/${key}/commit`,{});expect(response.status).toBe(200);
      const receipt=await response.json();expect(receipt).toMatchObject({intent:{state:"resolved",order:{paymentStatus:"unpaid"}}});
      const calls=write.mock.calls.length;
      expect(await (await post(`/${key}/commit`,{})).json()).toEqual(receipt);expect(write).toHaveBeenCalledTimes(calls);
      expect((await database.query("select count(*)::int count from orders where user_id=$1",[t.h.userId])).rows[0]).toEqual({count:1});
      expect((await database.query("select count(*)::int count from designer_order_deliveries where user_id=$1",[t.h.userId])).rows[0]).toEqual({count:2});
      expect((await database.query("select stock from product_variants where id=$1",[t.variantId])).rows[0]).toEqual({stock:2});
    }finally{await runtime!.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  function runtimeEnvironment(storageIdentity:string|undefined) {
    return {CANDIDATE_DESIGNER_ORDERS_ENABLED:"local-acceptance-only",APP_RUNTIME_MODE:"staging",SKIP_LOCAL_ENV_FILE:"true",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",APP_SCHEMA_VERSION:"0138_designer_order_intents",DESIGNER_ORDERS_STORAGE_IDENTITY:storageIdentity};
  }
  it("reviews an owned saved intent through HTTP and fences address changes before recovered commit",async()=>{
    const t=await assemblySetup(),key=t.input.idempotencyKey,service=createDesignerOrderIntentsService(database,t.h.object.storage);
    let principal=submissionPrincipal(t.h.userId);await service.prepare(principal,t.input,key);
    const route=createDesignerOrderIntentRoutes({authenticate:async()=>principal,service});
    const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://localhost")});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/order-intents/${key}`;
    const commit=(version:string)=>fetch(`${base}/commit`,{method:"POST",headers:{"content-type":"application/json","idempotency-key":key},body:JSON.stringify({reviewVersion:version})});
    try{
      const response=await fetch(`${base}/review`);expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("no-store");
      const original=await response.json();expect(original).toMatchObject({intent:{state:"prepared"},review:{idempotencyKey:key,currency:"CNY",amountUnit:"CNY_fen",address:{detail:"synthetic address"}}});
      expect(original.review.lines).toHaveLength(2);expect(original.review.lines[0]).toMatchObject({productName:"原商品",variantName:"M 蓝色"});
      expect(JSON.stringify(original)).not.toMatch(/objectKey|source_json|identityJson|sourceSha256/u);
      expect((await t.state()).rows[0]).toMatchObject({orders:0,stock:5});
      principal=submissionPrincipal(t.h.foreign);expect(await (await fetch(`${base}/review`)).json()).toEqual({intent:null,review:null});principal=submissionPrincipal(t.h.userId);
      await database.query("update addresses set detail='new reviewed address' where id=$1",[t.input.addressId]);
      const stale=await commit(original.review.reviewVersion);expect(stale.status).toBe(409);expect(await stale.json()).toMatchObject({code:"AI_DESIGNER_ORDER_INTENT_REVIEW_CHANGED"});
      expect((await t.state()).rows[0]).toMatchObject({orders:0,stock:5});
      const refreshed=await (await fetch(`${base}/review`)).json();expect(refreshed.review.reviewVersion).not.toBe(original.review.reviewVersion);
      expect((await commit(refreshed.review.reviewVersion)).status).toBe(200);
      expect(await (await fetch(`${base}/review`)).json()).toMatchObject({intent:{state:"resolved"},review:null});
      expect((await commit(original.review.reviewVersion)).status).toBe(200);
      expect((await t.state()).rows[0]).toMatchObject({orders:1,stock:2});
    }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
  it("revalidates merchant price after production-copy IO and leaves the original intent unresolved",async()=>{
    const t=await checkoutSetup(),addressId=randomUUID(),key=randomUUID(),principal=submissionPrincipal(t.h.userId);
    await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','00000000000','synthetic address')",[addressId,t.h.userId]);
    const input={idempotencyKey:key,addressId,note:"synthetic",lines:[t.lines[0]!]};
    const jobs=createDesignerDeliveryJobsService(database,t.h.object.storage);
    const stage=vi.fn(async(user:string,version:string,signal:AbortSignal)=>{
      await jobs.stage(user,version,signal);
      await configureRules(t.product,{version:1,mode:"fixed",fee_minor:300,scope:"changed during IO"});
    });
    const service=createDesignerOrderIntentsService(database,t.h.object.storage,{stageDelivery:stage});
    await service.prepare(principal,input,key);
    await expect(service.commit(principal,key,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_PURCHASE_QUOTE_CHANGED"});
    expect(stage).toHaveBeenCalledOnce();
    expect(await service.inspect(principal,key)).toMatchObject({state:"prepared",order:null});
    expect((await database.query("select count(*)::int count from orders where user_id=$1",[t.h.userId])).rows[0]).toEqual({count:0});
    expect((await database.query("select stock from product_variants where id=$1",[t.variantId])).rows[0]).toEqual({stock:5});
    await expect(service.commit(principal,key,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_PURCHASE_QUOTE_CHANGED"});
    expect(stage).toHaveBeenCalledOnce();
  });
  async function orderHostSetup(readGate?: (signal: AbortSignal) => Promise<void>, db = database) {
    const t = await assemblySetup(), state = { closed: 0, available: true };
    const environment = { ...designerOrderHostProfileEnvironment(), ...runtimeEnvironment(t.h.object.storage.storageIdentity), AGENT_APP_STORAGE_IDENTITY: t.h.object.storage.storageIdentity };
    const openResources = async () => ({ database: db, reader: { storageIdentity: t.h.object.storage.storageIdentity,
      read: async (key: string, options: Parameters<typeof t.h.object.storage.read>[1]) => { await readGate?.(options.signal); return t.h.object.storage.read(key, options); } },
      authenticate: async (req: IncomingMessage) => { if (req.headers.authorization !== `Bearer ${t.h.userId}`) throw Object.assign(Error("synthetic unauthorized"), { statusCode: 401 }); return submissionPrincipal(t.h.userId); },
      preflight: async () => { if (!state.available) throw Error("synthetic unavailable"); }, close: async () => { state.closed++; },
    });
    const host = (await startDesignerOrderApiHost({ environment, host: "127.0.0.1", port: 0, shutdownTimeoutMs: 100, logger: { info() {}, warn() {}, error() {} }, openResources }))!;
    cleanups.push(() => host.shutdown());
    const base = `http://127.0.0.1:${host.address.port}`, root = "/api/ai/designer/order-intents";
    const post = (path: string, body: unknown) => fetch(base + root + path, { method: "POST", headers: { Authorization: `Bearer ${t.h.userId}`, "Content-Type": "application/json", "Idempotency-Key": t.input.idempotencyKey }, body: JSON.stringify(body) });
    return { ...t, host, base, root, post, hostState: state, environment, openResources };
  }
  async function companionSetup(worker=false,management=false,patch:Record<string,string>={}) {
    const t = await assemblySetup(), connection = new URL(url!); connection.pathname = `/${name}`;
    const fixture = agentAppResourceFixture(connection.toString(),"https://synthetic.invalid"), nativeFetch = globalThis.fetch;
    const managers=management?{store:agentAppResourceFixture(connection.toString(),"https://store.synthetic.invalid"),platform:agentAppResourceFixture(connection.toString(),"https://platform.synthetic.invalid")}:null;
    const environment:NodeJS.ProcessEnv = {...(worker?{...agentAppHostEnvironment(t.h.policies),CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED:"local-acceptance-only",AGENT_APP_WORKER_STALE_MS:"120000"}:{}),...designerOrderApiCompanionEnvironment(fixture.environment)};
    if(managers){
      environment.MANAGEMENT_SUPERVISION_ENABLED="true";environment.MANAGEMENT_ACCOUNTS_ENABLED="true";
      for(const domain of ["store","platform"] as const){const prefix=domain.toUpperCase()+"_OIDC_";
        environment[prefix+"ISSUER_URL"]=managers[domain].environment.OIDC_ISSUER_URL;
        environment[prefix+"JWKS_URL"]=managers[domain].environment.OIDC_JWKS_URL;
        environment[prefix+"AUDIENCE"]=domain;environment[prefix+"CLIENT_ID"]=domain;
      }
    }
    Object.assign(environment, patch);
    const os = isolatedProcessEnvironment(process.env);
    for (const key of Object.keys(process.env)) if (!(key in os)) vi.stubEnv(key, undefined);
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    vi.stubGlobal("fetch", ((address, init) => {
      if (String(address).startsWith("http://127.0.0.1:")) return nativeFetch(address, init);
      if(managers)for(const domain of ["store","platform"] as const)if(String(address)===managers[domain].environment.OIDC_JWKS_URL)return managers[domain].transports.identity!(address,init);
      return fixture.transports.identity!(address, init);
    }) as typeof fetch);
    vi.resetModules();
    const restore = () => { fixture.close();managers?.store.close();managers?.platform.close(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); };
    try {
      const bootstrap = await import("../../server/bootstrap.mjs");
      return { ...t, fixture, managers, environment, bootstrap, restore };
    } catch (error) { restore(); throw error; }
  }
  async function combinedSetup(overrides:Partial<AgentAppHostResources>={},targetPatch:Record<string,string>={},environmentPatch:Record<string,string>={}) {
    const t=await companionSetup(true,false,environmentPatch);
    try {
      const worker=await workerSetup(t.h,{...t.environment,...targetPatch});
      const identity=createJwtIdentityProvider({issuer:t.environment.OIDC_ISSUER_URL!,audience:t.environment.OIDC_AUDIENCE!,jwksUrl:t.environment.OIDC_JWKS_URL!,fetch:t.fixture.transports.identity});
      const host=await worker.boot({authenticate:req=>identity.authenticate(req.headers.authorization),...overrides});
      return {...t,worker,host,start:()=>t.bootstrap.startServer({agentAppCompanion:validateAgentAppApiEnvironment(t.environment),agentApp:host,returnRuntime:true,manageSignals:false,
        designerOrderTransports:{identity:t.fixture.transports.identity,storage:t.h.object.handler}})};
    } catch(error) {t.restore();throw error;}
  }
  it("starts and stops the actual experience entry on the combined 0138 API",async()=>{
    const t=await combinedSetup();let experience:Awaited<ReturnType<typeof startAgentAppExperience>>|undefined;
    try {
      experience=await startAgentAppExperience({startHost:async()=>t.host,loadRuntime:async()=>({
        startServer:(options:Parameters<typeof t.bootstrap.startServer>[0])=>t.bootstrap.startServer({...options,
          designerOrderTransports:{identity:t.fixture.transports.identity,storage:t.h.object.handler}}),
      })});
      const base=`http://127.0.0.1:${(experience.address as AddressInfo).port}`;
      await expect.poll(async()=>(await fetch(base+"/api/health/ready")).status).toBe(200);
      await experience.shutdown();expect(t.host.snapshot().status).toBe("stopped");expect(t.worker.closed).toHaveBeenCalledOnce();
    } finally {await experience?.shutdown();await t.host.shutdown();t.restore();}
  });
  it("cohosts Alipay and designer orders, expires stock once and fails readiness when the real signer is absent",async()=>{
    const directory=await mkdtemp(join(tmpdir(),"ido-designer-alipay-"));
    let t:Awaited<ReturnType<typeof combinedSetup>>|undefined;
    let experience:Awaited<ReturnType<typeof startAgentAppExperience>>|undefined;
    try {
      const app=join(directory,"app.pem"),platform=join(directory,"platform.pem"),config=join(directory,"public.json");
      await writeFile(app,alipayAppKeys.publicKey.export({type:"spki",format:"pem"}));
      await writeFile(platform,alipayPlatformKeys.publicKey.export({type:"spki",format:"pem"}));
      await writeFile(config,JSON.stringify({appId:"2021000000000001",sellerId:"2088000000000001",keyMode:"public_key",
        notifyUrl:"https://synthetic.invalid/api/payments/provider-events/alipay",signerSocketPath:`/run/ido-absent-${randomUUID()}.sock`,
        alipayPublicKeyPath:platform,registeredAppPublicKeyPath:app}));
      t=await combinedSetup({}, {}, {CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE:"alipay-loopback-acceptance",ALIPAY_SERVER_CONFIG_PATH:config});
      const current=t,created=await t.create();
      expect((await database.query("select extract(epoch from payment_due_at-created_at)::int seconds from orders where id=$1",[created.orderId])).rows[0]).toEqual({seconds:1800});
      const snapshots=(await database.query("select * from designer_order_deliveries where order_id=$1 order by order_item_id",[created.orderId])).rows;
      await database.query("update orders set payment_due_at=clock_timestamp()-interval '1 second' where id=$1",[created.orderId]);
      experience=await startAgentAppExperience({startHost:async()=>current.host,loadRuntime:async()=>({
        startServer:(options:Parameters<typeof current.bootstrap.startServer>[0])=>current.bootstrap.startServer({...options,
          designerOrderTransports:{identity:current.fixture.transports.identity,storage:current.h.object.handler}}),
      })});
      const base=`http://127.0.0.1:${(experience.address as AddressInfo).port}`;
      await expect.poll(async()=>(await database.query("select status from orders where id=$1",[created.orderId])).rows[0]?.status,{timeout:8000}).toBe("cancelled");
      expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:5});
      expect(await createPostgresCommerceRepository(database).expirePendingOrders(10,t.h.userId)).toBe(0);
      expect((await database.query("select * from designer_order_deliveries where order_id=$1 order by order_item_id",[created.orderId])).rows).toEqual(snapshots);
      const ready=await fetch(base+"/api/health/ready");expect(ready.status).toBe(503);
      const payment=await fetch(base+`/api/orders/${created.orderId}/payment-intents`,{method:"POST",headers:{Authorization:`Bearer ${t.fixture.token(t.h.userId)}`,"Content-Type":"application/json"},body:JSON.stringify({provider:"alipay"})});
      expect(payment.status).toBe(503);
      await expect.poll(()=>current.host.snapshot().status).toBe("ready");
      await experience.shutdown();expect(t.host.snapshot().status).toBe("stopped");expect(t.worker.closed).toHaveBeenCalledOnce();
    } finally {await experience?.shutdown();await t?.host.shutdown();t?.restore();await rm(directory,{recursive:true,force:true});}
  });
  it("runs generation and order submission through one combined 0138 API with live worker readiness",async()=>{
    let fail=false;
    const t=await combinedSetup({pruneMediaGrants:async()=>{if(fail)throw Error("synthetic cleanup failure");return 0;}});
    let api:import("../../server/api/server.ts").ApiServerRuntime|undefined;
    try {
      const started=await t.start();if(!("server" in started))throw Error("runtime expected");api=started;
      expect(()=>t.host.assertCompanionEnvironment({...t.environment,AGENT_APP_STORAGE_IDENTITY:"s3-v1:"+"0".repeat(64)})).toThrow();
      const base=`http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
      const request=(path:string,body?:unknown)=>fetch(base+path,{method:body===undefined?"GET":"POST",headers:{Authorization:`Bearer ${t.fixture.token(t.h.userId)}`,"Content-Type":"application/json","Idempotency-Key":t.input.idempotencyKey},...(body===undefined?{}:{body:JSON.stringify(body)})});
      await expect.poll(()=>t.host.snapshot().status).toBe("ready");
      const ready=await request("/api/health/ready");expect(ready.status).toBe(200);expect(await ready.json()).toMatchObject({agentApp:{ok:true,schema:"0138_designer_order_intents"},designerOrders:{ready:true}});
      const input=t.h.createInput();expect((await request("/api/ai/agent-tasks/creative",input)).status).toBe(202);
      await expect.poll(async()=>(await t.h.runtime().service.get(t.h.userId,input.idempotencyKey)).state,{timeout:8000}).toBe("completed");
      expect((await request("/api/ai/designer/order-intents",t.input)).status).toBe(200);
      expect((await request(`/api/ai/designer/order-intents/${t.input.idempotencyKey}/commit`,{})).status).toBe(200);
      expect((await t.state()).rows[0]).toMatchObject({orders:1,snapshots:2});
      fail=true;await expect.poll(()=>t.host.snapshot().status).toBe("degraded");
      // Since 94ffa641c (2026-10-19 outage) a failing AI worker is reported, never gating readiness (login, consoles and orders stay up).
      const degraded=await request("/api/health/ready");expect(degraded.status).toBe(200);expect(await degraded.json()).toMatchObject({agentApp:{ok:false,status:"degraded"},designerOrders:{ready:true}});
      fail=false;await expect.poll(()=>t.host.snapshot().status).toBe("ready");expect((await request("/api/health/ready")).status).toBe(200);
      // The worker's own database connection failing is an AI-worker failure: since 94ffa641c (2026-10-19) it is reported
      // in details and AI submissions refuse, but login, consoles and orders stay ready (the API's own database still gates).
      const health=database.health;database.health=async()=>{throw Error("synthetic unavailable worker connection");};
      try {const response=await request("/api/health/ready");expect(response.status).toBe(200);expect(await response.json()).toMatchObject({agentApp:{ok:false,status:"degraded"},designerOrders:{ready:true}});}
      finally {database.health=health;}
      await api.shutdown();expect(t.host.snapshot().status).toBe("stopped");expect(t.worker.closed).toHaveBeenCalledOnce();
    } finally {await api?.shutdown();await t.host.shutdown();t.restore();}
  });
  it.each(["DATABASE_URL","OIDC_ISSUER_URL","OIDC_AUDIENCE","OIDC_JWKS_URL"])("rejects combined 0138 API target drift in %s and closes the supplied host",async key=>{
    const t=await combinedSetup({},{[key]:"synthetic-different-target"});
    try {
      await expect(t.start()).rejects.toMatchObject({code:"AI_AGENT_APP_COMPANION_TARGET_MISMATCH"});
      expect(t.host.snapshot().status).toBe("stopped");expect(t.worker.closed).toHaveBeenCalledOnce();
    } finally {await t.host.shutdown();t.restore();}
  });
  it("cancels order work immediately and waits for worker cleanup during combined 0138 API shutdown",async()=>{
    let block=false,enterWorker!:()=>void,releaseWorker!:()=>void,enterOrder!:()=>void,aborted=false;
    const workerEntered=new Promise<void>(resolve=>{enterWorker=resolve;}),workerRelease=new Promise<void>(resolve=>{releaseWorker=resolve;}),orderEntered=new Promise<void>(resolve=>{enterOrder=resolve;});
    const t=await combinedSetup({pruneMediaGrants:async()=>{if(block){enterWorker();await workerRelease;}return 0;}});
    let api:import("../../server/api/server.ts").ApiServerRuntime|undefined;
    try {
      const started=await t.start();if(!("server" in started))throw Error("runtime expected");api=started;
      const base=`http://127.0.0.1:${(api.server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
      const post=(path:string,body:unknown)=>fetch(base+path,{method:"POST",headers:{Authorization:`Bearer ${t.fixture.token(t.h.userId)}`,"Content-Type":"application/json","Idempotency-Key":t.input.idempotencyKey},body:JSON.stringify(body)});
      expect((await post("",t.input)).status).toBe(200);
      block=true;await workerEntered;
      t.h.object.controls.before=async operation=>{
        if(operation!=="get")return;const signal=t.h.object.calls.at(-1)!.signal!;enterOrder();
        await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener("abort",()=>resolve(),{once:true});});
        aborted=true;signal.throwIfAborted();
      };
      const committing=post(`/${t.input.idempotencyKey}/commit`,{}).then(async response=>{await response.arrayBuffer();},()=>{});
      await orderEntered;const closing=api.shutdown();expect(api.shutdown()).toBe(closing);
      let closed=false;void closing.then(()=>{closed=true;});
      await expect.poll(()=>aborted).toBe(true);expect(t.host.snapshot().status).toBe("stopping");expect(t.worker.closed).not.toHaveBeenCalled();expect(closed).toBe(false);
      releaseWorker();await Promise.all([closing,committing]);expect(t.worker.closed).toHaveBeenCalledOnce();expect(api.server.listening).toBe(false);
      expect((await t.state()).rows[0]).toMatchObject({orders:0,snapshots:0,movements:0});
    } finally {releaseWorker();await api?.shutdown();await t.host.shutdown();t.restore();}
  });
  it("closes the supplied worker when combined 0138 API startup finds a missing ledger head",async()=>{
    const t=await combinedSetup(),head=(await database.query("select id,checksum from app_schema_migrations where id='0138_designer_order_intents'")).rows[0]!;
    await database.query("delete from app_schema_migrations where id=$1",[head.id]);
    try {await expect(t.start()).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");expect(t.host.snapshot().status).toBe("stopped");expect(t.worker.closed).toHaveBeenCalledOnce();}
    finally {await database.query("insert into app_schema_migrations(id,checksum) values($1,$2)",[head.id,head.checksum]);await t.host.shutdown();t.restore();}
  });
  it("serves the unified order companion with account and order routes on one exact0138 API", async () => {
    const t = await companionSetup(); let api: import("../../server/api/server.ts").ApiServerRuntime | undefined;
    try {
      const ledger = (await database.query("select id,checksum from app_schema_migrations order by id")).rows;
      const started = await t.bootstrap.startServer({ agentAppCompanion: validateAgentAppApiEnvironment(t.environment), returnRuntime: true, manageSignals: false,
        designerOrderTransports: { identity: t.fixture.transports.identity, storage: t.h.object.handler } });
      if (!("server" in started)) throw Error("runtime expected"); api = started;
      const base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`, root = "/api/ai/designer/order-intents";
      const request = (path: string, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { Authorization: `Bearer ${t.fixture.token(t.h.userId)}`, ...init.headers } });
      const account = await request("/api/account"); expect(account.status).toBe(200); await account.arrayBuffer();
      const ready = await request("/api/health/ready"); expect(ready.status).toBe(200); expect(await ready.json()).toMatchObject({ schemaCompatible: true, databaseSchemaVersion: "0138_designer_order_intents", designerOrders: { ready: true } });
      const post = (path: string, body: unknown) => request(root + path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": t.input.idempotencyKey }, body: JSON.stringify(body) });
      const prepared = await post("", t.input); expect(prepared.status).toBe(200); await prepared.arrayBuffer();
      const committed = await post(`/${t.input.idempotencyKey}/commit`, {}); expect(committed.status).toBe(200); await committed.arrayBuffer();
      expect((await t.state()).rows[0]).toMatchObject({ orders: 1, snapshots: 2 });
      const orders = await request("/api/orders"); expect(orders.status).toBe(200); await orders.arrayBuffer();
      const head = ledger.find(row => row.id === "0138_designer_order_intents")!;
      try {
        await database.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), head.id]);
        const drifted = await request("/api/health/ready"); expect(drifted.status).toBe(503); await drifted.arrayBuffer();
        const denied = await post("", t.input); expect(denied.status).toBe(503); await denied.arrayBuffer();
      } finally { await database.query("update app_schema_migrations set checksum=$1 where id=$2", [head.checksum, head.id]); }
      const forbidden = await request(root, { headers: { Authorization: `Bearer ${t.fixture.token(t.h.userId, { aud: "wrong" })}` } }); expect(forbidden.status).toBe(401); await forbidden.arrayBuffer();
      t.h.object.controls.public = true;
      const degraded = await request("/api/health/ready"); expect(degraded.status).toBe(503); expect(await degraded.json()).toMatchObject({ code: "INTERNAL_ERROR", retryable: true });
      expect((await database.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
      await Promise.all([api.shutdown(), api.shutdown()]); expect(api.server.listening).toBe(false);
    } finally { await api?.shutdown(); t.restore(); }
  });
  it("routes independent store identities through the unified 0138 API for order details and private production downloads",async()=>{
    const t=await companionSetup(false,true);let api:import("../../server/api/server.ts").ApiServerRuntime|undefined;
    try{
      const order=await t.create(),subject=randomUUID(),foreignSubject=randomUUID(),foreignStore=randomUUID();
      const issuer=t.managers!.store.environment.OIDC_ISSUER_URL!;
      const accountId=managementAccountId("store",issuer,subject);
      await database.query("insert into stores(id,name,slug,store_type,status) values($1,'Foreign shop',$1::uuid::text,'merchant','active')",[foreignStore]);
      for(const [sub,shop] of [[subject,t.store],[foreignSubject,foreignStore]]){
        const id=managementAccountId("store",issuer,sub!);
        await database.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'store',$2,$3,'Synthetic manager')",[id,issuer,sub]);
        await database.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) values($1,'store',$2,$3,'Synthetic manager',$4)",[id,issuer,sub,shop]);
      }
      const token=(domain:"store"|"platform",sub=subject,claims:Record<string,unknown>={})=>t.managers![domain].token(sub,{aud:domain,azp:domain,acr:"2",amr:["totp"],...claims});
      const started=await t.bootstrap.startServer({agentAppCompanion:validateAgentAppApiEnvironment(t.environment),returnRuntime:true,manageSignals:false,designerOrderTransports:{identity:t.fixture.transports.identity,storage:t.h.object.handler}});
      if(!("server" in started))throw Error("runtime expected");api=started;
      const base=`http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
      const request=(path:string,bearer=token("store"),scope="store")=>fetch(base+path,{headers:{Authorization:`Bearer ${bearer}`,"X-IDO-Identity-Scope":scope}});
      const item=(await database.query("select id,fulfillment_id from order_items where order_id=$1 order by id",[order.orderId])).rows[0]!;
      const path=`/api/merchant/order-items/${item.id}/design-content`;
      const unpaid=await request(path);expect(unpaid.status).toBe(404);await unpaid.arrayBuffer();
      await database.query("update orders set status='paid',payment_status='paid' where id=$1",[order.orderId]);
      await database.query("update order_fulfillments set status='paid' where order_id=$1",[order.orderId]);
      const list=await request("/api/merchant/orders?limit=20");expect(list.status).toBe(200);expect(await list.json()).toMatchObject({items:expect.arrayContaining([expect.objectContaining({id:item.fulfillment_id})])});
      const detail=await request(`/api/merchant/orders/${item.fulfillment_id}`);expect(detail.status).toBe(200);
      expect(await detail.json()).toMatchObject({store_id:t.store,orders:{payment_status:"paid"},order_items:expect.arrayContaining([expect.objectContaining({id:item.id,customization:{designer_purchase:expect.any(Object)}})])});
      for(const [bearer,scope,status] of [[t.fixture.token(t.h.userId),"store",401],[token("platform"),"store",401],[token("store"),"platform",403],[token("store",foreignSubject),"store",404]] as const){
        const denied=await request(path,bearer,scope);expect(denied.status).toBe(status);expect(await denied.text()).not.toContain("designer-delivery-copies/");
      }
      const snapshot=JSON.parse(String((await database.query("select snapshot_json from designer_order_deliveries where order_item_id=$1",[item.id])).rows[0]!.snapshot_json)) as {copy:{sha256:string}};
      // Since 3057bc2ce (user-approved 2026-10-29) the store signs in with a password only (acr 1): same paid copy.
      const passwordOnly=await request(path,token("store",subject,{acr:"1",amr:[]}),"store");expect(passwordOnly.status).toBe(200);
      expect(createHash("sha256").update(new Uint8Array(await passwordOnly.arrayBuffer())).digest("hex")).toBe(snapshot.copy.sha256);
      const downloaded=await request(path);expect(downloaded.status).toBe(200);expect(downloaded.headers.get("cache-control")).toBe("private, no-store");
      expect(createHash("sha256").update(new Uint8Array(await downloaded.arrayBuffer())).digest("hex")).toBe(snapshot.copy.sha256);
      await database.query("update management_accounts set status='suspended' where id=$1",[accountId]);
      const stopped=await request(path);expect(stopped.status).toBe(403);await stopped.arrayBuffer();
      const health=await fetch(base+"/api/health/ready");expect(health.status).toBe(200);expect(await health.json()).toMatchObject({designerOrders:{ready:true},databaseSchemaVersion:"0138_designer_order_intents"});
    }finally{await api?.shutdown();t.restore();}
  });
  it("runs actual mobile purchase clients through unified0138 and recovers a lost commit receipt without another write", async () => {
    const t = await companionSetup();
    let api: { shutdown: () => Promise<void> } | undefined;
    try {
      const started = await t.bootstrap.startServer({ agentAppCompanion: validateAgentAppApiEnvironment(t.environment), returnRuntime: true, manageSignals: false,
        designerOrderTransports: { identity: t.fixture.transports.identity, storage: t.h.object.handler } });
      if (!("server" in started)) throw Error("runtime expected"); api = started;
      const base = `http://127.0.0.1:${(started.server.address() as AddressInfo).port}`;
      // A new confirmation has no pre-staged copy; HTTP commit must prepare it.
      const selection = await t.generate(3), task = await t.h.runtime().service.get(t.h.userId, selection.generationId);
      let loseReceipt = true;
      const attempts: { path: string; method: string; key: string | null }[] = [];
      const transport: typeof fetch = async (address, init) => {
        const path = new URL(String(address)).pathname;
        attempts.push({ path, method: init?.method ?? "GET", key: new Headers(init?.headers).get("idempotency-key") });
        const response = await fetch(address, init);
        if (path.endsWith("/commit") && response.ok && loseReceipt) {
          loseReceipt = false; await response.arrayBuffer(); throw new TypeError("synthetic response lost after server commit");
        }
        return response;
      };
      const session = { accessToken: t.fixture.token(t.h.userId), sessionBinding: "synthetic-mobile-consumer" };
      const recovery = vi.fn(async () => session);
      const makeTransport = () => createMobileApiClient({ configuration: { status: "configured", baseUrl: base, timeoutMs: 10000 },
        metadata: { platform: "unknown", version: "synthetic" }, fetchImplementation: transport,
        sessionProvider: { readAccessSession: async () => session, recoverAccessSession: recovery } });
      const purchases = createDesignerPurchaseClient(makeTransport(), () => {});
      const snapshots = await createRuntimeReadinessRepository(makeTransport()).getSnapshots();
      expect(snapshots.readiness.databaseSchemaVersion).toBe("0138_designer_order_intents");
      expect(assessRuntimeReadiness(snapshots, "protected-core").status).toBe("ready");
      for (const unexpected of ["0137_designer_order_deliveries", "0139_unreviewed"]) {
        expect(assessRuntimeReadiness({ health: { ...snapshots.health, expectedSchemaVersion: unexpected },
          readiness: { ...snapshots.readiness, expectedSchemaVersion: unexpected, databaseSchemaVersion: unexpected } }, "protected-core").status).toBe("blocked");
      }
      const context = await purchases.context({ source: { version: 1, accountId: t.h.userId, projectId: task.projectId, agent: "creative", id: task.id },
        design: { taskId: selection.taskId, taskVersion: selection.taskVersion, identitySha256: selection.identitySha256 }, confirmationId: selection.confirmationId, replayed: false });
      expect(context).toMatchObject({ productId: t.product, storeId: t.store, variantRequired: true });
      const quote = await purchases.quote({ designVersionId: context.designVersionId, variantId: t.variantId, quantity: 2 });
      expect(quote.totalMinor).toBe(2900);
      const original = createDesignerOrderClient(makeTransport(), () => {}), key = randomUUID();
      expect((await original.addresses()).some(address => address.id === t.input.addressId)).toBe(true);
      expect((await original.recent()).items).toEqual([]);
      expect(await original.prepare({ idempotencyKey: key, addressId: t.input.addressId, note: "synthetic mobile order",
        lines: [{ designVersionId: context.designVersionId, variantId: t.variantId, quantity: 2, expectedQuoteVersion: quote.quoteVersion }] })).toMatchObject({ state: "prepared", order: null });
      expect((await t.state()).rows[0]).toMatchObject({ orders: 0, stock: 5 });
      expect((await database.query("select count(*)::int count from designer_delivery_jobs where design_version_id=$1", [context.designVersionId])).rows[0]).toEqual({ count: 0 });
      // Recreate both clients: recovery uses server history, not retained in-memory input.
      const restored = createDesignerOrderClient(makeTransport(), () => {});
      expect((await restored.recent()).items).toEqual([expect.objectContaining({ idempotencyKey: key, state: "prepared" })]);
      const reviewed = await restored.review(key);
      expect(reviewed.review).toMatchObject({ totalMinor: 2900, note: "synthetic mobile order", address: { detail: "synthetic address" } });
      expect(reviewed.review!.lines).toEqual([expect.objectContaining({ designVersionId: context.designVersionId, quantity: 2 })]);
      await expect(restored.commit(key, reviewed.review!.reviewVersion)).rejects.toMatchObject({ kind: "network" });
      const writes = attempts.filter(attempt => attempt.method === "POST").length;
      const receipt = await restored.inspect(key);
      expect(receipt).toMatchObject({ state: "resolved", order: { paymentStatus: "unpaid", status: "pending_payment" } });
      expect((await restored.recent()).items).toEqual([expect.objectContaining({ idempotencyKey: key, state: "resolved", orderId: receipt!.order!.orderId })]);
      expect(await restored.review(key)).toEqual({ intent: receipt, review: null });
      expect(attempts.filter(attempt => attempt.method === "POST")).toHaveLength(writes);
      expect(attempts.filter(attempt => attempt.path.endsWith("/commit"))).toEqual([{ path: `/api/ai/designer/order-intents/${key}/commit`, method: "POST", key }]);
      expect(recovery).not.toHaveBeenCalled();
      expect((await t.state()).rows[0]).toMatchObject({ orders: 1, snapshots: 1, stock: 3 });
      expect((await database.query("select design_version_id from designer_delivery_jobs where design_version_id=$1", [context.designVersionId])).rows).toHaveLength(1);
    } finally { await api?.shutdown(); t.restore(); }
  });
  async function ordinaryCommerceSetup() {
    const t = await companionSetup();
    try {
      const api = await t.bootstrap.startServer({ agentAppCompanion: validateAgentAppApiEnvironment(t.environment), returnRuntime: true, manageSignals: false,
        designerOrderTransports: { identity: t.fixture.transports.identity, storage: t.h.object.handler } });
      if (!("server" in api)) throw Error("runtime expected");
      const base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
      const request = (path: string, method = "GET", body?: unknown, key = randomUUID(), actor = t.h.userId) => fetch(base + path, {
        method, headers: { Authorization: `Bearer ${t.fixture.token(actor)}`, "Content-Type": "application/json", "Idempotency-Key": key },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const cart = async (quantity: number, actor = t.h.userId) => {
        const added = await request("/api/cart", "POST", { productId: t.product, variantId: t.variantId, quantity, customization: {} }, randomUUID(), actor);
        expect(added.status).toBe(201); await added.arrayBuffer();
        const response = await request("/api/cart", "GET", undefined, randomUUID(), actor); expect(response.status).toBe(200);
        const snapshot = await response.json() as { cart_version: string; items: { product_id: string; variant_id: string; quantity: number; customization: Record<string, unknown>; products: { price_version: string } }[] };
        return { items: snapshot.items.map(item => ({ product_id: item.product_id, variant_id: item.variant_id, quantity: item.quantity, customization: item.customization, expected_price_version: item.products.price_version })),
          expectedCartVersion: snapshot.cart_version, addressId: actor === t.h.userId ? t.input.addressId : null, note: "synthetic ordinary checkout" };
      };
      const stock = async () => (await database.query<{ stock: number }>("select stock from product_variants where id=$1", [t.variantId])).rows[0]!.stock;
      return { ...t, request, cart, stock, stop: async () => { try { await api.shutdown(); } finally { t.restore(); } } };
    } catch (error) { t.restore(); throw error; }
  }
  it("keeps ordinary checkout replay and timeout cancellation stock restoration idempotent on unified0138", async () => {
    const t = await ordinaryCommerceSetup();
    try {
      const input = await t.cart(2), key = randomUUID(), initialStock = await t.stock();
      const copies = (await database.query("select * from designer_delivery_jobs where user_id=$1 order by design_version_id", [t.h.userId])).rows;
      const io = t.h.object.calls.length;
      const responses = await Promise.all(Array.from({ length: 3 }, () => t.request("/api/orders", "POST", input, key)));
      expect(responses.map(response => response.status).sort()).toEqual([200, 200, 201]);
      const orders = await Promise.all(responses.map(response => response.json() as Promise<{ id: string; status: string; order_items: { fulfillment_id: string }[] }>));
      const orderId = orders[0]!.id; expect(new Set(orders.map(order => order.id)).size).toBe(1);
      expect(orders[0]!.order_items).toHaveLength(1); expect(orders[0]!.order_items[0]!.fulfillment_id).toBeTruthy();
      expect(await t.stock()).toBe(initialStock - 2);
      expect((await t.state()).rows[0]).toMatchObject({ orders: 1, snapshots: 0, movements: 1 });
      const membership = await database.query<{ bad: number }>(`select count(*)::int bad from order_items i left join order_fulfillments f
        on f.id=i.fulfillment_id and f.order_id=i.order_id and f.store_id=i.store_id where i.order_id=$1 and f.id is null`, [orderId]);
      expect(membership.rows[0]!.bad).toBe(0);
      const conflict = await t.request("/api/orders", "POST", { ...input, note: "changed" }, key); expect(conflict.status).toBe(409); await conflict.arrayBuffer();
      await database.query("update orders set payment_due_at=clock_timestamp()-interval '1 second' where id=$1", [orderId]);
      for (const response of await Promise.all(Array.from({ length: 3 }, () => t.request(`/api/orders/${orderId}`)))) {
        expect(response.status).toBe(200); await response.arrayBuffer();
      }
      // SKIP LOCKED permits a concurrent reader to see the pre-expiry snapshot.
      const final = await t.request(`/api/orders/${orderId}`); expect(final.status).toBe(200);
      expect(await final.json()).toMatchObject({ id: orderId, status: "cancelled" });
      expect(await t.stock()).toBe(initialStock);
      const restored = await database.query<{ count: number; delta: number }>("select count(*)::int count,coalesce(sum(delta),0)::int delta from inventory_movements where source='order_expiry' and reference_id=$1", [orderId]);
      expect(restored.rows[0]).toEqual({ count: 1, delta: 2 });
      const replay = await t.request("/api/orders", "POST", input, key); expect(replay.status).toBe(200); expect(await replay.json()).toMatchObject({ id: orderId, status: "cancelled" });
      expect(await t.stock()).toBe(initialStock);
      expect((await database.query("select * from designer_delivery_jobs where user_id=$1 order by design_version_id", [t.h.userId])).rows).toEqual(copies);
      expect(t.h.object.calls).toHaveLength(io);
    } finally { await t.stop(); }
  });
  it("prevents ordinary checkout overselling across consumers on unified0138", async () => {
    const t = await ordinaryCommerceSetup();
    try {
      const first = await t.cart(3), second = await t.cart(3, t.h.foreign);
      const responses = await Promise.all([t.request("/api/orders", "POST", first), t.request("/api/orders", "POST", second, randomUUID(), t.h.foreign)]);
      expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
      for (const response of responses) {
        if (response.status === 409) expect(await response.json()).toMatchObject({ code: "CHECKOUT_STOCK_SHORTAGE" });
        else await response.arrayBuffer();
      }
      expect(await t.stock()).toBe(2);
      expect((await database.query<{ count: number; quantity: number }>("select count(*)::int count,sum(quantity)::int quantity from order_items where variant_id=$1", [t.variantId])).rows[0]).toEqual({ count: 1, quantity: 3 });
      expect((await database.query<{ count: number }>("select count(*)::int count from inventory_movements where variant_id=$1 and source='checkout'", [t.variantId])).rows[0]!.count).toBe(1);
      expect((await database.query<{ count: number }>("select count(*)::int count from cart_items where variant_id=$1", [t.variantId])).rows[0]!.count).toBe(1);
    } finally { await t.stop(); }
  });
  it("rejects stale ordinary checkout price and cart versions without writes on unified0138", async () => {
    const t = await ordinaryCommerceSetup();
    try {
      const input = await t.cart(2), before = (await t.state()).rows;
      await database.query("update product_variants set price_version=$1 where id=$2", [randomUUID(), t.variantId]);
      const price = await t.request("/api/orders", "POST", input); expect(price.status).toBe(409); expect(await price.json()).toMatchObject({ code: "CHECKOUT_PRICE_CHANGED" });
      await database.query("update product_variants set price_version=$1 where id=$2", [input.items[0]!.expected_price_version, t.variantId]);
      await database.query("update commerce_cart_states set version=$1 where user_id=$2", [randomUUID(), t.h.userId]);
      const cart = await t.request("/api/orders", "POST", input); expect(cart.status).toBe(409); expect(await cart.json()).toMatchObject({ code: "CHECKOUT_CART_VERSION_CONFLICT" });
      expect((await t.state()).rows).toEqual(before);
      expect((await database.query<{ quantity: number }>("select quantity from cart_items where user_id=$1", [t.h.userId])).rows).toEqual([{ quantity: 2 }]);
    } finally { await t.stop(); }
  });
  it("restores ordinary order stock once through the existing admin cancellation service on unified0138", async () => {
    const t = await ordinaryCommerceSetup();
    try {
      const input = await t.cart(2), response = await t.request("/api/orders", "POST", input);
      expect(response.status).toBe(201); const order = await response.json() as { id: string };
      const repository = createPostgresCommerceRepository(database, true), service = createCommerceService(repository);
      // Trusted service principal only: this is not an independent platform JWT/HTTP acceptance test.
      const subject=randomUUID(),issuer="https://synthetic.invalid/platform";
      const principal = { ...submissionPrincipal(managementAccountId("platform",issuer,subject)),issuer,subject,accountDomain: "platform" as const, role: "admin" as const, assuranceLevel: "aal2" as const };
      // Provision a genuine platform projection; generic identity sync must not create one as a consumer.
      await database.query("insert into profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'synthetic administrator')",[principal.accountId,issuer,subject]);
      await database.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'synthetic administrator')",[principal.accountId,issuer,subject]);
      const key = randomUUID(), body = { action: "cancel", note: "synthetic admin cancellation", idempotency_key: key };
      const settled = await Promise.allSettled(Array.from({ length: 3 }, () => service.transitionAdmin(principal, order.id, body, key)));
      expect(settled.every(result => result.status === "fulfilled")).toBe(true);
      const outcomes = settled.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      expect(outcomes.filter(result => !result.replayed)).toHaveLength(1);
      expect(outcomes.every(result => result.item.status === "cancelled")).toBe(true);
      expect(await t.stock()).toBe(5);
      expect((await database.query<{ count: number; delta: number }>("select count(*)::int count,sum(delta)::int delta from inventory_movements where source='order_restore' and reference_id=$1", [order.id])).rows[0]).toEqual({ count: 1, delta: 2 });
      expect(await repository.expirePendingOrders(10, t.h.userId)).toBe(0);
      const changedKey = randomUUID();
      await expect(service.transitionAdmin(principal, order.id, { ...body, idempotency_key: changedKey }, changedKey)).rejects.toMatchObject({ code: "ORDER_ACTION_STATE_CONFLICT" });
      expect(await t.stock()).toBe(5);
      expect((await t.state()).rows[0]).toMatchObject({ orders: 1, snapshots: 0, movements: 1 });
    } finally { await t.stop(); }
  });
  it("refuses unified order companion direct ordinary startup without changing its ledger", async () => {
    const t = await companionSetup();
    try {
      const ledger = (await database.query("select id,checksum from app_schema_migrations order by id")).rows;
      await expect(t.bootstrap.startServer({ returnRuntime: true, manageSignals: false })).rejects.toThrow("DESIGNER_ORDER_API_COMPANION_REQUIRED");
      expect((await database.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
    } finally { t.restore(); }
  });
  it("cancels an in-flight commit before unified order companion shutdown releases its pools", async () => {
    const t = await companionSetup(); let api: import("../../server/api/server.ts").ApiServerRuntime | undefined;
    let entered!: () => void, aborted = false;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    t.h.object.controls.before = async operation => {
      if (operation !== "get") return;
      const signal = t.h.object.calls.at(-1)!.signal!;
      entered();
      await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener("abort", () => resolve(), { once: true }); });
      aborted = true; signal.throwIfAborted();
    };
    try {
      const started = await t.bootstrap.startServer({ agentAppCompanion: validateAgentAppApiEnvironment(t.environment), returnRuntime: true, manageSignals: false,
        designerOrderTransports: { identity: t.fixture.transports.identity, storage: t.h.object.handler } });
      if (!("server" in started)) throw Error("runtime expected"); api = started;
      const base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
      const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { Authorization: `Bearer ${t.fixture.token(t.h.userId)}`, "Content-Type": "application/json", "Idempotency-Key": t.input.idempotencyKey }, body: JSON.stringify(body) });
      const prepared = await post("", t.input); expect(prepared.status).toBe(200); await prepared.arrayBuffer();
      const committing = post(`/${t.input.idempotencyKey}/commit`, {}).then(async response => { await response.arrayBuffer(); }, () => {});
      await reading;
      const closing = api.shutdown(); expect(api.shutdown()).toBe(closing);
      await Promise.all([closing, committing]); expect(aborted).toBe(true); expect(api.server.listening).toBe(false);
      expect((await t.state()).rows[0]).toMatchObject({ orders: 0, snapshots: 0, movements: 0 });
    } finally { await api?.shutdown(); t.restore(); }
  });
  it.each(["missing", "checksum", "extra"])("rejects unified order companion %s ledger without automatic migration", async fault => {
    const t = await companionSetup();
    const head = (await database.query<{ id: string; checksum: string; applied_at: Date }>("select * from app_schema_migrations where id='0138_designer_order_intents'")).rows[0]!;
    try {
      if (fault === "missing") await database.query("delete from app_schema_migrations where id=$1", [head.id]);
      if (fault === "checksum") await database.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), head.id]);
      if (fault === "extra") await database.query("insert into app_schema_migrations(id,checksum) values('9999_synthetic',$1)", ["0".repeat(64)]);
      const before = (await database.query("select * from app_schema_migrations order by id")).rows;
      const calls = t.h.object.calls.length;
      await expect(t.bootstrap.startServer({ agentAppCompanion: validateAgentAppApiEnvironment(t.environment), returnRuntime: true, manageSignals: false,
        designerOrderTransports: { identity: t.fixture.transports.identity, storage: t.h.object.handler },
      })).rejects.toThrow("AGENT_APP_API_MIGRATION_REQUIRED");
      expect((await database.query("select * from app_schema_migrations order by id")).rows).toEqual(before);
      expect(t.h.object.calls).toHaveLength(calls);
    } finally {
      await database.query("delete from app_schema_migrations where id='9999_synthetic'");
      await database.query("insert into app_schema_migrations(id,checksum,applied_at) values($1,$2,$3) on conflict(id) do update set checksum=excluded.checksum", [head.id, head.checksum, head.applied_at]);
      t.restore();
    }
  });
  it("starts the independent order API host on exact0138 and serves prepare/commit with readiness and shutdown", async () => {
    const t = await orderHostSetup(), ledger = (await database.query("select id,checksum from app_schema_migrations order by id")).rows;
    t.environment.APP_SCHEMA_VERSION = "0123_management_account_domains";
    const ready = await fetch(t.base + "/api/health/ready"); expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({ ok: true, schema: "0138_designer_order_intents", privateObjectRead: "not_probed" });
    const missing = await fetch(t.base + "/api/account"); expect(missing.status).toBe(404); await missing.arrayBuffer();
    const unauthorized = await fetch(t.base + t.root); expect(unauthorized.status).toBe(401); await unauthorized.arrayBuffer();
    const prepared = await t.post("", t.input); expect(prepared.status).toBe(200); await prepared.arrayBuffer();
    const committed = await t.post(`/${t.input.idempotencyKey}/commit`, {}); expect(committed.status).toBe(200); await committed.arrayBuffer();
    expect((await t.state()).rows[0]).toMatchObject({ orders: 1, snapshots: 2 });
    t.hostState.available = false;
    const degraded = await fetch(t.base + "/api/health/ready"); expect(degraded.status).toBe(503); await degraded.arrayBuffer();
    const denied = await t.post("", t.input); expect(denied.status).toBe(503); await denied.arrayBuffer();
    expect((await database.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
    await Promise.all([t.host.shutdown(), t.host.shutdown()]); expect(t.hostState.closed).toBe(1);
    expect((await t.host.readiness()).ok).toBe(false);
  });
  it("closes order API host resources once when its listener cannot bind", async () => {
    const t = await orderHostSetup();
    await expect(startDesignerOrderApiHost({ environment: t.environment, host: "127.0.0.1", port: t.host.address.port, logger: { info() {}, warn() {}, error() {} }, openResources: t.openResources })).rejects.toMatchObject({ code: "DESIGNER_ORDER_API_HOST_UNAVAILABLE" });
    expect(t.hostState.closed).toBe(1);
    expect((await t.host.readiness()).ok).toBe(true);
    await t.host.shutdown(); expect(t.hostState.closed).toBe(2);
  });
  it.each(["missing", "checksum", "extra"])("rejects order API host startup for %s ledger without repairing it", async fault => {
    const t = await orderHostSetup(); await t.host.shutdown(); const rollback = Error("restore ledger");
    await expect(database.run(async tx => {
      if (fault === "missing") await tx.query("delete from app_schema_migrations where id='0138_designer_order_intents'");
      if (fault === "checksum") await tx.query("update app_schema_migrations set checksum=$1 where id='0138_designer_order_intents'", ["0".repeat(64)]);
      if (fault === "extra") await tx.query("insert into app_schema_migrations(id,checksum) values('9999_synthetic',$1)", ["0".repeat(64)]);
      const before = (await tx.query("select id,checksum from app_schema_migrations order by id")).rows;
      await expect(startDesignerOrderApiHost({ environment: t.environment, host: "127.0.0.1", port: 0,
        openResources: async () => ({ ...await t.openResources(), database: scoped(tx) }),
      })).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE" });
      expect(t.hostState.closed).toBe(2);
      expect((await tx.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(before);
      throw rollback;
    })).rejects.toBe(rollback);
  });
  it("aborts an active commit on order API host shutdown before releasing resources", async () => {
    let entered!: () => void, aborted!: () => void, release!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; }), cancelled = new Promise<void>(resolve => { aborted = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    const t = await orderHostSetup(async signal => { entered(); if (signal.aborted) aborted(); else signal.addEventListener("abort", aborted, { once: true }); await released; signal.throwIfAborted(); });
    try {
      const prepared = await t.post("", t.input); expect(prepared.status).toBe(200); await prepared.arrayBuffer();
      const request = t.post(`/${t.input.idempotencyKey}/commit`, {}).then(async response => { await response.arrayBuffer(); }, () => {});
      await reading; const closing = t.host.shutdown(); await cancelled;
      expect(t.hostState.closed).toBe(0);
      release(); await Promise.all([request, closing]); expect(t.hostState.closed).toBe(1);
      expect((await t.state()).rows[0]).toMatchObject({ orders: 0, snapshots: 0, movements: 0 });
    } finally { release(); await t.host.shutdown(); }
  });
  it("serves the configured order API host with signed consumer JWT and private storage", async () => {
    const t = await assemblySetup(), connection = new URL(url!); connection.pathname = `/${name}`;
    const fixture = agentAppResourceFixture(connection.toString()); cleanups.push(async () => fixture.close());
    const host = (await startConfiguredDesignerOrderApiHost({ host: "127.0.0.1", port: 0, logger: { info() {}, warn() {}, error() {} },
      environment: { ...designerOrderHostProfileEnvironment(), ...runtimeEnvironment(t.h.object.storage.storageIdentity),
        AGENT_APP_STORAGE_IDENTITY: t.h.object.storage.storageIdentity, DESIGNER_ORDERS_DATABASE_URL: connection.toString(), DESIGNER_ORDERS_IDENTITY_DOMAIN: "consumer",
        DESIGNER_ORDERS_OIDC_ISSUER_URL: fixture.environment.OIDC_ISSUER_URL, DESIGNER_ORDERS_OIDC_AUDIENCE: fixture.environment.OIDC_AUDIENCE, DESIGNER_ORDERS_OIDC_JWKS_URL: fixture.environment.OIDC_JWKS_URL,
        DESIGNER_ORDERS_STORAGE_PROVIDER: "s3", DESIGNER_ORDERS_S3_ENDPOINT: t.h.object.config.endpoint, DESIGNER_ORDERS_S3_REGION: t.h.object.config.region, DESIGNER_ORDERS_S3_BUCKET: t.h.object.config.bucket,
        DESIGNER_ORDERS_S3_EXPECTED_OWNER: t.h.object.config.expectedBucketOwner, DESIGNER_ORDERS_S3_TIMEOUT_MS: "5000", DESIGNER_ORDERS_S3_ACCESS_KEY_ID: t.h.object.config.credentials.accessKeyId, DESIGNER_ORDERS_S3_SECRET_ACCESS_KEY: t.h.object.config.credentials.secretAccessKey },
      transports: { identity: fixture.transports.identity, storage: t.h.object.handler },
    }))!;
    try {
      const root = `http://127.0.0.1:${host.address.port}/api/ai/designer/order-intents`;
      const post = (path: string, body: unknown, claims: Record<string, unknown> = {}) => fetch(root + path, { method: "POST", headers: {
        Authorization: `Bearer ${fixture.token(t.h.userId, claims)}`, "Content-Type": "application/json", "Idempotency-Key": t.input.idempotencyKey }, body: JSON.stringify(body) });
      const wrong = await post("", t.input, { aud: "wrong" }); expect(wrong.status).toBe(401); await wrong.arrayBuffer();
      const merchant = await post("", t.input, { app_metadata: { role: "merchant" } }); expect(merchant.status).toBe(403); await merchant.arrayBuffer();
      const prepared = await post("", t.input); expect(prepared.status).toBe(200); await prepared.arrayBuffer();
      const committed = await post(`/${t.input.idempotencyKey}/commit`, {}); expect(committed.status).toBe(200); await committed.arrayBuffer();
      expect((await t.state()).rows[0]).toMatchObject({ orders: 1, snapshots: 2 });
    } finally { await host.shutdown(); }
  });
  it("does not open resources when runtime is disabled or configuration is invalid",async()=>{
    let opened=0;const openResources=async()=>{opened++;throw Error("must not open");};
    for(const environment of [{},{CANDIDATE_DESIGNER_ORDERS_ENABLED:"false"}])expect(await createDesignerOrderRuntimeCandidate({environment,openResources})).toBeNull();
    for(const flag of ["true","TRUE","1","local-acceptance-only "])await expect(createDesignerOrderRuntimeCandidate({environment:{CANDIDATE_DESIGNER_ORDERS_ENABLED:flag},openResources})).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE"});
    await expect(createDesignerOrderRuntimeCandidate({environment:{...runtimeEnvironment("s3-v1:"+"a".repeat(64)),APP_SCHEMA_VERSION:"0137_designer_order_deliveries"},openResources})).rejects.toThrow();
    await expect(createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(undefined),openResources})).rejects.toThrow();expect(opened).toBe(0);
  });
  it.each(["missing-head","checksum","extra-head"])("fails runtime startup closed for %s without installing migrations",async fault=>{
    const t=await assemblySetup(),before=(await database.query("select id,checksum from app_schema_migrations order by id")).rows,rollback=Error("restore ledger");let closed=0;
    await expect(database.run(async tx=>{
      if(fault==="missing-head")await tx.query("delete from app_schema_migrations where id='0138_designer_order_intents'");
      if(fault==="checksum")await tx.query("update app_schema_migrations set checksum=$1 where id='0138_designer_order_intents'",["0".repeat(64)]);
      if(fault==="extra-head")await tx.query("insert into app_schema_migrations(id,checksum) values('9999_synthetic',$1)",["0".repeat(64)]);
      const broken=(await tx.query("select id,checksum from app_schema_migrations order by id")).rows;
      await expect(createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),openResources:async()=>({database:scoped(tx),reader:t.h.object.storage,authenticate:async()=>submissionPrincipal(t.h.userId),preflight:async()=>{},close:async()=>{closed++;}})})).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE"});
      expect((await tx.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(broken);throw rollback;
    })).rejects.toBe(rollback);
    expect(closed).toBe(1);expect((await database.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(before);
  });
  it("rejects runtime readiness after live ledger or storage identity drift without repairing either",async()=>{
    const t=await assemblySetup(),rollback=Error("restore live ledger");let closed=0,reads=0;
    const reader={storageIdentity:t.h.object.storage.storageIdentity,read:async(...args:Parameters<typeof t.h.object.storage.read>)=>{reads++;return t.h.object.storage.read(...args);}};
    await expect(database.run(async tx=>{
      const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(reader.storageIdentity),openResources:async()=>({database:scoped(tx),reader,authenticate:async()=>submissionPrincipal(t.h.userId),preflight:async()=>{},close:async()=>{closed++;}})});
      try{
        expect((await runtime!.readiness()).ready).toBe(true);
        const identity=reader.storageIdentity;reader.storageIdentity="s3-v1:"+"0".repeat(64);
        expect((await runtime!.readiness()).ready).toBe(false);expect(reader.storageIdentity).not.toBe(identity);
        reader.storageIdentity=identity;expect((await runtime!.readiness()).ready).toBe(true);
        await tx.query("update app_schema_migrations set checksum=$1 where id='0138_designer_order_intents'",["0".repeat(64)]);
        expect((await runtime!.readiness()).ready).toBe(false);
        expect((await tx.query("select checksum from app_schema_migrations where id='0138_designer_order_intents'")).rows[0]).toEqual({checksum:"0".repeat(64)});
      }finally{await runtime!.close();}
      throw rollback;
    })).rejects.toBe(rollback);
    expect(closed).toBe(1);expect(reads).toBe(0);
  });
  it.each(["identity","database","preflight"])("closes partially opened runtime resources once on %s failure",async fault=>{
    const t=await assemblySetup();let closed=0,reads=0;
    const reader={storageIdentity:fault==="identity"?"s3-v1:"+"0".repeat(64):t.h.object.storage.storageIdentity,read:async(...args:Parameters<typeof t.h.object.storage.read>)=>{reads++;return t.h.object.storage.read(...args);}};
    const db=fault==="database"?{...database,query:async()=>{throw Error("synthetic credential secret");}} as Database:database;
    await expect(createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),openResources:async()=>({database:db,reader,authenticate:async()=>submissionPrincipal(t.h.userId),preflight:async()=>{if(fault==="preflight")throw Error("synthetic provider secret");},close:async()=>{closed++;}})})).rejects.toThrow("设计订单运行条件未满足");
    expect(closed).toBe(1);expect(reads).toBe(0);
  });
  it("composes isolated HTTP routes and rechecks readiness/admission after preflight drift and closure",async()=>{
    const t=await assemblySetup();let available=true,closed=0,preflights=0;
    const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),openResources:async()=>({database,reader:t.h.object.storage,
      authenticate:async req=>{if(req.headers.authorization!==`Bearer ${t.h.userId}`)throw Object.assign(Error("unauthorized"),{statusCode:401});return submissionPrincipal(t.h.userId);},
      preflight:async()=>{preflights++;if(!available)throw Error("synthetic unavailable");},close:async()=>{closed++;}})});
    expect(runtime).not.toBeNull();expect(await runtime!.readiness()).toEqual({ready:true,status:"admission_checks_passed",privateObjectRead:"not_probed"});
    const server=createServer((req,res)=>{void runtime!.routes[0]!({req,res,url:new URL(req.url!,"http://127.0.0.1")}).then(handled=>{if(!handled){res.statusCode=404;res.end();}});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try{
      const target=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
      const submit=()=>fetch(target,{method:"POST",headers:{Authorization:`Bearer ${t.h.userId}`,"Content-Type":"application/json","Idempotency-Key":t.input.idempotencyKey},body:JSON.stringify(t.input)});
      const first=await submit();expect(first.status).toBe(200);await first.arrayBuffer();
      available=false;expect((await runtime!.readiness()).ready).toBe(false);
      const denied=await submit();expect(denied.status).toBe(503);expect(await denied.json()).toMatchObject({code:"AI_DESIGNER_ORDER_RUNTIME_UNAVAILABLE"});
      await Promise.all([runtime!.close(),runtime!.close()]);expect(closed).toBe(1);
      const stopped=await submit();expect(stopped.status).toBe(503);await stopped.arrayBuffer();
      expect((await runtime!.readiness()).status).toBe("closed");expect(preflights).toBeGreaterThan(2);
      expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
    }finally{await runtime!.close();await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
  });
  it.each(["startup-preflight","after-startup"])("pins runtime database and reader through %s resource replacement",async timing=>{
    const t=await assemblySetup();let reads=0,replacementCalls=0,closed=0;
    const reader={storageIdentity:t.h.object.storage.storageIdentity,read:async(...args:Parameters<typeof t.h.object.storage.read>)=>{reads++;return t.h.object.storage.read(...args);}};
    const replacement=async()=>{replacementCalls++;throw Error("replacement must not be used");};
    const resources={database,reader,authenticate:async()=>submissionPrincipal(t.h.userId),
      preflight:async()=>{if(timing==="startup-preflight")swap();},close:async()=>{closed++;}};
    function swap(){resources.database={...database,query:replacement,run:replacement};resources.reader={storageIdentity:"s3-v1:"+"0".repeat(64),read:replacement};}
    const runtime=await createDesignerOrderRuntimeCandidate({environment:runtimeEnvironment(reader.storageIdentity),openResources:async()=>resources});
    if(timing==="after-startup")swap();
    const server=createServer((req,res)=>{void runtime!.routes[0]!({req,res,url:new URL(req.url!,"http://127.0.0.1")});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try{
      expect((await runtime!.readiness()).ready).toBe(true);
      const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
      const post=(path:string,body:unknown)=>fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":t.input.idempotencyKey},body:JSON.stringify(body)});
      const prepared=await post("",t.input);expect(prepared.status).toBe(200);await prepared.arrayBuffer();
      const committed=await post(`/${t.input.idempotencyKey}/commit`,{});expect(committed.status).toBe(200);await committed.arrayBuffer();
      expect(reads).toBeGreaterThan(0);expect(replacementCalls).toBe(0);
      expect((await t.state()).rows[0]).toMatchObject({orders:1});
      // The original reader remains the admission target, including live drift.
      reader.storageIdentity="s3-v1:"+"0".repeat(64);expect((await runtime!.readiness()).ready).toBe(false);
    }finally{await runtime!.close();await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
    expect(closed).toBe(1);
  });
  it.each(["explicit","environment"])("serves %s configured runtime with real PostgreSQL and signed JWT using captured storage",async mode=>{
    const t=await assemblySetup(),connection=new URL(url!);connection.pathname=`/${name}`;
    const fixture=agentAppResourceFixture(connection.toString());cleanups.push(async()=>fixture.close());
    const runtime=mode==="explicit"?await createConfiguredDesignerOrderRuntime({environment:runtimeEnvironment(t.h.object.storage.storageIdentity),
      configuration:{databaseUrl:connection.toString(),identity:{issuer:fixture.environment.OIDC_ISSUER_URL!,audience:fixture.environment.OIDC_AUDIENCE!,jwksUrl:fixture.environment.OIDC_JWKS_URL!},storage:{provider:"s3",...t.h.object.config}},
      transports:{identity:fixture.transports.identity,storage:t.h.object.handler}}):await createDesignerOrderRuntimeFromEnvironment({
      environment:{...runtimeEnvironment(t.h.object.storage.storageIdentity),DESIGNER_ORDERS_DATABASE_URL:connection.toString(),DESIGNER_ORDERS_IDENTITY_DOMAIN:"consumer",
        DESIGNER_ORDERS_OIDC_ISSUER_URL:fixture.environment.OIDC_ISSUER_URL,DESIGNER_ORDERS_OIDC_AUDIENCE:fixture.environment.OIDC_AUDIENCE,DESIGNER_ORDERS_OIDC_JWKS_URL:fixture.environment.OIDC_JWKS_URL,
        DESIGNER_ORDERS_STORAGE_PROVIDER:"s3",DESIGNER_ORDERS_S3_ENDPOINT:t.h.object.config.endpoint,DESIGNER_ORDERS_S3_REGION:t.h.object.config.region,DESIGNER_ORDERS_S3_BUCKET:t.h.object.config.bucket,
        DESIGNER_ORDERS_S3_EXPECTED_OWNER:t.h.object.config.expectedBucketOwner,DESIGNER_ORDERS_S3_TIMEOUT_MS:"5000",DESIGNER_ORDERS_S3_ACCESS_KEY_ID:t.h.object.config.credentials.accessKeyId,DESIGNER_ORDERS_S3_SECRET_ACCESS_KEY:t.h.object.config.credentials.secretAccessKey},
      transports:{identity:fixture.transports.identity,storage:t.h.object.handler}});
    const server=createServer((req,res)=>{void runtime!.routes[0]!({req,res,url:new URL(req.url!,"http://127.0.0.1")});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    try{
      expect((await runtime!.readiness()).ready).toBe(true);
      const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
      const post=(path:string,body:unknown,claims:Record<string,unknown>={})=>fetch(base+path,{method:"POST",headers:{Authorization:`Bearer ${fixture.token(t.h.userId,claims)}`,"Content-Type":"application/json","Idempotency-Key":t.input.idempotencyKey},body:JSON.stringify(body)});
      const wrongAudience=await post("",t.input,{aud:"wrong"});expect(wrongAudience.status).toBe(401);await wrongAudience.arrayBuffer();
      const merchant=await post("",t.input,{app_metadata:{role:"merchant"}});expect(merchant.status).toBe(403);await merchant.arrayBuffer();
      const prepared=await post("",t.input);expect(prepared.status).toBe(200);await prepared.arrayBuffer();
      const committed=await post(`/${t.input.idempotencyKey}/commit`,{});expect(committed.status).toBe(200);await committed.arrayBuffer();
      expect((await t.state()).rows[0]).toMatchObject({orders:1});
      t.h.object.controls.public=true;expect((await runtime!.readiness()).ready).toBe(false);
      const unavailable=await post("",t.input);expect(unavailable.status).toBe(503);await unavailable.arrayBuffer();
    }finally{await runtime!.close();await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
  });
  it("probes runtime resources read-only without order, stock, ledger or object mutations",async()=>{
    const t=await assemblySetup(),connection=new URL(url!);connection.pathname=`/${name}`;
    const fixture=agentAppResourceFixture(connection.toString());cleanups.push(async()=>fixture.close());
    const environment={...runtimeEnvironment(fixture.object.storage.storageIdentity),DESIGNER_ORDERS_DATABASE_URL:connection.toString(),DESIGNER_ORDERS_IDENTITY_DOMAIN:"consumer",
      DESIGNER_ORDERS_OIDC_ISSUER_URL:fixture.environment.OIDC_ISSUER_URL,DESIGNER_ORDERS_OIDC_AUDIENCE:fixture.environment.OIDC_AUDIENCE,DESIGNER_ORDERS_OIDC_JWKS_URL:fixture.environment.OIDC_JWKS_URL,
      DESIGNER_ORDERS_STORAGE_PROVIDER:"s3",...Object.fromEntries(Object.entries(fixture.environment).filter(([key])=>key.startsWith("AGENT_APP_S3_")).map(([key,value])=>[key.replace("AGENT_APP_","DESIGNER_ORDERS_"),value]))};
    const before=(await t.state()).rows,ledger=(await database.query("select id,checksum from app_schema_migrations order by id")).rows;
    const report=await inspectDesignerOrderResources({environment,transports:fixture.transports});
    expect(report).toMatchObject({status:"resource_checks_passed",cleanup:"closed",releaseReady:false});
    expect(report.checks.find(check=>check.component==="real_user_token")?.status).toBe("not_checked");
    expect(fixture.object.calls.every(call=>["block","ownership","owner-challenge","policy","versioning"].includes(call.operation))).toBe(true);
    expect(fixture.object.objects.size).toBe(0);
    fixture.object.controls.public=true;
    expect(await inspectDesignerOrderResources({environment,transports:fixture.transports})).toMatchObject({status:"blocked",cleanup:"runtime_owned"});
    expect((await t.state()).rows).toEqual(before);expect((await database.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
  });
  async function intentHttpSetup(afterCommit?:(signal:AbortSignal)=>Promise<void>,timeoutMs?:number,readGate?:(signal:AbortSignal)=>Promise<void>) {
    const t=await assemblySetup(),reader={storageIdentity:t.h.object.storage.storageIdentity,read:async(key:string,options:Parameters<typeof t.h.object.storage.read>[1])=>{await readGate?.(options.signal);return t.h.object.storage.read(key,options);}};
    const service=createDesignerOrderIntentsService(database,reader),calls={prepare:0};
    const completed:{req:IncomingMessage;res:ServerResponse}[]=[];
    const route=createDesignerOrderIntentRoutes({authenticate:async req=>{
      const token=req.headers.authorization?.replace("Bearer ","");
      if(token==="platform")return {...submissionPrincipal(t.h.userId),accountDomain:"platform"};
      if(token!==t.h.userId&&token!==t.h.foreign)throw Object.assign(Error("synthetic authentication"),{statusCode:401});
      return submissionPrincipal(token);
    },...(timeoutMs?{timeoutMs}:{}),service:{...service,prepare:async(principal,body,key)=>{calls.prepare++;return service.prepare(principal,body,key);},commit:async(principal,key,signal)=>{const result=await service.commit(principal,key,signal);await afterCommit?.(signal);return result;}}});
    const server=createServer((req,res)=>{void route({req,res,url:new URL(req.url!,"http://127.0.0.1")}).then(handled=>{if(!handled){res.statusCode=404;res.end();}completed.push({req,res});});});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    cleanups.push(()=>new Promise<void>((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeAllConnections();}));
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/order-intents`;
    const request=(path="",init:RequestInit={})=>fetch(`${base}${path}`,{...init,headers:{Authorization:`Bearer ${t.h.userId}`,"Content-Type":"application/json",...init.headers}});
    const post=(path:string,body:unknown,key=t.input.idempotencyKey)=>request(path,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify(body)});
    return {...t,base,request,post,completed,calls};
  }
  it("serves real HTTP prepare/list/inspect/commit with owner isolation and repeated commit",async()=>{
    const t=await intentHttpSetup(),key=t.input.idempotencyKey;
    const prepared=await t.post("",t.input);expect(prepared.status).toBe(200);expect(await prepared.json()).toMatchObject({intent:{state:"prepared"}});
    expect(prepared.headers.get("cache-control")).toContain("no-store");
    expect(await (await t.request()).json()).toMatchObject({items:[{idempotencyKey:key}]});
    const foreign=await t.request(`/${key}`,{headers:{Authorization:`Bearer ${t.h.foreign}`}});expect(await foreign.json()).toEqual({intent:null});
    const first=await t.post(`/${key}/commit`,{}),second=await t.post(`/${key}/commit`,{});
    expect(first.status).toBe(200);expect(await second.json()).toEqual(await first.json());
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
    const found=await (await t.request(`/${key}`)).json() as {intent:{state:string;order:Record<string,unknown>}};expect(found.intent.state).toBe("resolved");
    expect(Object.keys(found.intent.order).sort()).toEqual(["orderId","orderNo","paymentStatus","status"]);
    expect(t.completed.every(({req})=>req.listenerCount("aborted")===0)).toBe(true);
  });
  it("rejects HTTP credential domains, body/query substitution, key mismatch, malformed and oversized JSON",async()=>{
    const t=await intentHttpSetup(),key=t.input.idempotencyKey;
    const unauth=await fetch(t.base,{method:"POST",body:"{"});expect(unauth.status).toBe(401);expect(unauth.headers.get("cache-control")).toContain("no-store");
    expect((await t.request("",{headers:{Authorization:"Bearer platform"}})).status).toBe(403);
    expect((await t.request("?beforeKey=x&beforeKey=y")).status).toBe(400);
    expect((await t.request(`/${key}?userId=${t.h.foreign}`)).status).toBe(400);
    expect((await t.post("",{...t.input,userId:t.h.foreign})).status).toBe(400);
    expect((await t.post("",t.input,randomUUID())).status).toBe(400);
    expect((await t.post(`/${key}/commit`,{},randomUUID())).status).toBe(400);
    expect((await t.post(`/${key}/commit`,{lines:t.lines})).status).toBe(400);
    expect((await t.request("",{method:"POST",headers:{"Idempotency-Key":key},body:"{"})).status).toBe(400);
    expect((await t.request("",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({large:"x".repeat(66000)})})).status).toBe(413);
    expect((await t.request("",{method:"POST",headers:{"Idempotency-Key":key,"Content-Type":"text/plain"},body:"{}"})).status).toBe(415);
    expect((await t.request("",{method:"DELETE"})).status).toBe(405);
    expect((await t.request("/unexpected")).status).toBe(404);
    expect((await fetch(t.base.replace("/ai/designer/order-intents","/orders"))).status).toBe(404);
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("recovers a committed order by original HTTP key after the response connection is lost",async()=>{
    let committed!:()=>void;const ready=new Promise<void>(resolve=>{committed=resolve;});
    const t=await intentHttpSetup(async signal=>{committed();await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener("abort",()=>resolve(),{once:true});});});
    await t.post("",t.input);
    const controller=new AbortController();
    const pending=t.request(`/${t.input.idempotencyKey}/commit`,{method:"POST",headers:{"Idempotency-Key":t.input.idempotencyKey},body:"{}",signal:controller.signal});
    const rejected=expect(pending).rejects.toThrow();await ready;controller.abort();await rejected;
    expect(await (await t.request(`/${t.input.idempotencyKey}`)).json()).toMatchObject({intent:{state:"resolved"}});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("sanitizes unknown HTTP failures even when the database commit already succeeded",async()=>{
    const t=await intentHttpSetup(async()=>{throw Object.assign(Error("SQL private-object-key synthetic-secret"),{statusCode:400,code:"23514",details:{payload:"secret"}});});
    await t.post("",t.input);
    const failed=await t.post(`/${t.input.idempotencyKey}/commit`,{});expect(failed.status).toBe(500);
    expect(failed.headers.get("cache-control")).toContain("no-store");
    const body=await failed.text();expect(body).toContain("DESIGNER_ORDER_INTERNAL_ERROR");expect(body).not.toMatch(/SQL|private-object-key|synthetic-secret|payload|23514/u);
    expect(await (await t.request(`/${t.input.idempotencyKey}`)).json()).toMatchObject({intent:{state:"resolved"}});
  });
  it("cancels a timed-out HTTP response and preserves recovery with the original key",async()=>{
    const t=await intentHttpSetup(async signal=>{await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener("abort",()=>resolve(),{once:true});});},1000);
    await t.post("",t.input);
    const timeout=await t.post(`/${t.input.idempotencyKey}/commit`,{});expect(timeout.status).toBe(504);
    expect(await timeout.json()).toMatchObject({code:"DESIGNER_ORDER_HTTP_TIMEOUT",retryable:false});
    expect(await (await t.request(`/${t.input.idempotencyKey}`)).json()).toMatchObject({intent:{state:"resolved"}});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("maps real HTTP source revocation and missing/aggregate SKU validation to explicit business errors",async()=>{
    const a=await intentHttpSetup();await createPostgresPrivateResultRepository(database).revoke(a.h.userId,a.choice.generationId);
    const revoked=await a.post("",a.input);expect(revoked.status).toBe(404);expect(await revoked.json()).toMatchObject({code:"AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE"});
    const b=await intentHttpSetup();
    const missing=await b.post("",{...b.input,lines:b.lines.map(line=>({...line,variantId:null}))});
    expect(missing.status).toBe(409);expect(await missing.json()).toMatchObject({code:"AI_DESIGNER_PURCHASE_VARIANT_REQUIRED"});
    await database.query("update product_variants set stock=200 where id=$1",[b.variantId]);
    const lines=await Promise.all(b.lines.map(async line=>{const next={...line,quantity:50};return {...next,expectedQuoteVersion:(await createDesignerPurchaseQuoteRepository(database).quote(b.h.userId,next)).quoteVersion};}));
    const aggregate=await b.post("",{...b.input,lines});expect(aggregate.status).toBe(400);expect(await aggregate.json()).toMatchObject({code:"AI_DESIGNER_PURCHASE_QUANTITY_INVALID"});
    expect((await b.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:200});
  });
  it("aborts HTTP commit during private-copy verification, rolls back, then retries the original intent",async()=>{
    let reading!:()=>void,first=true;const ready=new Promise<void>(resolve=>{reading=resolve;});
    const t=await intentHttpSetup(undefined,undefined,async signal=>{
      if(!first)return;first=false;reading();
      await new Promise<void>((_,reject)=>{if(signal.aborted)reject(signal.reason);else signal.addEventListener("abort",()=>reject(signal.reason),{once:true});});
    });
    await t.post("",t.input);const controller=new AbortController();
    const pending=t.request(`/${t.input.idempotencyKey}/commit`,{method:"POST",headers:{"Idempotency-Key":t.input.idempotencyKey},body:"{}",signal:controller.signal});
    const rejected=expect(pending).rejects.toThrow();await ready;controller.abort();await rejected;
    expect(await (await t.request(`/${t.input.idempotencyKey}`)).json()).toMatchObject({intent:{state:"prepared",order:null}});
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
    expect(await (await t.post(`/${t.input.idempotencyKey}/commit`,{})).json()).toMatchObject({intent:{state:"resolved"}});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("enforces the real HTTP streaming limit on chunked bodies before business invocation",async()=>{
    const t=await intentHttpSetup();
    const status=await new Promise<number|null>(resolve=>{
      const req=httpRequest(t.base,{method:"POST",headers:{Authorization:`Bearer ${t.h.userId}`,"Content-Type":"application/json","Idempotency-Key":t.input.idempotencyKey,"Transfer-Encoding":"chunked"}},res=>{res.resume();res.on("end",()=>resolve(res.statusCode??null));});
      req.on("error",()=>resolve(null));req.write('{"large":"');for(let i=0;i<8;i++)req.write("x".repeat(10000));req.end('"}');
    });
    expect([413,null]).toContain(status);expect(t.calls.prepare).toBe(0);
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("persists a normalized intent without buying and commits once across restarted services and repeated calls", async()=>{
    const t=await assemblySetup(),principal=submissionPrincipal(t.h.userId),service=createDesignerOrderIntentsService(database,t.h.object.storage);
    const first=await service.prepare(principal,t.input,t.input.idempotencyKey);
    expect(first.state).toBe("prepared");
    expect(await service.prepare(principal,{...t.input,lines:[...t.lines].reverse()},t.input.idempotencyKey)).toEqual(first);
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
    const resumed=createDesignerOrderIntentsService(database,t.h.object.storage);
    expect((await resumed.recent(principal)).items[0]!.idempotencyKey).toBe(t.input.idempotencyKey);
    const results=await Promise.all([resumed.commit(principal,t.input.idempotencyKey,new AbortController().signal),service.commit(principal,t.input.idempotencyKey,new AbortController().signal)]);
    expect(results[0]).toEqual(results[1]);expect(results[0]!.state).toBe("resolved");
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
    expect((await database.query("select payload from designer_order_intents where user_id=$1",[t.h.userId])).rows[0]).toEqual({payload:null});
    await database.query("delete from addresses where id=$1",[t.input.addressId]);
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId,t.choice.generationId);
    expect(await resumed.inspect(principal,t.input.idempotencyKey)).toEqual(results[0]);
  });
  it("rejects intent key changes and cross-account/domain operations, returning no private request payload", async()=>{
    const t=await assemblySetup(),principal=submissionPrincipal(t.h.userId),service=createDesignerOrderIntentsService(database,t.h.object.storage);
    await service.prepare(principal,t.input,t.input.idempotencyKey);
    await expect(service.prepare(principal,{...t.input,note:"changed"},t.input.idempotencyKey)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_INTENT_KEY_CONFLICT"});
    expect(await service.inspect(submissionPrincipal(t.h.foreign),t.input.idempotencyKey)).toBeNull();
    expect((await service.recent(submissionPrincipal(t.h.foreign))).items).toHaveLength(0);
    await expect(service.commit(submissionPrincipal(t.h.foreign),t.input.idempotencyKey,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_INTENT_NOT_FOUND"});
    await expect(async()=>service.recent({...principal,accountDomain:"store"})).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_CONSUMER_REQUIRED"});
    expect(Object.keys((await service.recent(principal)).items[0]!).sort()).toEqual(["createdAt","expiresAt","idempotencyKey","orderId","state"]);
    await database.query("update profiles set account_status='deletion_scheduled' where id=$1",[t.h.userId]);
    await expect(service.commit(principal,t.input.idempotencyKey,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_OWNER_UNAVAILABLE"});
  });
  it("keeps an intent retryable on copy failure and rolls back intent resolution with the caller transaction", async()=>{
    const t=await assemblySetup(),principal=submissionPrincipal(t.h.userId),service=createDesignerOrderIntentsService(database,t.h.object.storage);
    await service.prepare(principal,t.input,t.input.idempotencyKey);
    const broken=createDesignerOrderIntentsService(database,{storageIdentity:t.h.object.storage.storageIdentity,read:async()=>{throw Error("synthetic unavailable");}});
    await expect(broken.commit(principal,t.input.idempotencyKey,new AbortController().signal)).rejects.toThrow();
    expect((await service.inspect(principal,t.input.idempotencyKey))!.state).toBe("prepared");
    await expect(database.run(async tx=>{await createDesignerOrderIntentsService(scoped(tx),t.h.object.storage).commit(principal,t.input.idempotencyKey,new AbortController().signal);throw Error("outer rollback");})).rejects.toThrow("outer rollback");
    expect((await service.inspect(principal,t.input.idempotencyKey))!.state).toBe("prepared");
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("bounds recent intents and blocks direct mutation of identity, payload and resolution", async()=>{
    const t=await assemblySetup(),principal=submissionPrincipal(t.h.userId),service=createDesignerOrderIntentsService(database,t.h.object.storage);
    for(let i=0;i<21;i++){const input={...t.input,idempotencyKey:randomUUID()};await service.prepare(principal,input,input.idempotencyKey);}
    const recent=await service.recent(principal);expect(recent.items).toHaveLength(20);expect(recent.hasMore).toBe(true);
    const next=await service.recent(principal,recent.nextKey);expect(next.items).toHaveLength(1);expect(next.hasMore).toBe(false);
    expect(new Set([...recent.items,...next.items].map(row=>row.idempotencyKey)).size).toBe(21);
    await expect(service.recent(submissionPrincipal(t.h.foreign),recent.nextKey)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_INTENT_CURSOR_INVALID"});
    await expect(database.query("update designer_order_intents set payload='{}' where user_id=$1",[t.h.userId])).rejects.toMatchObject({code:"23514"});
    await expect(database.query("update designer_order_intents set expires_at=expires_at+interval '1 hour' where user_id=$1",[t.h.userId])).rejects.toMatchObject({code:"23514"});
    await expect(database.query("delete from designer_order_intents where user_id=$1",[t.h.userId])).rejects.toMatchObject({code:"23514"});
  });
  it("expires unsubmitted payloads but finds an authoritative order before applying expiry", async()=>{
    const a=await assemblySetup(),b=await assemblySetup();
    for(const t of [a,b])await createDesignerOrderIntentsService(database,t.h.object.storage).prepare(submissionPrincipal(t.h.userId),t.input,t.input.idempotencyKey);
    const order=await b.create(),rollback=Error("restore isolated clock");
    await expect(database.run(async tx=>{
      await tx.query("create or replace function designer_order_intent_now() returns timestamptz language sql volatile as $$ select clock_timestamp()+interval '31 minutes' $$");
      const expired=await createDesignerOrderIntentsService(scoped(tx),a.h.object.storage).commit(submissionPrincipal(a.h.userId),a.input.idempotencyKey,new AbortController().signal);
      expect(expired.state).toBe("expired");expect(expired.order).toBeNull();
      expect((await tx.query("select payload from designer_order_intents where user_id=$1",[a.h.userId])).rows[0]).toEqual({payload:null});
      const resolved=await createDesignerOrderIntentsService(scoped(tx),b.h.object.storage).inspect(submissionPrincipal(b.h.userId),b.input.idempotencyKey);
      expect(resolved).toMatchObject({state:"resolved",order:{orderId:order.orderId}});
      expect((await tx.query("select id from orders where user_id=$1",[a.h.userId])).rows).toHaveLength(0);
      throw rollback;
    })).rejects.toBe(rollback);
    expect((await a.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("rechecks the intent deadline after waiting for catalog locks before creating an order",async()=>{
    const t=await assemblySetup(),principal=submissionPrincipal(t.h.userId),service=createDesignerOrderIntentsService(database,t.h.object.storage);
    const intent=await database.run(async tx=>{
      await tx.query("create or replace function designer_order_intent_now() returns timestamptz language sql volatile as $$ select clock_timestamp()-interval '29 minutes 59 seconds' $$");
      const prepared=await createDesignerOrderIntentsService(scoped(tx),t.h.object.storage).prepare(principal,t.input,t.input.idempotencyKey);
      await tx.query("create or replace function designer_order_intent_now() returns timestamptz language sql volatile as $$ select clock_timestamp() $$");
      return prepared;
    });
    let release!:()=>void,ready!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{ready=resolve;});
    const holder=database.run(async tx=>{await tx.query("select id from products where id=$1 for update",[t.product]);ready();await gate;});
    await started;
    const pending=service.commit(principal,t.input.idempotencyKey,new AbortController().signal);
    const checked=expect(pending).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_INTENT_EXPIRED"});
    try{await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(intent.expiresAt)-Date.now()+100)));}finally{release();await holder;}
    await checked;
    expect((await service.inspect(principal,t.input.idempotencyKey))!.state).toBe("expired");
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("accepts only trusted consumer-domain submission identity and a strict request allowlist", async () => {
    const t=await assemblySetup(),service=createDesignerOrderSubmissionService(database,t.h.object.storage),principal=submissionPrincipal(t.h.userId);
    for (const accountDomain of ["store","platform",undefined] as const) {
      await expect(async()=>service.submit({...principal,accountDomain},t.input,t.input.idempotencyKey,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_CONSUMER_REQUIRED"});
      await expect(async()=>service.recover({...principal,accountDomain},t.input.idempotencyKey)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_CONSUMER_REQUIRED"});
    }
    for (const body of [{...t.input,userId:t.h.foreign},{...t.input,price:0},{...t.input,lines:t.lines.map(line=>({...line,creationId:randomUUID()}))}]) {
      await expect(async()=>service.submit(principal,body,t.input.idempotencyKey,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_SUBMISSION_INPUT_INVALID"});
    }
    await expect(async()=>service.submit(principal,t.input,randomUUID(),new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_IDEMPOTENCY_KEY_MISMATCH"});
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("requires a complete owned address for first submission but replays after address deletion", async () => {
    const t=await assemblySetup(),service=createDesignerOrderSubmissionService(database,t.h.object.storage),principal=submissionPrincipal(t.h.userId);
    await expect(async()=>service.submit(principal,{...t.input,addressId:null},t.input.idempotencyKey,new AbortController().signal)).rejects.toThrow();
    await expect(database.query("update addresses set detail='' where id=$1",[t.input.addressId])).rejects.toMatchObject({code:"23514"});
    await database.query("update addresses set detail=chr(9) where id=$1",[t.input.addressId]);
    await expect(service.submit(principal,t.input,t.input.idempotencyKey,new AbortController().signal)).rejects.toMatchObject({code:"ADDRESS_INPUT_INVALID"});
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
    await database.query("update addresses set detail='synthetic' where id=$1",[t.input.addressId]);
    const created=await service.submit(principal,t.input,t.input.idempotencyKey,new AbortController().signal);
    await database.query("delete from addresses where id=$1",[t.input.addressId]);
    expect(await service.submit(principal,t.input,t.input.idempotencyKey,new AbortController().signal)).toMatchObject({orderId:created.orderId,replayed:true});
    expect(await service.recover(principal,t.input.idempotencyKey)).toEqual({state:"committed",order:{orderId:created.orderId,orderNo:created.orderNo,status:"pending_payment",paymentStatus:"unpaid"}});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("recovers only the current active account's committed receipt and returns no design or address payload", async () => {
    const t=await assemblySetup(),service=createDesignerOrderSubmissionService(database,t.h.object.storage),principal=submissionPrincipal(t.h.userId);
    await service.submit(principal,t.input,t.input.idempotencyKey,new AbortController().signal); // Response intentionally discarded.
    expect(await service.recover(submissionPrincipal(t.h.foreign),t.input.idempotencyKey)).toEqual({state:"unresolved",order:null});
    await database.query("update orders set status='paid',payment_status='paid' where user_id=$1",[t.h.userId]);
    const found=await service.recover(principal,t.input.idempotencyKey);
    expect(found.state).toBe("committed"); expect(Object.keys(found.order!).sort()).toEqual(["orderId","orderNo","paymentStatus","status"]);
    expect(found.order).toMatchObject({status:"paid",paymentStatus:"paid"});
    await database.query("update profiles set account_status='deletion_scheduled' where id=$1",[t.h.userId]);
    await expect(service.recover(principal,t.input.idempotencyKey)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_OWNER_UNAVAILABLE"});
  });
  it.each(["store","platform"])("rejects a claimed consumer principal whose persisted domain is %s", async domain => {
    const t=await assemblySetup(),service=createDesignerOrderSubmissionService(database,t.h.object.storage),actor=randomUUID(),principal=submissionPrincipal(actor);
    await database.query("insert into profiles(id,display_name,account_domain) values($1,'synthetic non-consumer',$2)",[actor,domain]);
    await expect(service.submit(principal,t.input,t.input.idempotencyKey,new AbortController().signal)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_OWNER_UNAVAILABLE"});
    await expect(service.recover(principal,t.input.idempotencyKey)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_OWNER_UNAVAILABLE"});
    expect((await t.state()).rows[0]).toEqual({orders:0,snapshots:0,movements:0,stock:5});
  });
  it("keeps recovery unresolved while submit is uncommitted and resolves the same key after commit", async () => {
    const t=await assemblySetup(),service=createDesignerOrderSubmissionService(database,t.h.object.storage),principal=submissionPrincipal(t.h.userId);
    let release!:()=>void,ready!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{ready=resolve;});
    const pending=database.run(async tx=>{
      await createDesignerOrderSubmissionService(scoped(tx),t.h.object.storage).submit(principal,t.input,t.input.idempotencyKey,new AbortController().signal);
      ready(); await gate;
    });
    await started;
    try { expect(await service.recover(principal,t.input.idempotencyKey)).toEqual({state:"unresolved",order:null}); }
    finally { release(); await pending; }
    expect((await service.recover(principal,t.input.idempotencyKey)).state).toBe("committed");
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("assembles one complete order and one aggregate stock movement under concurrent same-key retries", async () => {
    const t=await assemblySetup();
    const results=await Promise.all([t.create(),t.create({...t.input,lines:[...t.lines].reverse()}),t.create()]);
    expect(new Set(results.map(r=>r.orderId)).size).toBe(1); expect(results.filter(r=>!r.replayed)).toHaveLength(1);
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
    const order=(await database.query("select *,extract(epoch from payment_due_at-created_at)::int ttl from orders where id=$1",[results[0]!.orderId])).rows[0]!;
    expect(order.ttl).toBeGreaterThanOrEqual(1800); expect(order.ttl).toBeLessThan(1805);
    expect(order.address_snapshot).toMatchObject({recipient:"synthetic",detail:"synthetic address"});
    const quote=await createDesignerPurchaseQuoteRepository(database).quote(t.h.userId,t.lines[0]!);
    expect(order.subtotal).toBe(((quote.unitPriceMinor*3)/100).toFixed(2));
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId,t.choice.generationId);
    await database.query("update orders set status='paid',payment_status='paid' where id=$1",[results[0]!.orderId]);
    expect(await t.create()).toMatchObject({orderId:results[0]!.orderId,status:"paid",paymentStatus:"paid",replayed:true});
    expect((await database.query("select payment_due_at from orders where id=$1",[results[0]!.orderId])).rows[0]!.payment_due_at).toEqual(order.payment_due_at);
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("rejects changes to every fingerprint input and a legacy order key without repeating side effects", async () => {
    const t=await assemblySetup(); await t.create();
    const variants=[{...t.input,note:"different"},{...t.input,addressId:randomUUID()},
      ...["quantity","designVersionId","expectedQuoteVersion"].map(field=>({...t.input,lines:t.lines.map((line,i)=>i?line:{...line,[field]:field==="quantity"?2:field==="designVersionId"?randomUUID():"f".repeat(64)})}))];
    for (const input of variants) await expect(t.create(input)).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_IDEMPOTENCY_CONFLICT"});
    await database.query("update orders set metadata='{}' where user_id=$1",[t.h.userId]);
    await expect(t.create()).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_IDEMPOTENCY_CONFLICT"});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("permits only one of different-key orders competing for the same insufficient SKU", async () => {
    const t=await assemblySetup();
    const results=await Promise.allSettled([t.create(),t.create({...t.input,idempotencyKey:randomUUID()})]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:2});
  });
  it("serializes different buyers competing for the final SKU stock, even with the same key", async () => {
    const t=await assemblySetup(), other=await setup(true,{store:t.store,product:t.product});
    const version=await createDesignerPurchaseVersionRepository(database).capture(other.h.userId,other.choice);
    const line={designVersionId:version.designVersionId,variantId:t.variantId,quantity:3};
    const quote=await createDesignerPurchaseQuoteRepository(database).quote(other.h.userId,line);
    await createDesignerDeliveryJobsService(database,other.h.object.storage).stage(other.h.userId,version.designVersionId,new AbortController().signal);
    const results=await Promise.allSettled([t.create(),createDesignerOrderAssembly(database,other.h.object.storage).create(other.h.userId,
      {idempotencyKey:t.input.idempotencyKey,addressId:null,note:"",lines:[{...line,expectedQuoteVersion:quote.quoteVersion}]},new AbortController().signal)]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const rows=await database.query("select id,user_id from orders where user_id=any($1::uuid[])",[[t.h.userId,other.h.userId]]);
    expect(rows.rows).toHaveLength(1);
    expect((await database.query("select stock from product_variants where id=$1",[t.variantId])).rows[0]).toEqual({stock:2});
    expect((await database.query("select id from inventory_movements where source='checkout' and variant_id=$1",[t.variantId])).rows).toHaveLength(1);
  });
  it.each(["copy","inventory","caller","address"])("rolls back all assembly writes on %s failure", async fault => {
    const t=await assemblySetup(), before=(await t.state()).rows;
    const operation=database.run(async tx=>{
      const bound=scoped(tx);
      const injected: Database={...bound,query:(sql,params)=>sql.startsWith("insert into inventory_movements")?tx.query("select 1/0"):tx.query(sql,params),run:work=>work({query:(sql,params)=>sql.startsWith("insert into inventory_movements")?tx.query("select 1/0"):tx.query(sql,params)})};
      const reader=fault==="copy"?{storageIdentity:t.h.object.storage.storageIdentity,read:async()=>{throw Error("synthetic missing copy");}}:t.h.object.storage;
      await createDesignerOrderAssembly(fault==="inventory"?injected:bound,reader).create(t.h.userId,{...t.input,addressId:fault==="address"?randomUUID():t.input.addressId},new AbortController().signal);
      if(fault==="caller") throw Error("synthetic caller rollback");
    });
    await expect(operation).rejects.toThrow(); expect((await t.state()).rows).toEqual(before);
    expect((await database.query("select id from order_fulfillments where order_id in(select id from orders where user_id=$1)",[t.h.userId])).rows).toHaveLength(0);
    expect((await t.create()).replayed).toBe(false);
  });
  it("retains existing expiry and inventory restoration behavior without replay extending the deadline", async () => {
    const t=await assemblySetup(), created=await t.create();
    await database.query("update orders set payment_due_at=clock_timestamp()-interval '1 second' where id=$1",[created.orderId]);
    expect(await createPostgresCommerceRepository(database).expirePendingOrders(10,t.h.userId)).toBe(1);
    expect(await t.create()).toMatchObject({orderId:created.orderId,status:"cancelled",replayed:true});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:5});
    expect(await createPostgresCommerceRepository(database).expirePendingOrders(10,t.h.userId)).toBe(0);
  });
  it("automatically expires a 0138 design order with unresolved payment while preserving delivery snapshots", async () => {
    const t=await assemblySetup(), created=await t.create(), future=await assemblySetup(), futureOrder=await future.create();
    const payment=randomUUID(), fixture=createAlipayCandidateFixture();
    const deadline=(await database.query<{seconds:number}>("select extract(epoch from payment_due_at-created_at)::int seconds from orders where id=$1",[created.orderId])).rows[0];
    expect(deadline).toEqual({seconds:1800});
    await database.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) select $1::uuid,id,'alipay',$1::text,total,round(total*100)::bigint,'pending' from orders where id=$2",[payment,created.orderId]);
    await database.query("insert into payment_query_jobs(payment_id,order_id,status,attempt_count,max_attempts,last_error_code) values($1,$2,'dead_letter',8,8,'ALIPAY_ORDER_QUERY_UNCONFIRMED')",[payment,created.orderId]);
    const history=(await database.query("select * from payment_query_jobs where payment_id=$1",[payment])).rows;
    const snapshots=(await database.query("select * from designer_order_deliveries where order_id=$1 order by order_item_id",[created.orderId])).rows;
    await database.query("update orders set payment_due_at=clock_timestamp()-interval '1 second' where id=$1",[created.orderId]);
    const runtime=createAlipayServerRuntime({database,merchant:fixture.options,workerId:'designer-expiry-0138',pollMs:100,
      maintenance:createPostgresCommerceRepository(database),alerts:{deploymentScope:'synthetic-designer-expiry',providerCode:'unconfigured'},
      authenticate:async()=>{throw Error('No HTTP request expected');},readJsonBody:async()=>({}),send:()=>{}});
    try {
      runtime.startWorkers();
      await expect.poll(async()=>(await database.query("select status from orders where id=$1",[created.orderId])).rows[0]?.status,{timeout:5000}).toBe('cancelled');
      await expect.poll(()=>runtime.snapshot().workerReady,{timeout:5000}).toBe(true);
    } finally {await runtime.stop();}
    expect(await t.create()).toMatchObject({orderId:created.orderId,status:'cancelled',replayed:true});
    expect((await t.state()).rows[0]).toEqual({orders:1,snapshots:2,movements:1,stock:5});
    expect(await createPostgresCommerceRepository(database).expirePendingOrders(10,t.h.userId)).toBe(0);
    expect((await database.query("select * from designer_order_deliveries where order_id=$1 order by order_item_id",[created.orderId])).rows).toEqual(snapshots);
    expect((await database.query("select * from payment_query_jobs where payment_id=$1",[payment])).rows).toEqual(history);
    expect((await database.query("select status from orders where id=$1",[futureOrder.orderId])).rows[0]).toEqual({status:'pending_payment'});
    expect((await database.query("select count(*)::int n from order_lifecycle_events where order_id=$1 and event_type='pending_payment_expired'",[created.orderId])).rows[0]).toEqual({n:1});
    expect(fixture.calls).toEqual([]);
  });
  it("assembles base-product designs from two stores with separate fulfillments and no fictitious SKU deduction", async () => {
    const first=await setup(), second=await setup(); await configureRules(first.product); await configureRules(second.product);
    const versions=createDesignerPurchaseVersionRepository(database), a=await versions.capture(first.h.userId,first.choice);
    const session=(await first.service.create(first.h.userId,{idempotencyKey:randomUUID(),template:{id:second.product,title:"另一店铺",productType:"服装",productId:second.product},attributes:{}})).item;
    await first.service.turn(first.h.userId,session.id,{idempotencyKey:randomUUID(),expectedVersion:1,message:"蓝色夹克",attributes:{}});
    await first.service.runOnce();
    const generated=await first.service.generate(first.h.userId,session.id,{idempotencyKey:randomUUID(),expectedVersion:2,expectedPriceVersion:first.h.policies.creative.priceVersion});
    await first.h.runtime().scheduler.runOnce();
    const task=await first.h.runtime().service.get(first.h.userId,generated.item.id);
    const choice={generationId:task.id,...task.design!,idempotencyKey:randomUUID()};
    const confirmation=await createPostgresConfirmedDesignRepository(database).confirm(first.h.userId,choice);
    const b=await versions.capture(first.h.userId,{...choice,confirmationId:confirmation.confirmationId});
    const lines=await Promise.all([a,b].map(async version=>{
      const line={designVersionId:version.designVersionId,variantId:null,quantity:1};
      await createDesignerDeliveryJobsService(database,first.h.object.storage).stage(first.h.userId,version.designVersionId,new AbortController().signal);
      return {...line,expectedQuoteVersion:(await createDesignerPurchaseQuoteRepository(database).quote(first.h.userId,line)).quoteVersion};
    }));
    const result=await createDesignerOrderAssembly(database,first.h.object.storage).create(first.h.userId,{idempotencyKey:randomUUID(),addressId:null,note:"",lines},new AbortController().signal);
    expect((await database.query("select subtotal,shipping_fee,total from orders where id=$1",[result.orderId])).rows[0]).toEqual({subtotal:"22.50",shipping_fee:"5.00",total:"27.50"});
    expect((await database.query("select id from order_fulfillments where order_id=$1",[result.orderId])).rows).toHaveLength(2);
    expect((await database.query("select id from inventory_movements where reference_id=$1",[result.orderId])).rows).toHaveLength(0);
  });
  it("rejects another account's real address and source, and preserves the captured address on replay", async () => {
    const t=await assemblySetup(), addressId=randomUUID();
    await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'foreign','00000000001','foreign')",[addressId,t.h.foreign]);
    await expect(t.create({...t.input,addressId})).rejects.toMatchObject({code:"AI_DESIGNER_ORDER_ADDRESS_UNAVAILABLE"});
    await expect(createDesignerOrderAssembly(database,t.h.object.storage).create(t.h.foreign,{...t.input,addressId:null},new AbortController().signal)).rejects.toThrow();
    const created=await t.create();
    await database.query("update addresses set detail='changed' where id=$1",[t.input.addressId]);
    expect((await t.create()).replayed).toBe(true);
    expect((await database.query("select address_snapshot from orders where id=$1",[created.orderId])).rows[0]!.address_snapshot).toMatchObject({detail:"synthetic address"});
  });
  it("binds exact order items to independently verified design snapshots and replays without rewriting", async () => {
    const t = await orderBindingSetup(), first = await t.bind(), before = (await t.rows()).rows;
    expect(first.items).toHaveLength(2); expect(first.items.every(item => !item.replayed)).toBe(true);
    expect((await t.bind()).items.every(item => item.replayed)).toBe(true);
    expect((await t.rows()).rows).toEqual(before);
    for (const row of before) {
      const snapshot = JSON.parse(String(row.snapshot_json));
      expect(snapshot.source.userId).toBe(t.h.userId); expect(snapshot.quote.designVersionId).toBe(row.design_version_id);
      expect(snapshot.copy.objectKey).toContain("designer-delivery-copies/");
      expect(createHash("sha256").update(String(row.snapshot_json)).digest("hex")).toBe(row.snapshot_sha256);
    }
  });
  it.each(["amount", "design", "foreign-owner", "non-pending"])("rejects an order binding mismatch: %s", async fault => {
    const t = await orderBindingSetup();
    if (fault === "amount") await database.query("update order_items set unit_price=0 where id=$1",[t.lines[0]!.orderItemId]);
    if (fault === "design") await database.query("update order_items set customization='{}'::jsonb where id=$1",[t.lines[0]!.orderItemId]);
    if (fault === "non-pending") await database.query("update orders set status='cancelled' where id=$1",[t.orderId]);
    const pending = fault === "foreign-owner" ? createDesignerOrderDeliveriesRepository(database,t.h.object.storage).bind(t.h.foreign,t.orderId,t.lines,new AbortController().signal) : t.bind();
    await expect(pending).rejects.toThrow(); expect((await t.rows()).rows).toHaveLength(0);
  });
  it("freezes bound financial and fulfillment facts while permitting payment transitions", async () => {
    const t = await orderBindingSetup(); await t.bind();
    await expect(database.query("update orders set total=0 where id=$1",[t.orderId])).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("update order_items set quantity=3 where id=$1",[t.lines[0]!.orderItemId])).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("update order_fulfillments set subtotal=0 where order_id=$1",[t.orderId])).rejects.toMatchObject({ code:"23514" });
    await database.query("update orders set payment_status='paid' where id=$1",[t.orderId]);
    expect((await t.rows()).rows).toHaveLength(2);
  });
  async function incomingOrderWrites() {
    const target = await orderBindingSetup(), donor = await orderBindingSetup();
    const fulfillment = async (orderId: string) => (await database.query<{ id: string }>("select id from order_fulfillments where order_id=$1",[orderId])).rows[0]!.id;
    const targetFulfillment = await fulfillment(target.orderId), donorFulfillment = randomUUID(), emptyStore = randomUUID();
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'synthetic empty',$3,'merchant','active')",[emptyStore,donor.h.foreign,emptyStore]);
    await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,subtotal) values($1,$2,$3,'synthetic empty',0)",[donorFulfillment,donor.orderId,emptyStore]);
    return { target, donor, targetFulfillment, writes: [
      { sql:"update order_items set order_id=$1,fulfillment_id=$2,store_id=$4 where id=$3", params:[target.orderId,targetFulfillment,donor.lines[0]!.orderItemId,target.store] },
      { sql:"update order_fulfillments set order_id=$1 where id=$2", params:[target.orderId,donorFulfillment] },
      { sql:"insert into order_fulfillments(id,order_id,store_id,store_name,subtotal) values($1,$2,$3,'synthetic',0)", params:[randomUUID(),target.orderId,donor.store] },
      { sql:"insert into order_items(id,order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,'synthetic',0,1,0,$5)", params:[randomUUID(),target.orderId,targetFulfillment,target.store,randomUUID()] },
    ] };
  }
  it("rejects moves into and out of bound orders and new fulfillments, preserving unbound assembly and nullable product references", async () => {
    const t = await incomingOrderWrites();
    // All incoming operations remain valid before binding (rolled back individually).
    const rollback = Error("unbound write probe");
    for (const write of t.writes) await expect(database.run(async tx => { await tx.query(write.sql,write.params); throw rollback; })).rejects.toBe(rollback);
    await t.target.bind();
    for (const write of t.writes) await expect(database.query(write.sql,write.params)).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("update order_items set order_id=$1 where id=$2",[t.donor.orderId,t.target.lines[0]!.orderItemId])).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("update order_fulfillments set order_id=$1 where order_id=$2",[t.donor.orderId,t.target.orderId])).rejects.toMatchObject({ code:"23514" });
    await database.query("update order_items set product_id=null,variant_id=null where order_id=$1",[t.target.orderId]);
    expect((await t.target.rows()).rows).toHaveLength(2);
  });
  it.each([false,true])("rejects independent fulfillment references and store mismatches with bound=%s", async bound => {
    const t = await incomingOrderWrites(); if (bound) await t.target.bind();
    await expect(database.query("update order_items set fulfillment_id=$1 where id=$2",[t.targetFulfillment,t.donor.lines[0]!.orderItemId])).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("insert into order_items(id,order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,'synthetic',0,1,0,$5)",[randomUUID(),t.donor.orderId,t.targetFulfillment,t.donor.store,randomUUID()])).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("update order_items set store_id=$1 where id=$2",[t.donor.store,t.target.lines[0]!.orderItemId])).rejects.toMatchObject({ code:"23514" });
    expect((await database.query("select id from order_items where fulfillment_id=$1",[t.targetFulfillment])).rows).toHaveLength(2);
  });
  it("prevents moving a populated unbound fulfillment independently of its item identities", async () => {
    const t = await incomingOrderWrites();
    await expect(database.query("update order_fulfillments set order_id=$1 where id=(select fulfillment_id from order_items where id=$2)",[t.target.orderId,t.donor.lines[0]!.orderItemId])).rejects.toMatchObject({ code:"23503" });
  });
  it("rejects preexisting foreign-order items hidden under the target fulfillment", async () => {
    expect((await database.query("select convalidated from pg_constraint where conname='designer_item_fulfillment_identity'")).rows[0]).toEqual({ convalidated:false });
    for (const t of [legacyTarget,legacyDonor]) {
      await expect(t.bind()).rejects.toMatchObject({ code:"AI_DESIGNER_ORDER_DELIVERY_BINDING_CONFLICT" });
      expect((await t.rows()).rows).toHaveLength(0);
    }
  });
  it("preserves ordinary unbound order/fulfillment cascades and actual product/variant SET NULL deletes", async () => {
    const t = await orderBindingSetup(), product = randomUUID(), variant = randomUUID();
    await database.query("insert into products(id,store_id,category_id,name,category,base_price,status) select $1,store_id,category_id,'synthetic deletable',category,10,'active' from products where id=$2",[product,t.product]);
    await database.query("insert into product_variants(id,product_id,name,price) values($1,$2,'synthetic',10)",[variant,product]);
    await database.query("update order_items set product_id=$1,variant_id=$2 where order_id=$3",[product,variant,t.orderId]);
    await database.query("delete from product_variants where id=$1",[variant]);
    expect((await database.query("select variant_id from order_items where order_id=$1",[t.orderId])).rows.every(row => row.variant_id === null)).toBe(true);
    await database.query("delete from products where id=$1",[product]);
    expect((await database.query("select product_id from order_items where order_id=$1",[t.orderId])).rows.every(row => row.product_id === null)).toBe(true);
    await database.query("delete from order_fulfillments where order_id=$1",[t.orderId]);
    expect((await database.query("select id from order_items where order_id=$1",[t.orderId])).rows).toHaveLength(0);
    const second = await orderBindingSetup();
    await database.query("delete from orders where id=$1",[second.orderId]);
    expect((await database.query("select id from order_items where order_id=$1 union all select id from order_fulfillments where order_id=$1",[second.orderId])).rows).toHaveLength(0);
  });
  it.each(["insert","update"])("rejects a mismatched fulfillment %s after waiting for binding", async operation => {
    const t = await incomingOrderWrites();
    let release!: () => void, ready!: () => void;
    const gate = new Promise<void>(resolve => { release=resolve; }), started = new Promise<void>(resolve => { ready=resolve; });
    const holder = database.run(async tx => {
      await createDesignerOrderDeliveriesRepository(scoped(tx),t.target.h.object.storage).bind(t.target.h.userId,t.target.orderId,t.target.lines,new AbortController().signal);
      ready(); await gate;
    });
    await started; let pid=0;
    const pending = database.run(async tx => {
      pid=(await tx.query<{ pid:number }>("select pg_backend_pid() pid")).rows[0]!.pid;
      return operation === "update"
        ? tx.query("update order_items set fulfillment_id=$1 where id=$2",[t.targetFulfillment,t.donor.lines[0]!.orderItemId])
        : tx.query("insert into order_items(id,order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,'synthetic',0,1,0,$5)",[randomUUID(),t.donor.orderId,t.targetFulfillment,t.donor.store,randomUUID()]);
    });
    const checked = expect(pending).rejects.toMatchObject({ code:"23514" });
    try {
      let blocked=false;
      for (let attempt=0; attempt<100; attempt++) {
        if (pid && (await database.query<{ blocked:boolean }>("select cardinality(pg_blocking_pids($1))>0 blocked",[pid])).rows[0]!.blocked) { blocked=true; break; }
        await new Promise(resolve => setTimeout(resolve,10));
      }
      expect(blocked).toBe(true);
    } finally { release(); await holder; }
    await checked;
    expect((await database.query("select id from order_items where fulfillment_id=$1",[t.targetFulfillment])).rows).toHaveLength(2);
  });
  it.each([0,1,2,3])("rechecks incoming write %s after waiting for a binding transaction to commit", async index => {
    const t = await incomingOrderWrites(), write = t.writes[index]!;
    let release!: () => void, ready!: () => void;
    const gate = new Promise<void>(resolve => { release=resolve; }), started = new Promise<void>(resolve => { ready=resolve; });
    const holder = database.run(async tx => {
      await createDesignerOrderDeliveriesRepository(scoped(tx),t.target.h.object.storage).bind(t.target.h.userId,t.target.orderId,t.target.lines,new AbortController().signal);
      ready(); await gate;
    });
    await started;
    let pid = 0;
    const pending = database.run(async tx => { pid=(await tx.query<{ pid:number }>("select pg_backend_pid() pid")).rows[0]!.pid; return tx.query(write.sql,write.params); });
    const checked = expect(pending).rejects.toMatchObject({ code:"23514" });
    try {
      let blocked = false;
      for (let attempt=0; attempt<100; attempt++) {
        if (pid && (await database.query<{ blocked:boolean }>("select cardinality(pg_blocking_pids($1))>0 blocked",[pid])).rows[0]!.blocked) { blocked=true; break; }
        await new Promise(resolve => setTimeout(resolve,10));
      }
      expect(blocked).toBe(true);
    } finally { release(); await holder; }
    await checked;
    expect((await t.target.rows()).rows).toHaveLength(2);
  });
  it.each([0,1,2,3])("rejects binding after earlier incoming write %s commits while binding waits", async index => {
    const t = await incomingOrderWrites(), write = t.writes[index]!;
    let release!: () => void, ready!: () => void;
    const gate = new Promise<void>(resolve => { release=resolve; }), started = new Promise<void>(resolve => { ready=resolve; });
    const holder = database.run(async tx => { await tx.query(write.sql,write.params); ready(); await gate; });
    await started;
    let pid = 0;
    const pending = database.run(async tx => {
      pid=(await tx.query<{ pid:number }>("select pg_backend_pid() pid")).rows[0]!.pid;
      return createDesignerOrderDeliveriesRepository(scoped(tx),t.target.h.object.storage).bind(t.target.h.userId,t.target.orderId,t.target.lines,new AbortController().signal);
    });
    const checked = expect(pending).rejects.toThrow();
    try {
      let blocked = false;
      for (let attempt=0; attempt<100; attempt++) {
        if (pid && (await database.query<{ blocked:boolean }>("select cardinality(pg_blocking_pids($1))>0 blocked",[pid])).rows[0]!.blocked) { blocked=true; break; }
        await new Promise(resolve => setTimeout(resolve,10));
      }
      expect(blocked).toBe(true);
    } finally { release(); await holder; }
    await checked; expect((await t.target.rows()).rows).toHaveLength(0);
  });
  it("does not trust staged state when actual destination bytes are missing, and rolls back earlier snapshots", async () => {
    const t = await orderBindingSetup(), second = t.lines[1]!;
    const key = [...t.h.object.objects.keys()].find(key => key.includes(`designer-delivery-copies/${t.h.userId}/${second.designVersionId}/`))!;
    t.h.object.objects.delete(key);
    await expect(t.bind()).rejects.toThrow(); expect((await t.rows()).rows).toHaveLength(0);
  });
  it("preserves immutable order snapshots and independent bytes after source removal and account deletion status", async () => {
    const t = await orderBindingSetup(); await t.bind(); const before = (await t.rows()).rows;
    const snapshots = before.map(row => JSON.parse(String(row.snapshot_json)));
    for (const snapshot of snapshots) {
      await createPostgresPrivateResultRepository(database).revoke(t.h.userId,snapshot.source.generationId);
      await t.h.object.storage.remove(snapshot.source.asset.objectKey,new AbortController().signal,snapshot.source.asset.storageIdentity);
    }
    await database.query("update profiles set account_status='deleted' where id=$1",[t.h.userId]);
    expect((await t.rows()).rows).toEqual(before);
    for (const snapshot of snapshots) expect((await t.h.object.storage.read(snapshot.copy.objectKey,{ signal:new AbortController().signal,maxBytes:snapshot.copy.byteLength,storageIdentity:snapshot.copy.storageIdentity })).length).toBe(snapshot.copy.byteLength);
    await expect(database.query("update designer_order_deliveries set snapshot_json='{}' where order_id=$1",[t.orderId])).rejects.toMatchObject({ code:"23514" });
    await expect(database.query("delete from orders where id=$1",[t.orderId])).rejects.toMatchObject({ code:"23503" });
    await expect(t.bind()).rejects.toThrow();
  });
  it("rolls back every binding with the caller transaction and exposes no table rows to a non-bypass reader", async () => {
    const t = await orderBindingSetup(), rollback = Error("synthetic binding rollback");
    await expect(database.run(async tx => {
      await createDesignerOrderDeliveriesRepository(scoped(tx),t.h.object.storage).bind(t.h.userId,t.orderId,t.lines,new AbortController().signal);
      throw rollback;
    })).rejects.toBe(rollback);
    expect((await t.rows()).rows).toHaveLength(0); await t.bind();
    const role = `delivery_snapshot_${randomUUID().replaceAll("-","")}`;
    await database.query(`create role ${role} nologin nosuperuser nobypassrls`);
    try {
      await database.query(`grant select on designer_order_deliveries to ${role}`);
      const visible = await database.run(async tx => { await tx.query(`set local role ${role}`); await tx.query("select set_config('app.account_id',$1,true)",[t.h.userId]); return tx.query("select order_item_id from designer_order_deliveries"); });
      expect(visible.rows).toHaveLength(0);
    } finally { await database.query(`drop owned by ${role}`); await database.query(`drop role ${role}`); }
  });

  it("enforces owner and revocation policies for a database role without RLS bypass", async () => {
    const t = await setup(), receipt = await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, t.choice);
    const role = `purchase_reader_${randomUUID().replaceAll("-", "")}`;
    await database.query(`create role ${role} nologin nosuperuser nobypassrls`);
    try {
      await database.query(`grant select on designer_purchase_versions,profiles,ai_private_results to ${role}`);
      const read = (user: string) => database.run(async tx => {
        await tx.query(`set local role ${role}`);
        await tx.query("select set_config('app.account_id',$1,true)", [user]);
        return (await tx.query("select id from designer_purchase_versions where id=$1", [receipt.designVersionId])).rows;
      });
      expect(await read(t.h.userId)).toHaveLength(1);
      expect(await read(t.h.foreign)).toHaveLength(0);
      await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
      expect(await read(t.h.userId)).toHaveLength(0);
    } finally {
      await database.query(`drop owned by ${role}`);
      await database.query(`drop role ${role}`);
    }
  });

  it("designer cart requires its explicit schema and never installs it during a request", async () => {
    const t = await checkoutSetup(), service = createDesignerPurchaseService(database), signal = new AbortController().signal;
    await expect(service.cart(submissionPrincipal(t.h.userId), { operation: "list" }, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED" });
    expect((await database.query("select to_regnamespace('designer_cart') present")).rows[0]?.present).toBeNull();
    await installDesignerCart(database); await installDesignerCart(database);
  });
  it("designer cart preserves distinct designs, replays adds, and does not reserve or order", async () => {
    await installDesignerCart(database);
    const t = await checkoutSetup(), service = createDesignerPurchaseService(database), signal = new AbortController().signal, principal = submissionPrincipal(t.h.userId);
    const before = (await database.query("select (select count(*) from orders)::int orders,(select count(*) from cart_items)::int ordinary,(select stock from product_variants where id=$1) stock", [t.variantId])).rows;
    const input = { operation: "add", ...t.lines[0], idempotencyKey: randomUUID() };
    const first = await service.cart(principal, input, signal);
    expect(await service.cart(principal, input, signal)).toEqual(first);
    expect(await service.cart(principal, { ...input, idempotencyKey: randomUUID() }, signal)).toEqual(first);
    await service.cart(principal, { operation: "add", ...t.lines[1], idempotencyKey: randomUUID() }, signal);
    const cart = await service.cart(principal, { operation: "list" }, signal) as { items: { designVersionId: string; quantity: number }[] };
    expect(cart.items).toHaveLength(2); expect(new Set(cart.items.map(item => item.designVersionId)).size).toBe(2);
    expect(await service.cart(submissionPrincipal(t.h.foreign), { operation: "list" }, signal)).toEqual({ items: [] });
    await expect(service.cart(principal, { ...input, quantity: 2 }, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_CART_IDEMPOTENCY_CONFLICT" });
    expect((await database.query("select (select count(*) from orders)::int orders,(select count(*) from cart_items)::int ordinary,(select stock from product_variants where id=$1) stock", [t.variantId])).rows).toEqual(before);
    expect(await service.product(principal, t.choice, signal)).toMatchObject({ context: { designVersionId: t.version.designVersionId }, product: { name: "原商品", storeName: "原店铺" } });
  });
  it("designer cart rejects stale prices, foreign or revoked designs and fenced removals", async () => {
    await installDesignerCart(database);
    const t = await checkoutSetup(), service = createDesignerPurchaseService(database), signal = new AbortController().signal, principal = submissionPrincipal(t.h.userId);
    const input = { operation: "add", ...t.lines[0], idempotencyKey: randomUUID() };
    await expect(service.cart(principal, { ...input, expectedQuoteVersion: "0".repeat(64) }, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_CART_QUOTE_CHANGED" });
    await expect(service.cart(submissionPrincipal(t.h.foreign), input, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_VERSION_UNAVAILABLE" });
    const item = await service.cart(principal, input, signal) as { id: string; revision: string };
    const removal = { operation: "remove", ...item, idempotencyKey: randomUUID() };
    await expect(service.cart(principal, { ...removal, revision: randomUUID() }, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_CART_VERSION_CONFLICT" });
    expect(await service.cart(submissionPrincipal(t.h.foreign), removal, signal)).toEqual({ removed: true });
    expect((await service.cart(principal, { operation: "list" }, signal) as { items: unknown[] }).items).toHaveLength(1);
    expect(await service.cart(principal, removal, signal)).toEqual({ removed: true });
    expect(await service.cart(principal, removal, signal)).toEqual({ removed: true });
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(service.cart(principal, { ...input, idempotencyKey: randomUUID() }, signal)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  });
  it("saved purchase retains immutable versions and completes a private order after original expiry", async () => {
    // Legacy version captured before retention; replay must keep its original fingerprint.
    const legacy = await jobSetup(), versions = createDesignerPurchaseVersionRepository(database);
    const snapshot = await versions.resolve(legacy.h.userId, legacy.version.designVersionId);
    await installSavedWorkRetentionSchema(database); await installSavedWorkPurchaseSchema(database); await installSavedWorkPurchaseSchema(database);
    await createPostgresConfirmedDesignRepository(database).confirm(legacy.h.userId, { ...legacy.choice, idempotencyKey: randomUUID() });
    expect(await versions.capture(legacy.h.userId, legacy.choice)).toMatchObject({ designVersionId: legacy.version.designVersionId, sourceSha256: snapshot.sourceSha256 });
    const t = await setup(true, undefined, 7000); await configureRules(t.product);
    const version = await versions.capture(t.h.userId, t.choice), source = await versions.resolve(t.h.userId, version.designVersionId);
    expect(source.authorizedUntil).toBe(SAVED_WORK_EXPIRY);
    expect(source.source.asset.expiresAt).not.toBe(SAVED_WORK_EXPIRY);
    const wait = Math.max(0, Date.parse(source.source.asset.expiresAt) - Date.now()); expect(wait).toBeLessThan(8000);
    await new Promise(resolve => setTimeout(resolve, wait + 80));
    const signal = new AbortController().signal;
    const quote = await createDesignerPurchaseQuoteRepository(database).quote(t.h.userId, { designVersionId: version.designVersionId, variantId: null, quantity: 1 });
    const addressId = randomUUID(); await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','00000000000','synthetic address')", [addressId, t.h.userId]);
    const input = { idempotencyKey: randomUUID(), addressId, note: "", lines: [{ designVersionId: version.designVersionId, variantId: null, quantity: 1, expectedQuoteVersion: quote.quoteVersion }] };
    const jobs = createDesignerDeliveryJobsService(database, t.h.object.storage);
    const service = createDesignerOrderIntentsService(database, t.h.object.storage, { stageDelivery: (user, version, signal) => jobs.stage(user, version, signal) }), principal = submissionPrincipal(t.h.userId);
    await service.prepare(principal, input, input.idempotencyKey);
    expect(await service.commit(principal, input.idempotencyKey, signal)).toMatchObject({ state: "resolved", order: { status: "pending_payment", paymentStatus: "unpaid" } });
    expect((await database.query("select source_sha256 from designer_purchase_versions where id=$1", [version.designVersionId])).rows[0]?.source_sha256).toBe(source.sourceSha256);
    await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
    await expect(versions.resolve(t.h.userId, version.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  }, 30000);

  describe("order invalidation", () => {
    const signal = () => new AbortController().signal;
    const rollback = Error("rollback isolated invalidation mutation");
    async function preparedSetup() {
      const t = await assemblySetup(), principal = submissionPrincipal(t.h.userId), service = createDesignerOrderIntentsService(database, t.h.object.storage);
      await service.prepare(principal, t.input, t.input.idempotencyKey);
      return { ...t, principal, service };
    }
    function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
    async function changePrice(t: Awaited<ReturnType<typeof preparedSetup>>) {
      await configureRules(t.product, { version: 1, mode: "fixed", fee_minor: 300, scope: "new merchant price" });
    }
    async function withRuntimeClient(t: Awaited<ReturnType<typeof preparedSetup>>, work: (client: ReturnType<typeof createDesignerOrderClient>) => Promise<void>) {
      const runtime = await createDesignerOrderRuntimeCandidate({ environment: runtimeEnvironment(t.h.object.storage.storageIdentity),
        openResources: async () => ({ database, reader: t.h.object.storage, authenticate: async () => t.principal, preflight: async () => {}, close: async () => {} }) });
      if (!runtime) throw Error("Expected synthetic runtime");
      const http = createServer((req, res) => { void (async () => { for (const route of runtime.routes) if (await route({ req, res, url: new URL(req.url!, "http://localhost") })) return; res.statusCode = 404; res.end(); })(); });
      await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
      try {
        const api = createMobileApiClient({ configuration: { status: "configured", baseUrl: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, timeoutMs: 12000 },
          metadata: { platform: "web", version: "synthetic-invalidation" }, sessionProvider: {
            readAccessSession: async () => ({ accessToken: "synthetic", sessionBinding: t.h.userId }), recoverAccessSession: async () => null,
          } });
        await work(createDesignerOrderClient(api, () => {}));
      } finally { await runtime.close(); http.closeAllConnections(); await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve())); }
    }
    it("requires the explicit overlay and rejects baseline drift without changing the historical ledger", async () => {
      const t = await preparedSetup(), before = (await database.query("select * from app_schema_migrations order by id")).rows;
      await expect(t.service.invalidate(t.principal, t.input.idempotencyKey, signal())).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED", statusCode: 503 });
      await withRuntimeClient(t, async client => {
        await expect(client.invalidate(t.input.idempotencyKey)).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED", status: 503 });
      });
      expect(await t.service.inspect(t.principal, t.input.idempotencyKey)).toMatchObject({ state: "prepared" });
      await expect(database.run(async tx => {
        await tx.query("create or replace function guard_designer_order_intent() returns trigger language plpgsql as $$ begin return new; end $$");
        await expect(installDesignerOrderInvalidationSchema(scoped(tx))).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED" });
        expect((await tx.query("select to_regnamespace('designer_order_invalidation') present")).rows[0]?.present).toBeNull();
        throw rollback;
      })).rejects.toBe(rollback);
      await installDesignerOrderInvalidationSchema(database); await installDesignerOrderInvalidationSchema(database);
      await verifyDesignerOrderInvalidationSchema(database);
      expect((await database.query("select * from app_schema_migrations order by id")).rows).toEqual(before);
      expect(await t.service.invalidate(t.principal, t.input.idempotencyKey, signal())).toMatchObject({ state: "prepared", order: null });
    });
    it.each(["price", "stock", "address", "address-input"] as const)("terminates only the original %s-invalid request and permits a newly reviewed key", async fault => {
      const t = await preparedSetup(), key = t.input.idempotencyKey;
      const original = (await database.query("select request_fingerprint,created_at,expires_at from designer_order_intents where user_id=$1", [t.h.userId])).rows[0];
      if (fault === "price") await changePrice(t);
      if (fault === "stock") await database.query("update product_variants set stock=0 where id=$1", [t.variantId]);
      if (fault === "address") await database.query("delete from addresses where id=$1", [t.input.addressId]);
      if (fault === "address-input") await database.query("update addresses set detail=chr(9) where id=$1", [t.input.addressId]);
      const ended = await t.service.invalidate(t.principal, key, signal());
      expect(ended).toMatchObject({ idempotencyKey: key, state: "invalidated", order: null });
      expect(await t.service.inspect(t.principal, key)).toEqual(ended);
      expect(await t.service.review(t.principal, key)).toEqual({ intent: ended, review: null });
      expect(await t.service.prepare(t.principal, t.input, key)).toEqual(ended);
      expect(await t.service.commit(t.principal, key, signal())).toEqual(ended);
      expect(await t.service.invalidate(t.principal, key, signal())).toEqual(ended);
      expect((await t.service.recent(t.principal)).items[0]).toMatchObject({ state: "invalidated", orderId: null });
      const row = (await database.query("select * from designer_order_intents where user_id=$1", [t.h.userId])).rows[0]!;
      expect(row).toMatchObject({ ...original, state: "invalidated", payload: null, order_id: null });
      expect(row.invalidated_at).toBeInstanceOf(Date);
      expect(row.invalidation_code).toBe(fault === "price" ? "AI_DESIGNER_PURCHASE_QUOTE_CHANGED" : fault === "stock" ? "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" : fault === "address" ? "AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE" : "ADDRESS_INPUT_INVALID");
      await expect(t.service.prepare(t.principal, { ...t.input, note: "changed" }, key)).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INTENT_KEY_CONFLICT" });
      expect((await t.state()).rows[0]).toMatchObject({ orders: 0, movements: 0, snapshots: 0 });
      await database.query("update product_variants set stock=5 where id=$1", [t.variantId]);
      const addressId = randomUUID(); await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','00000000000','new address')", [addressId, t.h.userId]);
      const quotes = createDesignerPurchaseQuoteRepository(database), lines = await Promise.all(t.lines.map(async line => ({ ...line, expectedQuoteVersion: (await quotes.quote(t.h.userId, line)).quoteVersion })));
      const next = { ...t.input, idempotencyKey: randomUUID(), addressId, lines };
      expect(await t.service.prepare(t.principal, next, next.idempotencyKey)).toMatchObject({ state: "prepared" });
      expect(await t.service.commit(t.principal, next.idempotencyKey, signal())).toMatchObject({ state: "resolved" });
      expect((await t.state()).rows[0]).toEqual({ orders: 1, snapshots: 2, movements: 1, stock: 2 });
    });
    it("keeps valid, aborted and unrecognized failures prepared without granting a new key", async () => {
      const t = await preparedSetup(), key = t.input.idempotencyKey;
      expect(await t.service.invalidate(t.principal, key, signal())).toMatchObject({ state: "prepared" });
      const stop = new AbortController(); stop.abort();
      await expect(t.service.invalidate(t.principal, key, stop.signal)).rejects.toThrow();
      await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
      await expect(t.service.invalidate(t.principal, key, signal())).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
      expect(await t.service.inspect(t.principal, key)).toMatchObject({ state: "prepared" });
      expect((await database.query("select payload is not null present,invalidation_code,invalidated_at from designer_order_intents where user_id=$1", [t.h.userId])).rows[0]).toEqual({ present: true, invalidation_code: null, invalidated_at: null });
    });
    it("returns the original authoritative order before considering a now-invalid price or address", async () => {
      const t = await preparedSetup(), key = t.input.idempotencyKey, order = await t.create();
      await expect(database.query("update designer_order_intents set state='invalidated',payload=null,invalidation_code='AI_DESIGNER_PURCHASE_QUOTE_CHANGED' where user_id=$1", [t.h.userId]))
        .rejects.toMatchObject({ code: "23514", message: "DESIGNER_INTENT_INVALIDATION_CONFLICT" });
      await changePrice(t); await database.query("delete from addresses where id=$1", [t.input.addressId]);
      const result = await t.service.invalidate(t.principal, key, signal());
      expect(result).toMatchObject({ state: "resolved", order: { orderId: order.orderId } });
      expect(await t.service.invalidate(t.principal, key, signal())).toEqual(result);
      expect((await t.state()).rows[0]).toEqual({ orders: 1, snapshots: 2, movements: 1, stock: 2 });
    });
    it("prevents a commit already staging object IO from buying after invalidation", async () => {
      const t = await preparedSetup(), entered = deferred(), release = deferred();
      const stage = vi.fn(async () => { entered.resolve(); await release.promise; });
      const service = createDesignerOrderIntentsService(database, t.h.object.storage, { stageDelivery: stage });
      const pending = service.commit(t.principal, t.input.idempotencyKey, signal());
      await entered.promise;
      try { await changePrice(t); expect(await service.invalidate(t.principal, t.input.idempotencyKey, signal())).toMatchObject({ state: "invalidated" }); }
      finally { release.resolve(); }
      expect(await pending).toMatchObject({ state: "invalidated", order: null });
      expect((await t.state()).rows[0]).toEqual({ orders: 0, snapshots: 0, movements: 0, stock: 5 });
      const priorCalls = stage.mock.calls.length;
      expect(await service.commit(t.principal, t.input.idempotencyKey, signal())).toMatchObject({ state: "invalidated" });
      expect(stage).toHaveBeenCalledTimes(priorCalls);
    });
    it("serializes a waiting invalidation behind a committing transaction and returns its order", async () => {
      const t = await preparedSetup(), entered = deferred(), release = deferred();
      const committing = database.run(async tx => {
        const result = await createDesignerOrderIntentsService(scoped(tx), t.h.object.storage).commit(t.principal, t.input.idempotencyKey, signal());
        entered.resolve(); await release.promise; return result;
      });
      await entered.promise;
      let complete = false;
      const invalidating = t.service.invalidate(t.principal, t.input.idempotencyKey, signal()).then(value => { complete = true; return value; });
      try { await new Promise(resolve => setTimeout(resolve, 40)); expect(complete).toBe(false); }
      finally { release.resolve(); }
      expect(await invalidating).toEqual(await committing);
      expect((await t.state()).rows[0]).toEqual({ orders: 1, snapshots: 2, movements: 1, stock: 2 });
    });
    it("serializes a waiting old commit behind the terminal transaction without reactivating the intent", async () => {
      const t = await preparedSetup(), entered = deferred(), release = deferred(); await changePrice(t);
      const invalidating = database.run(async tx => {
        const result = await createDesignerOrderIntentsService(scoped(tx), t.h.object.storage).invalidate(t.principal, t.input.idempotencyKey, signal());
        entered.resolve(); await release.promise; return result;
      });
      await entered.promise;
      let complete = false;
      const committing = t.service.commit(t.principal, t.input.idempotencyKey, signal()).then(value => { complete = true; return value; });
      try { await new Promise(resolve => setTimeout(resolve, 40)); expect(complete).toBe(false); }
      finally { release.resolve(); }
      expect(await committing).toEqual(await invalidating);
      expect(await t.service.prepare(t.principal, t.input, t.input.idempotencyKey)).toMatchObject({ state: "invalidated" });
      expect((await t.state()).rows[0]).toEqual({ orders: 0, snapshots: 0, movements: 0, stock: 5 });
    });
    it("blocks direct old assembly and identity updates even with restored valid selection", async () => {
      const t = await preparedSetup(), key = t.input.idempotencyKey;
      await database.query("update product_variants set stock=0 where id=$1", [t.variantId]);
      await t.service.invalidate(t.principal, key, signal()); await database.query("update product_variants set stock=5 where id=$1", [t.variantId]);
      await expect(t.create()).rejects.toMatchObject({ code: "23514", message: "DESIGNER_INTENT_INVALIDATED" });
      const other = await t.create({ ...t.input, idempotencyKey: randomUUID() });
      await expect(database.query("update orders set idempotency_key=$2 where id=$1", [other.orderId, key])).rejects.toMatchObject({ code: "23514", message: "DESIGNER_INTENT_INVALIDATED" });
      expect((await t.state()).rows[0]).toEqual({ orders: 1, snapshots: 2, movements: 1, stock: 2 });
    });
    it("rejects an obsolete repeatable-read transaction instead of letting its prepared snapshot create an order", async () => {
      const t = await preparedSetup(), entered = deferred(), release = deferred();
      const old = database.run(async tx => {
        await tx.query("set transaction isolation level repeatable read");
        expect((await tx.query("select state from designer_order_intents where user_id=$1", [t.h.userId])).rows[0]?.state).toBe("prepared");
        entered.resolve(); await release.promise;
        return tx.query("insert into orders(id,order_no,user_id,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint) values($1,$2,$3,1,0,1,$4,$5)",
          [randomUUID(), randomUUID(), t.h.userId, t.input.idempotencyKey, "0".repeat(64)]);
      });
      const rejectedOld = expect(old).rejects.toMatchObject({ code: "23514", message: "DESIGNER_INTENT_ISOLATION_REQUIRED" }); await entered.promise;
      try { await database.query("delete from addresses where id=$1", [t.input.addressId]); await t.service.invalidate(t.principal, t.input.idempotencyKey, signal()); }
      finally { release.resolve(); }
      await rejectedOld;
      expect((await t.state()).rows[0]).toEqual({ orders: 0, snapshots: 0, movements: 0, stock: 5 });
    });
    it("checks current consumer ownership before missing and repeated invalidations", async () => {
      const t = await preparedSetup(), key = t.input.idempotencyKey;
      await expect(t.service.invalidate(submissionPrincipal(t.h.foreign), key, signal())).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INTENT_NOT_FOUND" });
      await expect(t.service.invalidate(t.principal, randomUUID(), signal())).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INTENT_NOT_FOUND" });
      await expect(async () => t.service.invalidate({ ...t.principal, accountDomain: "store" }, key, signal())).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_CONSUMER_REQUIRED" });
      await changePrice(t); await t.service.invalidate(t.principal, key, signal());
      await database.query("update profiles set account_status='deletion_scheduled' where id=$1", [t.h.userId]);
      await expect(t.service.invalidate(t.principal, key, signal())).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_OWNER_UNAVAILABLE" });
    });
    it("rejects reverse stale-snapshot invalidation after another transaction creates the order", async () => {
      const t = await preparedSetup(), entered = deferred(), release = deferred();
      const old = database.run(async tx => {
        await tx.query("set transaction isolation level repeatable read");
        expect((await tx.query("select state from designer_order_intents where user_id=$1", [t.h.userId])).rows[0]?.state).toBe("prepared");
        entered.resolve(); await release.promise;
        await tx.query("update designer_order_intents set state='invalidated',payload=null,invalidation_code='AI_DESIGNER_PURCHASE_QUOTE_CHANGED' where user_id=$1", [t.h.userId]);
        throw Error("UNSAFE_STALE_SNAPSHOT_INVALIDATION_ACCEPTED");
      });
      const refused = expect(old).rejects.toMatchObject({ code: "23514", message: "DESIGNER_INTENT_ISOLATION_REQUIRED" });
      await entered.promise;
      try { await t.create(); } finally { release.resolve(); }
      await refused;
      expect(await t.service.inspect(t.principal, t.input.idempotencyKey)).toMatchObject({ state: "resolved" });
      expect((await t.state()).rows[0]).toEqual({ orders: 1, snapshots: 2, movements: 1, stock: 2 });
    });
    it("rejects old empty snapshots that cannot see a subsequently inserted invalidated intent", async () => {
      const t = await assemblySetup(), principal = submissionPrincipal(t.h.userId), service = createDesignerOrderIntentsService(database, t.h.object.storage);
      const entered = deferred(), release = deferred();
      const old = database.run(async tx => {
        await tx.query("set transaction isolation level repeatable read");
        expect((await tx.query("select state from designer_order_intents where user_id=$1", [t.h.userId])).rows).toEqual([]);
        entered.resolve(); await release.promise;
        await tx.query("insert into orders(id,order_no,user_id,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint) values($1,$2,$3,1,0,1,$4,$5)",
          [randomUUID(), randomUUID(), t.h.userId, t.input.idempotencyKey, "0".repeat(64)]);
        throw Error("UNSAFE_EMPTY_SNAPSHOT_ORDER_ACCEPTED");
      });
      const refused = expect(old).rejects.toMatchObject({ code: "23514", message: "DESIGNER_INTENT_ISOLATION_REQUIRED" });
      await entered.promise;
      try {
        await service.prepare(principal, t.input, t.input.idempotencyKey);
        await database.query("delete from addresses where id=$1", [t.input.addressId]);
        await service.invalidate(principal, t.input.idempotencyKey, signal());
      } finally { release.resolve(); }
      await refused;
      expect((await t.state()).rows[0]).toEqual({ orders: 0, snapshots: 0, movements: 0, stock: 5 });
    });
    it("keeps terminal evidence immutable and does not turn invalidated into expired as time passes", async () => {
      const t = await preparedSetup(), key = t.input.idempotencyKey; await changePrice(t);
      const ended = await t.service.invalidate(t.principal, key, signal());
      for (const patch of ["state='prepared',payload='{}',invalidation_code=null,invalidated_at=null", "state='expired',invalidation_code=null,invalidated_at=null", "invalidation_code='ADDRESS_INPUT_INVALID'", "invalidated_at=clock_timestamp()", "expires_at=clock_timestamp()"])
        await expect(database.query(`update designer_order_intents set ${patch} where user_id=$1`, [t.h.userId])).rejects.toMatchObject({ code: "23514" });
      await expect(database.query("delete from designer_order_intents where user_id=$1", [t.h.userId])).rejects.toMatchObject({ code: "23514" });
      await expect(database.run(async tx => {
        await tx.query("create or replace function designer_order_intent_now() returns timestamptz language sql volatile as $$ select clock_timestamp()+interval '31 minutes' $$");
        const service = createDesignerOrderIntentsService(scoped(tx), t.h.object.storage);
        expect(await service.inspect(t.principal, key)).toEqual(ended);
        expect((await service.recent(t.principal)).items[0]?.state).toBe("invalidated");
        throw rollback;
      })).rejects.toBe(rollback);
    });
    it("refuses a mismatched stored payload fingerprint instead of discarding the request", async () => {
      const t = await preparedSetup();
      await expect(database.run(async tx => {
        await tx.query("alter table designer_order_intents disable trigger designer_order_intent_guard");
        await tx.query("update designer_order_intents set payload=jsonb_set(payload,'{note}','\"tampered\"') where user_id=$1", [t.h.userId]);
        await tx.query("alter table designer_order_intents enable trigger designer_order_intent_guard");
        await expect(createDesignerOrderIntentsService(scoped(tx), t.h.object.storage).invalidate(t.principal, t.input.idempotencyKey, signal()))
          .rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INTENT_PAYLOAD_MISMATCH" });
        expect((await tx.query("select state,invalidation_code from designer_order_intents where user_id=$1", [t.h.userId])).rows[0]).toEqual({ state: "prepared", invalidation_code: null });
        throw rollback;
      })).rejects.toBe(rollback);
    });
    it("recovers invalidation through the actual typed mobile client, runtime route and PostgreSQL", async () => {
      const t = await preparedSetup(); await changePrice(t);
      await withRuntimeClient(t, async client => {
        const receipt = await client.invalidate(t.input.idempotencyKey);
        expect(receipt).toMatchObject({ idempotencyKey: t.input.idempotencyKey, state: "invalidated", order: null });
        expect(await client.inspect(t.input.idempotencyKey)).toEqual(receipt);
        expect(await client.invalidate(t.input.idempotencyKey)).toEqual(receipt);
        expect(await client.review(t.input.idempotencyKey)).toEqual({ intent: receipt, review: null });
        expect((await client.recent()).items[0]?.state).toBe("invalidated");
        expect((await t.state()).rows[0]).toEqual({ orders: 0, snapshots: 0, movements: 0, stock: 5 });
      });
    });
    it.each(["checksum", "guard", "trigger", "constraint", "columns"] as const)("rejects %s drift on invalidation and reinstall without repairing it", async fault => {
      const t = await preparedSetup(); await changePrice(t);
      await expect(database.run(async tx => {
        if (fault === "checksum") await tx.query("update designer_order_invalidation.schema_version set checksum=$1", ["0".repeat(64)]);
        if (fault === "guard") await tx.query("create or replace function designer_order_invalidation.guard_order() returns trigger language plpgsql as $$ begin return new; end $$");
        if (fault === "trigger") await tx.query("alter table orders disable trigger designer_order_invalidation_guard");
        if (fault === "constraint") await tx.query("alter table designer_order_intents drop constraint designer_order_invalidation_evidence_check");
        if (fault === "columns") await tx.query("alter table designer_order_intents alter column invalidation_code set default 'ADDRESS_INPUT_INVALID'");
        const service = createDesignerOrderIntentsService(scoped(tx), t.h.object.storage);
        await expect(service.invalidate(t.principal, t.input.idempotencyKey, signal())).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED", statusCode: 503 });
        await expect(installDesignerOrderInvalidationSchema(scoped(tx))).rejects.toMatchObject({ code: "AI_DESIGNER_ORDER_INVALIDATION_SCHEMA_REQUIRED" });
        expect((await tx.query("select state from designer_order_intents where user_id=$1", [t.h.userId])).rows[0]?.state).toBe("prepared");
        throw rollback;
      })).rejects.toBe(rollback);
      await verifyDesignerOrderInvalidationSchema(database);
    });
  });
  describe("purchase schema verification", () => {
    const rollback = Error("restore purchase schema verification fixture");
    const schemas = ["designer_cart", "saved_work_purchase"];
    beforeAll(async () => {
      await installSavedWorkRetentionSchema(database); await installSavedWorkPurchaseSchema(database); await installDesignerCart(database);
      await installDesignerOrderInvalidationSchema(database);
    });
    async function evidence(tx: QueryExecutor) {
      return (await tx.query(`select
        (select jsonb_agg(to_jsonb(m) order by id) from app_schema_migrations m) ledger,
        (select jsonb_agg(jsonb_build_array(n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text)
          order by n.nspname,c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=any($1)) relations,
        (select jsonb_agg(jsonb_build_array(n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid),a.attacl::text)
          order by n.nspname,c.relname,a.attnum) from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
          left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where n.nspname=any($1) and a.attnum>0 and not a.attisdropped) columns,
        (select jsonb_agg(jsonb_build_array(n.nspname,c.relname,con.conname,pg_get_constraintdef(con.oid),con.convalidated) order by n.nspname,c.relname,con.conname)
          from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname=any($1)) constraints,
        (select jsonb_agg(jsonb_build_array(n.nspname,c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by n.nspname,c.relname,p.polname)
          from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname=any($1) or c.relname='designer_purchase_versions') policies,
        (select jsonb_agg(jsonb_build_array(n.nspname,c.relname,pg_get_indexdef(i.indexrelid),i.indisvalid) order by n.nspname,c.relname)
          from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname=any($1)) indexes,
        (select jsonb_agg(jsonb_build_array(proname,prosrc,prosecdef) order by proname) from pg_proc where proname in
          ('guard_designer_purchase_version','guard_designer_delivery_job','guard_designer_order_delivery')) guards,
        (select jsonb_agg(jsonb_build_array(nspname,nspacl::text) order by nspname) from pg_namespace where nspname=any($1)) permissions,
        (select count(*) from orders) orders,(select count(*) from designer_purchase_versions) versions,
        (select count(*) from designer_order_intents) intents`, [schemas])).rows;
    }
    it("exposes read-only verifiers, rejects missing extensions and preserves every business row", async () => {
      await expect(database.run(async tx => {
        await tx.query("alter schema designer_cart rename to phase25_hidden_cart");
        const before = await evidence(tx);
        await expect(cartSchema.verifyDesignerCartSchema(tx)).rejects.toMatchObject({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED", statusCode: 503 });
        expect(await evidence(tx)).toEqual(before); throw rollback;
      })).rejects.toBe(rollback);
      await expect(database.run(async tx => {
        await tx.query("alter schema saved_work_purchase rename to phase25_hidden_purchase");
        const before = await evidence(tx);
        await expect(savedPurchaseSchema.verifySavedWorkPurchaseSchema(tx)).rejects.toMatchObject({ code: "SAVED_WORK_PURCHASE_SCHEMA_REQUIRED", statusCode: 503 });
        expect(await evidence(tx)).toEqual(before); throw rollback;
      })).rejects.toBe(rollback);
      const before = await evidence(database), statements: string[] = [];
      await database.run(async tx => {
        await tx.query("set transaction read only");
        const readOnly: QueryExecutor = { query: (sql, params) => { statements.push(sql); expect(sql.trimStart()).toMatch(/^select\b/iu); return tx.query(sql, params); } };
        await cartSchema.verifyDesignerCartSchema(readOnly); await savedPurchaseSchema.verifySavedWorkPurchaseSchema(readOnly);
      });
      expect(statements.length).toBeGreaterThan(5); expect(await evidence(database)).toEqual(before);
    });
    it.each([
      ["column", "alter table designer_cart.items alter column quantity drop not null"],
      ["default", "alter table designer_cart.items alter column quantity set default 1"],
      ["primary key", "alter table designer_cart.receipts drop constraint receipts_pkey"],
      ["foreign key", "alter table designer_cart.items drop constraint items_design_version_id_fkey"],
      ["quantity check", "alter table designer_cart.items drop constraint items_quantity_check"],
      ["unique index", "drop index designer_cart.designer_cart_selection"],
      ["unique expression", "drop index designer_cart.designer_cart_selection; create unique index designer_cart_selection on designer_cart.items(user_id,design_version_id,variant_id)"],
      ["RLS", "alter table designer_cart.items disable row level security"],
      ["owner policy", "alter policy designer_cart_owner on designer_cart.items using(true)"],
      ["with check", "alter policy designer_cart_receipt_owner on designer_cart.receipts with check(true)"],
      ["extra policy", "create policy phase25_cart_public on designer_cart.items using(true)"],
      ["table public grant", "grant select on designer_cart.receipts to public"],
      ["column public grant", "grant select(result) on designer_cart.receipts to public"],
      ["schema public grant", "grant usage on schema designer_cart to public"],
      ["checksum", "update designer_cart.schema_version set checksum=repeat('0',64)"],
    ] as const)("rejects cart %s drift without repairing it", async (_label, mutation) => {
      await expect(database.run(async tx => {
        await tx.query(mutation); const before = await evidence(tx);
        await tx.query("savepoint phase25_reinstall");
        await expect(installDesignerCart(scoped(tx))).rejects.toMatchObject({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED", statusCode: 503 });
        await tx.query("rollback to savepoint phase25_reinstall"); expect(await evidence(tx)).toEqual(before);
        await tx.query("savepoint phase25_verify");
        await expect(cartSchema.verifyDesignerCartSchema(tx)).rejects.toMatchObject({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED", statusCode: 503 });
        await tx.query("rollback to savepoint phase25_verify"); expect(await evidence(tx)).toEqual(before);
        throw rollback;
      })).rejects.toBe(rollback);
    });
    it.each([
      ["checksum", "update saved_work_purchase.schema_version set checksum=repeat('0',64)"],
      ["guard", "create or replace function public.guard_designer_purchase_version() returns trigger language plpgsql as $$begin return new; end$$"],
      ["policy", "alter policy designer_purchase_version_owner on designer_purchase_versions using(true)"],
      ["retention dependency", "alter table saved_work.assets disable row level security"],
    ] as const)("rejects saved purchase %s drift without repairing it", async (_label, mutation) => {
      await expect(database.run(async tx => {
        await tx.query(mutation); const before = await evidence(tx);
        await tx.query("savepoint phase25_verify");
        await expect(savedPurchaseSchema.verifySavedWorkPurchaseSchema(tx)).rejects.toMatchObject({ code: "SAVED_WORK_PURCHASE_SCHEMA_REQUIRED", statusCode: 503 });
        await tx.query("rollback to savepoint phase25_verify"); expect(await evidence(tx)).toEqual(before); throw rollback;
      })).rejects.toBe(rollback);
    });
    it("reports missing extensions separately from unchanged runtime readiness and verifies restored schemas without writes", async () => {
      const t = await assemblySetup(); let closed = 0;
      const runtime = (await createDesignerOrderRuntimeCandidate({ environment: runtimeEnvironment(t.h.object.storage.storageIdentity),
        openResources: async () => ({ database, reader: t.h.object.storage, authenticate: async () => submissionPrincipal(t.h.userId),
          preflight: async () => {}, close: async () => { closed++; } }) }))!;
      const extensions = ["saved_work", "saved_work_purchase", "designer_cart", "designer_order_invalidation"];
      const before = await evidence(database), state = (await t.state()).rows;
      try {
        await database.run(async tx => { for (const schema of extensions) await tx.query(`alter schema ${schema} rename to phase25_hidden_${schema}`); });
        try {
          expect((await runtime.readiness()).ready).toBe(true);
          const missing = await runtime.inspectPurchaseSchema();
          expect(missing).toMatchObject({ ready: false, releaseReady: false, businessFlowsTested: false });
          expect(missing.checks.map(check => [check.component, check.status])).toEqual([
            ["database_schema_0138", "verified"], ["saved_work_retention", "absent"], ["saved_work_purchase", "absent"],
            ["designer_cart", "absent"], ["designer_order_invalidation", "absent"],
          ]);
          expect((await database.query("select count(*)::int count from pg_namespace where nspname=any($1)", [extensions])).rows[0]?.count).toBe(0);
        } finally {
          await database.run(async tx => { for (const schema of extensions) await tx.query(`alter schema phase25_hidden_${schema} rename to ${schema}`); });
        }
        const complete = await runtime.inspectPurchaseSchema();
        expect(complete).toMatchObject({ ready: true, releaseReady: false, businessFlowsTested: false });
        expect(complete.checks.every(check => check.status === "verified")).toBe(true);
        expect(complete.checks.map(check => check.level)).toEqual(["migration_ledger", "structural_checks", "structural_checks", "structural_checks", "structural_checks"]);
        expect(await evidence(database)).toEqual(before); expect((await t.state()).rows).toEqual(state);
        const abort = new AbortController(); abort.abort();
        expect((await runtime.inspectPurchaseSchema(abort.signal)).ready).toBe(false);
      } finally { await runtime.close(); }
      expect(closed).toBe(1); expect((await runtime.inspectPurchaseSchema()).ready).toBe(false);
      expect(await evidence(database)).toEqual(before);
    });
    it("recovers an actual PostgreSQL failed check at its savepoint and still verifies later components", async () => {
      const before = await evidence(database);
      await database.query("alter table designer_cart.schema_version rename to phase25_hidden_version");
      try {
        const report = await inspectDesignerPurchaseSchema(database);
        expect(report.ready).toBe(false);
        expect(report.checks.map(check => check.status)).toEqual(["verified", "verified", "verified", "not_confirmed", "verified"]);
        expect(JSON.stringify(report)).not.toMatch(/phase25_hidden|relation|does not exist|postgresql|SELECT/iu);
        expect((await database.query("select to_regclass('designer_cart.schema_version') is null missing")).rows[0]?.missing).toBe(true);
      } finally { await database.query("alter table designer_cart.phase25_hidden_version rename to schema_version"); }
      expect(await evidence(database)).toEqual(before);
    });
    it("waits for an in-flight real database inspection before closing resources and never publishes its cancelled result as ready", async () => {
      const t = await assemblySetup(); let closeCalls = 0, held = false;
      let release = () => {}, started = () => {};
      const hold = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { started = resolve; });
      const ownedDatabase: Database = { query: (sql, params) => database.query(sql, params), health: () => database.health(),
        close: async () => { throw Error("FIXTURE_OWNS_DATABASE"); },
        run: work => database.run(tx => work({ query: async (sql, params) => {
          if (!held && sql.includes("select id,checksum from public.app_schema_migrations")) { held = true; started(); await hold; }
          return tx.query(sql, params);
        } })),
      };
      const runtime = (await createDesignerOrderRuntimeCandidate({ environment: runtimeEnvironment(t.h.object.storage.storageIdentity),
        openResources: async () => ({ database: ownedDatabase, reader: t.h.object.storage, authenticate: async () => submissionPrincipal(t.h.userId),
          preflight: async () => {}, close: async () => { closeCalls++; } }) }))!;
      const before = await evidence(database);
      try {
        const pending = runtime.inspectPurchaseSchema(); await entered;
        const closing = runtime.close(); await Promise.resolve(); expect(closeCalls).toBe(0);
        release();
        const report = await pending;
        expect(report.ready).toBe(false); expect(report.checks.every(check => check.status !== "verified")).toBe(true);
        await closing; expect(closeCalls).toBe(1); expect(await evidence(database)).toEqual(before);
      } finally { release(); await runtime.close(); }
    });
    it("uses the opt-in resource probe with the actual resource factory and closes its resources without business calls", async () => {
      const t = await assemblySetup(), connection = new URL(url!); connection.pathname = `/${name}`;
      const fixture = agentAppResourceFixture(connection.toString()); cleanups.push(async () => fixture.close());
      const environment = { ...runtimeEnvironment(fixture.object.storage.storageIdentity), DESIGNER_ORDERS_DATABASE_URL: connection.toString(), DESIGNER_ORDERS_IDENTITY_DOMAIN: "consumer",
        DESIGNER_ORDERS_OIDC_ISSUER_URL: fixture.environment.OIDC_ISSUER_URL, DESIGNER_ORDERS_OIDC_AUDIENCE: fixture.environment.OIDC_AUDIENCE, DESIGNER_ORDERS_OIDC_JWKS_URL: fixture.environment.OIDC_JWKS_URL,
        DESIGNER_ORDERS_STORAGE_PROVIDER: "s3", ...Object.fromEntries(Object.entries(fixture.environment).filter(([key]) => key.startsWith("AGENT_APP_S3_")).map(([key, value]) => [key.replace("AGENT_APP_", "DESIGNER_ORDERS_"), value])) };
      const before = await evidence(database), state = (await t.state()).rows;
      const report = await inspectDesignerOrderResources({ environment, transports: fixture.transports, purchaseCapabilities: true });
      expect(report).toMatchObject({ status: "resource_checks_passed", cleanup: "closed", releaseReady: false,
        purchaseCapabilities: { ready: true, releaseReady: false, businessFlowsTested: false } });
      expect(report.purchaseCapabilities?.checks.every(check => check.status === "verified")).toBe(true);
      expect(fixture.object.calls.every(call => ["block", "ownership", "owner-challenge", "policy", "versioning"].includes(call.operation))).toBe(true);
      expect(fixture.object.objects.size).toBe(0); expect(await evidence(database)).toEqual(before); expect((await t.state()).rows).toEqual(state);
    });
  });
});
