// Run on the disposable restricted checkout fixture before and after the migration.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync } from "node:fs";
import { createServer } from "node:http";
import { createPostgresDatabase } from "/app/server/storage/postgres/database.ts";
import { assertCrowdfundingOrderPaymentEligibility } from "/app/server/storage/postgres/crowdfunding-purchase-eligibility.ts";
import { createPostgresPhysicalCommercePaymentRepository } from "/app/server/storage/postgres/physical-commerce-candidate-payment-repository.ts";
import { createPostgresAlipayOrderRepository } from "/app/server/storage/postgres/alipay-order-repository.ts";
import { createAlipayPaymentCandidate } from "/app/server/orchestration/alipay-payment-candidate.ts";
import { createAlipayPaymentCandidateRoutes } from "/app/server/api/routes/alipay-payment-candidate-routes.ts";
import { readJsonBody, send } from "/app/server/api/http.mjs";
import { bindPrivate } from "/app/server/candidates/private-local-channel.ts";
import { createExternalAlipayRuntime } from "/app/server/candidates/alipay-accounting-channel.ts";
import { alipayVerifierOptions } from "/app/tests/fixtures/alipay-app.ts";

const cfg = JSON.parse(readFileSync(0,"utf8"));
for (const url of [cfg.admin,cfg.accounting]) assert.equal(new URL(url).hostname,"127.0.0.1");
assert.ok(["before","after"].includes(cfg.phase));
const admin = createPostgresDatabase({connectionString:cfg.admin});
const db = createPostgresDatabase({connectionString:cfg.accounting});
const id = n => "dece1208-0000-4000-8000-" + String(n).padStart(12,"0");
const person = n => ({accountId:id(n),subject:"fixture-"+n,issuer:"https://synthetic.invalid/consumer",role:"consumer"});
const buyer = person(1), other = person(2);
const repo = createPostgresPhysicalCommercePaymentRepository(db,undefined,true);
const candidate = createAlipayPaymentCandidate({
  ...repo, reserveIntent:repo.reserveOriginalIntent,
  async ensurePrincipal(p) {
    const {rows} = await db.query("select ido_alipay_runtime.assert_payment_principal($1,$2,$3,'consumer') ok",[p.accountId,p.issuer,p.subject]);
    assert.equal(rows[0].ok,true);
  }
}, createPostgresAlipayOrderRepository(db), {
  ...alipayVerifierOptions(), now:Date.now, timeoutMs:5000, describeOrder:()=>"Synthetic order",
  fetcher:async()=>{throw Error("External payment provider calls are forbidden in this fixture");}
});
const directory = mkdtempSync("/tmp/pay-priority-");
const binding = {path:directory+"/account.sock", database:cfg.database, role:"ido_alipay_accounting",
  token:randomUUID(), release:"1".repeat(40)};
const routes = createAlipayPaymentCandidateRoutes({candidate,readJsonBody,send,
  async authenticate(req) {
    if(req.headers.authorization==="Bearer owner") return buyer;
    if(req.headers.authorization==="Bearer peer") return other;
    throw Error("Unexpected synthetic identity");
  }
});
let lastFailure;
const stop = await bindPrivate(binding.path,async(req,res)=>{
  assert.equal(req.headers["x-ido-accounting-channel"],binding.token);
  try { assert.equal(await routes({req,res,url:new URL(req.url,"http://localhost")}),true); }
  catch(error) {
    lastFailure={code:error.code,message:error.message};
    send(res,error.statusCode??503,lastFailure);
  }
});
const gateway = createExternalAlipayRuntime(binding);
const edge = createServer(async(req,res)=>{
  try { assert.equal(await gateway.dispatch({req,res,url:new URL(req.url,"http://localhost")}),true); }
  catch(error) { send(res,503,{code:error.code,error:error.message}); }
});
await new Promise(resolve=>edge.listen(0,"127.0.0.1",resolve));
try {
  const {rows} = await admin.query("select id from orders where user_id=$1 and idempotency_key=$2",[buyer.accountId,id(8)]);
  const order = rows[0].id, key = id(20);
  const path = "http://127.0.0.1:"+edge.address().port+"/api/orders/"+order+"/payment-intents";
  const post = (requestKey=key) => fetch(path,{method:"POST",headers:{authorization:"Bearer owner",
    "content-type":"application/json","idempotency-key":requestKey},body:JSON.stringify({provider:"alipay"})});
  const get = (suffix="",who="owner") => fetch(path+"/by-idempotency/"+key+suffix,{headers:{authorization:"Bearer "+who}});
  const paidRows = async()=>(await admin.query("select count(*)::int n from payments where order_id=$1",[order])).rows[0].n;
  assert.equal((await db.query("select current_user as role")).rows[0].role,binding.role);
  if(cfg.phase==="before") {
    const result=await post();
    assert.equal(result.status,503);
    const error=await result.json();
    assert.equal(lastFailure.code,"42501",JSON.stringify(lastFailure));
    assert.match(lastFailure.message,/crowdfunding_(campaigns|reservations)/);
    assert.equal(error.code,"INTERNAL_ERROR");
    assert.equal((await get()).status,404);
    assert.equal(await paidRows(),0);
    console.log("Original 42501, HTTP 503/404, zero payment rows reproduced");
  } else {
    await admin.query(`insert into public.crowdfunding_campaigns(id,store_id,create_key,title,description,category,
      target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,status,starts_at,ends_at,rules,product_id,final_price,priority_until)
      values($1,$2,$3,'Fixture campaign','Synthetic case','test',10,1,30,5,7,5,'priced',now()-interval '1 day',now(),'{}',$4,20,now()+interval '1 hour')`,
      [id(21),id(4),randomUUID(),id(5)]);
    const reserve = who=>admin.query("insert into public.crowdfunding_reservations(campaign_id,user_id,quantity) values($1,$2,1)",[id(21),who.accountId]);
    await reserve(other);
    const blocked=await post();
    assert.equal(blocked.status,409);
    assert.equal((await blocked.json()).code,"CROWDFUNDING_PRIORITY_REQUIRED");
    assert.equal(await paidRows(),0);
    await reserve(buyer);
    await db.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true)",[buyer.accountId]);
      assert.deepEqual((await tx.query("select user_id from public.crowdfunding_reservations where campaign_id=$1",[id(21)])).rows,[{user_id:buyer.accountId}]);
      await assertCrowdfundingOrderPaymentEligibility(tx,buyer.accountId,order);
    });
    await db.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true)",[other.accountId]);
      assert.equal((await tx.query("select user_id from public.crowdfunding_reservations where campaign_id=$1",[id(21)])).rowCount,0);
    });
    for(const sql of ["select selection from public.crowdfunding_reservations","update public.crowdfunding_reservations set quantity=1 where false"]) {
      await assert.rejects(()=>db.query(sql),e=>e.code==="42501");
    }
    // Exercise the reported ordinary purchase after the campaign priority window ends.
    await admin.query("update public.crowdfunding_campaigns set priority_until=now()-interval '1 minute' where id=$1",[id(21)]);
    for(const [status,replayed] of [[201,"false"],[200,"true"]]) {
      const response=await post();
      const payload=await response.json();
      assert.equal(response.status,status,JSON.stringify(lastFailure));
      assert.equal(response.headers.get("x-idempotency-key"),key);
      assert.equal(response.headers.get("x-idempotency-replayed"),replayed);
      assert.equal(payload.order.paymentStatus,"unpaid");
    }
    assert.equal((await get()).status,200);
    const action=await get("/alipay-app-action");
    assert.equal(action.status,200);
    assert.equal((await action.json()).action.type,"alipay_app");
    assert.equal((await get("","peer")).status,404);
    assert.equal((await post(randomUUID())).status,409);
    assert.equal(await paidRows(),1);
    console.log("Restricted Alipay priority, isolation, 201/false, 200/true, recovery 200, signed app action, one unpaid intent passed");
  }
} catch(error) {
  console.error("Fixture failure:",error.message);
  process.exitCode=1;
} finally {
  await new Promise(resolve=>edge.close(resolve));
  await gateway.stop();
  await stop();
  rmdirSync(directory);
  await Promise.all([db.close(),admin.close()]);
}
