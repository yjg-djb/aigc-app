import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {managementBookScope} from "/app/server/candidates/management-book-reader.ts";

export async function verifyStoreAfterSaleReads({admin, shop, buyer, call, registrations, providers}) {
  const path = "/api/merchant/after-sales";
  assert.equal(managementBookScope("GET", path), "store.orders");
  for (const [method, suffix] of [["POST", ""], ["GET", "/case/messages"], ["POST", "/case/actions"]]) {
    assert.equal(managementBookScope(method, path + suffix), null);
  }

  const otherShop = (await admin.query("select id from stores where id<>$1 and status='active' limit 1", [shop])).rows[0].id;
  const otherToken = registrations.store.applicant(randomUUID());
  const peer = await providers.store.authenticate("Bearer " + otherToken);
  await admin.query("insert into profiles(id,identity_subject,identity_issuer,account_domain,display_name) values($1,$2,$3,'store','Local second shop')",
    [peer.accountId, peer.subject, peer.issuer]);
  await admin.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id) values($1,'store',$2,$3,'Local second shop',$4)",
    [peer.accountId, peer.subject, peer.issuer, otherShop]);
  const order = randomUUID();
  await admin.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at) values($1,$2,$3,'paid','paid',24,24,'CNY',$4,repeat('a',64),now())",
    [order, "TEST-" + order, buyer, randomUUID()]);
  const cases = [];
  for (const store of [shop, otherShop]) {
    const fulfillment = randomUUID();
    await admin.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Test shop','paid',8)",
      [fulfillment, order, store]);
    for (const status of store === shop ? ["withdrawn", "pending_merchant"] : ["pending_merchant"]) {
      const id = randomUUID();
      await admin.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount) values($1,$2,$3,$4,$5,$6,'cancel_refund',$7,'test','Test return',8)",
        [id, "TEST-" + id, order, fulfillment, buyer, store, status]);
      cases.push(id);
    }
  }

  const token = registrations.store.token("1");
  const filtered = path + "?orderId=" + order + "&reason_code=test";
  const first = await call(filtered + "&limit=1", token, 200);
  assert.ok(first.next_cursor);
  const next = filtered + "&limit=1&cursor=" + encodeURIComponent(first.next_cursor);
  const second = await call(next, token, 200);
  assert.deepEqual([first.items[0].id, second.items[0].id].sort(), cases.slice(0, 2).sort());
  assert.equal(second.next_cursor, null);
  await call(next, otherToken, 400);
  const otherItems = (await call(filtered, otherToken, 200)).items;
  assert.deepEqual(otherItems.map(item => item.id), [cases[2]]);
  const own = await call(path + "/" + cases[0], token, 200);
  assert.equal(own.requested_amount, 8);
  assert.equal(own.store_name, "Test shop");
  assert.ok(!("user_id" in own) && !("consumer_evidence" in own));
  await call(path + "/" + cases[0], otherToken, 404);
  await call(path + "/" + cases[2], token, 404);
  await admin.query("update management_accounts set status='suspended' where id=$1", [peer.accountId]);
  await call(filtered, otherToken, 403);
}
