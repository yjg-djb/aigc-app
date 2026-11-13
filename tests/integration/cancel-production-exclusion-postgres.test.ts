// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, type AfterSaleType } from "../../server/context/after-sales.ts";
import type { OrderAction } from "../../server/context/commerce.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresCommerceRepository } from "../../server/storage/postgres/commerce-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

// Review F-003 (2026-11-13, user decision): a cancellation before production is approved automatically and locks
// the fulfilment; a store that starts production first leaves the cancellation on the reviewed path. Never both.
const databaseUrl = process.env.AFTER_SALES_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const databaseName = `cancel_production_test_${randomUUID().replaceAll("-", "")}`;
let root: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, created = false;
let sales: ReturnType<typeof createPostgresAfterSalesRepository>, commerce: ReturnType<typeof createPostgresCommerceRepository>;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-cancel",
  email: null, displayName: "Synthetic", avatarUrl: null, role, assuranceLevel: "aal1", authenticationMethods: [] });
const buyer = principal("consumer"), merchant = principal("merchant"), admin = principal("admin"), storeId = randomUUID();

async function paidOrder(): Promise<{ orderId: string; fulfillmentId: string }> {
  const orderId = randomUUID(), fulfillmentId = randomUUID();
  await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint)
    values($1,$2,$3,'paid','paid',100,100,'CNY',$4,repeat('a',64))`, [orderId, `OD-${orderId}`, buyer.accountId, randomUUID()]);
  await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','paid',100)", [fulfillmentId, orderId, storeId]);
  await db.query("insert into payments(order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,'stripe',$2,100,10000,'CNY','succeeded')", [orderId, `synthetic-${randomUUID()}`]);
  return { orderId, fulfillmentId };
}
const cancel = (fulfillmentId: string, requestType: AfterSaleType = "cancel_refund") => {
  const body = { fulfillmentId, requestType, reasonCode: "changed_mind", reason: "Synthetic cancellation", evidence: {}, idempotencyKey: randomUUID() };
  return sales.create(buyer.accountId, body, afterSaleFingerprint(body));
};
const action = (name: OrderAction["action"]): OrderAction => ({ action: name, note: "", trackingCarrier: name === "ship" ? "SF" : null, trackingNo: name === "ship" ? "SF1234567" : null, idempotencyKey: randomUUID() });
const store = (fulfillmentId: string, name: OrderAction["action"]) => { const input = action(name); return commerce.transitionMerchant(merchant.accountId, fulfillmentId, input, afterSaleFingerprint(input)); };
const fulfillmentStatus = async (id: string) => (await db.query<{ status: string }>("select status from order_fulfillments where id=$1::uuid", [id])).rows[0]!.status;
const events = async (requestId: string) => (await db.query<{ action: string; actor_role: string; to_status: string }>("select action,actor_role,to_status from after_sale_events where request_id=$1::uuid order by created_at,action desc", [requestId])).rows;

suite.sequential("cancellation and production exclude each other on PostgreSQL", () => {
  beforeAll(async () => {
    const connection = new URL(databaseUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Cancellation tests require loopback PostgreSQL");
    root = createPostgresDatabase({ connectionString: connection.toString() });
    await root.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; db = createPostgresDatabase({ connectionString: connection.toString(), maxConnections: 8 });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    sales = createPostgresAfterSalesRepository(db); commerce = createPostgresCommerceRepository(db);
    for (const actor of [buyer, merchant, admin]) await sales.ensurePrincipal(actor);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `cancel-${storeId}`]);
  }, 120_000);
  afterAll(async () => {
    await db?.close();
    if (root) { try { if (created) await root.query(`drop database ${databaseName}`); } finally { await root.close(); } }
  });

  it("approves a cancellation before production automatically and then refuses production and shipment", async () => {
    const order = await paidOrder(), { item } = await cancel(order.fulfillmentId);
    expect(item).toMatchObject({ status: "approved_pending_refund", request_type: "cancel_refund", requested_amount: 100, approved_amount: 100 });
    expect(await events(item.id)).toEqual([
      { action: "create", actor_role: "consumer", to_status: "pending_merchant" },
      { action: "auto_approve", actor_role: "system", to_status: "approved_pending_refund" }]);
    await expect(store(order.fulfillmentId, "start_processing")).rejects.toMatchObject({ statusCode: 409, code: "FULFILLMENT_CANCELLATION_PENDING" });
    const adminStart = action("start_processing");
    await expect(commerce.transitionAdmin(admin.accountId, order.orderId, adminStart, afterSaleFingerprint(adminStart))).rejects.toMatchObject({ code: "FULFILLMENT_CANCELLATION_PENDING" });
    expect(await fulfillmentStatus(order.fulfillmentId)).toBe("paid");
    // The store is told the final state, not "waiting for the store".
    const notice = (await db.query<{ payload: { status: string } }>("select payload from commerce_outbox where event_key=$1", [`after-sale-created:${item.id}`])).rows;
    expect(notice.map(row => row.payload.status)).toEqual(["approved_pending_refund"]);
  });

  it("keeps a cancellation after production has started on the reviewed path and lets production continue", async () => {
    const order = await paidOrder();
    await store(order.fulfillmentId, "start_processing");
    const { item } = await cancel(order.fulfillmentId);
    expect(item).toMatchObject({ status: "pending_merchant", approved_amount: null });
    expect((await events(item.id)).map(row => row.action)).toEqual(["create"]);
    // An open cancellation still blocks shipment until it is handled.
    await expect(store(order.fulfillmentId, "ship")).rejects.toMatchObject({ code: "FULFILLMENT_CANCELLATION_PENDING" });
    expect(await fulfillmentStatus(order.fulfillmentId)).toBe("processing");
  });

  it("does not approve other after-sale types automatically or block production for them", async () => {
    const order = await paidOrder(), { item } = await cancel(order.fulfillmentId, "refund_only");
    expect(item.status).toBe("pending_merchant");
    await store(order.fulfillmentId, "start_processing");
    expect(await fulfillmentStatus(order.fulfillmentId)).toBe("processing");
  });

  it("lets a withdrawn or finished cancellation release the fulfilment again", async () => {
    const order = await paidOrder();
    await store(order.fulfillmentId, "start_processing");
    const { item } = await cancel(order.fulfillmentId);
    await db.query("update after_sale_requests set status='withdrawn',resolved_at=now() where id=$1::uuid", [item.id]);
    await store(order.fulfillmentId, "ship");
    expect(await fulfillmentStatus(order.fulfillmentId)).toBe("shipped");
  });

  it("never lets a simultaneous cancellation and start of production both win", async () => {
    const outcomes = { cancelled: 0, produced: 0 };
    for (let round = 0; round < 40; round++) {
      const order = await paidOrder();
      const [cancelled, produced] = await Promise.allSettled(round % 2 ? [cancel(order.fulfillmentId), store(order.fulfillmentId, "start_processing")]
        : [store(order.fulfillmentId, "start_processing"), cancel(order.fulfillmentId)].reverse());
      const status = await fulfillmentStatus(order.fulfillmentId);
      const request = (await db.query<{ status: string }>("select status from after_sale_requests where fulfillment_id=$1::uuid", [order.fulfillmentId])).rows;
      expect(cancelled!.status).toBe("fulfilled");                       // The buyer's request is always recorded.
      expect(request).toHaveLength(1);
      if (request[0]!.status === "approved_pending_refund") {            // The cancellation won: production must have been refused.
        expect(status).toBe("paid"); expect(produced!.status).toBe("rejected"); outcomes.cancelled++;
      } else {                                                           // Production won: the cancellation waits for review.
        expect(request[0]!.status).toBe("pending_merchant"); expect(status).toBe("processing"); expect(produced!.status).toBe("fulfilled"); outcomes.produced++;
      }
    }
    expect(outcomes.cancelled + outcomes.produced).toBe(40);
  }, 120_000);
});
