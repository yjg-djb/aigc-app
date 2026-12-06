import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {installContentMutationReceiptSchema} from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import {installContentRecommendationSchema} from "../../server/storage/postgres/content-recommendation-schema.ts";
import {installContentViewerBlocksSchema} from "../../server/storage/postgres/content-viewer-blocks-schema.ts";
import {installOrderReviewsSchema} from "../../server/storage/postgres/order-reviews-schema.ts";
import {installViewingHistorySchema,verifyViewingHistorySchema} from "../../server/storage/postgres/viewing-history-schema.ts";
import {createPostgresViewingHistoryRepository} from "../../server/storage/postgres/viewing-history-repository.ts";
import {createViewingHistoryService} from "../../server/orchestration/viewing-history-service.ts";
import {webInstall} from "../fixtures/web-deletion-admission-check.mjs";

const url=process.env.VIEWING_HISTORY_ACCEPTANCE_ADMIN_URL;
test("0149 restricted viewing-history uses viewer-bound transactions and current public product and content projections",{skip:!url,timeout:90000},async()=>{
  const endpoint=new URL(url);assert.equal(endpoint.hostname,"127.0.0.1");assert.equal(endpoint.pathname,"/postgres");
  const admin=createPostgresDatabase({connectionString:url});
  const name="history_"+randomBytes(5).toString("hex"),role="web_"+name,secret=randomBytes(32).toString("hex");
  let owner,web,created=false,roleCreated=false;
  const managedRoles=["ido_consumer_sync_owner","ido_consumer_write_owner","ido_display_source_eraser_v1"];
  try{
    assert.equal((await admin.query("select 1 from pg_roles where rolname=any($1)",[managedRoles])).rowCount,0,"use a new disposable cluster");
    await admin.query("create database "+name);created=true;
    await admin.query("create role "+role+" login nosuperuser nobypassrls password '"+secret+"'");roleCreated=true;
    endpoint.pathname="/"+name;owner=createPostgresDatabase({connectionString:endpoint.href});
    endpoint.username=role;endpoint.password=secret;web=createPostgresDatabase({connectionString:endpoint.href});
    for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
      await owner.query(readFileSync("ido-ai-engine/backend/migrations/"+file,"utf8").replaceAll("\r\n","\n"));
    await applyPostgresMigrations(owner,designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(owner);await installCreativeMaterialSchema(owner);await installOutputReviewSchema(owner);
    await applyPostgresMigrations(owner,aiExperienceReleaseMigrations);
    assert.match((await owner.query("select id from app_schema_migrations order by id desc limit 1")).rows[0].id,/^0149/u);
    await installContentMutationReceiptSchema(owner);await installContentRecommendationSchema(owner,{grantRole:role});await installViewingHistorySchema(owner);
    await installOrderReviewsSchema(owner,{grantRole:role});await installContentViewerBlocksSchema(owner,{grantRole:role});
    await owner.query("revoke create on schema public from public");
    for(const file of ["install-web-consumer-identity.sql","install-web-read-paths.sql","install-web-drafts-reviews.sql"])
      await webInstall(owner,name,role,file);
    process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
    await assert.rejects(verifyViewingHistorySchema(web));
    for(let i=0;i<2;i++)await webInstall(owner,name,role,"install-web-viewing-history.sql");
    await verifyViewingHistorySchema(web);
    const user=()=>{const id=randomUUID();return {accountId:id,subject:id,issuer:"https://fixture.example/realms/consumer",role:"consumer",displayName:"Public name",
      email:null,avatarUrl:null,assuranceLevel:"aal1",authenticationMethods:[]};};
    const alice=user(),bob=user(),author=user(),service=createViewingHistoryService(createPostgresViewingHistoryRepository(web));
    const list=p=>service.list(p,{type:null,cursor:null,limit:50}),ids=async p=>(await list(p)).items.map(r=>r.id);
    for(const u of [alice,bob,author])assert.deepEqual(await ids(u),[]);
    const store=randomUUID(),cat=randomUUID(),prod=randomUUID(),work=randomUUID(),draft=randomUUID(),brand=randomUUID();
    await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'History store',$3,'merchant','active',now()+interval '10 days')",[store,author.accountId,store]);
    await owner.query("insert into product_categories(id,name,slug,allows_products,status,sort_order) values($1,'History',$2,true,'active',1)",[cat,cat]);
    await owner.query("insert into products(id,store_id,category_id,name,category,base_price,status) values($1,$2,$3,'Visible product','History',99,'active')",[prod,store,cat]);
    await owner.query("insert into creation_projects(id,user_id,public_title,content_kind,publication_status,moderation_status,visibility,published_at) values($1,$3,'Visible creation','design','published','active','public',now()),($2,$3,'Secret draft','design','draft','active','private',null)",[work,draft,author.accountId]);
    assert.equal((await service.record(alice,"content",draft)).recorded,false);
    assert.equal((await service.record(author,"content",draft)).recorded,false);
    assert.equal((await service.record(alice,"content",work)).recorded,true);
    for(const u of [alice,bob])assert.equal((await service.record(u,"product",prod)).recorded,true);
    assert.deepEqual(await ids(alice),[prod,work]);assert.deepEqual(await ids(bob),[prod]);
    assert.equal((await list(alice)).items.find(x=>x.id===work).author_name,"Public name");
    const cursor=(await service.list(alice,{type:null,cursor:null,limit:1})).next_cursor;
    await assert.rejects(service.list(bob,{type:null,cursor,limit:1}),{code:"VIEWING_HISTORY_CURSOR_INVALID"});
    await owner.query("insert into policy_governance_resources(id,resource_type,status,payload,created_by) values($1,'brand','active',$2,$3)",[brand,{name:"Fixture brand",owner_entity_name:"Fixture owner",owner_store_id:store},author.accountId]);
    await owner.query("update products set brand_id=$1 where id=$2",[brand,prod]);
    await owner.query("update policy_governance_resources set payload=payload || $1::jsonb where id=$2",[{owner_store_id:randomUUID()},brand]);
    assert.deepEqual(await ids(alice),[work]);assert.equal((await service.record(bob,"product",prod)).recorded,false);
    await owner.query("update policy_governance_resources set payload=payload || $1::jsonb where id=$2",[{owner_store_id:store},brand]);
    assert.deepEqual(await ids(alice),[prod,work]);
    const license=randomUUID(),licensePayload={brand_id:brand,ip_name:"Synthetic design",licensee_store_id:store,channels:["marketplace"],category_ids:[cat],starts_at:"2020-01-01T00:00:00.000Z",expires_at:"2099-01-01T00:00:00.000Z",evidence_object_path:"private/fixture"};
    await owner.query("insert into policy_governance_resources(id,resource_type,status,payload,created_by) values($1,'ip_license','active',$2,$3)",[license,licensePayload,author.accountId]);
    await owner.query("update products set ip_license_id=$1 where id=$2",[license,prod]);assert.deepEqual(await ids(alice),[prod,work]);
    await owner.query("update policy_governance_resources set payload=payload||$1::jsonb where id=$2",[{expires_at:"2021-01-01T00:00:00.000Z"},license]);
    assert.deepEqual(await ids(alice),[work]);assert.equal((await service.record(bob,"product",prod)).recorded,false);
    await owner.query("update policy_governance_resources set payload=$1 where id=$2",[licensePayload,license]);
    await owner.query("insert into content_blocked_authors(user_id,author_id) values($1,$2)",[alice.accountId,author.accountId]);
    assert.deepEqual(await ids(alice),[prod]);assert.equal((await service.record(alice,"content",work)).recorded,false);
    assert.equal((await service.record(bob,"content",work)).recorded,true);
    await owner.query("delete from content_blocked_authors where user_id=$1",[alice.accountId]);
    await owner.query("insert into content_hidden_creations(user_id,creation_id) values($1,$2)",[alice.accountId,work]);
    assert.deepEqual(await ids(alice),[prod]);assert.deepEqual(await ids(bob),[work,prod]);
    await owner.query("update creation_projects set visibility='private' where id=$1",[work]);
    assert.deepEqual(await ids(bob),[prod]);assert.equal((await service.record(bob,"content",work)).recorded,false);
    assert.equal((await web.query("select 1 from viewing_history")).rowCount,0);
    await web.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true)",[alice.accountId]);
      assert.equal((await tx.query("select 1 from viewing_history where user_id=$1",[bob.accountId])).rowCount,0);
      assert.equal((await tx.query("delete from viewing_history where user_id=$1",[bob.accountId])).rowCount,0);
    });
    for(const [account,type,id] of [[bob.accountId,"product",prod],[alice.accountId,"content",draft]]){
      await assert.rejects(web.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true)",[alice.accountId]);
        await tx.query("insert into viewing_history(user_id,resource_type,resource_id) values($1,$2,$3)",[account,type,id]);}),{code:"42501"});
    }
    for(const sql of ["select display_name from profiles limit 0","select payload from policy_governance_resources limit 0","select public_title from creation_projects limit 0"])
      await assert.rejects(web.query(sql),{code:"42501"});
    assert.equal((await service.remove(alice,"product",prod)).removed,true);assert.equal((await service.remove(alice,"product",prod)).removed,false);
    assert.equal((await service.clear(alice)).cleared,1);assert.deepEqual(await ids(bob),[prod]);
    await owner.query("delete from content_hidden_creations where user_id=$1",[alice.accountId]);
    await owner.query("update creation_projects set visibility='public' where id=$1",[work]);
    // Historical resources may have since been removed. They still count until expiry or eviction.
    await owner.query("insert into viewing_history(user_id,resource_type,resource_id,viewed_at) select $1,'product',gen_random_uuid(),now()-make_interval(mins=>i) from generate_series(1,199) i",[alice.accountId]);
    await owner.query("insert into viewing_history(user_id,resource_type,resource_id,viewed_at) values($1,'product',gen_random_uuid(),now()-interval '91 days')",[alice.accountId]);
    await Promise.all([service.record(alice,"product",prod),service.record(alice,"content",work)]);
    const count=(await owner.query("select count(*)::int n,count(*) filter(where viewed_at<now()-interval '90 days')::int old from viewing_history where user_id=$1",[alice.accountId])).rows[0];
    assert.deepEqual(count,{n:200,old:0});assert.deepEqual((await ids(alice)).sort(),[prod,work].sort());
    const before=(await owner.query("select count(*) n from viewing_history")).rows[0].n;
    await webInstall(owner,name,role,"uninstall-web-viewing-history.sql");await assert.rejects(verifyViewingHistorySchema(web));
    assert.equal((await owner.query("select count(*) n from viewing_history")).rows[0].n,before);
    await webInstall(owner,name,role,"install-web-viewing-history.sql");await verifyViewingHistorySchema(web);assert.deepEqual(await ids(bob),[work,prod]);
  } finally {
    delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
    await web?.close();await owner?.close();
    if(created)await admin.query("drop database "+name+" with (force)");
    if(roleCreated){await admin.query("drop role "+role);for(const n of managedRoles)await admin.query("drop role if exists "+n);}
    await admin.close();
  }
});
