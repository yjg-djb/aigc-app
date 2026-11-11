// @vitest-environment node
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { DEFAULT_COMMUNITY_SETTINGS } from "../../server/context/community-settings.ts";
import { commerceFingerprint, type CheckoutInput } from "../../server/context/commerce.ts";
import { paymentFingerprint } from "../../server/context/payment.ts";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresCrowdfundingRepository } from "../../server/storage/postgres/crowdfunding-repository.ts";
import { installCrowdfundingSchema } from "../../server/storage/postgres/crowdfunding-schema.ts";
import { assertCrowdfundingPurchaseEligibility } from "../../server/storage/postgres/crowdfunding-purchase-eligibility.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createPostgresPhysicalCommercePaymentRepository } from "../../server/storage/postgres/physical-commerce-candidate-payment-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const databaseName = "crowdfunding_purchase_" + randomUUID().replaceAll("-", "");
const principal = (role: IdentityPrincipal["role"] = "consumer"): IdentityPrincipal => {
  const id = randomUUID();
  return { accountId: id, subject: id, issuer: "https://synthetic.example.test", email: null,
    displayName: "Purchase test", avatarUrl: null, role, assuranceLevel: "aal2", authenticationMethods: [] };
};
const owner = principal("merchant"), fan = principal(), fan2 = principal(), outsider = principal();
const addresses = new Map<string, string>();
const storeId = randomUUID(), paymentInput = { provider: "contract_pay" };
const alerts = { deploymentScope: "crowdfunding-priority-test", providerCode: "unconfigured" };
let admin: Database, db: Database, commerce: ReturnType<typeof createPostgresCommerceRepository>;
let campaigns: ReturnType<typeof createPostgresCrowdfundingRepository>;
const denied = { code: "CROWDFUNDING_PRIORITY_REQUIRED", statusCode: 409 };
function bound(tx: QueryExecutor): Database {
  return { query: (sql, values) => tx.query(sql, values), run: work => work(tx), health: () => db.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
async function blockedFence() {
  for (let i = 0; i < 100; i++) {
    const row = (await db.query<{ blocked: boolean }>(`select exists(select 1 from pg_locks
      where locktype='advisory' and not granted and database=(select oid from pg_database where datname=current_database())) blocked`)).rows[0];
    if (row?.blocked) return;
    await delay(10);
  }
  throw Error("Expected a real PostgreSQL purchase fence waiter");
}
async function product(stock = 10) {
  const id = randomUUID(), variantId = randomUUID(), priceVersion = randomUUID();
  await db.query(`insert into products(id,store_id,sku,name,category,base_price,price_version,status,shipping_fee)
    values($1,$2,$3,'Crowdfunded product','test',10,$4,'active',2)`, [id, storeId, id, priceVersion]);
  await db.query(`insert into product_variants(id,product_id,name,sku,price,price_version,stock)
    values($1,$2,'M',$3,12,$4,$5)`, [variantId, id, variantId, priceVersion, stock]);
  return { id, variantId, priceVersion };
}
type Product = Awaited<ReturnType<typeof product>>;
function checkout(products: readonly Product[], quantity = 1): CheckoutInput {
  return { source: "direct", expectedCartVersion: null, addressId: addresses.get(outsider.accountId)!, note: "",
    items: products.map(item => ({ product_id: item.id, variant_id: item.variantId, quantity,
      expected_price_version: item.priceVersion, customization: {} })) };
}
async function newOrder(user: IdentityPrincipal, input: CheckoutInput, key = randomUUID()) {
  const owned = input.source === "direct" ? { ...input, addressId: addresses.get(user.accountId)! } : input;
  return commerce.createOrder(user.accountId, owned, key, commerceFingerprint(owned));
}
async function campaign(item: Product, priced = true, hours = 48, cancelFirstReservation = false) {
  const id = randomUUID(), rules = { ...DEFAULT_COMMUNITY_SETTINGS.crowdfunding, priorityHours: hours };
  await db.query(`insert into crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,
    price_min,price_max,duration_days,ship_days,per_user_limit,status,rules,starts_at,ends_at)
    values($1,$2,$3,'优先购买测试','只用于隔离数据库的众筹购买合同测试','test',1,8,20,14,30,5,'live',$4::jsonb,now(),now()+interval '1 day')`,
    [id, storeId, randomUUID(), JSON.stringify(rules)]);
  await campaigns.reserve(fan.accountId, id, { active: true, quantity: 1, selection: {} });
  await campaigns.reserve(fan2.accountId, id, { active: true, quantity: 1, selection: {} });
  if (cancelFirstReservation) await campaigns.reserve(fan.accountId, id, { active: false, quantity: 0, selection: {} });
  await campaigns.endEarly(storeId, id, 1, owner.accountId);
  if (priced) await campaigns.price(storeId, id, item.id, 2, owner.accountId);
  return id;
}
async function stock(item: Product) {
  return (await db.query<{ stock: number }>("select stock from product_variants where id=$1", [item.variantId])).rows[0]!.stock;
}
async function orderCount(user: IdentityPrincipal) {
  return (await db.query<{ count: string }>("select count(*) from orders where user_id=$1", [user.accountId])).rows[0]!.count;
}
async function reservePayment(user: IdentityPrincipal, orderId: string, key = randomUUID()) {
  return createPostgresPaymentRepository(db, alerts).reserveIntent(user.accountId, orderId, paymentInput, key, paymentFingerprint({ orderId, ...paymentInput }));
}

suite.sequential("crowdfunding priority purchase transactions", () => {
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query("create database " + databaseName);
    const connection = new URL(url!); connection.pathname = "/" + databaseName;
    db = createPostgresDatabase({ connectionString: connection.toString(), maxConnections: 8 });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    commerce = createPostgresCommerceRepository(db); campaigns = createPostgresCrowdfundingRepository(db);
    for (const actor of [owner, fan, fan2, outsider]) {
      await commerce.ensurePrincipal(actor);
      const addressId = randomUUID(); addresses.set(actor.accountId, addressId);
      await db.query("insert into addresses(id,user_id,recipient,phone,detail) values($1,$2,'Synthetic buyer','13800000000','Synthetic address')", [addressId, actor.accountId]);
    }
    await db.query(`insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at)
      values($1,$2,'Priority store',$3,'merchant','active','2099-01-01')`, [storeId, owner.accountId, storeId]);
  }, 30_000);
  afterAll(async () => {
    await db?.close();
    if (admin) { await admin.query("drop database if exists " + databaseName); await admin.close(); }
  });

  it("keeps ordinary commerce and payment available before the optional crowdfunding schema is installed", async () => {
    const item = await product(), input = checkout([item]);
    try {
      expect(await commerce.preflight(outsider.accountId, input)).toMatchObject({ ready: true });
      const order = await newOrder(outsider, input);
      expect((await reservePayment(outsider, order.item.id)).created).toBe(true);
    } finally { await installCrowdfundingSchema(db); }
  });

  it("starts the stored window at final-price publication and honors the captured hours, not a fixed 48", async () => {
    const item = await product(), id = await campaign(item, false, 24);
    expect(await commerce.preflight(outsider.accountId, checkout([item]))).toMatchObject({ ready: true });
    const priced = await campaigns.price(storeId, id, item.id, 2, owner.accountId);
    expect(Date.parse(String(priced.priority_until)) - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect(Date.parse(String(priced.priority_until)) - Date.now()).toBeLessThanOrEqual(24 * 3600_000);
    await expect(commerce.preflight(outsider.accountId, checkout([item]))).rejects.toMatchObject(denied);
    await expect(campaigns.reserve(outsider.accountId, id, { active: true, quantity: 1, selection: {} })).rejects.toMatchObject({ code: "CROWDFUNDING_ENDED" });
  });

  it("does not grant priority to a reservation cancelled before the campaign ended", async () => {
    const item = await product(), id = await campaign(item, true, 48, true);
    await expect(newOrder(fan, checkout([item]))).rejects.toMatchObject(denied);
    expect((await newOrder(fan2, checkout([item]))).status).toBe(201);
    await expect(campaigns.reserve(fan2.accountId, id, { active: false, quantity: 0, selection: {} })).rejects.toMatchObject({ code: "CROWDFUNDING_ENDED" });
    expect(await stock(item)).toBe(9);
  });

  it("blocks unreserved direct checkout, intent preparation and final order creation without writes", async () => {
    const item = await product(), input = checkout([item]), before = await orderCount(outsider);
    await campaign(item);
    await expect(commerce.preflight(outsider.accountId, input)).rejects.toMatchObject(denied);
    const key = randomUUID();
    await expect(commerce.prepareOrderSubmissionIntent(outsider.accountId, randomUUID(), input, key, commerceFingerprint(input))).rejects.toMatchObject(denied);
    await expect(newOrder(outsider, input, key)).rejects.toMatchObject(denied);
    expect(await stock(item)).toBe(10); expect(await orderCount(outsider)).toBe(before);
    expect((await db.query("select 1 from checkout_order_submission_intents where idempotency_key=$1", [key])).rows).toHaveLength(0);
  });

  it("permits a reserved buyer at current variant price without inventing reservation-quantity or option quotas", async () => {
    const item = await product(), input = checkout([item], 2); await campaign(item);
    const key = randomUUID(), result = await newOrder(fan, input, key), replay = await newOrder(fan, input, key);
    expect(result.item).toMatchObject({ subtotal: 24, shipping_fee: 2, total: 26 });
    expect(replay).toMatchObject({ replayed: true, item: { id: result.item.id } });
    expect(await stock(item)).toBe(8);
    expect((await reservePayment(fan, result.item.id)).created).toBe(true);
    await expect(newOrder(fan, { ...input, items: [{ ...input.items[0]!, expected_price_version: randomUUID() }] })).rejects.toMatchObject({ code: "CHECKOUT_PRICE_CHANGED" });
    expect(await stock(item)).toBe(8);
  });

  it("rolls back a mixed cart atomically and preserves cart contents for later purchase", async () => {
    const normal = await product(), restricted = await product(); await campaign(restricted);
    for (const item of [normal, restricted]) await commerce.addCart(outsider.accountId,
      { productId: item.id, variantId: item.variantId, quantity: 1, customization: {}, expectedUpdatedAt: null }, randomUUID(), commerceFingerprint(item));
    const cart = await commerce.listCart(outsider.accountId), input: CheckoutInput = { ...checkout([normal, restricted]), source: undefined, expectedCartVersion: cart.version };
    const before = await orderCount(outsider);
    await expect(commerce.preflight(outsider.accountId, input)).rejects.toMatchObject(denied);
    await expect(newOrder(outsider, input)).rejects.toMatchObject(denied);
    expect(await commerce.listCart(outsider.accountId)).toEqual(cart);
    expect(await stock(normal)).toBe(10); expect(await stock(restricted)).toBe(10); expect(await orderCount(outsider)).toBe(before);
    await db.query("update crowdfunding_campaigns set priority_until=statement_timestamp() where product_id=$1", [restricted.id]);
    const bought = await newOrder(outsider, input);
    expect(bought.item).toMatchObject({ subtotal: 24, shipping_fee: 4, total: 28 });
    expect((await commerce.listCart(outsider.accountId)).items).toHaveLength(0);
  });

  it("opens purchase at expiry and does not treat a non-priced campaign or another product as restricted", async () => {
    const item = await product(), other = await product(), id = await campaign(item);
    await expect(newOrder(outsider, checkout([item]))).rejects.toMatchObject(denied);
    expect((await newOrder(outsider, checkout([other]))).status).toBe(201);
    await db.query("update crowdfunding_campaigns set priority_until=statement_timestamp() where id=$1", [id]);
    expect((await newOrder(outsider, checkout([item]))).status).toBe(201);
  });

  it("accepts a reservation in any active campaign for the same product, but not an expired campaign only", async () => {
    const item = await product(), first = await campaign(item), second = await campaign(item);
    await db.query("delete from crowdfunding_reservations where campaign_id=$1", [second]);
    expect(await commerce.preflight(fan.accountId, checkout([item]))).toMatchObject({ ready: true });
    await db.query("update crowdfunding_campaigns set priority_until=statement_timestamp() where id=$1", [first]);
    await expect(commerce.preflight(fan.accountId, checkout([item]))).rejects.toMatchObject(denied);
  });

  it("rechecks a previously prepared submission after publication and records a recoverable terminal rejection", async () => {
    const item = await product(), input = checkout([item]), key = randomUUID(), session = randomUUID();
    await commerce.prepareOrderSubmissionIntent(outsider.accountId, session, input, key, commerceFingerprint(input));
    const prepared = await commerce.getCurrentOrderSubmissionIntent(outsider.accountId, session);
    expect(prepared?.status).toBe("prepared"); await campaign(item);
    const service = createCommerceService(commerce);
    await expect(service.commitOrderSubmissionIntent(outsider, key, { session_binding_id: session })).rejects.toMatchObject(denied);
    expect(await commerce.getCurrentOrderSubmissionIntent(outsider.accountId, session)).toMatchObject({ status: "failed", failure_code: denied.code });
    await commerce.consumeOrderSubmissionIntent(outsider.accountId, session, key);
    expect(await stock(item)).toBe(10);
    const ordinary = checkout([await product()]), next = randomUUID();
    expect((await commerce.prepareOrderSubmissionIntent(outsider.accountId, session, ordinary, next, commerceFingerprint(ordinary))).status).toBe(201);
  });

  it("serializes price publication with a concurrent outsider checkout", async () => {
    const item = await product(), id = await campaign(item, false), ready = deferred(), release = deferred();
    const publication = db.run(async tx => {
      await createPostgresCrowdfundingRepository(bound(tx)).price(storeId, id, item.id, 2, owner.accountId);
      ready.resolve(); await release.promise;
    });
    await ready.promise;
    const order = newOrder(outsider, checkout([item]));
    const rejected = expect(order).rejects.toMatchObject(denied);
    try { await blockedFence(); expect(await stock(item)).toBe(10); } finally { release.resolve(); }
    await publication; await rejected; expect(await stock(item)).toBe(10);
  });

  it("preserves a purchase admitted before publication and idempotent replay without reserving inventory twice", async () => {
    const item = await product(), id = await campaign(item, false), input = checkout([item]), key = randomUUID(), ready = deferred(), release = deferred();
    let orderId = "";
    const order = db.run(async tx => {
      const created = await createPostgresCommerceRepository(bound(tx)).createOrder(outsider.accountId, input, key, commerceFingerprint(input));
      orderId = created.item.id; ready.resolve(); await release.promise;
    });
    await ready.promise; const publication = campaigns.price(storeId, id, item.id, 2, owner.accountId);
    try { await blockedFence(); } finally { release.resolve(); }
    await order; await publication;
    expect(await newOrder(outsider, input, key)).toMatchObject({ replayed: true, item: { id: orderId } });
    await expect(newOrder(outsider, input)).rejects.toMatchObject(denied); expect(await stock(item)).toBe(9);
  });

  it("uses the post-lock database time when a transaction waits across the expiry boundary", async () => {
    const item = await product(), id = await campaign(item), ready = deferred(), release = deferred();
    const check = db.run(async tx => { await tx.query("select now()"); ready.resolve(); await release.promise; await assertCrowdfundingPurchaseEligibility(tx, outsider.accountId, [item.id]); });
    await ready.promise;
    await db.query("update crowdfunding_campaigns set priority_until=statement_timestamp() where id=$1", [id]);
    release.resolve(); await check;
  });

  it("retains stock protection for competing reserved purchases and stable locking for reversed mixed inputs", async () => {
    const item = await product(3); await campaign(item);
    const results = await Promise.allSettled([newOrder(fan, checkout([item], 2)), newOrder(fan, checkout([item], 2))]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toMatchObject([{ reason: { code: "CHECKOUT_STOCK_SHORTAGE" } }]);
    expect(await stock(item)).toBe(1);
    const a = await product(), b = await product(); await campaign(a); await campaign(b);
    const cartFor = async (buyer: IdentityPrincipal, products: readonly Product[]) => {
      for (const item of products) await commerce.addCart(buyer.accountId,
        { productId: item.id, variantId: item.variantId, quantity: 1, customization: {}, expectedUpdatedAt: null }, randomUUID(), commerceFingerprint(item));
      const cart = await commerce.listCart(buyer.accountId);
      return { ...checkout(products), source: undefined, expectedCartVersion: cart.version, addressId: addresses.get(buyer.accountId)! };
    };
    const first = await cartFor(fan, [a, b]), reverse = await cartFor(fan2, [b, a]);
    await Promise.all([newOrder(fan, first), newOrder(fan2, reverse)]);
    expect(await stock(a)).toBe(8); expect(await stock(b)).toBe(8);
  });

  it("blocks new payment admission for pre-existing unreserved orders in both generic and physical wrappers", async () => {
    const item = await product(), order = await newOrder(outsider, checkout([item])); await campaign(item);
    await expect(reservePayment(outsider, order.item.id)).rejects.toMatchObject(denied);
    const physical = createPostgresPhysicalCommercePaymentRepository(db, alerts);
    await expect(physical.reserveOriginalIntent(outsider.accountId, order.item.id, paymentInput, randomUUID(), paymentFingerprint(paymentInput))).rejects.toMatchObject(denied);
    expect((await db.query("select 1 from payments where order_id=$1", [order.item.id])).rows).toHaveLength(0);
  });

  it("keeps existing payment intent replay authoritative after publication and admits new payment after expiry", async () => {
    const item = await product(), order = await newOrder(outsider, checkout([item])), key = randomUUID();
    const original = await reservePayment(outsider, order.item.id, key), id = await campaign(item);
    expect(await reservePayment(outsider, order.item.id, key)).toMatchObject({ created: false, attempt: { id: original.attempt.id } });
    await expect(reservePayment(outsider, order.item.id)).rejects.toMatchObject(denied);
    await db.query("update crowdfunding_campaigns set priority_until=statement_timestamp() where id=$1", [id]);
    expect((await reservePayment(outsider, order.item.id)).created).toBe(true);
  });

  it("does not silently allow purchases when only half of the optional schema is present", async () => {
    const item = await product(); await campaign(item);
    await db.run(async tx => {
      await tx.query("alter table crowdfunding_reservations rename to crowdfunding_reservations_temporarily_hidden");
      await expect(assertCrowdfundingPurchaseEligibility(tx, outsider.accountId, [item.id])).rejects.toMatchObject({ code: "CROWDFUNDING_PURCHASE_SCHEMA_UNAVAILABLE", statusCode: 503 });
      await tx.query("alter table crowdfunding_reservations_temporarily_hidden rename to crowdfunding_reservations");
    });
  });
});
