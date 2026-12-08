// Run before and after the patch against the same disposable Shenzhen fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createPostgresDatabase } from "/app/server/storage/postgres/database.ts";
import { createPostgresCommerceRepository } from "/app/server/storage/postgres/commerce-repository.ts";
import { createCommerceService } from "/app/server/orchestration/commerce-service.ts";

const cfg = JSON.parse(readFileSync(0, "utf8"));
for (const connection of [cfg.admin, cfg.web]) assert.equal(new URL(connection).hostname, "127.0.0.1");
assert.ok(["before", "after"].includes(cfg.phase));
process.env.WEB_CONSUMER_IDENTITY_SYNC = "restricted-v1";
const admin = createPostgresDatabase({ connectionString: cfg.admin });
const web = createPostgresDatabase({ connectionString: cfg.web });
const commerce = createCommerceService(createPostgresCommerceRepository(web));
const id = n => "dece1208-0000-4000-8000-" + String(n).padStart(12, "0");
const person = n => ({ accountId: id(n), subject: "fixture-" + n, issuer: "https://synthetic.invalid/consumer",
  role: "consumer", email: null, displayName: "Fixture", avatarUrl: null, assuranceLevel: "aal1", authenticationMethods: [] });
const buyer = person(1), other = person(2);
const line = { product_id: id(5), variant_id: id(6), expected_price_version: id(7), quantity: 1, customization: {} };
const checkout = address => ({ source: "direct", address_id: address, items: [line] });
const key = id(8), session = id(9), binding = { session_binding_id: session };
const state = async () => (await admin.query(
  "select stock,(select count(*)::int from orders where user_id=$2 and idempotency_key=$3) as orders from product_variants where id=$1",
  [line.variant_id, buyer.accountId, key])).rows[0];
try {
  assert.equal((await web.query("select current_user=session_user and not (rolsuper or rolbypassrls) as ordinary from pg_roles where rolname=current_user")).rows[0].ordinary, true);
  if (cfg.phase === "before") {
    await commerce.listAddresses(buyer);
    await commerce.listAddresses(other);
    await admin.query("insert into product_categories(id,name,slug,allows_products,status) values($1,'Fixture',$2,true,'active')", [id(3),id(3)]);
    await admin.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture',$3,'merchant','active',now()+interval '1 day')", [id(4),other.accountId,id(4)]);
    await admin.query("insert into products(id,store_id,category_id,sku,name,category,price_version,base_price,shipping_fee,status) values($1,$2,$3,$4,'Pendant','Fixture',$5,18,2,'active')", [id(5),id(4),id(3),id(5),id(7)]);
    await admin.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1,$2,'Silver',$3,18,$4,5)", [id(6),id(5),id(6),id(7)]);
    const address = (await commerce.createAddress(buyer,{recipient:"Fixture",phone:"13900000000",province:"A",city:"B",district:"C",detail:"D",is_default:true},randomUUID())).item.id;
    await commerce.prepareOrderSubmissionIntent(buyer,{...binding,idempotency_key:key,checkout:checkout(address)},key);
    await assert.rejects(() => commerce.commitOrderSubmissionIntent(buyer,key,binding),
      error => error.code === "42501" && error.message.includes("designer_order_intents"));
    assert.deepEqual(await state(),{stock:5,orders:0});
  } else {
    assert.equal((await commerce.currentOrderSubmissionIntent(buyer,session)).intent.status,"submitted");
    const receipt = (await commerce.commitOrderSubmissionIntent(buyer,key,binding)).item;
    assert.equal(receipt.status,"pending_payment");
    assert.equal(receipt.total,20);
    assert.equal((await commerce.commitOrderSubmissionIntent(buyer,key,binding)).item.id,receipt.id);
    assert.equal((await commerce.getOrder(buyer,receipt.id)).payment_status,"unpaid");
    await assert.rejects(() => commerce.getOrder(other,receipt.id), error => error.code === "ORDER_NOT_FOUND");
    assert.deepEqual(await state(),{stock:4,orders:1});
    await commerce.consumeOrderSubmissionIntent(buyer,key,binding);
    await admin.query("insert into designer_order_intents(user_id,idempotency_key,request_fingerprint,payload) values($1,$2,repeat('a',64),'{}')", [buyer.accountId,id(10)]);
    await admin.query("update designer_order_intents set state='invalidated', payload=null, invalidation_code='AI_DESIGNER_PURCHASE_QUOTE_CHANGED' where user_id=$1 and idempotency_key=$2", [buyer.accountId,id(10)]);
    const address = (await commerce.listAddresses(buyer)).items[0].id;
    await assert.rejects(() => commerce.createOrder(buyer,checkout(address),id(10)), error => error.message.includes("DESIGNER_INTENT_INVALIDATED"));
    assert.deepEqual(await state(),{stock:4,orders:1});
    await assert.rejects(() => web.query("select state from public.designer_order_intents"), error => error.code === "42501");
    const asCheckout = (person, sql) => admin.run(async tx => {
      await tx.query("set local role ido_consumer_checkout_owner");
      await tx.query("select set_config('app.account_id',$1,true)",[person.accountId]);
      return tx.query(sql,[id(10)]);
    });
    const lock = "select state from public.designer_order_intents where idempotency_key=$1 for update";
    assert.deepEqual((await asCheckout(buyer,lock)).rows,[{state:"invalidated"}]);
    assert.equal((await asCheckout(other,lock)).rows.length,0);
    await assert.rejects(() => asCheckout(buyer,"select payload from public.designer_order_intents where idempotency_key=$1"), error => error.code === "42501");
    await assert.rejects(() => asCheckout(buyer,"update public.designer_order_intents set user_id=user_id where idempotency_key=$1"), error => error.code === "42501");
  }
  console.log(JSON.stringify({ phase: cfg.phase, passed: true, ...await state() }));
} catch (error) {
  console.error(error.code, error.message, error.stack?.split("\n").find(s => s.includes("[eval")));
  process.exitCode = 1;
} finally {
  await web.close();
  await admin.close();
}
