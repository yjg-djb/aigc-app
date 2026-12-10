import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {createJwtIdentityProvider} from "../../../server/engines/identity-provider.ts";
import {agentAppResourceFixture} from "../../../tests/fixtures/agent-app-resources.ts";
import {createContentCommunityRoutes} from "../../../server/api/routes/content-community-routes.ts";
import {createContentCommunityService} from "../../../server/orchestration/content-community-service.ts";
import {createContentRecommendationRepository} from "../../../server/storage/postgres/content-recommendation-repository.ts";
import {initializeRequestContext,readJsonBody,send,sendError} from "../../../server/api/http.mjs";
import {createCommerceService} from "../../../server/orchestration/commerce-service.ts";
import {createCommerceRoutes} from "../../../server/api/routes/commerce-routes.ts";
import {createMessageCenterRoutes} from "../../../server/api/routes/message-center-routes.ts";
import {createMessageCenterService} from "../../../server/orchestration/message-center-service.ts";
import {createMessageCenterRepository} from "../../../server/storage/postgres/message-center-repository.ts";
import {createCrowdfundingRoutes} from "../../../server/api/routes/crowdfunding-routes.ts";
import {createCrowdfundingService} from "../../../server/orchestration/crowdfunding-service.ts";
import {createPostgresCrowdfundingRepository} from "../../../server/storage/postgres/crowdfunding-repository.ts";
import {DEFAULT_COMMUNITY_SETTINGS} from "../../../server/context/community-settings.ts";
import {createPostgresCommerceRepository} from "../../../server/storage/postgres/commerce-repository.ts";
import {createPublicCatalogRoutes} from "../../../server/api/routes/public-catalog-routes.ts";
import {createPublicCatalogService} from "../../../server/orchestration/public-catalog-service.ts";
import {createPostgresCatalogReadRepository} from "../../../server/storage/postgres/catalog-read-repository.ts";
import {createViewingHistoryRoutes} from "../../../server/api/routes/viewing-history-routes.ts";
import {createViewingHistoryService} from "../../../server/orchestration/viewing-history-service.ts";
import {createPostgresViewingHistoryRepository} from "../../../server/storage/postgres/viewing-history-repository.ts";
import {createAccountRoutes} from "../../../server/api/routes/account-routes.ts";
import {createAccountService} from "../../../server/orchestration/account-service.ts";
import {createPostgresAccountRepository} from "../../../server/storage/postgres/account-repository.ts";

export async function routeChecks({cfg,web,admin,repo,check,a,b,publicWork,privateWork,comments,shop,product,reviewWork}) {
 const fixture=agentAppResourceFixture(cfg.web);
 const e=fixture.environment, auth=createJwtIdentityProvider({issuer:e.OIDC_ISSUER_URL,audience:e.OIDC_AUDIENCE,jwksUrl:e.OIDC_JWKS_URL,fetch:fixture.transports.identity});
 for(const id of [a,b]){
   const p=await auth.authenticate("Bearer "+fixture.token(id));
   assert.equal(p.accountId,id);
   await admin.query("update profiles set identity_subject=$2,identity_issuer=$3 where id=$1",[id,p.subject,p.issuer]);
 }
 const authenticate=req=>auth.authenticate(req.headers.authorization);
 const contentRoutes=createContentCommunityRoutes({service:createContentCommunityService(repo,undefined,createContentRecommendationRepository(web)),
   authenticate,
   optionalAuthenticate:req=>req.headers.authorization?auth.authenticate(req.headers.authorization):Promise.resolve(null),
   readJsonBody,send});
 const routes=[createAccountRoutes({service:createAccountService(createPostgresAccountRepository(web)),authenticate,readJsonBody,send}),
   createMessageCenterRoutes({service:createMessageCenterService(createMessageCenterRepository(web)),authenticate,readJsonBody,send}),
   createCommerceRoutes({service:createCommerceService(createPostgresCommerceRepository(web)),authenticate,readJsonBody,send}),
   createCrowdfundingRoutes({service:createCrowdfundingService(createPostgresCrowdfundingRepository(web,true),p=>repo.ensurePrincipal(p),null),authenticate,optionalAuthenticate:req=>req.headers.authorization?authenticate(req):null,readJsonBody,send}),
   contentRoutes,createViewingHistoryRoutes({service:createViewingHistoryService(createPostgresViewingHistoryRepository(web)),authenticate,send}),
   createPublicCatalogRoutes(createPublicCatalogService(createPostgresCatalogReadRepository(web)),send)];
 async function route(context){
   for(const dispatch of routes)if(await dispatch(context))return true;
   return false;
 }
 const server=createServer((req,res)=>{
   initializeRequestContext(req,res);
   void route({req,res,url:new URL(req.url,"http://127.0.0.1")}).then(handled=>{if(!handled)send(res,404,{});}).catch(error=>{
     if(["42501","42702","42703","42P01"].includes(error.code))res.setHeader("x-local-fixture-diagnostic",String(error.message).replace(/[^a-z0-9_ .:-]/gi,"").slice(0,120));
     sendError(res,error);
   });
 });
 await new Promise(done=>server.listen(0,"127.0.0.1",done));
 const base="http://127.0.0.1:"+server.address().port;
 async function request(path,{id=b,method="GET",body,key=randomUUID(),status=200}={}){
   const headers=id?{authorization:"Bearer "+fixture.token(id)}:{};
   if(body){Object.assign(headers,{"content-type":"application/json","idempotency-key":key});}
   const res=await fetch(base+path,{method,headers,body:body?JSON.stringify({...body,idempotency_key:key}):undefined});
   const json=await res.json();
   if(!(Array.isArray(status)?status:[status]).includes(res.status)){
     throw Object.assign(Error([method,path.replace(/[a-f0-9-]{36}/g,"[id]"),res.status,json.code??json.error?.code,res.headers.get("x-local-fixture-diagnostic")].filter(x=>x!=null).join(" ")),{code:json.code??res.status});
   }
   return json;
 }
 const work="/api/content/creations/"+publicWork;
 try {
  await check("HTTP guest product detail, catalog and market",async()=>{
    const detail=await request("/api/products/"+product+"/detail",{id:null});
    assert.equal(detail.product.id,product);assert.equal(Number(detail.product.base_price),99);
    assert.ok((await request("/api/products?limit=50",{id:null})).items.some(x=>x.id===product));
    assert.ok(Array.isArray((await request("/api/product-categories",{id:null})).items));
    await request("/api/market/experience",{id:null});
  });
  await check("HTTP public search matches visible works, shops and products",async()=>{
    for(const [type,q,expected] of [["product","Local jacket",product],["content","public",publicWork],["store","Local hiking",shop]]){
      const result=await request("/api/search?type="+type+"&q="+encodeURIComponent(q),{id:null});
      assert.ok(result.items.some(x=>x.type===type && x.id===expected),type);
    }
    const all=await request("/api/search?type=all&q=Local");
    assert.ok(!all.items.some(x=>x.id===privateWork));
  });
  await check("HTTP viewing history records once, isolates users and supports removal and clearing",async()=>{
    const list="/api/me/viewing-history";
    await request(list,{id:null,status:401});
    const entry=list+"/product/"+product;
    await request(entry,{method:"PUT"});await request(entry,{method:"PUT"});
    assert.equal((await request(list)).items.filter(x=>x.id===product).length,1);
    assert.ok(!(await request(list,{id:a})).items.some(x=>x.id===product));
    await request(entry,{id:a,method:"DELETE"});
    assert.ok((await request(list)).items.some(x=>x.id===product));
    await request(entry,{method:"DELETE"});assert.ok(!(await request(list)).items.some(x=>x.id===product));
    await request(entry,{method:"PUT"});await request(list,{method:"DELETE"});
    assert.equal((await request(list)).items.length,0);
  });
  await check("HTTP member profile edit, replay, stale version and ownership",async()=>{
    const before=await request("/api/account"),other=await request("/api/account",{id:a});
    assert.equal(before.account_id,b);assert.equal(other.account_id,a);
    const key=randomUUID(),path="/api/account/profile",body={expected_version:before.profile.version,display_name:"Local profile edit",bio:"Fixture profile"};
    await request(path,{method:"PATCH",body,key});await request(path,{method:"PATCH",body,key});
    const changed=(await request("/api/account")).profile;
    assert.equal(changed.version,before.profile.version+1);assert.equal(changed.display_name,body.display_name);
    assert.equal((await request("/api/account",{id:a})).profile.display_name,other.profile.display_name);
    await request(path,{method:"PATCH",body,status:409});
  });
  await check("HTTP privacy preference changes stay private and produce a single audit event",async()=>{
    const path="/api/account/preferences",own=await request(path),other=await request(path,{id:a}),key=randomUUID();
    const body={expected_version:own.version,auto_save_creations:own.auto_save_creations,publish_public_by_default:own.publish_public_by_default,
      personalized_recommendations:!own.personalized_recommendations,analytics_consent:own.analytics_consent,discoverable_profile:own.discoverable_profile};
    const change={key,method:"PATCH",body},saved=await request(path,change);
    assert.equal(saved.version,own.version+1);assert.equal(saved.personalized_recommendations,body.personalized_recommendations);
    assert.deepEqual(await request(path,change),saved);
    await request(path,{...change,body:{...body,analytics_consent:!body.analytics_consent},status:409});
    await request(path,{method:"PATCH",body,status:409});
    assert.deepEqual(await request(path,{id:a}),other);
    assert.equal((await admin.query("select count(*)::int n from account_security_events where user_id=$1 and event_type='preferences.updated'",[b])).rows[0].n,1);
    await assert.rejects(web.query("select * from public.account_action_idempotency limit 0"),{code:"42501"});
  });
  await check("HTTP signed identity: saved works, public data only, guest rejected",async()=>{
    await request("/api/content/saves",{id:null,status:401});
    const saved=await request("/api/content/saves");assert.ok(saved.items.some(x=>x.id===publicWork));assert.ok(!(await request("/api/content/saves",{id:a})).items.some(x=>x.id===publicWork));
  });
  await check("signed member notification settings save, replay, concurrent edits and isolation",async()=>{
    const service=createCommerceService(createPostgresCommerceRepository(web));
    const principal=id=>auth.authenticate("Bearer "+fixture.token(id));
    const owner=await principal(b),other=await principal(a);
    const before=await service.getNotificationPreferences(owner),foreign=await service.getNotificationPreferences(other);
    const key=randomUUID(),input={follow_enabled:false,interaction_enabled:true,include_message_preview:false,expected_version:before.version,idempotency_key:key};
    const saved=await service.setNotificationPreferences(owner,input,key);
    assert.equal(saved.item.version,before.version+1);
    assert.equal(saved.replayed,false);
    const replay=await service.setNotificationPreferences(owner,input,key);
    assert.deepEqual(replay.item,saved.item);assert.equal(replay.replayed,true);
    await assert.rejects(service.setNotificationPreferences(owner,{...input,follow_enabled:true},key),{code:"NOTIFICATION_IDEMPOTENCY_CONFLICT"});
    const competing=[true,false].map(interaction_enabled=>{
      const k=randomUUID();return service.setNotificationPreferences(owner,{...input,idempotency_key:k,expected_version:saved.item.version,interaction_enabled},k);
    });
    const results=await Promise.allSettled(competing);
    assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(results.find(x=>x.status==="rejected")?.reason.code,"NOTIFICATION_PREFERENCES_VERSION_CONFLICT");
    assert.equal((await service.getNotificationPreferences(owner)).version,before.version+2);
    assert.deepEqual(await service.getNotificationPreferences(other),foreign);
  });
  for(const [path,expected] of [["/api/creations",privateWork],["/api/content/publications/mine",privateWork],["/api/favorites",product]]){
    await check("HTTP owner list "+path,async()=>{const list=await request(path);assert.ok(list.items.some(x=>x.id===expected||x.product_id===expected));});
  }
  await check("HTTP store home and comment list",async()=>{const store=await request("/api/content/entities/store/"+shop+"?tab=product");assert.equal(store.profile.counts.products,1);assert.ok((await request(work+"/comments")).items.some(x=>x.id===comments));});
  await check("HTTP recommended feed",async()=>{const result=await request("/api/content/feed?feed=recommend");assert.ok(Array.isArray(result.items));});
  await check("HTTP like and replay",async()=>{const edit={method:"PUT",body:{active:true},key:randomUUID(),status:[200,201]};const first=await request(work+"/reactions/like",edit);assert.deepEqual(await request(work+"/reactions/like",edit),first);});
  await check("HTTP add and remove comment",async()=>{
    const write={method:"POST",body:{body:"local test message"},key:randomUUID(),status:201};
    const added=await request(work+"/comments",write);
    assert.ok(added.id);
    assert.deepEqual(await request(work+"/comments",write),added);
    await request("/api/content/comments/"+added.id,{id:a,method:"DELETE",body:{},status:404});
    await request("/api/content/comments/"+added.id,{method:"DELETE",body:{},status:[200,201]});
  });
  await check("HTTP report and replay, public and private targets",async()=>{
    const report={method:"POST",key:randomUUID(),body:{resource_type:"creation",resource_id:publicWork,category:"other",details:"local synthetic review"},status:201};
    const receipt=await request("/api/content/reports",report);
    assert.ok(receipt.id);
    assert.deepEqual(await request("/api/content/reports",report),receipt);
    await request("/api/content/reports",{...report,id:a,key:randomUUID(),body:{...report.body,resource_id:privateWork},status:404});
  });
  await check("HTTP list and toggle viewer block",async()=>{
    const path="/api/content/creators/"+a+"/block";
    await request(path,{method:"PUT",body:{active:true},status:[200,201]});
    try {await request("/api/content/blocks");await request(work,{status:404});} finally{await request(path,{method:"PUT",body:{active:false},status:[200,201]});}
  });
  await check("HTTP follow creator",async()=>{const path="/api/content/creators/"+a+"/follow";for(const active of [false,true])await request(path,{method:"PUT",body:{active},status:[200,201]});});
  await check("HTTP publish, replay, retain moderation and withdraw a member's own work",async()=>{
    const key=randomUUID(),path="/api/content/publications",single=path+"/"+privateWork;
    const original=(await admin.query("select publication_version from creation_projects where id=$1",[privateWork])).rows[0];
    const body={creation_id:privateWork,title:"Local publication",body:"Original local jacket design",content_kind:"product",
      expected_version:Number(original.publication_version),related_product_ids:[product]};
    await request(path,{id:a,key,method:"POST",body,status:404});
    await request(path,{id:null,key,method:"POST",body,status:401});
    await request(path,{method:"POST",body:{...body,content_kind:"video"},status:409});
    await request(path,{method:"POST",body:{...body,cover_asset_ref:"https://local.invalid/other-art"},status:409});
    await request(path,{method:"POST",body:{...body,related_product_ids:[randomUUID()]},status:409});
    await request(path,{method:"POST",body:{...body,title:"交易毒品"},status:422});
    await request(path,{method:"POST",body,status:403});
    await admin.query(
      "insert into store_product_link_authorizations(store_id,product_id,scope,creator_user_id,status,note,reviewed_at) values($1,$2,'product',$3,'approved','probe fixture grant',now()) on conflict do nothing",
      [shop,product,b],
    );
    await admin.query("update platform_content_settings set require_publication_review=true where singleton");
    const accepted=await request(path,{key,method:"POST",body});
    assert.equal(accepted.publication_status,"pending_review");
    assert.equal(accepted.publication_version,body.expected_version+1);
    assert.deepEqual(await request(path,{key,method:"POST",body}),accepted);
    await request(path,{key,method:"POST",body:{...body,title:"Another request"},status:409});
    await request("/api/content/creations/"+privateWork,{id:a,status:404});
    const remove={key:randomUUID(),method:"DELETE",body:{expected_version:accepted.publication_version,reason:"withdraw local work"}};
    const removed=await request(single,remove);
    assert.equal(removed.publication_status,"deleted");assert.deepEqual(await request(single,remove),removed);
    assert.equal((await admin.query("select count(*)::int n from content_publication_events where creation_id=$1 and action in ('publish','delete')",[privateWork])).rows[0].n,2);
    const candidate=(await admin.query("insert into creation_projects(id,user_id,title,publication_status,visibility) values($1,$2,'Local review fixture','draft','private') returning publication_version",[reviewWork,b])).rows[0];
    const pending=await request(path,{method:"POST",body:{...body,creation_id:reviewWork,expected_version:Number(candidate.publication_version)}});
    assert.equal(pending.publication_status,"pending_review");
    await request("/api/content/creations/"+reviewWork,{id:a,status:404});
  });
  await check("HTTP member inbox, notification, read receipt and other member isolation",async()=>{
    const notice=randomUUID();
    await admin.query("insert into notifications(id,user_id,type,title) values($1,$2,'system','Local account alert')",[notice,b]);
    await request("/api/messages/summary",{id:null,status:401});
    await request("/api/messages/summary");
    assert.ok((await request("/api/messages/inbox")).items.some(row=>row.id===notice));
    assert.ok(!(await request("/api/messages/inbox",{id:a})).items.some(row=>row.id===notice));
    const path="/api/messages/notifications/"+notice;
    await request(path,{id:a,status:404});
    await request(path);
    const mark={key:randomUUID(),method:"PATCH",body:{}};
    await request(path+"/read",{...mark,id:a,status:404});
    await request(path+"/read",mark);
    await request(path+"/read",mark);
    assert.equal((await admin.query("select is_read from notifications where id=$1",[notice])).rows[0].is_read,true);
    const all={key:randomUUID(),method:"PATCH",body:{}},later=randomUUID(),foreign=randomUUID();
    await admin.query("insert into notifications(id,user_id,type,title) values($1,$2,'system','Foreign alert')",[foreign,a]);
    await request("/api/messages/read-all",all);
    await admin.query("insert into notifications(id,user_id,type,title) values($1,$2,'system','Arrived after mark all')",[later,b]);
    await request("/api/messages/read-all",all);
    assert.equal((await admin.query("select count(*)::int n from notifications where id=any($1::uuid[]) and not is_read",[[later,foreign]])).rows[0].n,2);
    await request(path+"/read",{...all,status:409});
  });
  await check("HTTP only the author can appeal a rejected publication once per version",async()=>{
    const id=randomUUID(),path="/api/content/publications/"+id+"/appeals";
    await admin.query("insert into creation_projects(id,user_id,title,public_title,publication_status,visibility,publication_version) values($1,$2,'Appeal fixture','Appeal fixture','rejected','public',2)",[id,b]);
    const data={method:"POST",key:randomUUID(),status:201,body:{expected_version:2,reason:"Please review this local fixture"}};
    await request(path,{...data,id:a,status:409});await request(path,{...data,id:null,status:401});
    await request(path,{...data,body:{...data.body,expected_version:1},status:409});
    const first=await request(path,data);assert.equal(first.creation_id,id);assert.equal(first.status,"pending");
    assert.deepEqual(await request(path,data),first);
    await request(path,{...data,key:randomUUID(),status:409});
    await request(path,{...data,body:{...data.body,reason:"Different request"},status:409});
  });
  await check("HTTP public crowdfunding and own reservation, repeat and cancel",async()=>{
    const id=randomUUID(),path="/api/crowdfunding/"+id;
    await admin.query("insert into crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,status,rules,starts_at,ends_at) values($1,$2,$3,'Local crowdfunding','Local synthetic test','test',5,8,20,14,30,5,'live',$4,now(),now()+interval '1 day')",[id,shop,randomUUID(),DEFAULT_COMMUNITY_SETTINGS.crowdfunding]);
    assert.ok((await request("/api/crowdfunding",{id:null})).items.some(row=>row.id===id));
    assert.equal((await request(path,{id:null})).id,id);
    const reservation=path+"/reservation",reserve={method:"PUT",body:{active:true,quantity:2,selection:{}}};
    await request(reservation,{...reserve,id:null,status:401});
    await request(reservation,reserve);await request(reservation,reserve);
    assert.equal(Number((await request(path)).viewer_reservation.quantity),2);
    assert.equal((await request(path,{id:a})).viewer_reservation,null);
    assert.ok((await request("/api/me/crowdfunding-reservations")).items.some(row=>row.id===id));
    await request(reservation,{method:"PUT",body:{active:false,quantity:0,selection:{}}});
    assert.equal((await admin.query("select reserved_quantity from crowdfunding_campaigns where id=$1",[id])).rows[0].reserved_quantity,0);
  });
  await check("HTTP address, cart, direct checkout and repeat order reserve stock once",async()=>{
    const variant=randomUUID(),price=randomUUID(),cartPath="/api/cart";
    await admin.query("insert into product_variants(id,product_id,name,price,price_version,stock) values($1,$2,'Local checkout fixture',7,$3,4)",[variant,product,price]);
    const address=await request("/api/addresses",{method:"POST",status:201,body:{recipient:"Fixture",phone:"13000000000",detail:"Local fixture"}});
    await request("/api/addresses/"+address.id,{id:a,status:404});
    const line={product_id:product,variant_id:variant,quantity:1,customization:{}};
    const add={method:"POST",status:[200,201],key:randomUUID(),body:{productId:product,variantId:variant,quantity:1,customization:{}}},entry=await request(cartPath,add);
    assert.equal((await request(cartPath,add)).id,entry.id);
    await request(cartPath+"/"+entry.id,{id:a,status:404});
    const body={source:"direct",address_id:address.id,expected_cart_version:null,items:[{...line,expected_price_version:price}]};
    await request("/api/orders/preflight",{method:"POST",body});
    const order={method:"POST",status:[200,201],body,key:randomUUID()},first=await request("/api/orders",order);
    assert.equal((await request("/api/orders",order)).id,first.id);
    await request("/api/orders/"+first.id,{id:a,status:404});
    await request("/api/orders/"+first.id);
    assert.equal((await admin.query("select stock from product_variants where id=$1",[variant])).rows[0].stock,3);
  });
 } finally {server.closeAllConnections();await new Promise(done=>server.close(done));}
}
