import assert from "node:assert/strict";
import { randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createPostgresDatabase } from "/app/server/storage/postgres/database.ts";
import { createPostgresAfterSalesRepository } from "/app/server/storage/postgres/after-sales-repository.ts";
import { createManagementBookHandler } from "/app/server/candidates/management-book-reader.ts";
import { createPostgresPaymentRepository } from "/app/server/storage/postgres/payment-repository.ts";
import { alipayReference } from "/app/server/integrations/alipay-app-order.ts";
import { createAlipayOrderQuery } from "/app/server/integrations/alipay-order-query.ts";
import { alipayQueryBody, alipayQueryResponse } from "/app/tests/fixtures/alipay-query.ts";
import { alipayPlatformKeys, alipayVerifierOptions } from "/app/tests/fixtures/alipay-app.ts";
import { paymentFingerprint } from "/app/server/context/payment.ts";
import { createPostgresAlipayRefundBusinessRepository } from "/app/server/storage/postgres/alipay-refund-business-repository.ts";
import { createPostgresAlipayRefundCommandRepository } from "/app/server/storage/postgres/alipay-refund-command-repository.ts";
import { createAlipayRefundCommandService } from "/app/server/orchestration/alipay-refund-command-service.ts";
import { createAlipayRefundBusinessService } from "/app/server/orchestration/alipay-refund-business-service.ts";
import { createPostgresPlatformGovernanceRepository } from "/app/server/storage/postgres/platform-governance-repository.ts";
import { createAfterSalesService } from "/app/server/orchestration/after-sales-service.ts";
import { createAfterSalesRoutes } from "/app/server/api/routes/after-sales-routes.ts";
import { createStripeRefundGateway } from "/app/server/engines/refund-gateway.ts";
import { readJsonBody, send } from "/app/server/api/http.mjs";

const cfg = JSON.parse(readFileSync(0,"utf8"));
const connect = role => {
  assert.equal(new URL(cfg[role]).hostname,"127.0.0.1");
  return createPostgresDatabase({connectionString:cfg[role]});
};
const admin=connect("admin"), web=connect("web"), operations=connect("operations"), management=connect("management"), accounting=connect("accounting");
process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
const cases=createPostgresAfterSalesRepository(web,true);
const id=randomUUID, buyer=id(), peer=id(), shop=id(), order=id(), fulfillment=id();
const note="Synthetic ten-fen refund", product=id(), variant=id(), version=id();
const providers={}, domainPrincipal={};
async function person(domain,storeId=null) {
  const issuer="https://synthetic.invalid/"+domain, subject=id(), accountId=id();
  await admin.query("insert into profiles(id,identity_subject,identity_issuer,account_domain,display_name) values($1,$2,$3,$4,'Fixture')",[accountId,subject,issuer,domain]);
  await admin.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id) values($1,$2,$3,$4,'Fixture',$5)",[accountId,domain,subject,issuer,storeId]);
  return {accountId,subject,issuer,accountDomain:domain,role:domain==="store"?"merchant":"admin",assuranceLevel:"aal2",authenticatedAt:Math.floor(Date.now()/1000),authenticationMethods:[]};
}
const handler=createManagementBookHandler(management,providers,operations);
const buyerRoutes=createAfterSalesRoutes({service:createAfterSalesService(cases,createStripeRefundGateway({})),send,
  readJsonBody:req=>readJsonBody(req,65536),authenticate:async req=>{
    assert.equal(req.headers.authorization,"Bearer buyer");
    return {accountId:buyer,subject:buyer,issuer:"https://synthetic.invalid/consumer",role:"consumer",accountDomain:"consumer",
      email:null,displayName:"Fixture buyer",avatarUrl:null,assuranceLevel:"aal1",authenticationMethods:[]};
  }});
const http=createServer(async(req,res)=>{
  try { const url=new URL(req.url,"http://localhost");
    if(!await handler(req,res,url) && !await buyerRoutes({req,res,url}))res.writeHead(404).end(); }
  catch(e){res.writeHead(e.statusCode??500).end(JSON.stringify({error:e.message,code:e.code}));}
});
let stage="initialization";
try {
  await new Promise(done=>http.listen(0,"127.0.0.1",done));
  for (const uid of [buyer,peer]) await admin.query("insert into profiles(id,identity_subject,identity_issuer,display_name) values($1,$2,'https://synthetic.invalid/consumer','Fixture buyer')",[uid,uid]);
  await admin.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Fixture',$3,'merchant','active')",[shop,peer,shop]);
  for(const domain of ["store","platform"]) {
    const principal=await person(domain,domain==="store"?shop:null);
    domainPrincipal[domain]=principal;
    providers[domain]={authenticate:async value=>{assert.equal(value,"Bearer fixture");return principal;}};
  }
  const reviewer=domainPrincipal.platform;
  await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Local fixture')",[reviewer.accountId]);
  await admin.query("insert into account_roles(user_id,role,active,source) values($1,'admin',true,'fixture')",[reviewer.accountId]);
  await admin.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at) values($1,$2,$3,'pending_payment','unpaid',0.10,0.10,'CNY',$4,repeat('a',64),now()+interval '30 minutes')",[order,order,buyer,id()]);
  await admin.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Fixture','pending_payment',0.10)",[fulfillment,order,shop]);
  await admin.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status) values($1,$2,$3,'Fixture','test',0.10,$4,'active')",[product,shop,product,version]);
  await admin.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1,$2,'Fixture',$3,0.10,$4,10)",[variant,product,variant,version]);
  await admin.query("insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,$5,$6,'Fixture',$7,0.10,1,0.10,$8)",[id(),order,fulfillment,product,variant,shop,variant,version]);
  stage="locally signed original collection";
  const options={...alipayVerifierOptions(),now:Date.now}, key=id(), fp=paymentFingerprint({orderId:order,provider:"alipay"});
  const payments=createPostgresPaymentRepository(admin), reserved=await payments.reserveIntent(buyer,order,{provider:"alipay"},key,fp);
  const reference=alipayReference(options,reserved.attempt.id), tradeNo=BigInt("0x"+id().replaceAll("-","")).toString().slice(0,28);
  await payments.completeIntent(buyer,reserved.attempt.id,key,fp,{provider:"alipay",providerPaymentId:reference.providerPaymentId,clientAction:{},expiresAt:reserved.order.paymentDueAt});
  const paidAt=new Date(Date.now()+8*3600000-1000).toISOString().slice(0,19).replace("T"," ");
  const receipt=JSON.stringify(alipayQueryBody({out_trade_no:reference.outTradeNo,trade_no:tradeNo,total_amount:"0.10",send_pay_date:paidAt}));
  await payments.applyProviderFact(await createAlipayOrderQuery({...options,transport:async()=>alipayQueryResponse(receipt)}).queryPayment({localPaymentId:reserved.attempt.id,orderId:order,provider:"alipay",providerPaymentId:reference.providerPaymentId,amountMinor:10,currency:"CNY"}));
  stage="restricted buyer eligibility and submission";
  const query={orderId:order,status:"all",limit:10};
  assert.equal((await cases.list(buyer,"consumer",query)).items.length,0);
  assert.equal((await cases.refundEligibility(buyer,fulfillment)).available_amount,0.10);
  assert.equal(await cases.refundEligibility(peer,fulfillment),null);
  const input={fulfillmentId:fulfillment,requestType:"refund_only",reasonCode:"test",reason:note,evidence:{},idempotencyKey:id()};
  async function buyerCall(suffix,body) {
    const res=await fetch("http://127.0.0.1:"+http.address().port+"/api/after-sales"+suffix,
      {method:body?"POST":"GET",headers:{authorization:"Bearer buyer","content-type":"application/json",
        ...(body?{"idempotency-key":body.idempotencyKey}:{})},body:body&&JSON.stringify(body)});
    const raw=await res.text();assert.ok(res.ok,suffix+" "+res.status+" "+raw.slice(0,250));
    if(body)assert.equal(res.headers.get("x-idempotency-key"),body.idempotencyKey);
    return {item:JSON.parse(raw),replayed:res.headers.get("x-idempotency-replayed")==="true",status:res.status};
  }
  assert.equal((await buyerCall("?orderId="+order)).item.items.length,0);
  assert.equal((await buyerCall("/fulfillments/"+fulfillment+"/refund-eligibility")).item.available_amount,0.1);
  const results=await Promise.all([0,1].map(()=>buyerCall("",input)));
  const sale=results[0].item.id;
  assert.equal(results[1].item.id,sale);
  assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
  assert.equal((await buyerCall("/"+sale)).item.id,sale);
  assert.equal(await cases.get(peer,"consumer",sale),null);
  assert.equal((await cases.list(buyer,"consumer",query)).items[0].id,sale);
  assert.equal((await cases.refundEligibility(buyer,fulfillment)).reason,"AFTER_SALE_ALREADY_ACTIVE");
  stage="restricted buyer message send and authoritative single-message readback";
  {
    const msgKey=id();
    const sent=await buyerCall("/"+sale+"/messages",{body:"买家补充说明：请确认原路退回",audience:"participants",attachments:[],idempotencyKey:msgKey});
    assert.equal(sent.item.sender_role,"consumer");
    const verified=await buyerCall("/"+sale+"/messages/"+sent.item.id);
    assert.equal(verified.item.id,sent.item.id);
    assert.equal(verified.item.body,"买家补充说明：请确认原路退回");
    assert.equal(await cases.getMessage(peer,"consumer",sale,sent.item.id),null);
  }
  async function call(domain,suffix,body,key) {
    const path="/api/"+(domain==="store"?"merchant":"admin")+"/after-sales"+suffix;
    const res=await fetch("http://127.0.0.1:"+http.address().port+path,{method:body?"POST":"GET",headers:{authorization:"Bearer fixture","content-type":"application/json","x-ido-identity-scope":domain,...(key?{"idempotency-key":key}:{})},body:body&&JSON.stringify(body)});
    const raw=await res.text(); assert.equal(res.status,200,path+" "+raw.slice(0,300));
    return JSON.parse(raw);
  }
  stage="store direct refund decision (Rule 1: unsettled & <= limit goes straight to approved_pending_refund)";
  {
    const key=id(), body={action:"accept",note,idempotency_key:key};
    assert.ok((await call("store","?orderId="+order)).items.some(r=>r.id===sale));
    assert.equal((await call("store","/"+sale)).id,sale);
    const result=await call("store","/"+sale+"/actions",body,key);
    assert.equal(result.status,"approved_pending_refund");
    assert.equal(Number(result.approved_amount),0.10);
    assert.equal((await call("store","/"+sale+"/action-receipts/"+key)).idempotency_key,key);
    assert.equal((await call("store","/"+sale+"/actions",body,key)).version,result.version);
    assert.ok((await call("platform","?orderId="+order)).items.some(r=>r.id===sale));
    assert.equal((await call("platform","/"+sale)).id,sale);
  }
  stage="restricted accounting automated direct-refund scheduler and signed refund (no platform prepare_refund)";
  const calls=[];
  const provider={...options,timeoutMs:5000,async fetcher(url,init){
    const fields=new URLSearchParams(init.body), method=fields.get("method"), biz=JSON.parse(fields.get("biz_content"));
    calls.push(method); assert.equal(biz.out_trade_no,reference.outTradeNo);
    const check=method==="alipay.trade.fastpay.refund.query"; assert.ok(check||method==="alipay.trade.refund");
    if(!check)assert.equal(biz.refund_amount,"0.10");
    const raw=JSON.stringify({code:"10000",trade_no:tradeNo,out_trade_no:reference.outTradeNo,...(check?{out_request_no:biz.out_request_no,total_amount:"0.10",refund_amount:"0.10",refund_status:"REFUND_SUCCESS"}:{refund_fee:"0.10",fund_change:"Y"})});
    const sig=sign("RSA-SHA256",Buffer.from(raw),alipayPlatformKeys.privateKey).toString("base64");
    const r=new Response('{"'+(check?"alipay_trade_fastpay_refund_query_response":"alipay_trade_refund_response")+'":'+raw+',"sign":'+JSON.stringify(sig)+'}',{headers:{"content-type":"application/json"}});
    Object.defineProperty(r,"url",{value:url});return r;
  }};
  const business=createPostgresAlipayRefundBusinessRepository(accounting,true);
  const runner=createAlipayRefundCommandService(createPostgresAlipayRefundCommandRepository(accounting,true),provider,note);
  const platform=createPostgresPlatformGovernanceRepository(accounting,true);
  const service=createAlipayRefundBusinessService(business,runner,provider,note,platform);
  const directCommand=await service.prepareNextDirectRefund();
  assert.ok(directCommand && directCommand.afterSaleId===sale,"Expected automated merchant-direct refund scheduler to pick up approved_pending_refund");
  assert.equal(await service.prepareNextDirectRefund(),null,"Second scheduler poll must not prepare a duplicate refund");
  stage="verified provider receipt and order projection";
  for(let i=0;i<3;i++){const receipt=await service.reconcile(directCommand.refundId);if(receipt.status==="succeeded")break;}
  assert.equal((await cases.get(buyer,"consumer",sale)).status,"refund_confirmed");
  assert.equal((await admin.query("select payment_status from orders where id=$1",[order])).rows[0].payment_status,"refunded");
  assert.equal((await cases.refundEligibility(buyer,fulfillment)).refunded_amount,0.10);
  assert.equal(calls.filter(x=>x==="alipay.trade.refund").length,1);
  console.log("PASS restricted buyer (including message readback), merchant direct-refund scheduler, and signed final order projection");
} catch(error) {
  console.error(JSON.stringify({stage,code:error.code,message:error.message,where:error.where,frame:error.stack?.split("\n").filter(line=>line.includes("/app/server")).slice(0,4)}));
  process.exitCode=1;
} finally {
  await new Promise(done=>http.close(done));
  await Promise.all([admin,web,management,operations,accounting].map(db=>db.close()));
}
