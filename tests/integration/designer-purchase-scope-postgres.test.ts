// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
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
import { installDesignerDeliveryJobsCandidate } from "../../server/candidates/designer-delivery-jobs-migrations.ts";
import { installDesignerOrderDeliveriesCandidate } from "../../server/candidates/designer-order-deliveries-migrations.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { installDesignerOrderIntentsCandidate } from "../../server/candidates/designer-order-intents-migrations.ts";
import { createDesignerOrderRuntimeCandidate } from "../../server/candidates/designer-order-runtime.ts";
import { installDesignerCart } from "../../server/storage/postgres/designer-cart-schema.ts";
import { installSavedWorkRetentionSchema, SAVED_WORK_EXPIRY } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installSavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";
const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("purchase-only source compatibility", () => {
  let database: Database, admin: Database;
  const name = `purchase_scope_${randomUUID().replaceAll("-", "")}`, cleanups: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    await database.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(database, managementAppRuntimeMigrations);
    await installDesignerPurchaseVersionCandidate(database);
    await installDesignerDeliveryJobsCandidate(database);
    await installDesignerOrderDeliveriesCandidate(database);
    await installDesignerOrderIntentsCandidate(database);
    await installSavedWorkRetentionSchema(database);
  }, 60000);
  afterAll(async () => {
    try { for (const close of cleanups.reverse()) await close(); }
    finally { await database?.close(); if(admin) { try { await admin.query(`drop database if exists ${name}`); } finally { await admin.close(); } } }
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

  async function configureRules(product: string, rules: unknown = { version: 1, mode: "fixed", fee_minor: 125, scope: "商家已配置定制范围" }) {
    await database.query("update products set customization_schema=jsonb_build_object('commerce_rules',$2::jsonb),shipping_fee=2.50 where id=$1", [product,JSON.stringify(rules)]);
  }
  const submissionPrincipal=(accountId:string):IdentityPrincipal=>({accountId,accountDomain:"consumer",issuer:"https://synthetic.invalid",subject:accountId,role:"consumer",email:null,displayName:"synthetic",avatarUrl:null,assuranceLevel:"aal2",authenticationMethods:[]});
  async function httpFor(t: Awaited<ReturnType<typeof setup>>) {
    const runtime = await createDesignerOrderRuntimeCandidate({
      environment: { CANDIDATE_DESIGNER_ORDERS_ENABLED: "local-acceptance-only", APP_RUNTIME_MODE: "staging", SKIP_LOCAL_ENV_FILE: "true", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", APP_SCHEMA_VERSION: "0138_designer_order_intents", DESIGNER_ORDERS_STORAGE_IDENTITY: t.h.object.storage.storageIdentity },
      openResources: async () => ({ database, reader: t.h.object.storage, deliveryStorage: t.h.object.storage,
        authenticate: async () => submissionPrincipal(t.h.userId), preflight: async () => {}, close: async () => {} }),
    });
    if (!runtime) throw Error("SYNTHETIC_RUNTIME_REQUIRED");
    const server = createServer((req, res) => { void (async () => {
      for (const route of runtime.routes) if (await route({ req, res, url: new URL(req.url!, "http://localhost") })) return;
      res.writeHead(404); res.end();
    })(); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer/`;
    return {
      async post(path: string, body: unknown, status = 200, key?: string) {
        const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) });
        const value: unknown = await response.json();
        expect({ status: response.status, body: value }).toMatchObject({ status });
        expect(response.headers.get("cache-control")).toBe("no-store");
        return value;
      },
      async close() { await runtime.close(); server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); },
    };
  }
  it("refuses a missing cart overlay without installing schema during HTTP requests", async () => {
    const t = await setup(), http = await httpFor(t);
    const ledger = (await database.query("select * from app_schema_migrations order by id")).rows;
    try {
      expect(await http.post("purchase-cart", { operation: "list" }, 503)).toMatchObject({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED" });
      expect((await database.query("select to_regnamespace('designer_cart') present")).rows[0]?.present).toBeNull();
      expect((await database.query("select * from app_schema_migrations order by id")).rows).toEqual(ledger);
    } finally { await http.close(); }
    await installSavedWorkPurchaseSchema(database);
    await installDesignerCart(database);
    await installDesignerOrderInvalidationSchema(database);
    expect((await database.query("select * from app_schema_migrations order by id")).rows).toEqual(ledger);
  });
  it("privately saves a confirmed work, reads current price, adds once and orders after original media expiry", async () => {
    const t = await setup(true, undefined, 7000);
    await configureRules(t.product);
    const versions = createDesignerPurchaseVersionRepository(database), version = await versions.capture(t.h.userId, t.choice);
    const source = await versions.resolve(t.h.userId, version.designVersionId);
    expect(source.authorizedUntil).toBe(SAVED_WORK_EXPIRY);
    expect((await database.query("select confirmation_id from saved_work.assets where generation_id=$1 and user_id=$2", [t.choice.generationId, t.h.userId])).rows[0]?.confirmation_id).toBe(t.choice.confirmationId);
    const originalExpiry = Date.parse(source.source.asset.expiresAt), wait = Math.max(0, originalExpiry - Date.now());
    expect(wait).toBeLessThan(8000); await new Promise(resolve => setTimeout(resolve, wait + 80));
    expect(await createPostgresConfirmedDesignRepository(database).find(t.h.userId, t.choice.confirmationId)).not.toBeNull();
    const http = await httpFor(t), key = randomUUID(), addressId = randomUUID();
    try {
      expect(await http.post("purchase-product", t.choice)).toMatchObject({ product: { context: { designVersionId: version.designVersionId, confirmationId: t.choice.confirmationId }, product: { name: "原商品", storeName: "原店铺" } } });
      const line = { designVersionId: version.designVersionId, variantId: null, quantity: 1 };
      const response = await http.post("purchase-quote", line) as { quote: { quoteVersion: string } };
      expect(response).toMatchObject({ quote: { basePriceMinor: 1000, customizationFeeMinor: 125, shippingFeeMinor: 250, totalMinor: 1375 } });
      const selected = { ...line, expectedQuoteVersion: response.quote.quoteVersion };
      const add = { operation: "add", ...selected, idempotencyKey: randomUUID() };
      const first = await http.post("purchase-cart", add);
      expect(await http.post("purchase-cart", add)).toEqual(first);
      expect(await http.post("purchase-cart", { operation: "list" })).toMatchObject({ cart: { items: [expect.objectContaining(line)] } });
      expect((await database.query("select count(*)::int count from orders where user_id=$1", [t.h.userId])).rows[0]?.count).toBe(0);
      await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','000','synthetic address')", [addressId, t.h.userId]);
      expect(await http.post("order-intents", { idempotencyKey: key, addressId, note: "", lines: [selected] }, 200, key)).toMatchObject({ intent: { state: "prepared" } });
      const order = await http.post(`order-intents/${key}/commit`, {}, 200, key);
      expect(order).toMatchObject({ intent: { state: "resolved", order: { status: "pending_payment", paymentStatus: "unpaid" } } });
      expect(await http.post(`order-intents/${key}/commit`, {}, 200, key)).toEqual(order);
      expect((await database.query("select count(*)::int count from orders where user_id=$1", [t.h.userId])).rows[0]?.count).toBe(1);
      expect((await database.query("select source_sha256 from designer_purchase_versions where id=$1", [version.designVersionId])).rows[0]?.source_sha256).toBe(source.sourceSha256);
      await createPostgresPrivateResultRepository(database).revoke(t.h.userId, t.choice.generationId);
      await expect(versions.resolve(t.h.userId, version.designVersionId)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
    } finally { await http.close(); }
  }, 30000);
  it("requires merchant pricing and terminates a stale prepared price before a newly reviewed order", async () => {
    const t = await setup(), http = await httpFor(t), key = randomUUID(), addressId = randomUUID();
    const version = await createDesignerPurchaseVersionRepository(database).capture(t.h.userId, t.choice);
    const line = { designVersionId: version.designVersionId, variantId: null, quantity: 1 };
    try {
      expect(await http.post("purchase-quote", line, 409)).toMatchObject({ code: "AI_DESIGNER_PURCHASE_RULES_REQUIRED" });
      await configureRules(t.product);
      const old = await http.post("purchase-quote", line) as { quote: { quoteVersion: string } };
      await database.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'synthetic','000','synthetic address')", [addressId, t.h.userId]);
      const input = { idempotencyKey: key, addressId, note: "", lines: [{ ...line, expectedQuoteVersion: old.quote.quoteVersion }] };
      await http.post("order-intents", input, 200, key);
      await configureRules(t.product, { version: 1, mode: "fixed", fee_minor: 300, scope: "商家重新定价" });
      expect(await http.post("purchase-cart", { operation: "add", ...input.lines[0], idempotencyKey: randomUUID() }, 409)).toMatchObject({ code: "AI_DESIGNER_CART_QUOTE_CHANGED" });
      expect(await http.post(`order-intents/${key}/invalidate`, {}, 200, key)).toMatchObject({ intent: { state: "invalidated", order: null } });
      expect(await http.post(`order-intents/${key}/commit`, {}, 200, key)).toMatchObject({ intent: { state: "invalidated", order: null } });
      const current = await http.post("purchase-quote", line) as { quote: { quoteVersion: string } };
      expect(current.quote.quoteVersion).not.toBe(old.quote.quoteVersion);
      expect(current).toMatchObject({ quote: { totalMinor: 1550 } });
      const next = randomUUID();
      await http.post("order-intents", { ...input, idempotencyKey: next, lines: [{ ...line, expectedQuoteVersion: current.quote.quoteVersion }] }, 200, next);
      expect(await http.post(`order-intents/${next}/commit`, {}, 200, next)).toMatchObject({ intent: { state: "resolved", order: { paymentStatus: "unpaid" } } });
      expect((await database.query("select count(*)::int count from orders where user_id=$1", [t.h.userId])).rows[0]?.count).toBe(1);
    } finally { await http.close(); }
  });

});
