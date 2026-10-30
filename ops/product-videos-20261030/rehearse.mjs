import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {applyPostgresMigrations} from '../../server/storage/postgres/migrations.ts';
import {postgresSchemaMigrations} from '../../server/storage/postgres/schema-migrations.ts';
import {platformSupervisionMigration} from '../../server/storage/postgres/platform-supervision-migration.ts';
import {managementAccountMigration} from '../../server/storage/postgres/management-account-migration.ts';
import {createPostgresContentRepository} from '../../server/storage/postgres/content-community-repository.ts';
import {decodePublicContent} from '../../apps/mobile/src/shared/content/publicContentDecoder.ts';
const address=process.env.MEDIA_TEST_DATABASE_URL, parsed=new URL(address??'https://invalid');
assert.equal(parsed.protocol,'postgresql:');assert.equal(parsed.hostname,'127.0.0.1');assert.ok(parsed.password.length>=32);assert.equal(parsed.pathname,'/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867');
const db=createPostgresDatabase({connectionString:address});
const plan=JSON.parse(await readFile(new URL('./manifest.json',import.meta.url),'utf8'));
const input=await readFile(new URL('./publish.sql',import.meta.url),'utf8');
const check=[];const oldProduct='ffa56306-6708-5dab-88c4-93800e359574',original='f5c17c41-47e8-56d5-94f1-5d12d397e1a5';
try {
 await applyPostgresMigrations(db,[...postgresSchemaMigrations,platformSupervisionMigration,managementAccountMigration]);
 await db.query("insert into profiles(id,display_name,account_domain) values($1,'雪线户外','store')",[plan.publisherId]);
 await db.query("insert into stores(id,name,slug,store_type,status,qualification_expires_at) values($1,'雪线户外','media-fixture','brand','active',now()+interval '1 year')",[plan.storeId]);
 await db.query("insert into products(id,store_id,sku,name,base_price,status,cover_url) values($1,$2,'IDO-EXP-SKI-04','极夜黑滑雪服',1199,'active','/mobile-candidate/static/experience-catalog-v1/ski-04.png')",[oldProduct,plan.storeId]);
 await db.query(`insert into creation_projects(id,user_id,product_id,title,public_title,content_kind,publication_status,visibility,moderation_status,publication_version,payload,published_at)
 values($1,$2,$3,'极夜黑滑雪服','极夜黑滑雪服','product','published','public','active',1,'{"source":"experience-sharing-20260916-v1"}',now()-interval '1 day')`,[original,plan.publisherId,oldProduct]);
 await db.query(`insert into content_publication_events(id,creation_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint,metadata)
 values('77110000-0000-4000-8000-000000000001',$1,'system','staging_fixture_import','draft','published',0,1,'fixture',$2,'fixture',jsonb_build_object('source','experience-sharing-20260916-v1','publisher_profile_id',$3::text,'store_id',$4::text,'product_id',$5::text))`,[original,'experience-sharing-20260916-v1:'+original,plan.publisherId,plan.storeId,oldProduct]);
 const oldImport=await readFile(new URL('../product-video/import.sql',import.meta.url),'utf8');await db.run(tx=>tx.query(oldImport));
 const before=(await db.query('select to_jsonb(p) value from products p where id=$1',[oldProduct])).rows[0].value;
 await assert.rejects(db.run(async tx=>{await tx.query("update stores set name='changed' where id=$1",[plan.storeId]);await tx.query(input);}),/PUBLISHER_CHANGED/);
 assert.equal((await db.query("select count(*)::int n from creation_projects where payload->>'source'=$1",[plan.version])).rows[0].n,0);check.push('changed-publisher-refused-without-partial-publication');
 await assert.rejects(db.run(async tx=>{await tx.query('update products set sku=$1 where id=$2',[plan.items[0].sku,oldProduct]);await tx.query(input);}),/CATALOG_CHANGED_REPLAN_ASSOCIATIONS/);check.push('newly-matching-product-requires-association-replan');
 const collision=plan.items[4].videoId;
 await db.query("insert into creation_assets(id,project_id,asset_type,url) values($1,$2,'video','/fixture-collision.mp4')",[collision,plan.oldCreationId]);
 await assert.rejects(db.run(tx=>tx.query(input)),/duplicate key/);
 assert.equal((await db.query("select count(*)::int n from creation_projects where payload->>'source'=$1",[plan.version])).rows[0].n,0);
 assert.equal((await db.query('select publication_status from creation_projects where id=$1',[plan.oldCreationId])).rows[0].publication_status,'published');
 await db.query('delete from creation_assets where id=$1',[collision]);check.push('last-video-conflict-rolls-back-entire-batch-and-old-withdrawal');
 await db.run(tx=>tx.query(input));check.push('actual-schema-five-posts-ten-assets-atomic-publication');
 const repo=createPostgresContentRepository(db);
 for(const item of plan.items){
  const decoded=decodePublicContent(await repo.getPublicCreation(null,item.creationId));
  assert.equal(decoded.kind,'video');assert.equal(decoded.videoUrl,item.videoUrl);assert.deepEqual(decoded.relatedProductIds,[]);assert.equal(decoded.author.id,plan.publisherId);assert.equal(decoded.author.storeId,plan.storeId);
 }
 assert.equal(await repo.getPublicCreation(null,plan.oldCreationId),null);
 const ids=new Set((await repo.listFeed(null,null,20)).items.map(x=>x.id));for(const i of plan.items)assert.ok(ids.has(i.creationId));assert.ok(!ids.has(plan.oldCreationId));
 const store=await repo.getPublicEntity(null,'store',plan.storeId,{tab:'content',limit:20,cursor:null});assert.ok(store);
 for(const i of plan.items)assert.ok(store.items.some(item=>item.id===i.creationId));assert.ok(!store.items.some(item=>item.id===plan.oldCreationId));
 check.push('real-public-repository-mobile-decoder-feed-and-store-list');
 // A publisher with two authoritative stores cannot assign unlinked work to either.
 await db.run(async tx=>{
  await tx.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values('77110000-0000-4000-8000-000000000002',$1,'Other','other','brand','active',now()+interval '1 year')",[plan.publisherId]);
  const alternate=createPostgresContentRepository(tx);
  const page=await alternate.getPublicEntity(null,'store',plan.storeId,{tab:'content',limit:20,cursor:null});
  assert.ok(page);for(const i of plan.items)assert.ok(!page.items.some(row=>row.id===i.creationId));
  throw Error('ROLLBACK_AMBIGUITY_FIXTURE');
 }).catch(error=>{if(error.message!=='ROLLBACK_AMBIGUITY_FIXTURE')throw error;});
 check.push('ambiguous-publisher-does-not-leak-unlinked-videos-across-stores');
 await db.run(async tx=>{
  const person='77110000-0000-4000-8000-000000000003',shop='77110000-0000-4000-8000-000000000004',personalVideo='77110000-0000-4000-8000-000000000005';
  await tx.query("insert into profiles(id,display_name) values($1,'Personal')",[person]);
  await tx.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Owned','owned','brand','active',now()+interval '1 year')",[shop,person]);
  await tx.query("insert into creation_projects(id,user_id,title,content_kind,publication_status,visibility,moderation_status,published_at) values($1,$2,'Personal video','video','published','public','active',now())",[personalVideo,person]);
  const page=await createPostgresContentRepository(tx).getPublicEntity(null,'store',shop,{tab:'content',limit:20,cursor:null});
  assert.ok(page);assert.ok(!page.items.some(row=>row.id===personalVideo));
  throw Error('ROLLBACK_PERSONAL_FIXTURE');
 }).catch(error=>{if(error.message!=='ROLLBACK_PERSONAL_FIXTURE')throw error;});
 check.push('consumer-unlinked-video-not-attributed-to-store');
 const audit=(await db.query('select count(*)::int n from content_publication_events')).rows[0].n;
 await assert.rejects(db.run(tx=>tx.query(input)),/BATCH_EXISTS_OR_CONFLICT/);assert.equal((await db.query('select count(*)::int n from content_publication_events')).rows[0].n,audit);
 assert.deepEqual((await db.query('select to_jsonb(p) value from products p where id=$1',[oldProduct])).rows[0].value,before);
 assert.equal((await db.query('select count(*)::int n from products')).rows[0].n,1);check.push('repeat-refused-no-duplicate-events-no-product-change');
 const withdraw=await readFile(new URL('./withdraw-new.sql',import.meta.url),'utf8');await db.query(withdraw);
 for(const i of plan.items)assert.equal(await repo.getPublicCreation(null,i.creationId),null);
 assert.equal((await db.query('select count(*)::int n from creation_assets where project_id=any($1::uuid[])',[plan.items.map(i=>i.creationId)])).rows[0].n,10);
 assert.equal((await db.query('select count(*)::int n from creation_assets where project_id=$1',[plan.oldCreationId])).rows[0].n,2);
 assert.equal((await db.query('select publication_status from creation_projects where id=$1',[plan.oldCreationId])).rows[0].publication_status,'withdrawn');check.push('manual-new-post-withdraw-preserves-assets-product-and-old-withdrawal');
 console.log(JSON.stringify({status:'passed',checks:check,liveServerTouched:false,realSmsSent:0,paidCalls:0}));
} finally {await db.close();}
