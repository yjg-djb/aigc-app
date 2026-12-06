import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {createServer} from "node:http";
import {once} from "node:events";
import test from "node:test";
import {createContentCommunityRoutes} from "../../server/api/routes/content-community-routes.ts";
import {createContentCommunityService} from "../../server/orchestration/content-community-service.ts";
import {publicCreatorStatement} from "../../server/storage/postgres/public-content-entity-repository.ts";
import {createCrowdfundingRoutes} from "../../server/api/routes/crowdfunding-routes.ts";
import {readJsonBody,send,sendError} from "../../server/api/http.mjs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {installCrowdfundingSchema,verifyCrowdfundingSchema} from "../../server/storage/postgres/crowdfunding-schema.ts";
import {createPostgresCrowdfundingRepository} from "../../server/storage/postgres/crowdfunding-repository.ts";
import {createPostgresContentRepository} from "../../server/storage/postgres/content-community-repository.ts";
import {createCrowdfundingService} from "../../server/orchestration/crowdfunding-service.ts";
import {DEFAULT_COMMUNITY_SETTINGS} from "../../server/context/community-settings.ts";
import {webInstall} from "../fixtures/web-deletion-admission-check.mjs";

const source=process.env.CROWDFUNDING_CONSUMER_ACCEPTANCE_ADMIN_URL;
test("ordinary consumer PostgreSQL and HTTP crowdfunding reservations, public badges, and rollback", {skip:!source,timeout:90000},async()=>{
  const uri=new URL(source);assert.equal(uri.hostname,"127.0.0.1");assert.equal(uri.pathname,"/postgres");
  const admin=createPostgresDatabase({connectionString:source}),tag=randomBytes(6).toString("hex"),name="crowd_"+tag,role="web_"+name,secret=randomBytes(24).toString("hex");
  let db,app,http,created=false,roleCreated=false;
  const managed=["ido_consumer_sync_owner","ido_display_source_eraser_v1"];
  try{
    assert.equal((await admin.query("select 1 from pg_roles where rolname=any($1)",[managed])).rowCount,0);
    await admin.query("create database "+name);created=true;await admin.query("create role "+role+" login nosuperuser nobypassrls password '"+secret+"'");roleCreated=true;
    uri.pathname="/"+name;db=createPostgresDatabase({connectionString:uri.href});uri.username=role;uri.password=secret;app=createPostgresDatabase({connectionString:uri.href});
    for(const f of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
      await db.query(readFileSync("ido-ai-engine/backend/migrations/"+f,"utf8").replaceAll("\r\n","\n"));
    await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installOutputReviewSchema(db);
    await applyPostgresMigrations(db,aiExperienceReleaseMigrations);assert.match((await db.query("select max(id) id from app_schema_migrations")).rows[0].id,/^0149/u);
    await db.query("revoke create on schema public from public");await installCrowdfundingSchema(db);
    await webInstall(db,name,role,"install-web-consumer-identity.sql");await webInstall(db,name,role,"install-web-read-paths.sql");
    process.env.CROWDFUNDING_ENABLED="true";process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";await assert.rejects(verifyCrowdfundingSchema(app));
    for(let i=0;i<2;i++)await webInstall(db,name,role,"install-web-crowdfunding.sql");
    await verifyCrowdfundingSchema(app);
    const deployed=(await db.query("select prosrc from pg_proc where oid='ido_crowdfunding_consumer.creator_page(uuid,text,timestamptz,uuid,integer,text,text,integer)'::regprocedure")).rows[0].prosrc;
    assert.ok(deployed.includes(publicCreatorStatement()));
    const content=createPostgresContentRepository(app),repository=createPostgresCrowdfundingRepository(app,true);
    const service=createCrowdfundingService(repository,p=>content.ensurePrincipal(p));
    const people={};
    for(const token of ["alice","bob","store"]){const id=randomUUID();people[token]={accountId:id,subject:id,issuer:"https://fixture.example/realms/consumer",
      email:null,displayName:token,avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};await content.ensurePrincipal(people[token]);}
    const store=randomUUID(),campaign=randomUUID(),draft=randomUUID(),closed=randomUUID();
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture store',$3,'merchant','active',now()+interval '7 days')",[store,people.store.accountId,store]);
    for(const [id,status] of [[campaign,"live"],[draft,"draft"],[closed,"succeeded"]])
      await db.query("insert into crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,options,rules,status,starts_at,ends_at,review_note) values($1,$2,$3,'Fixture campaign','Synthetic description','category',20,10,15,7,3,4,$4,$5,$6,now()-interval '1 day',now()+interval '2 days','Internal review')",
        [id,store,randomUUID(),JSON.stringify([{name:"color",values:["red","blue"]}]),JSON.stringify(DEFAULT_COMMUNITY_SETTINGS.crowdfunding),status]);
    const resolve=req=>people[(req.headers.authorization??"").replace(/^Bearer /u,"")]??null;
    const routes=createCrowdfundingRoutes({service,authenticate:async req=>{const p=resolve(req);if(!p)throw Object.assign(Error("Authentication required"),{statusCode:401});return p;},
      optionalAuthenticate:async req=>resolve(req),readJsonBody,send});
    const publicCommunity=createContentCommunityService(content,undefined,undefined,{creatorQualified:id=>service.creatorQualified(id)});
    const contentRoutes=createContentCommunityRoutes({service:publicCommunity,authenticate:async req=>resolve(req),optionalAuthenticate:async req=>resolve(req),readJsonBody,send});
    http=createServer(async(req,res)=>{try{const context={req,res,url:new URL(req.url,"http://localhost")};if(!(await routes(context) || await contentRoutes(context)))res.writeHead(404).end();}catch(error){sendError(res,error);}});
    http.listen(0,"127.0.0.1");await once(http,"listening");const origin="http://127.0.0.1:"+http.address().port;
    async function call(path,token,body){const r=await fetch(origin+path,{method:body===undefined?"GET":"PUT",headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});const raw=await r.text();return {status:r.status,data:JSON.parse(raw),raw};}
    const path="/api/crowdfunding/"+campaign,mine="/api/me/crowdfunding-reservations",reserve=(token,quantity,color="red",extra={})=>call(path+"/reservation",token,{active:true,quantity,selection:{color},...extra});
    const publicList=await call("/api/crowdfunding");assert.equal(publicList.status,200,publicList.raw);
    assert.equal(publicList.data.items.length,1);assert.equal(publicList.data.items[0].id,campaign);
    const item=r=>r.data.item??r.data;
    assert.equal(item(await call(path)).viewer_reservation,null);assert.ok(!("review_note" in item(await call(path))));
    assert.equal((await call("/api/crowdfunding/"+draft)).status,404);assert.equal((await call(mine)).status,401);
    assert.equal((await reserve("store",1)).status,403);assert.equal((await reserve("alice",1,"purple")).status,422);
    const first=await reserve("alice",2);assert.equal(first.status,200,first.raw);assert.equal(item(first).reserved_quantity,2);
    const replay=await Promise.all([reserve("alice",2),reserve("alice",2)]);assert.ok(replay.every(r=>r.status===200 && item(r).reserved_quantity===2));
    assert.equal(item(await reserve("bob",1,"blue",{user_id:people.alice.accountId})).reserved_quantity,3);
    assert.equal(item(await call(path,"alice")).viewer_reservation.quantity,2);assert.equal(item(await call(path,"bob")).viewer_reservation.quantity,1);
    assert.equal(item(await call(path)).viewer_reservation,null);assert.equal((await call(mine,"alice")).data.items.length,1);
    assert.equal((await reserve("alice",5)).status,400);
    const forged={...people.alice,subject:people.bob.subject};await assert.rejects(repository.reserve(people.alice.accountId,campaign,{active:false,quantity:0,selection:{}},forged),{code:"ACCOUNT_CONSUMER_REQUIRED"});
    await assert.rejects(repository.reserve(people.alice.accountId,campaign,{active:true,quantity:1,selection:{color:"invalid"}},people.alice),{code:"CROWDFUNDING_SELECTION_INVALID"});
    const denied=await db.query("select reserved_quantity from crowdfunding_campaigns where id=$1",[campaign]);assert.equal(denied.rows[0].reserved_quantity,3);
    const cancel=await call(path+"/reservation","alice",{active:false});assert.equal(item(cancel).reserved_quantity,1);
    const twice=await call(path+"/reservation","alice",{active:false});assert.equal(item(twice).reserved_quantity,1);
    assert.deepEqual((await call(mine,"alice")).data.items,[]);assert.equal((await call(mine,"bob")).data.items[0].viewer_reservation.selection.color,"blue");
    // Restore a historical reservation fixture whose store qualification has since expired.
    const formerStore=randomUUID(),archived=randomUUID();
    await db.query("insert into stores(id,name,slug,store_type,status,qualification_expires_at) values($1,'Archived store',$2,'merchant','active',now()-interval '1 day')",[formerStore,formerStore]);
    await db.query("insert into crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,rules,status,starts_at,ends_at,reserved_quantity) values($1,$2,$3,'Archived campaign','Historical reservation','category',20,10,15,7,3,4,$4,'failed',now()-interval '90 days',now()-interval '80 days',1)",[archived,formerStore,randomUUID(),JSON.stringify(DEFAULT_COMMUNITY_SETTINGS.crowdfunding)]);
    await db.query("insert into crowdfunding_reservations(campaign_id,user_id,quantity) values($1,$2,1)",[archived,people.bob.accountId]);
    assert.equal((await call("/api/crowdfunding/"+archived,"bob")).status,404);
    assert.ok((await call(mine,"bob")).data.items.some(row=>row.id===archived));assert.deepEqual((await call(mine,"alice")).data.items,[]);
    await db.query("update crowdfunding_campaigns set ends_at=now()-interval '1 second' where id=$1",[campaign]);
    assert.equal((await reserve("bob",2)).status,409);assert.deepEqual((await call("/api/crowdfunding","bob")).data.items,[]);
    const author=people.store.accountId;await db.query("update profiles set created_at=now()-interval '14 days' where id=$1",[author]);
    const works=(await db.query("insert into creation_projects(user_id,public_title,content_kind,publication_status,moderation_status,visibility,published_at) select $1,'Work','design','published','active','public',now() from generate_series(1,4) returning id",[author])).rows;
    const creatorPath="/api/content/entities/creator/"+author;
    await db.query("insert into creation_projects(user_id,public_title,content_kind,publication_status,moderation_status,visibility) values($1,'Nonpublic draft','design','draft','active','private')",[author]);
    const creator=await call(creatorPath);assert.equal(creator.status,200,creator.raw);assert.equal(creator.data.profile.badge,"创作者");assert.equal(creator.data.items.length,4);assert.ok(!creator.raw.includes("Nonpublic draft"));
    assert.equal(await service.creatorQualified(author),true);assert.equal(await service.creatorQualified(people.alice.accountId),false);
    const report=(await db.query("insert into content_reports(reporter_id,resource_type,resource_id,category,details,request_fingerprint,source_event_key) values($1,'creation',$2,'other','Synthetic report',$3,$4) returning id",[people.alice.accountId,works[0].id,"b".repeat(64),randomUUID()])).rows[0].id;
    await createPostgresContentRepository(db).moderate(people.bob.accountId,"creation",works[0].id,{action:"hide",reason:"Synthetic moderation",reportId:report,appealId:null},randomUUID(),"a".repeat(64));
    assert.equal(await service.creatorQualified(author),false);
    const reviewed=await call(creatorPath,"alice");assert.equal(reviewed.status,200,reviewed.raw);assert.notEqual(reviewed.data.profile.badge,"创作者");assert.equal(reviewed.data.items.length,3);
    assert.equal((await call("/api/content/entities/creator/"+people.alice.accountId)).status,404);
    for(const sql of ["select selection from public.crowdfunding_reservations limit 0","update public.crowdfunding_campaigns set status='succeeded' where false","select * from public.community_settings limit 0","select * from public.content_moderation_events limit 0"])
      await assert.rejects(app.query(sql),{code:"42501"});
    const balance=(await db.query("select reserved_quantity from crowdfunding_campaigns where id=$1",[campaign])).rows[0].reserved_quantity;
    await webInstall(db,name,role,"uninstall-web-crowdfunding.sql");await assert.rejects(verifyCrowdfundingSchema(app));
    assert.equal((await db.query("select reserved_quantity from crowdfunding_campaigns where id=$1",[campaign])).rows[0].reserved_quantity,balance);
    await webInstall(db,name,role,"install-web-crowdfunding.sql");await verifyCrowdfundingSchema(app);
    assert.equal((await call(mine,"bob")).data.items.length,2);
  }finally{
    if(http){http.closeAllConnections();await new Promise(resolve=>http.close(resolve));}
    delete process.env.CROWDFUNDING_ENABLED;delete process.env.WEB_CONSUMER_IDENTITY_SYNC;await app?.close();await db?.close();
    if(created)await admin.query("drop database "+name+" with (force)");
    if(roleCreated){await admin.query("drop role "+role);for(const r of managed)await admin.query("drop role if exists "+r);}
    await admin.close();
  }
});
