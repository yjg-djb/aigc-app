// @vitest-environment node
import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {postgresSchemaMigrations} from "../../server/storage/postgres/schema-migrations.ts";
import {installContentRecommendationSchema,verifyContentRecommendationSchema,pruneContentRecommendations} from "../../server/storage/postgres/content-recommendation-schema.ts";
import {createContentRecommendationRepository} from "../../server/storage/postgres/content-recommendation-repository.ts";
import {createPostgresContentRepository} from "../../server/storage/postgres/content-community-repository.ts";
import {createContentCommunityService} from "../../server/orchestration/content-community-service.ts";
import type {IdentityPrincipal} from "../../server/context/account.ts";
const url=process.env.TEST_DATABASE_URL;
const suite=url?describe:describe.skip;
const db=createPostgresDatabase({connectionString:url||"postgresql://unused",applicationName:"feed-recommendation-test",maxConnections:4});
const repository=createContentRecommendationRepository(db);
const base=createPostgresContentRepository(db);
const service=createContentCommunityService(base,undefined,repository);
const viewer=randomUUID(),other=randomUUID(),author=randomUUID();
const principal=(id:string):IdentityPrincipal=>({accountId:id,subject:id,issuer:"recommendation-test",email:null,displayName:"Test",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
let ids:string[]=[];
const categories=[randomUUID(),randomUUID()],products=[randomUUID(),randomUUID()];
suite.sequential("recommendations PostgreSQL",()=>{
 beforeAll(async()=>{
  await applyPostgresMigrations(db,postgresSchemaMigrations);await installContentRecommendationSchema(db);await verifyContentRecommendationSchema(db);
  for(const id of [viewer,other,author])await base.ensurePrincipal(principal(id));
  await db.query("insert into account_preferences(user_id,analytics_consent,personalized_recommendations) values($1::uuid,true,true),($2::uuid,false,false) on conflict(user_id) do update set analytics_consent=excluded.analytics_consent,personalized_recommendations=excluded.personalized_recommendations",[viewer,other]);
  ids=Array.from({length:35},()=>randomUUID());
  for(const [i,id] of ids.entries())await db.query(`insert into creation_projects(id,user_id,title,payload,status,content_kind,publication_status,moderation_status,visibility,publication_version,public_title,public_body,published_at)
   values($1::uuid,$2::uuid,'Test','{}','draft','product',$3,'active','public',1,'Test','Body',now()-$4::int*interval '1 minute')`,[id,author,i===34?'pending_review':'published',i]);
 },120000);
 afterAll(async()=>{
  try {await db.query("delete from content_recommendation_sessions s where exists(select 1 from content_recommendation_items i where i.session_id=s.id and i.creation_id=any($1::uuid[]))",[ids]);
   await db.query("delete from profiles where id=any($1::uuid[])",[[viewer,other,author]]);
   await db.query("delete from products where id=any($1::uuid[])",[products]);
   await db.query("delete from product_categories where id=any($1::uuid[])",[categories]);
  }finally{await db.close();}
 });
 it("paginates one frozen ranking without duplicates while live eligibility is rechecked",async()=>{
  const first=await repository.list(viewer,null,10);expect(first.items).toHaveLength(10);expect(first.nextCursor).toBeTruthy();
  expect(first.items.every(item=>item.id!==ids[34])).toBe(true);
  await db.query("update creation_projects set like_count=999 where id=$1::uuid",[ids[30]]);
  const hidden=ids.find(id=>!first.items.some(item=>item.id===id)&&id!==ids[34])!;
  await db.query("update creation_projects set moderation_status='hidden' where id=$1::uuid",[hidden]);
  const seen=new Set(first.items.map(i=>String(i.id)));let cursor=first.nextCursor;
  while(cursor){const page=await repository.list(viewer,cursor,10);for(const item of page.items){expect(seen.has(String(item.id))).toBe(false);expect(item.id).not.toBe(hidden);seen.add(String(item.id));}cursor=page.nextCursor;}
  expect(seen.size).toBe(33);
  await expect(repository.list(other,first.nextCursor,10)).rejects.toMatchObject({code:"CONTENT_RECOMMENDATION_REFRESH_REQUIRED"});
 });
 it("deduplicates cumulative events, clamps future time and refuses unsent/foreign content",async()=>{
  const page=await repository.list(viewer,null,5),item=page.items[0]!,sessionId=(item.recommendation as {session_id:string}).session_id;
  await db.query("update content_recommendation_items set served_at=now()-interval '10 seconds' where session_id=$1::uuid and creation_id=$2::uuid",[sessionId,item.id]);
  const signal={sessionId,contentId:String(item.id),watchMs:5000,productOpened:false};
  await repository.record(viewer,signal);await repository.record(viewer,{...signal,watchMs:2000});
  expect((await db.query<{watch_ms:number}>("select watch_ms from content_recommendation_items where session_id=$1::uuid and creation_id=$2::uuid",[sessionId,item.id])).rows[0]!.watch_ms).toBe(5000);
  await repository.record(viewer,{...signal,watchMs:120000});
  expect((await db.query<{watch_ms:number}>("select watch_ms from content_recommendation_items where session_id=$1::uuid and creation_id=$2::uuid",[sessionId,item.id])).rows[0]!.watch_ms).toBeLessThan(12000);
  await expect(repository.record(viewer,{...signal,contentId:ids[34]!})).rejects.toMatchObject({code:"CONTENT_RECOMMENDATION_EVENT_EXPIRED"});
  expect(await repository.record(other,signal)).toEqual({recorded:false,reason:"consent-disabled"});
  await expect(repository.record(viewer,{...signal,sessionId:randomUUID()})).rejects.toMatchObject({code:"CONTENT_RECOMMENDATION_EVENT_EXPIRED"});
 });
 it("applies not-interested immediately and idempotently without touching publication",async()=>{
  const page=await repository.list(viewer,null,5),id=String(page.items[0]!.id);
  expect(await repository.dismiss(viewer,id)).toEqual({dismissed:true,content_id:id});await Promise.all([repository.dismiss(viewer,id),repository.dismiss(viewer,id)]);
  expect((await repository.list(viewer,null,50)).items.some(item=>item.id===id)).toBe(false);
  expect(await base.getPublicCreation(other,id)).not.toBeNull();
 });
 it("uses saved-product and creation categories only for personalized recommendations",async()=>{
  for(let i=0;i<2;i++){
   await db.query("insert into product_categories(id,name,slug) values($1::uuid,'Test',$2)",[categories[i],categories[i]]);
   await db.query("insert into products(id,name,base_price,status,category_id) values($1::uuid,'Test',0,'active',$2::uuid)",[products[i],categories[i]]);
   await db.query("update creation_projects set related_product_ids=array[$1::uuid],published_at=now()-interval '1 day' where id=$2::uuid",[products[i],ids[32+i]]);
  }
  await db.query("insert into product_favorites(user_id,product_id) values($1::uuid,$2::uuid)",[viewer,products[0]]);
  expect((await repository.list(viewer,null,5)).items[0]!.id).toBe(ids[32]);
  expect((await repository.list(other,null,5)).items[0]!.id).not.toBe(ids[32]);
  await db.query("delete from product_favorites where user_id=$1::uuid and product_id=$2::uuid",[viewer,products[0]]);
  await db.query("insert into creation_projects(id,user_id,product_id,title,payload,status) values($1::uuid,$2::uuid,$3::uuid,'Private test','{}','draft')",[randomUUID(),viewer,products[1]]);
  expect((await repository.list(viewer,null,5)).items[0]!.id).toBe(ids[33]);
 });
 it("honors preference changes on the next page and write, and supports shared anonymous cold start",async()=>{
  const page=await repository.list(viewer,null,5),item=page.items[0]!,sessionId=(item.recommendation as {session_id:string}).session_id;
  await db.query("update account_preferences set personalized_recommendations=false,version=version+1 where user_id=$1::uuid",[viewer]);
  await expect(repository.list(viewer,page.nextCursor,5)).rejects.toMatchObject({code:"CONTENT_RECOMMENDATION_REFRESH_REQUIRED"});
  expect(await repository.record(viewer,{sessionId,contentId:String(item.id),watchMs:3000,productOpened:false})).toEqual({recorded:false,reason:"consent-disabled"});
  expect((await repository.list(viewer,null,5)).items[0]!.recommendation).toMatchObject({tracking:false});
  const stale=randomUUID();
  await db.query("insert into content_recommendation_sessions(id,viewer_id,personalized,analytics,preference_version) values($1::uuid,null,false,false,0)",[stale]);
  const a=await repository.list(null,null,5),b=await repository.list(null,null,5);
  expect((a.items[0]!.recommendation as {session_id:string}).session_id).not.toBe(stale);
  await db.query("delete from content_recommendation_sessions where id=$1::uuid",[stale]);expect(a.nextCursor).toBe(b.nextCursor);expect(a.items[0]!.recommendation).toMatchObject({tracking:false});
 });
 it("keeps following chronological and authenticated; old service remains explicit chronological",async()=>{
  await expect(service.listFeed(null,{cursor:null,limit:5,feed:"following"})).rejects.toMatchObject({code:"AUTH_REQUIRED"});
  const following=await service.listFeed(principal(viewer),{cursor:null,limit:5,feed:"following"});expect(following.items).toHaveLength(0);
  const recommended=await service.listFeed(principal(viewer),{cursor:null,limit:5,feed:"recommend"});expect(recommended).toHaveProperty("strategy","rules-v1");
  const old=await createContentCommunityService(base).listFeed(null,{cursor:null,limit:5});expect(old).not.toHaveProperty("strategy");
 });
 it("expires snapshots explicitly and prunes retained event data by cascade",async()=>{
  const page=await repository.list(other,null,5),sessionId=(page.items[0]!.recommendation as {session_id:string}).session_id;
  await db.query("update content_recommendation_sessions set expires_at=now()-interval '1 minute',created_at=now()-interval '31 days' where id=$1::uuid",[sessionId]);
  await expect(repository.list(other,page.nextCursor,5)).rejects.toMatchObject({code:"CONTENT_RECOMMENDATION_REFRESH_REQUIRED"});
  expect(await pruneContentRecommendations(db)).toBeGreaterThan(0);
  expect((await db.query("select 1 from content_recommendation_items where session_id=$1::uuid",[sessionId])).rowCount).toBe(0);
 });
 it("loads the authenticated feed on first sign-in without creating an AI balance and rejects a conflicting identity",async()=>{
  const fresh=principal(randomUUID());
  try {
   const feed=await service.listFeed(fresh,{feed:"recommend",cursor:null,limit:2});
   expect(feed.strategy).toBe("rules-v1");
   expect(feed.items.length).toBeGreaterThan(0);
   const balance=await db.query("select 1 from ai_credit_accounts where user_id=$1::uuid",[fresh.accountId]);
   expect(balance.rowCount).toBe(0);
   await expect(service.listFeed({...fresh,subject:randomUUID()},{feed:"recommend",cursor:null,limit:2}))
    .rejects.toMatchObject({code:"ACCOUNT_IDENTITY_CONFLICT"});
  } finally {
   await db.query("delete from profiles where id=$1::uuid",[fresh.accountId]);
  }
 });

});
