import { randomUUID, generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";
import { managementAccountId } from "../../server/context/management-account.ts";
import { initializeRequestContext,sendError } from "../../server/api/http.mjs";
import { createManagementBookHandler } from "../../server/candidates/management-book-reader.ts";
import type { checkLimitedDraftReviewPaths } from "./limited-drafts-reviews.ts";

export async function checkManagementBooks(owner:Database,shared:Awaited<ReturnType<typeof checkLimitedDraftReviewPaths>>,manager:Database,payment:Database, name:string, webRole:string, mgmtRole:string,payRole:string) {
  if(![name,webRole,mgmtRole,payRole].every(x=>/^[a-z_][a-z0-9_]+$/.test(x)))throw Error("Invalid fixture name");
  async function install(file:string) {
    let sql=(await readFile("ops/consumer-web-runtime-20261206/"+file,"utf8")).replaceAll("\r\n","\n").replace(/^\\set ON_ERROR_STOP on\n/,"").replaceAll("\\gset",";");
    for(const [key,value] of Object.entries({expected_db:name,web_role:webRole,management_role:mgmtRole,payment_role:payRole})){
      sql=sql.replaceAll(":'"+key+"'","'"+value+"'").replaceAll(':"'+key+'"','"'+value+'"');
    }
    await owner.query(sql);
  }
  await install("install-finance-materialization.sql");
  await install("install-management-book-reads.sql");
  await install("install-management-book-reads.sql");
  const issuers={store:"https://release.invalid/realms/store",platform:shared.managementIssuer};
  const keys=generateKeyPairSync("ec",{namedCurve:"P-256"});
  const jwk={...keys.publicKey.export({format:"jwk"}),kid:"local",alg:"ES256",use:"sig"};
  const provider=(domain:"store"|"platform")=>createJwtIdentityProvider({issuer:issuers[domain],audience:domain+"-api",authorizedParty:domain,accountDomain:domain,fetch:async()=>new Response(JSON.stringify({keys:[jwk]}))});
  function token(domain:"store"|"platform",sub:string,aal="aal2",override:Record<string,unknown>={}) {
    const now=Math.floor(Date.now()/1000),input=[{alg:"ES256",kid:"local"},{sub,iss:issuers[domain],aud:domain+"-api",azp:domain,exp:now+300,iat:now,auth_time:now,aal,...override}]
      .map(x=>Buffer.from(JSON.stringify(x)).toString("base64url")).join(".");
    return "Bearer "+input+"."+sign("sha256",Buffer.from(input),{key:keys.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
  }
  async function register(domain:"store"|"platform",sub:string,store:string|null,role?:string) {
    const id=managementAccountId(domain,issuers[domain],sub);
    await owner.query("insert into public.profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,$2,$3,$4,'Local verifier')",[id,domain,issuers[domain],sub]);
    await owner.query("insert into public.management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) values($1,$2,$3,$4,'Local verifier',$5)",[id,domain,issuers[domain],sub,store]);
    if(role)await owner.query("insert into public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$1,'Local verification')",[id,role]);
    return id;
  }
  const storeSub=randomUUID(),foreignSub=randomUUID(),financeSub=randomUUID(),orderSub=randomUUID(),otherStore=randomUUID();
  await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Foreign',$3,'merchant','active',now()+interval '1 year')",[otherStore,shared.author,"fixture-"+otherStore]);
  const sibling=randomUUID();
  await owner.query("insert into public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Other store','completed',20)",[sibling,shared.order,otherStore]);
  await owner.query("insert into public.order_items(id,order_id,fulfillment_id,product_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values(gen_random_uuid(),$1,$2,$3,$4,'Sibling item','two',20,1,20,gen_random_uuid())",[shared.order,sibling,shared.product,otherStore]);
  await register("store",storeSub,shared.store);await register("store",foreignSub,otherStore);
  await register("platform",financeSub,null,"finance_operator");await register("platform",orderSub,null,"order_operator");
  expect((await manager.query("select * from ido_store_book.orders")).rows).toHaveLength(0);
  for(const actor of [manager,payment]){
    await expect(actor.query("update public.store_settlement_entries set amount=0 where false")).rejects.toMatchObject({code:"42501"});
    await expect(actor.query("select address_snapshot from public.orders limit 0")).rejects.toMatchObject({code:"42501"});
  }
  await expect(manager.query("select ido_finance_runtime.materialize_completed_sales()")).rejects.toMatchObject({code:"42501"});
  const handler=createManagementBookHandler(manager,{platform:provider("platform"),store:provider("store")});
  const server=createServer((req,res)=>{
    initializeRequestContext(req,res);
    void handler(req,res,new URL(req.url??"/","http://local")).then(handled=>{if(!handled){res.writeHead(404);res.end();}}).catch(error=>sendError(res,error));
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  const get=(path:string,authorization:string)=>fetch(base+path,{headers:{authorization}});
  try {
    const seller=token("store",storeSub),foreign=token("store",foreignSub),finance=token("platform",financeSub),operator=token("platform",orderSub),moderator=token("platform",shared.managementSubject);
    expect((await get("/api/merchant/settlements",seller)).status).toBe(503);
    expect((await payment.query("select ido_finance_runtime.materialize_completed_sales() n")).rows).toEqual([{n:4}]);
    expect((await payment.query("select ido_finance_runtime.materialize_completed_sales() n")).rows).toEqual([{n:0}]);
    expect((await get("/api/merchant/orders",seller)).status).toBe(200);
    const detail=await get("/api/merchant/orders/"+shared.fulfillment,seller);
    expect(detail.status).toBe(200);const itemData=JSON.stringify(await detail.json());expect(itemData).toContain(shared.fulfillment);expect(itemData).not.toContain("Sibling item");
    expect((await get("/api/merchant/orders/"+shared.fulfillment,foreign)).status).toBe(404);
    const ledger=await get("/api/merchant/settlements",seller);
    expect(ledger.status).toBe(200);expect(JSON.stringify(await ledger.json())).toContain(shared.fulfillment);
    const empty=await get("/api/merchant/settlements",foreign);expect(empty.status).toBe(200);const otherBook=JSON.stringify(await empty.json());expect(otherBook).not.toContain(shared.fulfillment);expect(otherBook).toContain(sibling);
    expect((await get("/api/admin/orders/"+shared.order,operator)).status).toBe(200);
    expect((await get("/api/admin/orders/"+shared.order,finance)).status).toBe(403);
    expect((await get("/api/admin/settlement-reconciliations",finance)).status).toBe(200);
    expect((await get("/api/admin/settlement-reconciliations",operator)).status).toBe(403);
    expect((await get("/api/admin/order-reviews",moderator)).status).toBe(200);
    const pendingReview=randomUUID(),pendingItem=randomUUID(),approvalKey=randomUUID();
    await owner.query("insert into public.order_items(id,order_id,fulfillment_id,product_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,$5,'Review target','approve',10,1,10,gen_random_uuid())",[pendingItem,shared.order,shared.fulfillment,shared.product,shared.store]);
    await owner.query("insert into public.product_reviews(id,product_id,reviewer_name,rating,body,status) values($1,$2,'Fixture',4,'Awaiting review','hidden')",[pendingReview,shared.product]);
    await owner.query("insert into public.order_item_reviews(order_item_id,order_id,user_id,review_id,moderation_status,source_event_key,request_fingerprint) values($1,$2,$3,$4,'pending_review',$5,repeat('a',64))",[pendingItem,shared.order,shared.author,pendingReview,"fixture:"+pendingReview]);
    const patch=(authorization:string)=>fetch(base+"/api/admin/order-reviews/"+pendingReview,{method:"PATCH",headers:{authorization,"idempotency-key":approvalKey,"content-type":"application/json"},body:JSON.stringify({action:"approve",reason:"Internal verified review",idempotency_key:approvalKey})});
    expect((await patch(finance)).status).toBe(403);
    expect((await patch(moderator)).status).toBe(200);
    expect((await patch(moderator)).headers.get("x-idempotency-replayed")).toBe("true");
    expect((await owner.query("select actor_id from public.platform_admin_audit_events where resource_type='order_review' and resource_id=$1",[pendingReview])).rows).toEqual([{actor_id:shared.moderator}]);
    expect((await get("/api/admin/order-reviews",token("platform",shared.managementSubject,"aal1"))).status).toBe(403);
    expect((await get("/api/admin/order-reviews",finance)).status).toBe(403);
    expect((await get("/api/admin/order-reviews",seller)).status).toBe(401);
    expect((await get("/api/admin/order-reviews",token("platform",shared.managementSubject,"aal2",{iss:"https://release.invalid/realms/consumer"}))).status).toBe(401);
    const csv=await get("/api/admin/settlement-reconciliations/export.csv",finance);expect(csv.status).toBe(200);expect(csv.headers.get("content-type")).toMatch(/text\/csv/u);
    expect((await owner.query("select event_type from public.settlement_reconciliation_export_events where export_id=$1 order by created_at,id",[csv.headers.get("x-reconciliation-export-id")])).rows).toEqual([{event_type:"requested"},{event_type:"prepared"}]);
    await owner.query("update public.management_accounts set status='suspended' where id=$1",[shared.moderator]);
    expect((await get("/api/admin/order-reviews",moderator)).status).toBe(403);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
  const before=(await owner.query("select id from public.store_settlement_entries order by id")).rows;
  await install("rollback-management-book-reads.sql");
  expect((await owner.query("select to_regnamespace('ido_management_book') name")).rows).toEqual([{name:null}]);
  expect((await owner.query("select count(*)::int n from public.settlement_reconciliation_export_events")).rows[0].n).toBeGreaterThanOrEqual(2);
  await install("rollback-finance-materialization.sql");
  expect((await owner.query("select id from public.store_settlement_entries order by id")).rows).toEqual(before);
}
