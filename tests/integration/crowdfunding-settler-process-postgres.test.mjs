import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {randomBytes,randomUUID} from "node:crypto";
import {chmod,chown,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {accountingFixture} from "../fixtures/alipay-accounting-db.mjs";
import {webInstall} from "../fixtures/web-deletion-admission-check.mjs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {installCrowdfundingSchema} from "../../server/storage/postgres/crowdfunding-schema.ts";
import {createPostgresCrowdfundingRepository} from "../../server/storage/postgres/crowdfunding-repository.ts";
import {crowdfundingWebWorkerMode,crowdfundingSettlementReadiness} from "../../server/candidates/crowdfunding-settlement.ts";

const source=process.env.CROWDFUNDING_SETTLER_TEST_ADMIN_URL;
const release="d".repeat(40);
test("original due transitions match exclusive non-financial worker; Web retains only viewer reservations",{skip:!source,timeout:90000},async()=>{
  assert.equal(process.platform,"linux");
  const f=await accountingFixture(source),{db,webRole,name}=f,admin=createPostgresDatabase({connectionString:source});
  const role="crowdclock_"+f.tag,workerPw=randomBytes(32).toString("hex"),web=createPostgresDatabase({connectionString:f.webDsn});
  const adminRoles=["ido_consumer_sync_owner","ido_display_source_eraser_v1"],uid=61021,dir=await mkdtemp("/run/crowd-clock-"),file=join(dir,"db");
  const oldRestricted=process.env.WEB_CONSUMER_IDENTITY_SYNC;let created=false,manageRoles=false,worker,live;
  const processes=[];
  async function install(sqlfile){
    const q=(await readFile("ops/consumer-web-runtime-20261206/"+sqlfile,"utf8")).replaceAll("\r\n","\n").replace(/^\\set ON_ERROR_STOP on\n/u,"").replaceAll("\\gset",";")
      .replaceAll(":'expected_db'","'"+name+"'").replaceAll(":'web_role'","'"+webRole+"'").replaceAll(':"web_role"','"'+webRole+'"')
      .replaceAll(":'crowdfunding_role'","'"+role+"'").replaceAll(':"crowdfunding_role"','"'+role+'"');
    await db.query(q);
  }
  const current=()=>crowdfundingSettlementReadiness(web,release);
  const start=(extra={})=>{
    const proc=spawn(process.execPath,["--disable-warning=ExperimentalWarning","server/crowdfunding-settlement-worker.mjs"],{
      uid,gid:uid,env:{PATH:process.env.PATH,CROWDFUNDING_WORKER_MODE:"isolated-v1",CROWDFUNDING_INLINE_WORKER:"false",
        CROWDFUNDING_SETTLER_DATABASE:name,CROWDFUNDING_SETTLER_DB_ROLE:role,CROWDFUNDING_SETTLER_DATABASE_URL_FILE:file,
        CROWDFUNDING_SETTLE_POLL_MS:"10000",APP_RELEASE_SHA:release,...extra},stdio:["ignore","pipe","pipe"]});
    const child={proc,stdout:"",stderr:"",exit:new Promise((resolve,reject)=>{proc.once("error",reject);proc.once("exit",code=>resolve(code));})};
    proc.stdout.on("data",s=>{child.stdout+=s.toString();});proc.stderr.on("data",s=>{child.stderr+=s.toString();});
    processes.push(child);return child;
  };
  async function awaitReady(child){
    for(let i=0;i<200;i++){if(child.stdout.includes("CROWDFUNDING_SETTLER_READY"))return;if(child.proc.exitCode!==null)throw Error(child.stderr);await delay(50);}
    throw Error("Timeout waiting for worker readiness: "+child.stderr);
  }
  try{
    assert.equal((await admin.query("select 1 from pg_roles where rolname=any($1)",[adminRoles])).rowCount,0,"fresh dedicated PG cluster required");
    manageRoles=true;await admin.query("create role "+role+" login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password '"+workerPw+"'");created=true;
    const endpoint=new URL(f.webDsn);endpoint.username=role;endpoint.password=workerPw;
    worker=createPostgresDatabase({connectionString:endpoint.href});
    await chmod(dir,0o700);await chown(dir,uid,uid);await writeFile(file,endpoint.href,{mode:0o600});await chown(file,uid,uid);
    assert.equal(spawnSync(process.execPath,["-e","try{require('node:fs').readFileSync(process.argv[1]);process.exit(2)}catch(e){process.exit(e.code==='EACCES'?0:1)}",file],{uid:65534,gid:65534}).status,0);
    await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installOutputReviewSchema(db);await applyPostgresMigrations(db,aiExperienceReleaseMigrations);
    assert.match((await db.query("select max(id) v from app_schema_migrations")).rows[0].v,/^0149/u);
    await installCrowdfundingSchema(db);await webInstall(db,name,webRole,"install-web-consumer-identity.sql");await webInstall(db,name,webRole,"install-web-read-paths.sql");await webInstall(db,name,webRole,"install-web-crowdfunding.sql");
    await install("install-crowdfunding-settler.sql");await install("install-crowdfunding-settler.sql");
    assert.equal((await current()).ready,false);
    const original=createPostgresCrowdfundingRepository(db);process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
    const limited=createPostgresCrowdfundingRepository(web),sponsor=f.buyer,other=randomUUID(),store=randomUUID();
    await db.query("insert into profiles(id,display_name,identity_subject,identity_issuer) values($1,'Second customer',$1::uuid::text,$2)",[other,f.issuer]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Clock store',$1::uuid::text,'merchant','active',now()+interval '9 days')",[store,f.peer]);
    const day=86400000,anchor=new Date(),when=days=>new Date(anchor.getTime()+days*day).toISOString();
    const principal=id=>({accountId:id,subject:id,issuer:f.issuer,role:"consumer",displayName:"Customer",email:null,avatarUrl:null,assuranceLevel:"aal1",authenticationMethods:[]});
    const reserve=async(id,q,user=sponsor)=>limited.reserve(user,id,{active:true,quantity:q,selection:{}},principal(user));
    async function group(){
      const specs=[["Success","live",-1,4],["Miss","live",-1,2],["Unpriced","succeeded",-7,4],["Current","live",3,0],["Delayed","live",-8,4],["Awaiting","succeeded",-2,5]];
      const ids=[];
      for(const [label,status,end,amount] of specs){
        const id=randomUUID();ids.push(id);
        await db.query(`insert into crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,rules,status,starts_at,ends_at,pricing_deadline,reserved_quantity)
          values($1,$2,$3,$4,'Synthetic campaign','category',4,5,12,10,3,8,'{"pricingDays":3}',$5,$6,$7,$8,$9)`,
          [id,store,randomUUID(),label,status,when(-12),when(end),status==="succeeded"?when(end+3):null,amount]);
        if(amount)await db.query("insert into crowdfunding_reservations(campaign_id,user_id,quantity) values($1,$2,$3)",[id,sponsor,amount]);
      }
      return ids;
    }
    async function state(ids){
      const rows=(await db.query(`select c.title,c.status,c.version,c.reserved_quantity,c.pricing_deadline::text,
        coalesce((select jsonb_agg(jsonb_build_array(e.actor_id,e.actor_role,e.action,e.from_status,e.to_status,e.note) order by e.action) from crowdfunding_events e where e.campaign_id=c.id),'[]') events
        from crowdfunding_campaigns c where c.id=any($1) order by c.title`,[ids])).rows;
      return rows;
    }
    const old=await group();assert.deepEqual(await original.settle(anchor),{succeeded:2,failed:3});const expected=await state(old);
    const fresh=await group(),tick=()=>worker.query("select * from ido_crowdfunding_settlement.tick($1)",[release]);
    const pair=await Promise.all([tick(),tick()]);assert.deepEqual(pair.map(x=>x.rows[0]).sort((a,b)=>a.succeeded-b.succeeded),[{succeeded:0,failed:0},{succeeded:2,failed:3}]);
    assert.deepEqual(await state(fresh),expected);
    assert.equal((await current()).ready,false,"a one-time tick cannot impersonate a live supervisor");
    assert.deepEqual((await tick()).rows[0],{succeeded:0,failed:0});
    assert.equal((await limited.publicCampaign(null,fresh[3])).status,"live");await reserve(fresh[3],1);await reserve(fresh[3],2,other);
    assert.equal((await limited.publicCampaign(sponsor,fresh[3])).viewer_reservation.quantity,1);
    assert.equal((await limited.publicCampaign(other,fresh[3])).viewer_reservation.quantity,2);
    await assert.rejects(limited.reserve(other,fresh[3],{active:true,quantity:4,selection:{}},principal(sponsor)),e=>e.code==="ACCOUNT_CONSUMER_REQUIRED");
    for(const sql of ["update crowdfunding_reservations set quantity=1 where false","select * from ido_crowdfunding_settlement.tick('"+release+"')","select ido_crowdfunding_settlement.stopped()"])
      await assert.rejects(web.query(sql),{code:"42501"});
    for(const sql of ["select * from crowdfunding_reservations limit 0","update crowdfunding_campaigns set status='priced' where false","insert into crowdfunding_events(campaign_id) select null where false",
      "update orders set status='completed' where false","select * from ido_crowdfunding_settlement.health()"])
      await assert.rejects(worker.query(sql),{code:"42501"});
    assert.equal(crowdfundingWebWorkerMode({CROWDFUNDING_ENABLED:"true"}),"inline");
    assert.throws(()=>crowdfundingWebWorkerMode({CROWDFUNDING_ENABLED:"true",WEB_CONSUMER_IDENTITY_SYNC:"restricted-v1"}));
    const mode={CROWDFUNDING_ENABLED:"true",CROWDFUNDING_WORKER_MODE:"isolated-v1",CROWDFUNDING_INLINE_WORKER:"false",APP_RELEASE_SHA:release};
    assert.equal(crowdfundingWebWorkerMode(mode),"isolated");assert.throws(()=>crowdfundingWebWorkerMode({...mode,CROWDFUNDING_INLINE_WORKER:"true"}));
    assert.throws(()=>crowdfundingWebWorkerMode({...mode,CROWDFUNDING_SETTLER_DATABASE_URL_FILE:file}));
    const wrong=start({CROWDFUNDING_SETTLER_DB_ROLE:webRole});assert.equal(await wrong.exit,1);
    live=start();await awaitReady(live);assert.equal((await current()).ready,true);
    assert.equal((await crowdfundingSettlementReadiness(web,"a".repeat(40))).ready,false);
    const duplicate=start();assert.equal(await duplicate.exit,1);assert.match(duplicate.stderr,/CROWDFUNDING_SETTLER_ALREADY_RUNNING/);
    await assert.rejects(install("uninstall-crowdfunding-settler.sql"),/Stop the crowdfunding settler/);
    assert.equal((await current()).ready,true);
    await db.query("update ido_crowdfunding_settlement.worker_state set checked_at=now()-interval '91 seconds'");assert.equal((await current()).ready,false);
    await db.query("update crowdfunding_campaigns set ends_at=$2 where id=$1",[fresh[3],when(-1)]);
    for(let i=0;i<160;i++){if((await current()).ready)break;await delay(100);}
    assert.equal((await current()).ready,true);assert.equal((await limited.publicCampaign(null,fresh[3])).status,"failed");
    assert.equal((await db.query("select count(*)::int n from crowdfunding_events where campaign_id=$1",[fresh[3]])).rows[0].n,1);
    const before=await state(fresh),booked=(await db.query("select * from crowdfunding_reservations where campaign_id=any($1) order by campaign_id,user_id",[fresh])).rows;
    live.proc.kill("SIGTERM");assert.equal(await live.exit,0);assert.equal((await current()).ready,false);
    live=start();await awaitReady(live);assert.deepEqual(await state(fresh),before);live.proc.kill("SIGTERM");assert.equal(await live.exit,0);
    live=start();await awaitReady(live);live.proc.kill("SIGKILL");await live.exit;
    for(let n=0;n<40 && (await current()).ready;n++)await delay(50);
    assert.equal((await current()).ready,false,"unexpected process death releases readiness before the heartbeat expires");
    await install("uninstall-crowdfunding-settler.sql");assert.deepEqual(await state(fresh),before);
    assert.deepEqual((await db.query("select * from crowdfunding_reservations where campaign_id=any($1) order by campaign_id,user_id",[fresh])).rows,booked);
    assert.equal((await limited.publicCampaign(other,fresh[3])).viewer_reservation.quantity,2);
    await install("install-crowdfunding-settler.sql");assert.deepEqual((await tick()).rows[0],{succeeded:0,failed:0});
  }finally{
    for(const child of processes){if(child.proc.exitCode===null && child.proc.signalCode===null)child.proc.kill("SIGTERM");await child.exit.catch(()=>{});}
    if(oldRestricted===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=oldRestricted;
    await worker?.close();await web.close();await f.close();try{if(created)await admin.query("drop role "+role);if(manageRoles)await admin.query("drop role if exists "+adminRoles.join(","));}
    finally{await admin.close();await rm(dir,{recursive:true,force:true});}
  }
});
