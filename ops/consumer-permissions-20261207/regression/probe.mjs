import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {createPostgresDatabase} from "../../../server/storage/postgres/database.ts";
import {createPostgresContentRepository} from "../../../server/storage/postgres/content-community-repository.ts";
import {createPostgresCommerceRepository} from "../../../server/storage/postgres/commerce-repository.ts";
import {createDesignerWorkspaceRepository} from "../../../server/storage/postgres/designer-workspace-repository.ts";
process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
process.env.CROWDFUNDING_ENABLED="true";
const cfg=JSON.parse(readFileSync(0,"utf8"));
// This rehearsal seeds business rows. All connections must target one local disposable database.
const connections = ["admin", "web", "management", "operations"].map(name => new URL(cfg[name]));
for (const connection of connections) {
  assert.ok(["postgres:", "postgresql:"].includes(connection.protocol));
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(connection.hostname));
  assert.equal(connection.host, connections[0].host);
  assert.equal(connection.pathname, connections[0].pathname);
  assert.ok(connection.pathname.length > 1);
}

const admin=createPostgresDatabase({connectionString:cfg.admin}),web=createPostgresDatabase({connectionString:cfg.web});
const checks=[];
async function check(name,run){
  try {await run();checks.push({name,status:"passed"});}
  catch(error){
    const location=String(error.stack??"").match(/(?:dashboard-checks|consumer-route-checks)\.mjs:\d+:\d+/)?.[0];
    checks.push({name,status:"failed",code:error.code??"ERROR",reason:String(error.message).slice(0,230),location});
  }
}
try {
 const role=(await web.query("select current_user role,rolsuper,rolbypassrls from pg_roles where rolname=current_user")).rows[0];
 assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
 const a=randomUUID(), b=randomUUID(), shop=randomUUID(), category=randomUUID(), product=randomUUID(), publicWork=randomUUID(),privateWork=randomUUID();
 await admin.query("insert into profiles(id,display_name) values($1,'Local owner'),($2,'Local viewer')",[a,b]);
 await admin.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Local hiking shop',$3,'merchant','active','2099-01-01')",[shop,a,shop]);
 await admin.query("insert into product_categories(id,name,slug) values($1,$2,$3)",[category,'synthetic-'+category,category]);
 await admin.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'Local jacket',$4,99,'active')",[product,shop,category,'synthetic-'+category]);
 await admin.query("insert into creation_projects(id,user_id,product_id,title,public_title,content_kind,publication_status,moderation_status,visibility,published_at,related_product_ids) values($1,$2,$3,'public','public','product','published','active','public',now(),array[$3::uuid]),($4,$5,null,'private','private','product','draft','active','private',null,'{}')",[publicWork,a,product,privateWork,b]);
 await admin.query("insert into content_follows(follower_id,creator_id) values($1,$2)",[b,a]);
 await admin.query("insert into content_reactions(user_id,creation_id,reaction_kind) values($1,$2,'save')",[b,publicWork]);
 await admin.query("insert into product_favorites(user_id,product_id) values($1,$2)",[b,product]);
 const comments=randomUUID();
 await admin.query("insert into content_comments(id,creation_id,user_id,body,source_event_key) values($1,$2,$3,'local comment',$4)",[comments,publicWork,b,comments]);
 const repo=createPostgresContentRepository(web,{publicationGovernanceEnabled:true}), commerce=createPostgresCommerceRepository(web);
 const view=(who,tab,sort="newest",q=null)=>repo.getPublicEntity(who,"store",shop,{tab,sort,q,limit:20,cursor:null,offset:0});
 await check("store profile, product count, followers, own following",async()=>{
   const p=await view(b,"product");assert.equal(p.profile.type,"store");assert.equal(p.profile.counts.products,1);assert.equal(p.profile.counts.works,1);assert.equal(p.profile.counts.followers,1);assert.equal(p.profile.viewer.following,true);
   assert.deepEqual(p.items.map(x=>x.id),[product]);assert.equal((await view(null,"product")).profile.viewer.following,false);
 });
 await check("store content tab, anonymous visibility",async()=>assert.deepEqual((await view(null,"content")).items.map(x=>x.id),[publicWork]));
 await check("store sort and search",async()=>{for(const sort of ["price_asc","price_desc","popular"])assert.equal((await view(b,"product",sort,"jack")).items[0].id,product);assert.deepEqual((await view(b,"product","newest","no-match")).items,[]);});
 await check("own works and foreign drafts",async()=>{assert.ok((await repo.listCreations(b,null,20)).items.some(x=>x.id===privateWork));assert.ok(!(await repo.listCreations(a,null,20)).items.some(x=>x.id===privateWork));});
 await check("own publications and foreign drafts",async()=>{assert.ok((await repo.listPublications(b,null,20)).items.some(x=>x.id===privateWork));assert.ok(!(await repo.listPublications(a,null,20)).items.some(x=>x.id===privateWork));});
 await check("saved shared work plus live linked product and two viewers",async()=>{const item=(await repo.listSavedCreations(b,null,20)).items.find(x=>x.id===publicWork);assert.ok(item);assert.ok(item.related_product_ids.includes(product));assert.ok(!(await repo.listSavedCreations(a,null,20)).items.some(x=>x.id===publicWork));});
 await check("saved products and two viewers",async()=>{assert.ok((await repo.listFavorites(b,null,20)).items.some(x=>x.product_id===product));assert.ok(!(await repo.listFavorites(a,null,20)).items.some(x=>x.product_id===product));});
 await check("public comments",async()=>assert.ok((await repo.listComments(b,publicWork,null,20)).items.some(x=>x.id===comments)));
 await check("public detail",async()=>assert.equal((await repo.getPublicCreation(b,publicWork)).id,publicWork));
 await check("feed",async()=>assert.ok((await repo.listFeed(b,null,50)).items.some(x=>x.id===publicWork)));
 await check("followed store list",async()=>assert.ok((await repo.listFollowingStores(b)).items.some(x=>x.id===shop)));
 for(const source of ["stores","favorites"])await check("market following "+source,async()=>assert.ok((await repo.listFollowingProducts(b,{source,cursor:null,limit:20})).items.some(x=>x.id===product)));
 await check("private market lists are distinct for two viewers",async()=>{
   assert.deepEqual((await repo.listFollowingStores(a)).items,[]);
   assert.ok(!(await repo.listFollowingProducts(a,{source:"favorites",cursor:null,limit:20})).items.some(x=>x.id===product));
   assert.ok(!(await repo.listLinkableProducts(a,"favorites",20)).some(x=>x.id===product));
   await web.run(async tx=>{
     await tx.query("select set_config('app.account_id',$1,true)",[a]);
     assert.equal((await tx.query("select * from ido_consumer_writes.favorite_products($1,7,null,null,21)",[b])).rowCount,0);
   });
 });
 await check("link products to work: favorites",async()=>assert.ok((await repo.listLinkableProducts(b,"favorites",20)).some(x=>x.id===product)));
 await check("link products to work: purchased",async()=>assert.deepEqual(await repo.listLinkableProducts(b,"bought",20),[]));
 await check("design drafts empty account",async()=>assert.deepEqual((await createDesignerWorkspaceRepository(web).drafts(b,null)).items,[]));
 await check("address book",async()=>assert.ok(await commerce.listAddresses(b)));
 await check("shopping cart",async()=>assert.ok(await commerce.listCart(b)));
 await check("order list and counters",async()=>assert.equal((await commerce.listOrders(b,null,20)).counts.all,0));
 await check("notification preferences",async()=>assert.ok(await commerce.getNotificationPreferences(b)));
 await check("notifications",async()=>assert.deepEqual((await commerce.listNotifications(b,{cursor:null,limit:20})).items,[]));
 await check("raw private creations still denied",async()=>await assert.rejects(web.query("select * from public.creation_projects limit 0"),{code:"42501"}));
 const {routeChecks}=await import("./consumer-route-checks.mjs");
 const reviewWork=randomUUID();
 await routeChecks({cfg,web,admin,repo,check,a,b,publicWork,privateWork,comments,shop,product,reviewWork});
 const {dashboardChecks}=await import("./dashboard-checks.mjs");
 await dashboardChecks({cfg,admin,shop,product,buyer:a,check,reviewWork,community:repo});
 if (checks.some(result => result.status !== "passed")) process.exitCode = 1;
 console.log(JSON.stringify({role,checks,managementFallbackAccess:cfg.managementFallbackAccess,managementHttp:cfg.managementHttp}));
}finally{await web.close();await admin.close();}
