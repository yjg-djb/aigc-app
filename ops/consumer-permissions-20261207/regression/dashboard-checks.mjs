import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {agentAppResourceFixture} from "../../../tests/fixtures/agent-app-resources.ts";
import {createManagementIdentityProvider} from "../../../server/engines/management-identity.ts";
import {createPostgresDatabase} from "../../../server/storage/postgres/database.ts";
import {createPostgresAiGenerationRepository} from "../../../server/storage/postgres/ai-generation-repository.ts";
import {createPostgresExperiencePolicyRepository} from "../../../server/storage/postgres/ai-experience-policy-repository.ts";
import {createManagementBookHandler,managementBookScope} from "../../../server/candidates/management-book-reader.ts";
import {createRefundFixture} from "./refund-inventory-fixture.ts";
import {createPostgresAfterSalesRepository} from "../../../server/storage/postgres/after-sales-repository.ts";
import {observationContextHeader} from "../../../server/candidates/management-observation.ts";
import {openManagementOperations} from "../../../server/candidates/management-operations-runtime.mjs";
import {buildProductReviewSnapshot} from "../../../server/context/product-governance.ts";
import {createPostgresManagementAccountRepository} from "../../../server/storage/postgres/management-account-repository.ts";
import {createPostgresPlatformSupervisionRepository} from "../../../server/storage/postgres/platform-supervision-repository.ts";
import {initializeRequestContext,sendError,send} from "../../../server/api/http.mjs";

export async function dashboardChecks({cfg,admin,shop,product,buyer,check,reviewWork,community}){
 const domains=["store","platform"];
 const registrations={},providers={};
 for(const domain of domains){
   const issuer="https://"+domain+".local.invalid", f=agentAppResourceFixture(cfg.management,issuer);
   const env={}; const prefix=domain.toUpperCase()+"_OIDC_";
   for(const [name,value] of Object.entries({ISSUER_URL:issuer,AUDIENCE:domain,CLIENT_ID:domain+"-client",JWKS_URL:f.environment.OIDC_JWKS_URL}))env[prefix+name]=value;
   providers[domain]=createManagementIdentityProvider(env,domain,f.transports.identity);
   const subject=randomUUID(), token=(acr="2")=>f.token(subject,{aud:domain,azp:domain+"-client",acr,auth_time:Math.floor(Date.now()/1000)});
   const p=await providers[domain].authenticate("Bearer "+token());
   await admin.query("insert into profiles(id,identity_subject,identity_issuer,account_domain,display_name) values($1,$2,$3,$4,'local manager')",[p.accountId,p.subject,p.issuer,domain]);
   await admin.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name,store_id) values($1,$2,$3,$4,'local manager',$5)",[p.accountId,domain,p.subject,p.issuer,domain==="store"?shop:null]);
   registrations[domain]={p,token,applicant:(id)=>f.token(id,{aud:domain,azp:domain+"-client",acr:"2",auth_time:Math.floor(Date.now()/1000)})};
 }
 const pid=registrations.platform.p.accountId;
 await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'auditor','active',$1,'synthetic local test')",[pid]);
 const db=createPostgresDatabase({connectionString:cfg.management});
 const ops=createPostgresDatabase({connectionString:cfg.operations});
 const ordinary=createPostgresDatabase({connectionString:cfg.web});
 const fallbackAccess={};
 try {
   for(const domain of domains){
     const original=createPostgresManagementAccountRepository(ordinary);
     try{await original.assertAccess(registrations[domain].p);fallbackAccess[domain]={status:"accepted"};}
     catch(error){fallbackAccess[domain]={status:"rejected",code:String(error.code??""),reason:String(error.message).slice(0,140)};}
   }
 }finally{await ordinary.close();}
 cfg.managementFallbackAccess=fallbackAccess;
 const routeResults=new Map();
 cfg.managementHttp=[];
 const route=createManagementBookHandler(db,providers,ops);
 const server=createServer((req,res)=>{initializeRequestContext(req,res);void route(req,res,new URL(req.url,"http://127.0.0.1")).then(ok=>{if(!ok)send(res,404,{});}).catch(error=>{
     if(["42501","42702","42703","42P01","P0001","22P02","23503","23514"].includes(error.code)){
       const context=String(error.where??"").split("\n").filter(s=>/^(PL\/pgSQL|SQL) function/i.test(s)).slice(0,6).join(" ");
       res.setHeader("x-local-fixture-diagnostic",(error.message+" "+context).replace(/[^a-z0-9_ .:-]/gi,"").slice(0,650));
     }
     sendError(res,error);
 });});
 await new Promise(done=>server.listen(0,"127.0.0.1",done));
 const observationEnv={APP_RUNTIME_MODE:"staging",DEPLOYMENT_SCOPE:"local-observation-test"};
 async function call(path,token,status,method="GET",body,requestKey){
    const headers=token?{authorization:"Bearer "+token}: {};
    if(path.startsWith("/api/admin/operations/") && !path.startsWith("/api/admin/operations/ai"))headers["x-ido-observation-runtime"]=observationContextHeader(observationEnv);
    if(body)headers["content-type"]="application/json";
    if(body?.idempotency_key)headers["idempotency-key"]=body.idempotency_key;
    if(requestKey)headers["idempotency-key"]=requestKey;
    const res=await fetch("http://127.0.0.1:"+server.address().port+path,{method,headers,body:body?JSON.stringify(body):undefined});
    const data=await res.json();
    const routeId=method+" "+path.split("?")[0].replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi,"{id}");
    let entry=routeResults.get(routeId);
    if(!entry){entry={route:routeId,statuses:[]};routeResults.set(routeId,entry);cfg.managementHttp.push(entry);}
    if(!entry.statuses.includes(res.status))entry.statuses.push(res.status);
    assert.equal(res.status,status,[method,path,res.status,data.code,res.headers.get("x-local-fixture-diagnostic")].join(" "));
    return data;
 }
 try{
   await check("management runtime opens only the separate file-bound operations identity",async()=>{
     const temp=await mkdtemp(join(tmpdir(),"ido-management-local-")),file=join(temp,"operations.url");
     const readUrl=new URL(cfg.management),writeUrl=new URL(cfg.operations),role=decodeURIComponent(writeUrl.username);
     try{
       await writeFile(file,cfg.operations,{mode:0o400});
       const settings={MANAGEMENT_OPERATIONS_DB_ROLE:role,MANAGEMENT_OPERATIONS_DATABASE_URL_FILE:file};
       const pool=await openManagementOperations(settings,readUrl,decodeURIComponent(readUrl.username));
       try{assert.equal((await pool.query("select current_user as who")).rows[0].who,role);}
       finally{await pool.close();}
       await assert.rejects(openManagementOperations({...settings,MANAGEMENT_OPERATIONS_DB_ROLE:readUrl.username},readUrl,readUrl.username));
       await assert.rejects(openManagementOperations({MANAGEMENT_OPERATIONS_DB_ROLE:role},readUrl,readUrl.username));
     }finally{await rm(temp,{recursive:true,force:true});}
   });
   await check("HTTP management role is limited",async()=>{const row=(await db.query("select rolsuper,rolbypassrls from pg_roles where rolname=current_user")).rows[0];assert.deepEqual(row,{rolsuper:false,rolbypassrls:false});});
   await check("HTTP store dashboard permits only its registered shop",async()=>{
     const data=await call("/api/merchant/overview",registrations.store.token(),200);
     assert.equal(data.store_id,shop);assert.ok(data.metrics.some(m=>m.value>0));await call("/api/merchant/overview?store_id="+randomUUID(),registrations.store.token(),403);
   });
   await check("HTTP store entry reads the registered shop, and an applicant can submit only their own pending application",async()=>{
     const path="/api/merchant/onboarding", {token,applicant}=registrations.store;
     const active=await call(path,token(),200);
     assert.equal(active.authorized,true);assert.equal(active.store.id,shop);assert.match(active.revision,/\.\d{6}Z$/);
     assert.equal((await call(path,token("1"),200)).store.id,shop);
     await call(path,registrations.platform.token(),401);
     const a=applicant(randomUUID()),b=applicant(randomUUID());
     const form={name:"测试入驻店铺",store_type:"merchant",description:"测试入驻申请",entity_type:"individual",entity_name:"测试主体",
       contact_name:"测试联系人",contact_phone:"13800138000",product_categories:["礼物定制"],accept_agreement:true,expected_revision:null};
     assert.deepEqual(await call(path,a,200),{store:null,revision:null,authorized:false});
     await call(path,token(),409,"POST",form,randomUUID());
     const key=randomUUID(),pending=await call(path,a,200,"POST",form,key);
     assert.equal(pending.authorized,false);assert.equal(pending.store.status,"pending");
     assert.deepEqual(await call(path,a,200,"POST",form,key),pending);
     await call(path,a,409,"POST",{...form,name:"另一名称"},key);
     assert.deepEqual(await call(path,a,200),pending);
     assert.deepEqual(await call(path,b,200),{store:null,revision:null,authorized:false});
     await call("/api/merchant/store",a,403);
     const p=await providers.store.authenticate("Bearer "+a);
     assert.equal((await admin.query("select id from management_accounts where id=$1",[p.accountId])).rowCount,0);
   });
   await check("HTTP merchant product creation records exactly one review version and preserves the original snapshot contract",async()=>{
     const token=registrations.store.token("1"),endpoint="/api/products";
     const category=(await admin.query("select category_id from products where id=$1",[product])).rows[0].category_id;
     const body={idempotency_key:randomUUID(),name:"权限复测商品",description:"原创测试商品资料",category:"测试",category_id:category,
       base_price:56.5,cover_url:"https://example.test/photo.webp",status:"pending_review"};
     const [item,again]=await Promise.all([call(endpoint,token,201,"POST",body),call(endpoint,token,201,"POST",body)]);
     assert.deepEqual(item,again);assert.equal(item.store_id,shop);assert.equal(item.status,"pending_review");
     assert.ok(item.current_review_version_id);assert.equal(item.approved_review_version_id,null);
     const versions=(await admin.query("select status,snapshot from product_review_versions where product_id=$1",[item.id])).rows;
     assert.equal(versions.length,1);assert.equal(versions[0].status,"pending");
     const original={...item,current_review_version_id:null};
     original.updated_at=versions[0].snapshot.product.updated_at;
     assert.deepEqual(versions[0].snapshot,buildProductReviewSnapshot(original,[],null));
     await call(endpoint,token,409,"POST",{...body,base_price:57});
     await call(endpoint,token,400,"POST",{...body,idempotency_key:randomUUID(),status:"active"});
     const draft=await call(endpoint,token,201,"POST",{...body,idempotency_key:randomUUID(),status:"draft"});
     assert.equal(draft.current_review_version_id,null);
     await assert.rejects(ops.query("select id from public.products limit 0"),{code:"42501"});
   });
   await check("HTTP catalog change and decision preserve the live price until approval and verify actor, audit and replay",async()=>{
     const merchant=registrations.store.token("1"),reviewer=registrations.platform.token();
     const category=(await admin.query("select category_id from products where id=$1",[product])).rows[0].category_id;
     const body={idempotency_key:randomUUID(),name:"本地改价联测",category:"测试",category_id:category,
       description:"商家在售改价实库验证",base_price:68,cover_url:"https://example.test/local.webp",status:"pending_review"};
     const created=await call("/api/products",merchant,201,"POST",body);
     const edit="/api/merchant/products/"+created.id,review="/api/admin/product-reviews/"+created.id;
     const approve={decision:"approve",idempotency_key:randomUUID(),review_version_id:created.current_review_version_id};
     await call(review,reviewer,403,"PATCH",approve);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_reviewer','active',$1,'local product test') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     await admin.query("update stores set qualification_expires_at=now()+interval '2 days' where id=$1 and coalesce(qualification_expires_at<=now(),true)",[shop]);
     try{
       await call(review,registrations.platform.token("1"),403,"PATCH",approve);
       const [live,copy]=await Promise.all([call(review,reviewer,200,"PATCH",approve),call(review,reviewer,200,"PATCH",approve)]);
       assert.deepEqual(live,copy);assert.equal(live.status,"active");assert.equal(live.review_version.status,"approved");
       const source=async()=>(await admin.query("select base_price::float8 price,price_version,status,current_review_version_id from products where id=$1",[created.id])).rows[0];
       const before=await source();
       const patch={expected_updated_at:live.updated_at,idempotency_key:randomUUID(),status:"pending_review",base_price:77.5};
       const [proposed,repeated]=await Promise.all([call(edit,merchant,200,"PATCH",patch),call(edit,merchant,200,"PATCH",patch)]);
       assert.deepEqual(proposed,repeated);
       assert.notEqual(proposed.current_review_version_id,proposed.approved_review_version_id);
       assert.equal((await source()).price,68);assert.equal((await source()).price_version,before.price_version);
       await call(edit,merchant,409,"PATCH",{...patch,idempotency_key:randomUUID(),expected_updated_at:"2001-01-01T00:00:00Z"});
       const decline={decision:"reject",reason:"原价仍须保留",review_version_id:proposed.current_review_version_id,idempotency_key:randomUUID()};
       const declined=await call(review,reviewer,200,"PATCH",decline);
       assert.equal(declined.current_review_version_id,live.approved_review_version_id);assert.equal((await source()).price,68);
       const final=await call(edit,merchant,200,"PATCH",{...patch,idempotency_key:randomUUID(),expected_updated_at:declined.updated_at});
       const accepted=await call(review,reviewer,200,"PATCH",{...approve,idempotency_key:randomUUID(),review_version_id:final.current_review_version_id});
       assert.equal(accepted.base_price,77.5);assert.notEqual((await source()).price_version,before.price_version);
       const pending=await call("/api/products",merchant,201,"POST",{...body,idempotency_key:randomUUID(),name:"批量审核验证"});
       const batchUrl="/api/admin/product-reviews/batch",batch={decision:"approve",idempotency_key:randomUUID(),
         items:[{product_id:pending.id,review_version_id:pending.current_review_version_id},{product_id:created.id,review_version_id:live.current_review_version_id}]};
       const run=await call(batchUrl,reviewer,200,"POST",batch);
       assert.equal(run.batch.status,"partial");assert.equal(run.batch.succeeded_count,1);assert.equal(run.batch.failed_count,1);
       const received=await call(batchUrl,reviewer,200,"POST",batch);
       assert.equal(received.batch.id,run.batch.id);assert.deepEqual(received.items.map(x=>x.id).sort(),run.items.map(x=>x.id).sort());
       await call(batchUrl,reviewer,409,"POST",{...batch,items:[batch.items[0]]});
       assert.equal((await admin.query("select count(*)::int n from platform_admin_audit_events where source_event_key=$1",["product-review-audit:"+pid+":"+approve.idempotency_key])).rows[0].n,1);
       const foreign=(await admin.query("select id from products where store_id<>$1 limit 1",[shop])).rows[0].id;
       await call("/api/merchant/products/"+foreign,merchant,404,"PATCH",patch);
       await assert.rejects(ops.query("select ido_management_ops.apply_review(null,null,null,'approve','')"),{code:"42501"});
     }finally{
       await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='catalog_reviewer'",[pid]);
     }
     await call(review,reviewer,403,"PATCH",approve);
   });
   await check("HTTP store profile is updated only for the registered shop",async()=>{
     const token=registrations.store.token();
     const other=randomUUID();
     await admin.query("insert into stores(id,name,slug,store_type,status) values($1,'Other local shop',$2,'merchant','active')",[other,other]);
     assert.equal((await call("/api/merchant/store",token,200)).store.id,shop);
     const changed=(await call("/api/merchant/store",token,200,"PATCH",{store_id:other,description:"Synthetic local description"})).store;
     assert.equal(changed.id,shop);assert.equal(changed.description,"Synthetic local description");
     assert.notEqual((await admin.query("select description from stores where id=$1",[other])).rows[0].description,changed.description);
     await assert.rejects(ops.query("select * from public.stores limit 0"),{code:"42501"});
     await assert.rejects(db.query("select * from ido_management_ops.owned_store()"),{code:"42501"});
   });
   await check("HTTP manufacturing edit, readback and immediate registration revocation",async()=>{
     const {token,p}=registrations.store;
     const body={equipment:["test loom"],process:["knit"],materials:["cotton"],status:"draft"};
     const saved=await call("/api/merchant/manufacturing-profile",token(),200,"PUT",body);
     assert.equal(saved.profile.store_id,shop);
     assert.deepEqual((await call("/api/merchant/manufacturing-profile",token(),200)).profile.materials,["cotton"]);
     await admin.query("update management_accounts set status='suspended' where id=$1",[p.accountId]);
     try{await call("/api/merchant/manufacturing-profile",token(),403,"PUT",body);}
     finally{await admin.query("update management_accounts set status='active' where id=$1",[p.accountId]);}
   });
   await check("HTTP merchant template read and edit, foreign product isolation and activation prerequisites",async()=>{
     const token=registrations.store.token(),path="/api/merchant/products/"+product+"/template";
     const context=await call(path,token,200);assert.equal(context.product.store_id,shop);
     const payload={title:"Local shop template",base_model:"R01",status:"draft",fixed_attributes:[],editable_attributes:[],manufacturing_rules:{}};
     assert.equal((await call(path,token,200,"PUT",payload)).template.title,payload.title);
     assert.equal((await call(path,token,200)).template.product_id,product);
     const foreign=(await admin.query("select id from products where store_id<>$1 limit 1",[shop])).rows[0].id;
     for(const method of ["GET","PUT"])await call("/api/merchant/products/"+foreign+"/template",token,404,method,method==="PUT"?payload:undefined);
     await assert.rejects(ops.query("select * from public.product_templates limit 0"),{code:"42501"});
     await call(path,token,409,"PUT",{...payload,status:"active"});
   });
   await check("HTTP merchant catalog, variant and inventory lists are confined to the active shop",async()=>{
     const token=registrations.store.token(),foreign=(await admin.query("select id from products where store_id<>$1 limit 1",[shop])).rows[0].id;
     const list=await call("/api/merchant/products?status=all&limit=50",token,200);
     assert.ok(list.items.some(x=>x.id===product));assert.ok(list.items.every(x=>x.store_id===shop));
     await call("/api/merchant/products/"+foreign+"/variants",token,404);
     const variants=await call("/api/merchant/products/"+product+"/variants",token,200);
     assert.ok(variants.items.every(x=>x.product_id===product));
     for(const path of ["/api/merchant/inventory-alerts","/api/merchant/inventory-movements"]){
       assert.ok(Array.isArray((await call(path,token,200)).items));
     }
     await assert.rejects(ops.query("select id from public.products limit 0"),{code:"42501"});
   });
   await check("HTTP platform product review queue requires registered catalog access and MFA",async()=>{
     const token=registrations.platform.token;
     const path="/api/admin/product-reviews?status=active";
     const list=await call(path,token(),200);assert.ok(list.items.some(x=>x.id===product));
     await call(path,token("1"),403);
     await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='auditor'",[pid]);
     try{await call(path,token(),403);}
     finally{await admin.query("update platform_admin_role_assignments set status='active' where user_id=$1 and role='auditor'",[pid]);}
   });
   await check("HTTP store processes and ships its own fulfillment while preserving other stores, payment state, cancellation and replay",async()=>{
     const token=registrations.store.token(),order=randomUUID(),own=randomUUID(),other=randomUUID(),cancel=randomUUID();
     const otherShop=(await admin.query("select id from stores where id<>$1 and status='active' limit 1",[shop])).rows[0].id;
     await admin.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at) values($1,$2,$3,'paid','paid',16,16,'CNY',$4,repeat('a',64),now())",[order,"SHIP-"+order,buyer,randomUUID()]);
     await admin.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Store A','paid',8),($4,$2,$5,'Store B','paid',8)",[own,order,shop,other,otherShop]);
     const path="/api/merchant/orders/"+own,start={action:"start_processing",idempotency_key:randomUUID()};
     await call("/api/merchant/orders/"+other,token,404,"PATCH",start);
     await admin.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount) values($1,$2,$3,$4,$5,$6,'cancel_refund','pending_merchant','test','Synthetic cancellation',8)",[cancel,"LOCAL-"+cancel,order,own,buyer,shop]);
     assert.equal((await call(path,token,409,"PATCH",start)).code,"FULFILLMENT_CANCELLATION_PENDING");
     await admin.query("update after_sale_requests set status='withdrawn' where id=$1",[cancel]);
     const [first,repeat]=await Promise.all([call(path,token,200,"PATCH",start),call(path,token,200,"PATCH",start)]);
     assert.equal(first.status,"processing");assert.deepEqual(first,repeat);
     const ship={action:"ship",tracking_carrier:"Local",tracking_no:"LOCAL12345",idempotency_key:randomUUID()};
     assert.equal((await call(path,token,200,"PATCH",ship)).status,"shipped");
     await call(path,token,409,"PATCH",{...ship,tracking_no:"OTHER1234"});
     assert.equal((await call(path,token,409,"PATCH",{action:"complete",idempotency_key:randomUUID()})).code,"ORDER_COMPLETION_BY_BUYER");
     assert.equal((await call(path,token,503,"PATCH",{action:"refund",idempotency_key:randomUUID()})).code,"ORDER_REFUND_PROVIDER_REQUIRED");
     const stored=(await admin.query("select o.status,o.payment_status,f.status other_status,(select count(*)::int from commerce_outbox where aggregate_id=$3) notices from orders o join order_fulfillments f on f.order_id=o.id and f.id=$2 where o.id=$1",[order,other,own])).rows[0];
     assert.deepEqual(stored,{status:"processing",payment_status:"paid",other_status:"paid",notices:2});
   });
   await check("HTTP platform order processing, shipment and unpaid cancellation preserve payments, stock and replay",async()=>{
     const token=registrations.platform.token(),orders="/api/admin/orders/";
     async function fixture(paid){
       const id=randomUUID(),child=randomUUID(),item=randomUUID();
       await admin.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,paid_at) values($1,$2,$3,$4,$5,10,10,'CNY',$6,repeat('b',64),case when $7 then now() end)",[id,"PLATFORM-"+id,buyer,paid?"paid":"pending_payment",paid?"paid":"unpaid",randomUUID(),paid]);
       await admin.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Local shop',$4,10)",[child,id,shop,paid?"paid":"pending_payment"]);
       await admin.query("insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,unit_price,quantity,line_total,price_version) select $1,$2,$3,p.id,v.id,$4,'Local product',10,1,10,p.price_version from products p join product_variants v on v.product_id=p.id where p.id=$5 order by v.id limit 1",[item,id,child,shop,product]);
       return {id,child,item,path:orders+id};
     }
     const paid=await fixture(true),unpaid=await fixture(false);
     const command=(action,fields={})=>({action,idempotency_key:randomUUID(),...fields});
     const start=command("start_processing"),ship=command("ship",{tracking_carrier:"本地物流",tracking_no:"LOCAL1234567"}),cancel=command("cancel");
     await call(paid.path,token,403,"PATCH",start);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,assigned_by,reason) values($1,'order_operator',$1,'local order test') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(paid.path,registrations.store.token(),401,"PATCH",start);
       await call(paid.path,token,503,"PATCH",command("confirm_payment"));await call(paid.path,token,503,"PATCH",command("refund"));
       const sale=randomUUID();
       await admin.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount) values($1,$2,$3,$4,$5,$6,'cancel_refund','pending_merchant','test','local block',10)",[sale,"SALE-"+sale,paid.id,paid.child,buyer,shop]);
       assert.equal((await call(paid.path,token,409,"PATCH",start)).code,"FULFILLMENT_CANCELLATION_PENDING");
       await admin.query("update after_sale_requests set status='withdrawn' where id=$1",[sale]);
       const begun=await call(paid.path,token,200,"PATCH",start);
       const raw=await call(paid.path,token,200);assert.deepEqual(begun,raw);
       await call(paid.path,token,400,"PATCH",command("ship"));await call(paid.path,token,409,"PATCH",cancel);
       const sent=await call(paid.path,token,200,"PATCH",ship);assert.equal(sent.status,"shipped");assert.equal(sent.payment_status,"paid");
       await call(paid.path,token,403,"PATCH",command("complete"));
       assert.deepEqual(await call(paid.path,token,200),sent);
       assert.deepEqual(await call(paid.path,token,200,"PATCH",start),begun);
       const stock=async()=>(await admin.query("select v.stock from order_items i join product_variants v on v.id=i.variant_id where i.id=$1",[unpaid.item])).rows[0].stock;
       const before=await stock();const pair=await Promise.all([call(unpaid.path,token,200,"PATCH",cancel),call(unpaid.path,token,200,"PATCH",cancel)]);
       assert.deepEqual(pair[0],pair[1]);assert.equal(pair[0].status,"cancelled");assert.equal(pair[0].payment_status,"unpaid");
       assert.equal(await stock(),before+1);
       const facts=(await admin.query("select (select count(*) from inventory_movements where reference_id=$1::text and source='order_restore')::int movements,(select count(*) from commerce_outbox where aggregate_id=$1::uuid)::int messages",( [unpaid.id] ))).rows[0];
       assert.deepEqual(facts,{movements:1,messages:1});await call(paid.path,token,409,"PATCH",{...ship,tracking_no:"DIFFERENT"});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='order_operator'",[pid]);}
     await call(paid.path,token,403,"PATCH",start);
   });
   await check("HTTP store variant create, edit, zero stock and retained history",async()=>{
     const token=registrations.store.token(),reviewer=registrations.platform.token(),path="/api/merchant/products/"+product+"/variants",review="/api/admin/product-reviews/"+product,key=randomUUID();
     const input={name:"Local red size",sku:"FIX-"+key,stock:5,price:8,idempotency_key:key,attributes:{color:"red"}};
     const [first,retry]=await Promise.all([call(path,token,201,"POST",input),call(path,token,201,"POST",input)]);
     assert.deepEqual(first,retry);assert.equal(first.stock,5);assert.equal(first.review_status,"pending_review");assert.ok(first.review_version_id);
     await call(path,token,409,"POST",{...input,stock:6});
     assert.equal((await admin.query("select count(*)::int n from product_variants where id=$1",[first.id])).rows[0].n,0);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_reviewer','active',$1,'local variant review test') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(review,reviewer,200,"PATCH",{decision:"approve",idempotency_key:randomUUID(),review_version_id:first.review_version_id});
       const live=(await call(path,token,200)).items.find(row=>row.id===first.id);
       assert.ok(live,"Approved staged variant must become live in product_variants");
       const single=path+"/"+live.id,remove={idempotency_key:randomUUID(),expected_updated_at:live.updated_at};
       const order=randomUUID(), fulfilment=randomUUID();
       await admin.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at) values($1,$2,$3,'pending_payment','unpaid',8,8,'CNY',$4,repeat('a',64),now()+interval '30 minutes')",[order,"SKU-"+order,buyer,randomUUID()]);
       await admin.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Local shop','pending_payment',8)",[fulfilment,order,shop]);
       await admin.query("insert into order_items(order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,$5,'Local product',$6,8,1,8,$7)",[order,fulfilment,product,live.id,shop,live.sku,live.price_version]);
       const cart=(await admin.query("insert into cart_items(user_id,product_id,variant_id,quantity,customization) values($1,$2,$3,1,'{}') returning id",[buyer,product,live.id])).rows[0].id;
       const reason=await call(single,token,409,"DELETE",remove);
       assert.equal(reason.code,"PRODUCT_VARIANT_HAS_HISTORY");
       assert.match(reason.error??reason.message??"",/库存.*0/u);
       const repriced={...input,idempotency_key:randomUUID(),stock:0,price:9,expected_updated_at:live.updated_at};
       const saved=await call(single,token,200,"PATCH",repriced);
       assert.equal(saved.stock,0);assert.notEqual(saved.price_version,live.price_version);
       assert.deepEqual(await call(single,token,200,"PATCH",repriced),saved);
       await call(single,token,409,"PATCH",{...repriced,idempotency_key:randomUUID(),stock:1});
       assert.equal((await admin.query("select count(*)::int n from inventory_movements where variant_id=$1",[live.id])).rows[0].n,2);
       const stock=(await admin.query("select stock from product_variants where id=$1",[live.id])).rows[0];assert.equal(stock.stock,0);
       assert.deepEqual((await admin.query("select variant_id,quantity from cart_items where id=$1",[cart])).rows,[{variant_id:live.id,quantity:1}]);
       assert.deepEqual((await admin.query("select variant_id,unit_price,quantity from order_items where order_id=$1",[order])).rows.map(row=>[row.variant_id,Number(row.unit_price),row.quantity]),[[live.id,8,1]]);
       const foreign=(await admin.query("select id from products where store_id<>$1 limit 1",[shop])).rows[0].id;
       await call("/api/merchant/products/"+foreign+"/variants",token,404,"POST",{...input,idempotency_key:randomUUID()});
       const matrix={axes:[{key:"size",label:"Size",values:["M","L"]}],sku_prefix:"LOCAL",price:9,stock:2,idempotency_key:randomUUID()};
       const result=await call(path+"/generate",token,201,"POST",matrix);assert.equal(result.items.length,2);assert.equal(result.review_status,"pending_review");assert.ok(result.review_version_id);
       assert.equal((await admin.query("select count(*)::int n from product_variants where id=$1",[result.items[0].id])).rows[0].n,0);
       await call(review,reviewer,200,"PATCH",{decision:"approve",idempotency_key:randomUUID(),review_version_id:result.review_version_id});
       const repeat=await call(path+"/generate",token,201,"POST",{...matrix,idempotency_key:randomUUID()});
       assert.equal(repeat.skipped,2);assert.equal(repeat.items.length,0);
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='catalog_reviewer'",[pid]);}
   });
   await check("HTTP platform publication approval links the signed submission, immutable audit, outbox and public result",async()=>{
     const token=registrations.platform.token,queue="/api/admin/content-publications",one=queue+"/"+reviewWork;
     const pending=(await call(queue+"?status=pending_review",token(),200)).items.find(row=>row.id===reviewWork);
     assert.ok(pending);
     const body={action:"approve",expected_version:Number(pending.publication_version),reason:"Verified local publication",idempotency_key:randomUUID()};
     await call(one,token(),403,"PATCH",body);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'content_moderator','active',$1,'local publication test')",[pid]);
     try{
       await call(one,token("1"),403,"PATCH",body);
       await call(one,token(),409,"PATCH",{...body,expected_version:body.expected_version+1});
       const decision=await call(one,token(),200,"PATCH",body);
       assert.equal(decision.publication_status,"published");
       assert.deepEqual(await call(one,token(),200,"PATCH",body),decision);
       await call(one,token(),409,"PATCH",{...body,action:"reject"});
       assert.equal((await community.getPublicCreation(buyer,reviewWork)).id,reviewWork);
       const receipts=(await admin.query("select e.id,(select count(*)::int from platform_admin_audit_events a where a.metadata->>'content_event_id'=e.id::text) audits,(select count(*)::int from commerce_outbox o where o.event_key=e.source_event_key||':notification') notices from content_publication_events e where e.creation_id=$1 and e.action='review_approve'",[reviewWork])).rows;
       assert.equal(receipts.length,1);assert.equal(receipts[0].audits,1);assert.equal(receipts[0].notices,1);
       const appeals=(await call(queue+"?status=appeals",token(),200)).items;
       assert.equal(appeals.length,1);
       const appeal="/api/admin/content-publication-appeals/"+appeals[0].appeal_id,decisionBody={action:"approve",reason:"Appeal checked with local record",idempotency_key:randomUUID()};
       const accepted=await call(appeal,token(),200,"PATCH",decisionBody);
       assert.equal(accepted.status,"approved");assert.equal(accepted.creation_id,appeals[0].id);
       assert.deepEqual(await call(appeal,token(),200,"PATCH",decisionBody),accepted);
       assert.equal((await community.getPublicCreation(buyer,accepted.creation_id)).id,accepted.creation_id);
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='content_moderator'",[pid]);}
     await call(one,token(),403,"PATCH",body);
   });
   await check("HTTP moderation queue, hide, appeal and event replay use the matching report and immutable audit",async()=>{
     const token=registrations.platform.token,path="/api/admin/content-cases",one=path+"/creation/"+reviewWork;
     const [owner]= (await admin.query("select user_id from creation_projects where id=$1",[reviewWork])).rows;
     const report=randomUUID(),appeal=randomUUID();
     await admin.query("insert into content_reports(id,reporter_id,resource_type,resource_id,category,details,request_fingerprint,source_event_key) values($1,$2,'creation',$3,'other','synthetic case',repeat('a',64),$4)",[report,pid,reviewWork,"test:"+report]);
     assert.ok((await call(path+"?queue=reported&type=creation",token(),200)).items.some(item=>item.id===report));
     await call(path,token("1"),403);
     const act=(action,ids)=>({action,reason:"本地核验举报与作品归属",idempotency_key:randomUUID(),...ids});
     const hidden=act("hide",{report_id:report});
     await call(one,token(),403,"PATCH",hidden);
     await admin.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='content_moderator'",[pid]);
     try{
       await call(one,token(),409,"PATCH",act("hide",{report_id:randomUUID()}));
       const started=await call(one,token(),200,"PATCH",act("start_review",{report_id:report}));assert.equal(started.to_status,"reviewing");
       const [x,y]=await Promise.all([call(one,token(),200,"PATCH",hidden),call(one,token(),200,"PATCH",hidden)]);
       assert.deepEqual(x,y);assert.equal(x.to_status,"hidden");
       await call(one,token(),409,"PATCH",{...hidden,reason:"改变原来的结论"});
       await admin.query("insert into content_moderation_appeals(id,resource_type,resource_id,submitted_by,reason,source_event_key) values($1,'creation',$2,$3,'synthetic appeal',$4)",[appeal,reviewWork,owner.user_id,"test:"+appeal]);
       await call(one,token(),409,"PATCH",act("restore",{appeal_id:randomUUID()}));
       assert.equal((await call(one,token(),200,"PATCH",act("restore",{appeal_id:appeal}))).to_status,"active");
       const events=(await call(one+"/events",token(),200)).items;
       assert.ok(events.some(e=>e.id===x.id));assert.equal(events.filter(e=>e.action==="hide").length,1);
       const rows=await admin.query("select (select count(*)::int from platform_admin_audit_events where metadata->>'content_event_id'=$1) audits,(select count(*)::int from commerce_outbox where event_key=$2) notices",[x.id,"content-moderation:"+pid+":"+hidden.idempotency_key+":notification"]);
       assert.deepEqual(rows.rows[0],{audits:1,notices:1});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='content_moderator'",[pid]);}
     await call(one,token(),403,"PATCH",hidden);
   });
   await check("HTTP publication policy edit requires an authorized platform role, current version and a single audit",async()=>{
     const token=registrations.platform.token,path="/api/admin/content-settings",before=await call(path,token(),200);
     const body={reason:"Local publication policy test",require_publication_review:!before.require_publication_review,expected_version:Number(before.version),idempotency_key:randomUUID()};
     await call(path,token(),403,"PATCH",body);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'synthetic policy governance')",[pid]);
     try{
       await call(path,token("1"),403,"PATCH",body);
       const saved=await call(path,token(),200,"PATCH",body);
       assert.equal(Number(saved.version),body.expected_version+1);
       assert.equal(saved.require_publication_review,body.require_publication_review);
       assert.deepEqual(await call(path,token(),200,"PATCH",body),saved);
       assert.equal(Number((await call(path,token(),200)).version),Number(saved.version));
       await call(path,token(),409,"PATCH",{...body,idempotency_key:randomUUID()});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='super_admin'",[pid]);}
     await call(path,token(),403,"PATCH",body);
   });
   await check("HTTP catalog task history and category preflight under store identity",async()=>{
     const token=registrations.store.token(), actor=registrations.store.p.accountId;
     const category=(await admin.query("select category_id from products where id=$1",[product])).rows[0].category_id;
     const task=(await admin.query("insert into merchant_catalog_tasks(store_id,created_by,task_type,idempotency_key,request_fingerprint,item_count) values($1,$2,'product_import',$3,repeat('a',64),1) returning id",[shop,actor,randomUUID()])).rows[0].id;
     assert.ok((await call("/api/merchant/catalog-tasks",token,200)).items.some(t=>t.id===task));
     assert.deepEqual((await call("/api/merchant/catalog-tasks/"+task+"/items",token,200)).items,[]);
     await call("/api/merchant/catalog-tasks/"+randomUUID()+"/items",token,404);
     const input={idempotency_key:randomUUID(),deployment_scope:"preview",items:[{payload:{name:"Local import",category_id:category,base_price:7}}]};
     const data=await call("/api/merchant/catalog-tasks/preflight",token,200,"POST",input);
     assert.equal(data.valid,true,JSON.stringify(data.errors));
   });
   await check("HTTP import of draft products and matching rollback are atomic, replayable and store-bound",async()=>{
     const token=registrations.store.token(),root="/api/merchant/catalog-tasks",imports="/api/products/import";
     const category=(await admin.query("select category_id from products where id=$1",[product])).rows[0].category_id;
     const payload={name:"Local import item",category_id:category,base_price:13,status:"draft"};
     const body={idempotency_key:randomUUID(),items:[payload,{...payload,name:"Second local import"}]};
     await call(imports,token,409,"POST",{...body,deployment_scope:"preview"});
     await call(imports,token,400,"POST",{...body,items:[{...payload,status:"active"}]});
     const [one,two]=await Promise.all([call(imports,token,202,"POST",body),call(imports,token,202,"POST",body)]);
     assert.equal(one.task.id,two.task.id);assert.equal(one.count,2);
     const items=await call(root+"/"+one.task.id+"/items",token,200);
     assert.equal(items.items.length,2);
     const key=randomUUID(),undo=root+"/"+one.task.id+"/rollback";
     await call(root+"/"+randomUUID()+"/rollback",token,404,"POST",{idempotency_key:key});
     assert.equal((await call(undo,token,200,"POST",{idempotency_key:key})).status,"rolled_back");
     assert.equal((await call(undo,token,200,"POST",{idempotency_key:key})).status,"rolled_back");
     await call(undo,token,409,"POST",{idempotency_key:randomUUID()});
     assert.equal((await admin.query("select count(*)::int n from products where id=any($1::uuid[])",[items.items.map(i=>i.target_id)])).rows[0].n,0);
     const second=await call(root,token,202,"POST",{idempotency_key:randomUUID(),items:[{payload},{payload:{...payload,name:"Second rollback check"}}]});
     const rows=(await call(root+"/"+second.id+"/items",token,200)).items;
     await admin.query("update products set updated_at=updated_at+interval '1 second' where id=$1",[rows[0].target_id]);
     await call(root+"/"+second.id+"/rollback",token,409,"POST",{idempotency_key:randomUUID()});
     assert.equal((await admin.query("select count(*)::int n from products where id=any($1::uuid[])",[rows.map(i=>i.target_id)])).rows[0].n,2);
   });
   await check("release database retains stock movement evidence when a variant deletion would clear its reference",async()=>{
     const variant=randomUUID();
     await admin.query("insert into product_variants(id,product_id,name,stock,price) values($1,$2,'Synthetic deletion probe',1,7)",[variant,product]);
     const evidence=(await admin.query("insert into inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source) values($1,$2,$3,'initial',null,1,1,'manual') returning id",[shop,product,variant])).rows[0].id;
     await assert.rejects(admin.query("delete from product_variants where id=$1",[variant]),error=>error.message.includes("INVENTORY_MOVEMENT_IMMUTABLE"));
     assert.equal((await admin.query("select variant_id from inventory_movements where id=$1",[evidence])).rows[0].variant_id,variant);
   });
   await check("HTTP platform brand governance and shop options preserve tenant visibility, role revocation and immutable evidence",async()=>{
     const token=registrations.platform.token,storeToken=registrations.store.token();
     const base="/api/admin/policy-governance",brand=randomUUID(),otherBrand=randomUUID();
     const foreign=(await admin.query("select id from stores where id<>$1 and status='active' limit 1",[shop])).rows[0].id;
     const make=(id,owner)=>({resource_id:id,name:"Brand "+id.slice(0,8),owner_entity_name:"Local brand owner",owner_store_id:owner,reason:"本地品牌登记",idempotency_key:randomUUID()});
     const ownInput=make(brand,shop),foreignInput=make(otherBrand,foreign);
     await call(base,token(),200);
     await call(base+"/brands",token(),200);
     await call(base+"/brands",token(),403,"POST",ownInput);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_operator','active',$1,'local brand test') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       for(const body of [ownInput,foreignInput]){
         assert.equal((await call(base+"/brands",token(),201,"POST",body)).status,"pending");
         assert.equal((await call(base+"/brands",token(),201,"POST",body)).id,body.resource_id);
         const decision={status:"active",reason:"本地核定品牌",idempotency_key:randomUUID()};
         const review=base+"/brands/"+body.resource_id+"/status";
         const correct=await call(review,token(),200,"PATCH",decision);
         assert.equal(correct.status,"active");assert.deepEqual(await call(review,token(),200,"PATCH",decision),correct);
       }
       const options=await call("/api/merchant/policy-options?collection=brands",storeToken,200);
       assert.ok(options.brands.some(x=>x.id===brand));assert.ok(!options.brands.some(x=>x.id===otherBrand));
       await call("/api/merchant/policy-options?store_id="+foreign,storeToken,404);
       const events=await admin.query("select (select count(*)::int from policy_governance_events where resource_id=$1) business,(select count(*)::int from platform_admin_audit_events where resource_id=$1::text) audit",[brand]);
       assert.deepEqual(events.rows[0],{business:2,audit:2});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='catalog_operator'",[pid]);}
     await call(base+"/brands",token(),403,"POST",ownInput);
   });
   await check("HTTP platform category create and edit preserve one audit per request and deny revoked or stale changes",async()=>{
     const endpoint="/api/admin/product-categories",token=registrations.platform.token;
     const create={name:"合成分类"+randomUUID().slice(0,8),sort_order:8,reason:"本地验证分类",idempotency_key:randomUUID()};
     await call(endpoint,token(),200);
     await call(endpoint,token(),403,"POST",create);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_operator','active',$1,'local category test') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(endpoint,token("1"),403,"POST",create);
       const first=await call(endpoint,token(),201,"POST",create);
       assert.equal(first.name,create.name);
       assert.equal((await call(endpoint,token(),201,"POST",create)).id,first.id);
       const change={expected_updated_at:first.updated_at,sort_order:12,reason:"调整分类排序",idempotency_key:randomUUID()};
       const url=endpoint+"/"+first.id;
       assert.equal((await call(url,token(),200,"PATCH",change)).sort_order,12);
       assert.equal((await call(url,token(),200,"PATCH",change)).sort_order,12);
       assert.equal((await call(url,token(),409,"PATCH",{...change,idempotency_key:randomUUID()})).code,"CATEGORY_STATE_CONFLICT");
       const events=await admin.query("select count(*)::int n from platform_admin_audit_events where resource_type='product_category' and resource_id=$1",[first.id]);
       assert.equal(events.rows[0].n,2);
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='catalog_operator'",[pid]);}
     await call(endpoint,token(),403,"POST",{...create,idempotency_key:randomUUID()});
   });
   await check("HTTP store governance requires reviewer, MFA, current revision and produces one audited decision",async()=>{
     const id=randomUUID(), url="/api/admin/store-applications/"+id, bearer=registrations.platform.token();
     await admin.query("insert into stores(id,name,slug,store_type,status,submitted_at) values($1,'Local applicant',$2,'merchant','pending',now())",[id,id]);
     const list=await call("/api/admin/store-applications?status=pending",bearer,200);
     assert.ok(list.items.some(item=>item.id===id));
     const previous=await call(url,bearer,200);assert.match(previous.review_revision,/^[0-9a-f]{64}$/);
     const qual={qualification_type:"test registration",qualification_number:"LOCAL-12345",qualification_expires_at:"2099-01-01T00:00:00.000Z",reason:"synthetic verification",expected_revision:previous.review_revision,idempotency_key:randomUUID()};
     await call(url+"/qualification",bearer,403,"PATCH",qual);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'merchant_reviewer','active',$1,'synthetic store review')",[pid]);
     await call(url+"/qualification",registrations.platform.token("1"),403,"PATCH",qual);
     const qualified=await call(url+"/qualification",bearer,200,"PATCH",qual);
     assert.equal(qualified.qualification_number,qual.qualification_number);
     const key=randomUUID(), decision={decision:"approve",reason:"verified local application",expected_revision:previous.review_revision,idempotency_key:key};
     await call(url,bearer,409,"PATCH",decision);
     decision.expected_revision=(await call(url,bearer,200)).review_revision;
     assert.equal((await call(url,bearer,200,"PATCH",decision)).status,"active");
     assert.equal((await call(url,bearer,200,"PATCH",decision)).status,"active");
     await call(url,bearer,409,"PATCH",{...decision,reason:"different request"});
     assert.equal((await call(url+"/history",bearer,200)).items.length,2);
     assert.equal((await admin.query("select count(*)::int n from platform_admin_audit_events where resource_id=$1 and resource_type='merchant_store'",[id])).rows[0].n,2);
     await assert.rejects(ops.query("select * from public.management_accounts limit 0"),{code:"42501"});
   });
   await check("HTTP platform directory, role list and audit use their existing jobs and redact nested private fields",async()=>{
     const token=registrations.platform.token;
     const evidence="local-audit-"+randomUUID();
     await admin.query("insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,metadata) values($1,'platform.catalog.review','product_review.approve','catalog_product',$2,$2,$3::jsonb)",
       [pid,evidence,{public_value:"visible",child:{email:"private@example.test",list:[{api_key:"private-value"}]}}]);
     const audit="/api/admin/audit-events?resource_id="+evidence;
     const events=await call(audit,token(),200);
     const row=events.items.find(value=>value.source_event_key===evidence);
     assert.ok(row);assert.deepEqual(row.metadata,{public_value:"visible",child:{email:"[redacted]",list:[{api_key:"[redacted]"}]}});
     for(const domain of ["store","platform"]){
       const directory=await call("/api/admin/management-accounts?domain="+domain,token(),200);
       assert.ok(directory.items.some(account=>account.id===registrations[domain].p.accountId));
       assert.ok(directory.items.every(account=>account.account_domain===domain && typeof account.version==="number"));
     }
     await call("/api/admin/management-accounts?domain=store",token("1"),403);
     await call("/api/admin/roles",token(),403);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'synthetic existing administrator') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{assert.ok((await call("/api/admin/roles",token(),200)).items.some(r=>r.user_id===pid && r.role==="auditor"));}
     finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='super_admin'",[pid]);}
     await call("/api/admin/roles",token(),403);
     await assert.rejects(ops.query("select metadata from public.platform_admin_audit_events limit 0"),{code:"42501"});
   });
   await check("HTTP registered shop reads only its campaigns; market operator saves versioned rules and revocation takes effect",async()=>{
     const store=registrations.store.token(),token=registrations.platform.token;
     const path="/api/merchant/crowdfunding",settings="/api/admin/community-settings",queue="/api/admin/crowdfunding/reviews";
     const own=await call(path,store,200);
     assert.equal(own.store.id,shop);assert.ok(own.items.length>0);
     assert.equal((await call(path+"/"+own.items[0].id,store,200)).store.id,shop);
     await call(path+"/"+randomUUID(),store,404);
     await call(queue,token(),403);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_operator','active',$1,'synthetic rules role') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(settings,token("1"),403);
       const before=await call(settings,token(),200),after=structuredClone(before.settings);
       after.crowdfunding.maxLivePerStore=before.settings.crowdfunding.maxLivePerStore===3?4:3;
       const body={expected_version:before.version,settings:after,reason:"本地众筹设置验收"};
       const saved=await call(settings,token(),200,"PUT",body);
       assert.equal(saved.version,before.version+1);assert.deepEqual((await call(settings,token(),200)).settings,after);
       await call(settings,token(),409,"PUT",body);
       assert.equal((await admin.query("select count(*)::int n from community_settings_events where version=$1",[saved.version])).rows[0].n,1);
       assert.ok(Array.isArray((await call(queue,token(),200)).items));
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='catalog_operator'",[pid]);}
     await call(settings,token(),403);
   });
   await check("HTTP task limits support replay and stale rejection; paid balances and exact expiry are read-only for every tested request",async()=>{
     const token=registrations.platform.token,path="/api/admin/users/"+buyer;
     await admin.query("insert into ai_credit_accounts(user_id,available_credits,cycle_ends_at) values($1,31,'2025-04-03T07:24:53.123456Z') on conflict(user_id) do update set available_credits=excluded.available_credits,cycle_ends_at=excluded.cycle_ends_at",[buyer]);
     const funds=async()=>(await admin.query("select available_credits,reserved_credits,lifetime_charged_credits,cycle_ends_at::text from ai_credit_accounts where user_id=$1",[buyer])).rows[0];
     const balance=await funds();
     const list=await call("/api/admin/users?query="+buyer.replaceAll("-","").slice(0,8),token(),200);
     assert.ok(list.items.some(item=>item.id===buyer && typeof item.order_count==="number"));
     await call("/api/admin/users/"+pid,token(),404);
     const detail=await call(path,token(),200),old=await createPostgresPlatformSupervisionRepository(admin).user(buyer);
     assert.equal(detail.quota.cycle_ends_at,"2025-04-03T07:24:53.123Z");
     assert.deepEqual({...detail.quota,cycle_ends_at:old.quota.cycle_ends_at},old.quota);
     assert.deepEqual(detail.experience,old.experience);assert.equal(detail.quota_controls.paid_adjustments,false);
     const body={action:"quota",expected_version:detail.quota.quota_version,daily_limit:detail.quota.daily_limit,active_limit:detail.quota.active_limit===1?2:1,reason:"本地任务并发验收",idempotency_key:randomUUID()};
     await call(path,token(),403,"PATCH",body);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'ai_operator','active',$1,'synthetic limits test') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(path,token("1"),403,"PATCH",body);
       for(const paid of [{credit_delta:1},{credit_delta:-1},{expires_at:"2027-04-03T07:24:53Z"}]){
         const denied=await call(path,token(),403,"PATCH",{...body,...paid});assert.equal(denied.code,"PAID_CREDITS_READ_ONLY");
       }
       const submitted=await Promise.all([call(path,token(),200,"PATCH",body),call(path,token(),200,"PATCH",body)]);
       assert.deepEqual(submitted.map(r=>r.replayed).sort(),[false,true]);
       const saved=submitted[0].snapshot.quota;assert.equal(saved.active_limit,body.active_limit);assert.equal(saved.quota_version,body.expected_version+1);
       await call(path,token(),409,"PATCH",{...body,idempotency_key:randomUUID()});
       const echo={...body,expected_version:saved.quota_version,idempotency_key:randomUUID(),active_limit:detail.quota.active_limit,credit_delta:0,expires_at:detail.quota.cycle_ends_at.slice(0,16)+":00.000Z"};
       await call(path,token(),200,"PATCH",echo);
       const latest=await call(path,token(),200);assert.equal(latest.quota.quota_version,saved.quota_version+1);assert.equal(latest.quota.cycle_ends_at,detail.quota.cycle_ends_at);
       assert.deepEqual(await funds(),balance);
       const grants=(await ops.query("select has_any_column_privilege(current_user,'public.ai_credit_accounts','UPDATE') writable, has_function_privilege(current_user,'ido_management_ops.user_experience(uuid,integer)','EXECUTE') helper")).rows[0];
       assert.deepEqual(grants,{writable:false,helper:false});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='ai_operator'",[pid]);}
     await call(path,token(),403,"PATCH",body);
   });
   await check("HTTP merchant crowdfunding create/edit/submit/withdraw/end/price and platform review enforce ownership, rules and versions",async()=>{
     const store=registrations.store.token(),token=registrations.platform.token,path="/api/merchant/crowdfunding";
     const origin="https://local.invalid/mobile-candidate";
     const previous=process.env.MANAGEMENT_PRODUCT_PHOTO_BASE;process.env.MANAGEMENT_PRODUCT_PHOTO_BASE=origin;
     const ownImage=origin+"/api/store-product-photos/"+shop+"/"+("a".repeat(64))+".webp";
     const draft={title:"本地众筹",description:"仅用于本地合成数据的完整众筹流程",category:"户外",cover_url:ownImage,image_urls:[],target_quantity:12,price_min:100,price_max:140,duration_days:14,ship_days:10,per_user_limit:1,options:[]};
     const review=id=>"/api/admin/crowdfunding/"+id+"/review",body=version=>({expected_version:version});
     await admin.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'catalog_operator','active',$1,'local market approval') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(path,store,422,"POST",{...draft,cover_url:ownImage.replace(shop,randomUUID())},randomUUID());
       await call(path,store,400,"POST",{...draft,cover_url:ownImage.replace("local.invalid","elsewhere.invalid")},randomUUID());
       const key=randomUUID(),created=await call(path,store,201,"POST",draft,key),single=path+"/"+created.id;
       assert.equal((await call(path,store,200,"POST",draft,key)).id,created.id);
       await call(path,store,409,"POST",{...draft,title:"其他内容"},key);
       const edited=await call(single,store,200,"PATCH",{campaign:{...draft,title:"更新标题"},...body(created.version)});
       const submitted=await call(single+"/submit",store,200,"POST",body(edited.version));assert.equal(submitted.status,"reviewing");
       const withdrawn=await call(single+"/withdraw",store,200,"POST",body(submitted.version));assert.equal(withdrawn.status,"draft");
       const awaiting=await call(single+"/submit",store,200,"POST",body(withdrawn.version));
       await call(review(created.id),token("1"),403,"POST",{action:"reject",note:"修改内容",...body(awaiting.version)});
       const rejected=await call(review(created.id),token(),200,"POST",{action:"reject",note:"修改内容",...body(awaiting.version)});
       assert.equal(rejected.status,"rejected");
       const again=await call(single+"/submit",store,200,"POST",body(rejected.version));
       const live=await call(review(created.id),token(),200,"POST",{action:"approve",...body(again.version)});assert.equal(live.status,"live");
       await call(review(created.id),token(),409,"POST",{action:"approve",...body(again.version)});
       const ended=await call(single+"/end",store,200,"POST",body(live.version));assert.equal(ended.status,"cancelled");
       const eligible=randomUUID();
       await admin.query("insert into crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,status,rules,starts_at,ends_at,reserved_quantity,pricing_deadline) values($1,$2,$3,'Pricing fixture','Synthetic pricing fixture','outdoors',12,80,200,10,10,1,'succeeded',$4,now()-interval '15 days',now()-interval '1 day',12,now()+interval '1 day')",[eligible,shop,randomUUID(),live.rules]);
       const detail=await call(path+"/"+eligible,store,200);
       await call(path+"/"+eligible+"/price",store,422,"POST",{...body(detail.version),product_id:randomUUID()});
       const priced=await call(path+"/"+eligible+"/price",store,200,"POST",{...body(detail.version),product_id:product});assert.equal(priced.status,"priced");assert.equal(priced.product_id,product);
       assert.equal((await admin.query("select count(*)::int n from crowdfunding_events where campaign_id=$1 and action='go_live'",[created.id])).rows[0].n,1);
       const rights=(await ops.query("select has_any_column_privilege(current_user,'public.crowdfunding_campaigns','INSERT,UPDATE') writable")).rows[0];assert.equal(rights.writable,false);
     }finally{
       await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='catalog_operator'",[pid]);
       if(previous===undefined)delete process.env.MANAGEMENT_PRODUCT_PHOTO_BASE;else process.env.MANAGEMENT_PRODUCT_PHOTO_BASE=previous;
     }
   });
   await check("HTTP AI ticket claim, resolve and dismiss preserve attempts, reservations, balance and provider usage",async()=>{
     const token=registrations.platform.token,base="/api/admin/operations/ai",gen=randomUUID(),second=randomUUID(),safety=randomUUID();
     const buyer=randomUUID();
     await admin.query("insert into profiles(id,display_name) values($1,'AI ticket local customer')",[buyer]);
     await admin.query("insert into ai_credit_accounts(user_id,available_credits,cycle_ends_at) values($1,10,now()+interval '1 day')",[buyer]);
     const rawPrompt="LOCAL_PRIVATE_INPUT",reason="AI_PROVIDER_TIMEOUT";
     const runtime=createPostgresAiGenerationRepository(admin),workerId="local-ticket-test";
     await runtime.admit(buyer,{id:gen,kind:"product",provider:"doubao",model:"synthetic-image",mode:"live",prompt:rawPrompt,input:{title:"sample",private:rawPrompt},
       fingerprint:"d".repeat(64),priceVersion:"local-v1",estimatedCredits:1,safety:{decision:"allow",policyVersion:"local",categories:[],ruleIds:[],fingerprint:"d".repeat(64)}});
     await admin.run(async tx=>{
       await tx.query("update ai_generation_jobs set status='processing',attempt_count=1,lease_owner=$2,lease_until=now()+interval '1 minute',started_at=now(),updated_at=now() where id=$1 and status='queued'",[gen,workerId]);
       await tx.query("insert into ai_generation_cost_events(generation_id,user_id,attempt_count,provider,model,status,estimated_cost_micros) values($1,$2,1,'doubao','synthetic-image','started',1000)",[gen,buyer]);
     });
     await runtime.fail({generationId:gen,userId:buyer,attemptCount:1,workerId},{code:reason,message:"Synthetic timeout",retryable:true});
     const ticket=(await admin.query("select id from ai_manual_tasks where generation_id=$1 and source_type='generation_attempt'",[gen])).rows[0].id;
     await admin.query("insert into ai_generation_safety_events(id,user_id,request_type,stage,decision,policy_version,input_fingerprint) values($1,$2,'local','preflight','review','synthetic',repeat('f',64))",[safety,buyer]);
     await admin.query("insert into ai_manual_tasks(id,user_id,task_type,source_type,source_id,title,priority,reason) values($1,$2::uuid,'safety_review','safety_event',$2::uuid::text||':'||repeat('f',64),'AI 生成请求需要人工安全复核','high','local')",[second,buyer]);
     const snapshot=async()=>(await admin.query(`select to_jsonb(j) job,to_jsonb(a) account,
       (select jsonb_agg(to_jsonb(r) order by attempt_count) from ai_credit_reservations r where r.generation_id=j.id) reservations,
       (select jsonb_agg(to_jsonb(c) order by attempt_count) from ai_generation_cost_events c where c.generation_id=j.id) attempts
       from ai_generation_jobs j join ai_credit_accounts a on a.user_id=j.user_id where j.id=$1`,[gen])).rows[0];
     const before=await snapshot();assert.equal(before.job.attempt_count,1);assert.equal(before.attempts.length,1);assert.equal(before.reservations[0].status,"released");
     const body=(action,version)=>({action,reason:"本地合成工单复测",expected_version:version,expected_status:version===1?"open":"in_progress",idempotency_key:randomUUID()});
     const url=base+"/tasks/"+ticket,claim=body("claim",1);
     try{
       const queue=await call(base+"/tasks?status=open",token(),200);assert.ok(queue.items.some(v=>v.id===ticket));
       const detail=await call(url,token(),200);assert.equal(detail.generation.generationId,gen);assert.equal(detail.capabilities.retryGeneration,false);
       await call(url,token(),403,"PATCH",claim);
       await admin.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='ai_operator'",[pid]);
       await call(url,token("1"),403,"PATCH",claim);
       const responses=await Promise.all([call(url,token(),200,"PATCH",claim),call(url,token(),200,"PATCH",claim)]);assert.ok(responses.every(v=>v.assignedTo===pid && v.version===2));
       const retry={...body("retry_generation",2),expected_generation_status:"failed",expected_generation_attempt_count:1};
       assert.equal((await call(url,token(),403,"PATCH",retry)).code,"AI_MANUAL_GENERATION_RETRY_DISABLED");
       const finish=body("resolve",2);assert.equal((await call(url,token(),200,"PATCH",finish)).status,"resolved");
       assert.equal((await call(url,token(),200,"PATCH",finish)).version,3);
       assert.equal((await call(url,token(),409,"PATCH",claim)).code,"AI_MANUAL_TASK_RECEIPT_SUPERSEDED");
       const other=base+"/tasks/"+second;await call(other,token(),200,"PATCH",body("claim",1));
       assert.equal((await call(other,token(),200,"PATCH",body("dismiss",2))).status,"dismissed");
       const events=await call(url+"/events?limit=1",token(),200);assert.equal(events.items[0].action,"resolve");assert.ok(events.next_cursor);
       assert.equal((await call(url+"/events?limit=1&cursor="+encodeURIComponent(events.next_cursor),token(),200)).items[0].action,"claim");
       assert.equal((await call(url,token(),200)).eventHistory.totalCount,2);
       const readonly=[base,base+"/generations",base+"/generations/"+gen,base+"/generations/"+gen+"/evidence?kind=attempt",base+"/guides",base+"/workers"];
       for(const path of readonly){const page=await call(path,token(),200);assert.ok(!JSON.stringify(page).includes(rawPrompt));}
       const roleFacts=(await ops.query("select has_any_column_privilege(current_user,'public.ai_generation_jobs','UPDATE') jobs,has_any_column_privilege(current_user,'public.ai_credit_accounts','UPDATE') balance,has_table_privilege(current_user,'public.ai_credit_reservations','INSERT') reserve")).rows[0];
       assert.deepEqual(roleFacts,{jobs:false,balance:false,reserve:false});assert.deepEqual(await snapshot(),before);
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='ai_operator'",[pid]);}
     await call(url,token(),403,"PATCH",claim);
   });
   await check("HTTP platform experience policy shows the original active, scheduled and historical rules to an authorized reader",async()=>{
     const path="/api/admin/ai-experience-policy",token=registrations.platform.token;
     const expected=await createPostgresExperiencePolicyRepository(admin).read();
     const seen=await call(path,token(),200);
     assert.ok(Number.isFinite(Date.parse(seen.checkedAt)));
     assert.deepEqual({...seen,checkedAt:expected.checkedAt},expected);
     await call(path,token("1"),403);await call(path,registrations.store.token(),401);
     await assert.rejects(ops.query("select draft from ai_experience_policy.state"),{code:"42501"});
   });
   await check("HTTP experience policy edits free settings with durable audit, replay and unchanged purchase grants",async()=>{
     const token=registrations.platform.token,path="/api/admin/ai-experience-policy";
     const seen=await call(path,token(),200);
     const baseline=seen.current?.policy??{daily:{total:30},reset:{hour:0,timezone:"Asia/Shanghai"},protection:{concurrent:1,requestsPerMinute:8,cooldownSeconds:5},
       purchase:{enabled:false,minimumPaidFen:10000,creation:5,display:10,monthlyOrderCap:3,expiresDays:30}};
     const policy={...baseline,daily:{total:baseline.daily.total===40?41:40}};
     const build=(action,revision,fields={})=>({action,expectedRevision:revision,idempotencyKey:randomUUID(),reason:"本地免费规则验证",...fields});
     const post=(body,status)=>call(path,token(),status,"POST",body,body.idempotencyKey);
     const write=build("save_draft",seen.revision,{policy});
     await post(write,403);
     try{
       await admin.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='ai_operator'",[pid]);
       await post(build("save_draft",seen.revision,{policy:{...policy,purchase:{...policy.purchase,expiresDays:policy.purchase.expiresDays===90?91:90}}}),403);
       const pair=await Promise.all([post(write,200),post(write,200)]);
       assert.deepEqual(pair.map(r=>r.replayed).sort(),[false,true]);assert.deepEqual(pair[0].snapshot,pair[1].snapshot);
       const saved=pair[0].snapshot;assert.deepEqual(saved.draft,policy);
       await post({...write,policy:baseline},409);
       await post(build("publish",saved.revision,{effectiveAt:null}),403);
       await admin.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='super_admin'",[pid]);
       const scheduled=await post(build("publish",saved.revision,{effectiveAt:new Date(Date.now()+3600000).toISOString()}),200);
       assert.deepEqual(scheduled.snapshot.scheduled.policy,policy);
       const cancelled=await post(build("cancel_scheduled",scheduled.snapshot.revision),200);assert.equal(cancelled.snapshot.scheduled,null);
       const draft=await post(build("save_draft",cancelled.snapshot.revision,{policy}),200);
       const published=await post(build("publish",draft.snapshot.revision,{effectiveAt:null}),200);
       assert.deepEqual(published.snapshot.current.policy,policy);
       const original=await createPostgresExperiencePolicyRepository(admin).read();
       assert.deepEqual({...published.snapshot,checkedAt:original.checkedAt},original);
       await post(build("restore",saved.revision,{sourceVersion:published.snapshot.current.version}),409);
       const restored=await post(build("restore",published.snapshot.revision,{sourceVersion:published.snapshot.current.version}),200);
       assert.deepEqual(restored.snapshot.draft.purchase,baseline.purchase);
       assert.equal((await admin.query("select count(*)::int n from platform_admin_audit_events where source_event_key=$1",["ai-experience:"+pid+":"+write.idempotencyKey])).rows[0].n,1);
       await assert.rejects(ops.query("update ai_experience_policy.state set revision=revision"),{code:"42501"});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role in ('super_admin','ai_operator')",[pid]);}
     await post(write,403);
   });
   await check("HTTP refund inventory reads compare an actual provider result with the original evidence; receipts stay actor-bound",async()=>{
     const base="/api/admin/refund-inventory",token=registrations.platform.token;
     const fixture=await createRefundFixture(admin,shop,product,buyer,pid);
     const repo=createPostgresAfterSalesRepository(admin,true);
     const detail=await call(base+"/effects/"+fixture.refundId,token(),200);
     assert.deepEqual(detail,await repo.refundInventoryEffectDetail(fixture.refundId));
     await call(base+"/effects?outcome=all&limit=100",token(),400);
     const page=await call(base+"/effects?outcome=all&limit=50",token(),200);
     assert.ok(page.items.some(i=>i.refundId===fixture.refundId));
     await call(base+"/summary",token(),200);
     await call(base+"/effects/"+fixture.refundId+"/compensation-receipts/"+randomUUID(),token(),404);
     await call(base+"/effects/"+randomUUID(),token(),404);await call(base+"/summary",token("1"),403);
     await assert.rejects(ops.query("select status from public.payment_refunds"),{code:"42501"});
     const makerToken=token(),checkerToken=registrations.platform.applicant(randomUUID());
     const checker=await providers.platform.authenticate("Bearer "+checkerToken);
     await admin.query("insert into profiles(id,identity_subject,identity_issuer,account_domain,display_name) values($1,$2,$3,'platform','inventory reviewer')",[checker.accountId,checker.subject,checker.issuer]);
     await admin.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name) values($1,'platform',$2,$3,'inventory reviewer')",[checker.accountId,checker.subject,checker.issuer]);
     const grant=async(id)=>admin.query("insert into platform_admin_role_assignments(user_id,role,assigned_by,reason) values($1,'order_operator',$2,'local inventory test') on conflict(user_id,role) do update set status='active',revoked_at=null",[id,pid]);
     const create=base+"/effects/"+fixture.refundId+"/compensations";
     const body={reason:"验证本地退款库存差异",order_item_ids:fixture.orderItemIds,idempotency_key:randomUUID()};
     const action=(act)=>({action:act,note:"另一岗位独立核对库存证据",idempotency_key:randomUUID()});
     const evidence=async()=>(await admin.query("select r.status,r.amount,p.status as payment_status,v.stock,(select count(*) from inventory_movements m where m.variant_id=v.id and m.source='refund_inventory_compensation')::int movements from payment_refunds r join payments p on p.id=r.payment_id join order_items i on i.id=$2 join product_variants v on v.id=i.variant_id where r.id=$1",[fixture.refundId,fixture.orderItemIds[0]])).rows[0];
     const initial=await evidence();
     await call(create,makerToken,403,"POST",body);
     try{
       await grant(pid);await grant(checker.accountId);
       await call(create,makerToken,409,"POST",{...body,order_item_ids:[randomUUID()]});
       const pair=await Promise.all([call(create,makerToken,201,"POST",body),call(create,makerToken,201,"POST",body)]);
       assert.deepEqual(pair[0],pair[1]);assert.equal(pair[0].status,"pending");
       assert.equal(pair[0].selectionFingerprint,detail.inventoryScopeFingerprint);
       const receipt=base+"/effects/"+fixture.refundId+"/compensation-receipts/"+body.idempotency_key;
       assert.equal((await call(receipt,makerToken,200)).compensationId,pair[0].id);
       await call(receipt,checkerToken,404);
       const review=base+"/compensations/"+pair[0].id+"/actions";
       await call(review,makerToken,409,"POST",action("approve"));
       assert.equal((await call(review,checkerToken,200,"POST",action("reject"))).status,"rejected");
       assert.deepEqual(await evidence(),initial);
       const second=await call(create,makerToken,201,"POST",{...body,idempotency_key:randomUUID()});
       const approve=action("approve"),review2=base+"/compensations/"+second.id+"/actions";
       const approvals=await Promise.all([call(review2,checkerToken,200,"POST",approve),call(review2,checkerToken,200,"POST",approve)]);
       assert.deepEqual(approvals[0],approvals[1]);assert.equal(approvals[0].status,"approved");
       assert.deepEqual(await evidence(),{...initial,stock:initial.stock+1,movements:initial.movements+1});
       await call(create,makerToken,409,"POST",{...body,idempotency_key:randomUUID()});
     }finally{await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=any($1::uuid[]) and role='order_operator'",[[pid,checker.accountId]]);}
     await call(create,makerToken,403,"POST",body);

   });
   await check("HTTP observability reports are scoped; requeue records one intent without sending an alert",async()=>{
     const scope=observationEnv.DEPLOYMENT_SCOPE,base="/api/admin/operations",queue=base+"/alert-delivery",token=registrations.platform.token;
     const event=randomUUID(),job=randomUUID(),foreign=randomUUID(),foreignJob=randomUUID();
     for(const [deployment,id,j] of [[scope,event,job],["other-local",foreign,foreignJob]]){
       await admin.query("insert into platform_slo_alert_events(id,deployment_scope,objective_code,from_status,to_status,actual,target,unit,source_event_key) values($1,$2,'local_test','warning','critical',2,1,'count',$3)",[id,deployment,id]);
       await admin.query("insert into platform_alert_delivery_jobs(id,alert_event_id,deployment_scope,provider_code,objective_code,severity,status,source_event_key) values($1,$2,$3,'webhook','local_test','critical','dead_letter',$4)",[j,id,deployment,j]);
     }
     const url=queue+"/jobs/"+job;
     const status=await call(base+"/experience",token(),200);assert.equal(status.deploymentScope,scope);
     const coverage=(await admin.query("select (statement_timestamp() at time zone 'UTC')::date-6 >= coverage_started_on complete from conversion_funnel_rollup_state where singleton")).rows[0];
     assert.ok(coverage);
     const funnel=await call(base+"/funnel?windowDays=7",token(),coverage.complete?200:409);
     if(coverage.complete) assert.equal(funnel.deploymentScope,scope);
     else assert.equal(funnel.code,"CONVERSION_FUNNEL_WINDOW_INCOMPLETE");
     const jobs=await call(queue+"?scope=all",token(),200);assert.equal(jobs.adapter.ready,false);assert.ok(jobs.items.some(x=>x.id===job));assert.ok(jobs.items.every(x=>x.id!==foreignJob));
     await call(queue+"/jobs/"+foreignJob,token(),404);
     const detail=await call(url,token(),200);assert.equal(detail.job.status,"dead_letter");
     const body={idempotency_key:randomUUID(),expected_updated_at:detail.job.updatedAt,reason:"复核本地告警回执"};
     await call(url+"/requeue",token(),403,"POST",body);
     try{
       await admin.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='ai_operator'",[pid]);
       assert.equal((await call(url+"/requeue",token(),503,"POST",body)).code,"ALERT_DELIVERY_ADAPTER_NOT_READY");
       Object.assign(observationEnv,{ALERT_WEBHOOK_URL:"http://127.0.0.1:1/test",ALERT_WEBHOOK_SECRET:"synthetic-local-fixture"});
       await call(url+"/requeue",token("1"),403,"POST",body);
       const results=await Promise.all([call(url+"/requeue",token(),200,"POST",body),call(url+"/requeue",token(),200,"POST",body)]);
       assert.ok(results.every(x=>x.status==="queued" && x.id===job));assert.deepEqual(results[0],results[1]);
       const evidence=(await admin.query("select (select count(*)::int from platform_alert_requeue_events where job_id=$1) receipts,(select count(*)::int from platform_alert_delivery_attempts where job_id=$1) attempts",[job])).rows[0];
       assert.deepEqual(evidence,{receipts:1,attempts:0});await call(url+"/requeue",token(),409,"POST",{...body,idempotency_key:randomUUID()});
       await call(queue+"/jobs/"+foreignJob+"/requeue",token(),404,"POST",{...body,idempotency_key:randomUUID()});
       const grants=(await ops.query("select has_any_column_privilege(current_user,'public.platform_alert_delivery_jobs','UPDATE') jobs,has_any_column_privilege(current_user,'public.payment_refunds','SELECT') refunds")).rows[0];
       assert.deepEqual(grants,{jobs:false,refunds:false});
     }finally{delete observationEnv.ALERT_WEBHOOK_URL;delete observationEnv.ALERT_WEBHOOK_SECRET;await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='ai_operator'",[pid]);}
   });
   await check("HTTP AI operations retains installation choice, monthly counters, edit permission, audit and replay",async()=>{
     const token=registrations.platform.token,path="/api/admin/ai-operations",previous=process.env.AI_OPERATIONS_ENABLED;
     try{
       process.env.AI_OPERATIONS_ENABLED="false";assert.equal((await call(path,token(),200)).available,false);
       process.env.AI_OPERATIONS_ENABLED="true";const view=await call(path,token(),200);
       assert.equal(view.available,true);assert.equal(view.timezone,"Asia/Shanghai");assert.ok(Array.isArray(view.usage));
       const {enabled,dialogue_limit,image_limit,vision_limit,review_limit,version}=view.settings;
       const body={enabled,dialogue_limit,image_limit,vision_limit,review_limit,expected_version:version,alert_percent:view.settings.alert_percent===80?81:80,reason:"本地提示阈值复测",idempotency_key:randomUUID()};
       await call(path,token(),403,"PATCH",body);
       await admin.query("update platform_admin_role_assignments set status='active',revoked_at=null where user_id=$1 and role='ai_operator'",[pid]);
       await call(path,token("1"),403,"PATCH",body);
       if(enabled && view.bound_capabilities.length!==4){
         assert.equal((await call(path,token(),409,"PATCH",body)).code,"AI_OPERATIONS_BINDING_REQUIRED");
         await admin.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) select capability,'local synthetic service',repeat('a',64),case when capability='review' then repeat('b',64) end from unnest(array['dialogue','image','review','vision']) as capability on conflict(capability) do nothing");
       }
       const saved=await call(path,token(),200,"PATCH",body);
       assert.equal(saved.snapshot.settings.version,version+1);assert.equal(saved.snapshot.settings.alert_percent,body.alert_percent);
       assert.equal((await call(path,token(),200,"PATCH",body)).replayed,true);
       await call(path,token(),409,"PATCH",{...body,idempotency_key:randomUUID()});
       assert.equal((await admin.query("select count(*)::int n from platform_admin_audit_events where source_event_key=$1",["ai-operations:"+pid+":"+body.idempotency_key])).rows[0].n,1);
       const underlying=await ops.query("select c.relname,has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE') allowed from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='ai_operations' and c.relname in ('bindings','calls') order by c.relname");
       assert.deepEqual(underlying.rows,[{relname:"bindings",allowed:false},{relname:"calls",allowed:false}]);
     }finally{
       await admin.query("update platform_admin_role_assignments set status='revoked' where user_id=$1 and role='ai_operator'",[pid]);
       if(previous===undefined)delete process.env.AI_OPERATIONS_ENABLED;else process.env.AI_OPERATIONS_ENABLED=previous;
     }
   });
   await check("HTTP registered platform super manages directory and roles with version, MFA, revocation and idempotency checks",async()=>{
     const {token,applicant}=registrations.platform, directory="/api/admin/management-accounts", roles="/api/admin/roles";
     const originalIssuer=process.env.PLATFORM_OIDC_ISSUER_URL;
     process.env.PLATFORM_OIDC_ISSUER_URL=registrations.platform.p.issuer;
     const create={domain:"platform",display_name:"本地登记岗位",subject:randomUUID(),reason:"本地验证账号登记",idempotency_key:randomUUID()};
     await call(directory,token(),403,"POST",create);
     await admin.query("insert into platform_admin_role_assignments(user_id,role,assigned_by,reason) values($1,'super_admin',$1,'local registered super') on conflict(user_id,role) do update set status='active',revoked_at=null",[pid]);
     try{
       await call(directory,token("1"),403,"POST",create);
       const [first,duplicate]=await Promise.all([call(directory,token(),201,"POST",create),call(directory,token(),201,"POST",create)]);
       assert.deepEqual(first,duplicate);
       const path=directory+"/"+first.id, member=applicant(create.subject);
       await call(directory,token(),409,"POST",{...create,display_name:"其他名称"});
       const grant={user_id:first.id,action:"assign",role:"auditor",reason:"本地验证岗位授权",idempotency_key:randomUUID()};
       await call(roles,member,403,"POST",grant);
       await call(roles,token(),403,"POST",{...grant,user_id:buyer,idempotency_key:randomUUID()});
       const granted=await call(roles,token(),200,"POST",grant);
       assert.equal(granted.status,"active");assert.equal((await call(roles,token(),200,"POST",grant)).user_id,first.id);
       assert.equal((await admin.query("select count(*)::int n from platform_admin_audit_events where source_event_key=$1",["platform-role:"+grant.idempotency_key])).rows[0].n,1);
       await call("/api/admin/overview",member,200);
       await call(roles,token(),409,"POST",{...grant,user_id:pid,role:"super_admin",action:"revoke",idempotency_key:randomUUID()});
       const suspend={status:"suspended",expected_version:first.version,reason:"本地验证停用管理账号",idempotency_key:randomUUID()};
       await call(directory+"/"+pid,token(),409,"PATCH",suspend);
       const suspended=await call(path,token(),200,"PATCH",suspend);
       assert.equal(suspended.status,"suspended");
       await call(path,token(),409,"PATCH",{...suspend,idempotency_key:randomUUID()});
       await call("/api/admin/overview",member,403);
       await call(path,token(),200,"PATCH",{...suspend,expected_version:suspended.version,status:"active",idempotency_key:randomUUID()});
       await call("/api/admin/overview",member,200);
       const revoked=await call(roles,token(),200,"POST",{...grant,action:"revoke",idempotency_key:randomUUID()});
       assert.equal(revoked.status,"revoked");await call("/api/admin/overview",member,403);
     }finally{
       await admin.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1 and role='super_admin'",[pid]);
       if(originalIssuer===undefined)delete process.env.PLATFORM_OIDC_ISSUER_URL;else process.env.PLATFORM_OIDC_ISSUER_URL=originalIssuer;
     }
   });
   await check("HTTP platform dashboard checks MFA, role and immediate revocation",async()=>{
     const info=await call("/api/admin/access",registrations.platform.token(),200);assert.ok(info.permissions.includes("platform.dashboard.read"));
     const dashboard=await call("/api/admin/overview",registrations.platform.token(),200);assert.ok(Object.hasOwn(dashboard.queues,"products"));
     await call("/api/admin/overview",registrations.platform.token("1"),403);
     await admin.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1",[pid]);
     await call("/api/admin/overview",registrations.platform.token(),403);
   });
   await check("No platform job grants emergency takeover authority to the new operations identity",async()=>{
     for(const [method,path] of [["GET","/api/admin/takeover-plans"],["POST","/api/admin/takeover-plans"],
       ["GET","/api/admin/takeover-eligibility"],["POST","/api/admin/takeover-activate"]]){
       assert.equal(managementBookScope(method,path),null);
     }
     const actual=await ops.query(`select has_any_column_privilege(current_user,'public.platform_admin_takeover_plans','INSERT,UPDATE') as plan_write,
       has_table_privilege(current_user,'public.platform_admin_takeover_plans','DELETE') as plan_delete,
       has_any_column_privilege(current_user,'public.platform_admin_role_assignments','INSERT,UPDATE') as role_write`);
     assert.deepEqual(actual.rows[0],{plan_write:false,plan_delete:false,role_write:false});
   });
 }finally{server.closeAllConnections();await new Promise(done=>server.close(done));await ops.close();await db.close();}
}
