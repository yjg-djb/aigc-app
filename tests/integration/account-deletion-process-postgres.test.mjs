import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash,createHmac,randomBytes,randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync,mkdirSync,writeFileSync,rmSync,chownSync,chmodSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";
import { installOrderReviewsSchema } from "../../server/storage/postgres/order-reviews-schema.ts";
import { installContentViewerBlocksSchema } from "../../server/storage/postgres/content-viewer-blocks-schema.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { installDeletionRuntime } from "../../server/storage/postgres/account-deletion-runtime-schema.ts";
import {identityChannel,socketCall} from "../../server/candidates/native-identity-channel.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { webInstall,verifyWebDeletionAdmission } from "../fixtures/web-deletion-admission-check.mjs";
import { contentFingerprint } from "../../server/context/content-community.ts";

const fixture=process.env.DELETION_PROCESS_TEST_ADMIN_URL;
// Separate Linux processes and Unix protected mounts are part of this acceptance.
test("restricted web and isolated deletion worker complete only the due account and expire admission on loss of health",
  {skip:!fixture,timeout:100000},async()=>{
  assert.equal(process.platform,"linux");
  const adminUrl=new URL(fixture);
  assert.equal(adminUrl.hostname,"127.0.0.1");assert.equal(adminUrl.pathname,"/postgres");
  const tag=randomBytes(6).toString("hex"), name="delprocess_"+tag, webRole="delweb_"+tag, workerRole="delworker_"+tag, identityRole="delidentity_"+tag;
  const admin=createPostgresDatabase({connectionString:fixture});
  const connect=(role,password)=>{
    const url=new URL(adminUrl);url.pathname="/"+name;
    if(role){url.username=role;url.password=password;}
    return url.href;
  };
  let db,worker,identity,exit,broker,brokerExit,relay,relayExit,droppedServer,droppedExit,createdDisplayRole=false,createdSyncRole=false;
  const webUID=65534, workerUID=61002, identityUID=61003;
  const passwords=new Map([webRole,workerRole,identityRole].map(r=>[r,randomBytes(24).toString("hex")]));
  const location="/test-journals/"+tag;
  try {
    await admin.query("create database "+name);
    for(const role of passwords.keys())await admin.query("create role "+role+" login nosuperuser nobypassrls password '"+passwords.get(role)+"'");
    db=createPostgresDatabase({connectionString:connect()});
    assert.equal((await admin.query("select count(*)::int n from pg_roles where rolname='ido_display_source_eraser_v1'")).rows[0].n,0,"fresh cluster required");
    for(const f of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
      await db.query(readFileSync("ido-ai-engine/backend/migrations/"+f,"utf8").replaceAll("\r\n","\n"));
    await applyPostgresMigrations(db,designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installOutputReviewSchema(db);
    await applyPostgresMigrations(db,aiExperienceReleaseMigrations);createdDisplayRole=true;
    await installContentMutationReceiptSchema(db);await installContentRecommendationSchema(db);await installViewingHistorySchema(db);
    await installOrderReviewsSchema(db);await installContentViewerBlocksSchema(db);
    for(const f of ["mobile-phone-auth.sql","mobile-native-login-quota.sql"])await db.query(readFileSync("ops/mobile-candidate/"+f,"utf8"));
    await db.query("revoke create on schema public from public");
    await installDeletionRuntime(db,name,webRole,workerRole,identityRole);
    assert.equal((await admin.query("select count(*)::int n from pg_roles where rolname='ido_consumer_sync_owner'")).rows[0].n,0);
    await webInstall(db,name,webRole,"install-web-consumer-identity.sql");createdSyncRole=true;
    await webInstall(db,name,webRole,"install-web-read-paths.sql");
    await webInstall(db,name,webRole,"install-web-deletion-admission.sql");
    await webInstall(db,name,webRole,"install-web-deletion-admission.sql");

    const id=randomUUID(),subject=id,peer=randomUUID(),issuer="https://auth.fixture.test/realms/consumer";
    const repo=createPostgresContentRepository(db);
    for(const target of [id,peer]){
      await repo.ensurePrincipal({accountId:target,subject:target,issuer,email:null,
        displayName:"Process test",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
      const draft={title:"Private",product_id:null,payload:{story:"draft-"+target}};
      await repo.saveCreation(target,draft,randomUUID(),contentFingerprint(draft));
    }
    const request=randomUUID(), later=randomUUID();
    await db.query("update profiles set account_status='deletion_scheduled' where id=any($1::uuid[])",[[id,peer]]);
    await db.query(`insert into account_deletion_requests(id,user_id,subject_hash,status,requested_at,scheduled_for)
      values($1,$2,$5,'scheduled',now()-interval '8 days',now()-interval '1 day'),($3,$4,$6,'scheduled',now(),now()+interval '7 days')`,
      [request,id,later,peer,...[id,peer].map(key=>createHash("sha256").update(key).digest("hex"))]);
    const removed=[];
    identity=createServer((req,res)=>{
      if(req.method==="POST" && req.url==="/realms/consumer/protocol/openid-connect/token"){
        res.writeHead(200,{"content-type":"application/json"});res.end('{"access_token":"synthetic-worker-token"}');return;
      }
      if(req.method==="DELETE" && req.url==="/admin/realms/consumer/users/"+subject && req.headers.authorization==="Bearer synthetic-worker-token"){
        removed.push(subject);res.writeHead(204);res.end();return;
      }res.writeHead(403);res.end();
    });
    await new Promise(resolve=>identity.listen(0,"127.0.0.1",resolve));
    const shared={PATH:process.env.PATH,ACCOUNT_DELETION_DATABASE_NAME:name,ACCOUNT_DELETION_WORKER_ROLE:workerRole,
      ACCOUNT_DELETION_WEB_ROLE:webRole,ACCOUNT_DELETION_IDENTITY_ROLE:identityRole,ACCOUNT_DELETION_REMOVAL_CLIENT_ID:"fixture-accounts",APP_RELEASE_SHA:"a".repeat(40),OIDC_ISSUER_URL:issuer};
    chmodSync("/test-journals",0o711); mkdirSync(location,{mode:0o711});
    function directory(s,uid,gid,mode){const p=location+"/"+s;mkdirSync(p);chownSync(p,uid,gid);chmodSync(p,mode);return p;}
    function file(p,value,uid){writeFileSync(p,value,{mode:0o400});chownSync(p,uid,uid);return p;}
    const a=directory("identity",identityUID,identityUID,0o700), w=directory("worker",workerUID,workerUID,0o700), v=directory("web",webUID,webUID,0o700);
    const webSocket=directory("socket-web",identityUID,webUID,0o2750)+"/id.sock";
    const workerSocket=directory("socket-worker",identityUID,workerUID,0o2750)+"/id.sock";
    const webToken=randomBytes(32).toString("base64url"),workerToken=randomBytes(32).toString("base64url");
    const webOnly={NATIVE_IDENTITY_WEB_SOCKET:webSocket,NATIVE_IDENTITY_WEB_TOKEN_FILE:file(v+"/key",webToken,webUID)};
    const workerOnly={NATIVE_IDENTITY_WORKER_SOCKET:workerSocket,NATIVE_IDENTITY_WORKER_TOKEN_FILE:file(w+"/key",workerToken,workerUID)};
    const quotaKey=randomBytes(32);
    const identityEnv={...shared,ACCOUNT_DELETION_MODE:"identity",NATIVE_IDENTITY_WEB_SOCKET:webSocket,NATIVE_IDENTITY_WORKER_SOCKET:workerSocket,
      NATIVE_IDENTITY_WEB_TOKEN_FILE:file(a+"/web",webToken,identityUID),NATIVE_IDENTITY_WORKER_TOKEN_FILE:file(a+"/worker",workerToken,identityUID),
      NATIVE_IDENTITY_DATABASE_URL_FILE:file(a+"/db",connect(identityRole,passwords.get(identityRole)),identityUID),
      MOBILE_NATIVE_ACCOUNTS_URL:"http://localhost:"+identity.address().port,
      MOBILE_NATIVE_AUTH_CONFIG_PATH:file(a+"/provider",JSON.stringify({gatewayClientId:"login",gatewaySecret:"g".repeat(32),mobileClientId:"mobile",
        accountsClientId:shared.ACCOUNT_DELETION_REMOVAL_CLIENT_ID,accountsSecret:"m".repeat(32),quotaSecret:quotaKey.toString("base64"),
        policy:{version:"v1",privacyUrl:"https://fixture.test/privacy",termsUrl:"https://fixture.test/terms"},sms:{keyId:"fixture01234",secret:"f".repeat(32),signName:"Fixture",templateCode:"SMS_123",pepper:randomBytes(32).toString("base64")}}),identityUID)};
    broker=spawn(process.execPath,["server/native-identity-service.mjs"],{env:identityEnv,uid:identityUID,gid:identityUID,stdio:["ignore","pipe","pipe"]});
    brokerExit=once(broker,"exit");let logs="";broker.stdout.on("data",c=>logs+=c);broker.stderr.on("data",c=>logs+=c);
    while(!logs.includes("NATIVE_IDENTITY_SERVICE_STARTED")){if(broker.exitCode!==null)assert.fail(logs);await sleep(100);}
    const key=randomBytes(32),scope="c".repeat(64);
    directory("worker/journal",workerUID,workerUID,0o700);
    async function childEval(source,env,uid){
      const proc=spawn(process.execPath,["--input-type=module","-e",source],{env,uid,gid:uid,stdio:["ignore","pipe","pipe"]});
      let out="",err="";proc.stdout.on("data",c=>out+=c);proc.stderr.on("data",c=>err+=c);const [code]=await once(proc,"exit");assert.equal(code,0,err);return out.trim();
    }
    const journalSource="import {createAccountDeletionJournal} from './server/storage/account-deletion-journal.ts';const journal=createAccountDeletionJournal({directory:process.env.DIR,key:Buffer.from(process.env.KEY,'base64'),scope:process.env.SCOPE});";
    const journalEnv={PATH:process.env.PATH,DIR:w+"/journal",KEY:key.toString("base64"),SCOPE:scope};
    await childEval(journalSource+"await journal.initializeCoverage();",journalEnv,workerUID);
    const secretCheck="import {readFileSync} from 'node:fs';for(const p of JSON.parse(process.env.PRIVATE_PATHS)){try{readFileSync(p);throw Error('UNEXPECTED_ACCESS');}catch(error){if(error.code!=='EACCES')throw error;}}";
    await childEval(secretCheck,{PRIVATE_PATHS:JSON.stringify([a+"/provider",a+"/db",w+"/key"])},webUID);
    await childEval(secretCheck,{PRIVATE_PATHS:JSON.stringify([a+"/provider",a+"/db",v+"/key"])},workerUID);
    const remove=identityChannel(workerOnly,"WORKER"), browser=identityChannel(webOnly,"WEB");
    assert.equal((await socketCall(browser,"POST","/remove-due",Buffer.from("{}"))).status,404);
    assert.equal((await socketCall({...remove,token:webToken},"GET","/ready")).status,403);
    assert.equal((await socketCall(remove,"POST","/remove-due",Buffer.from(JSON.stringify({requestId:later,userId:peer})))).status,503);
    assert.equal((await socketCall(remove,"POST","/remove-due",Buffer.from(JSON.stringify({requestId:request,userId:id,subject})))).status,400);
    assert.deepEqual(removed,[]);
    assert.equal((await socketCall(remove,"POST","/api/mobile-auth/password-reset",Buffer.from("{}"))).status,404);
    const webSource=`
      import {createPostgresDatabase} from './server/storage/postgres/database.ts';
      import {createExternalMobileAuth} from './server/candidates/native-identity-channel.ts';
      import {webDeletionBinding} from './server/candidates/account-deletion-process-binding.ts';
      const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL});
      try {
        const runtime=await createExternalMobileAuth(process.env,db,webDeletionBinding(process.env),1);
        if(process.env.WEB_RELAY==='1'){
          const {createServer}=await import('node:http');
          const server=createServer((req,res)=>{
            if(req.url==='/fixture-admission'){void runtime.deletionAvailable().then(ok=>res.end(JSON.stringify(ok)));return;}
            void runtime.dispatch({req,res,url:new URL(req.url,'http://localhost')});
          });
          await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));console.log(JSON.stringify({port:server.address().port}));
          await new Promise(resolve=>process.once('SIGTERM',resolve));server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
        }else console.log(JSON.stringify({available:await runtime.deletionAvailable(),mode:runtime.snapshot().deletion.mode}));
        await runtime.stop();
      }finally{await db.close();}
    `;
    async function webHealth(release=shared.APP_RELEASE_SHA){
      const child=spawn(process.execPath,["--input-type=module","-e",webSource],{env:{...shared,...webOnly,APP_RELEASE_SHA:release,ACCOUNT_DELETION_MODE:"external",DATABASE_URL:connect(webRole,passwords.get(webRole))},uid:webUID,gid:webUID,stdio:["ignore","pipe","pipe"]});
      let out="",err="";child.stdout.on("data",chunk=>out+=chunk);child.stderr.on("data",chunk=>err+=chunk);
      const [code]=await once(child,"exit");assert.equal(code,0,err);return JSON.parse(out);
    }
    assert.deepEqual(await webHealth(),{available:false,mode:"external"});
    relay=spawn(process.execPath,["--input-type=module","-e",webSource],{env:{...shared,...webOnly,ACCOUNT_DELETION_MODE:"external",WEB_RELAY:"1",DATABASE_URL:connect(webRole,passwords.get(webRole))},uid:webUID,gid:webUID,stdio:["ignore","pipe","pipe"]});
    relayExit=once(relay,"exit");let reply="";relay.stdout.on("data",c=>reply+=c);let relayErr="";relay.stderr.on("data",c=>relayErr+=c);
    while(!reply.includes("\n")){if(relay.exitCode!==null)assert.fail(relayErr);await sleep(50);}
    const publicBase="http://127.0.0.1:"+JSON.parse(reply.trim()).port+"/api/mobile-auth";
    const get=async path=>{const r=await fetch(publicBase+path);return {status:r.status,body:await r.json()};};
    const post=async(path,form)=>{const r=await fetch(publicBase+path,{method:"POST",headers:{"Content-Type":"application/json","X-Forwarded-For":"127.0.0.2"},body:JSON.stringify(form)});return {status:r.status,error:(await r.json()).error,retry:r.headers.get("retry-after"),cache:r.headers.get("cache-control")};};
    assert.equal((await get("/availability")).body.sms,true);
    const phone="+8613900000001";
    const sendForm={client_id:"mobile",login_hint:phone,sms_binding:"b".repeat(43),purpose:"reset"};
    const resetForm={client_id:"mobile",login_hint:phone,sms_binding:sendForm.sms_binding,response_type:"code",code_challenge:"c".repeat(43),code_challenge_method:"S256",sms_challenge:"d".repeat(43),sms_code:"123456",new_password:"Sample12345"};
    const digest=value=>createHmac("sha256",quotaKey).update(value).digest("hex");
    await db.query("insert into mobile_auth.sms_send_reservations(quota_key,reserved_at) values($1,now())",[digest("phone-minute:"+phone)]);
    await db.query("insert into mobile_auth.native_login_reservations(quota_key,reserved_at) select $1,now() from generate_series(1,10)",[digest("phone:"+phone)]);
    for(const [path,form] of [["/sms",sendForm],["/password-reset",resetForm]])
      assert.deepEqual(await post(path,form),{status:429,error:"slow_down",retry:"60",cache:"no-store"});
    // Exercise the actual restricted SQL path inside a rolled-back transaction. This also preserves
    // the original DB diagnostic when a candidate migration can't claim an otherwise valid request.
    const probe=createPostgresDatabase({connectionString:connect(workerRole,passwords.get(workerRole))});
    const rollback=Error("LOCAL_TEST_ROLLBACK");
    try {
      await assert.rejects(probe.run(async tx=>{
        const r=await tx.query("select account_deletion_runtime.claim() as claim");
        assert.equal(r.rows[0].claim.kind,"execute");assert.equal(r.rows[0].claim.requestId,request);throw rollback;
      }),error=>{if(error!==rollback)throw error;return true;});
    }finally{await probe.close();}
    const workerEnv={...shared,...workerOnly,ACCOUNT_DELETION_MODE:"worker",ACCOUNT_DELETION_WORKER_DATABASE_URL_FILE:file(w+"/db",connect(workerRole,passwords.get(workerRole)),workerUID),
      ACCOUNT_DELETION_RECOVERY_REQUIRED:"true",ACCOUNT_DELETION_JOURNAL_DIRECTORY:w+"/journal",ACCOUNT_DELETION_JOURNAL_KEY_PATH:file(w+"/journalkey",key.toString("base64"),workerUID),ACCOUNT_DELETION_JOURNAL_SCOPE:scope};
    worker=spawn(process.execPath,["server/account-deletion-worker.mjs"],{env:workerEnv,uid:workerUID,gid:workerUID,stdio:["ignore","pipe","pipe"]});
    exit=once(worker,"exit");let output="";worker.stdout.on("data",chunk=>output+=chunk);worker.stderr.on("data",chunk=>output+=chunk);
    const deadline=Date.now()+30000;let ready=false;
    while(Date.now()<deadline){
      if(worker.exitCode!==null)assert.fail("Worker startup failed: "+output);
      if((await webHealth()).available){ready=true;break;}await sleep(500);
    }
    assert.equal(ready,true,output);
    await assert.rejects(webHealth("b".repeat(40)),/IDENTITY_CHANNEL_BINDING_MISMATCH/u);
    assert.deepEqual(removed,[subject]);
    await verifyWebDeletionAdmission(db,connect(webRole,passwords.get(webRole)),issuer,shared.APP_RELEASE_SHA);
    const [entry]=JSON.parse(await childEval(journalSource+"console.log(JSON.stringify(await journal.entries()));",journalEnv,workerUID));assert.equal(entry.intent.requestId,request);assert.ok(entry.completion);
    const rows=(await db.query("select id,status from account_deletion_requests where id=any($1::uuid[]) order by id",[[request,later]])).rows;
    assert.equal(rows.find(row=>row.id===request).status,"completed");assert.equal(rows.find(row=>row.id===later).status,"scheduled");
    const counts=(await db.query("select owner_id,count(*)::int n from content_mutation_receipts.receipts where owner_id=any($1::uuid[]) group by owner_id",[[id,peer]])).rows;
    assert.deepEqual(counts,[{owner_id:peer,n:1}]);
    async function waitForAdmission(expected){
      const until=Date.now()+18000;
      while(Date.now()<until){
        const response=await fetch(new URL("/fixture-admission",publicBase));
        if(await response.json()===expected)return;
        await sleep(150);
      }
      assert.fail("Worker admission did not reflect identity availability");
    }
    // Simulate loss of the dedicated identity DB pool only, inside this disposable fixture.
    await admin.query("alter role "+identityRole+" nologin");
    await db.query("select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and usename=$1",[identityRole]);
    for(const [path,form] of [["/sms",sendForm],["/password-reset",resetForm]])
      assert.deepEqual(await post(path,form),{status:503,error:"temporarily_unavailable",retry:null,cache:"no-store"});
    await waitForAdmission(false);
    assert.deepEqual(removed,[subject]);
    await admin.query("alter role "+identityRole+" login");
    assert.equal((await post("/sms",sendForm)).status,429);
    await waitForAdmission(true);
    worker.kill("SIGKILL");await exit;
    // Simulate elapsed DB time without sleeping for the whole freshness window.
    await db.query("update account_deletion_runtime.worker_health set checked_at=clock_timestamp()-interval '46 seconds'");
    assert.equal((await webHealth()).available,false);
    // Simulate an identity process losing the response only after a complete reset was submitted.
    await webInstall(db,name,webRole,"uninstall-web-deletion-admission.sql");
    assert.equal((await db.query("select to_regnamespace('ido_web_deletion') is null removed")).rows[0].removed,true);
    broker.kill("SIGTERM");await brokerExit;
    const droppedSource=`import {createServer} from "node:http";import {chmodSync} from "node:fs";
      const path=process.env.LISTEN;const server=createServer(async req=>{for await(const chunk of req){void chunk;}req.socket.destroy();});
      server.listen(path,()=>{chmodSync(path,0o660);console.log("ready");});process.once("SIGTERM",()=>server.close());`;
    droppedServer=spawn(process.execPath,["--input-type=module","-e",droppedSource],{env:{LISTEN:webSocket},uid:identityUID,gid:identityUID,stdio:["ignore","pipe","pipe"]});
    droppedExit=once(droppedServer,"exit");await once(droppedServer.stdout,"data");
    const unknown=await fetch(publicBase+"/password-reset",{method:"POST",headers:{"Content-Type":"application/json","X-Forwarded-For":"127.0.0.2"},body:JSON.stringify(resetForm)});
    assert.equal(unknown.status,503);assert.deepEqual(await unknown.json(),{code:"PASSWORD_RESET_OUTCOME_UNKNOWN",error:"password_reset_outcome_unknown",details:{confirmationRequired:true,outcome:"unknown"}});
  }finally{
    if(worker && worker.exitCode===null && worker.signalCode===null){worker.kill("SIGTERM");await exit;}
    if(droppedServer && droppedServer.exitCode===null && droppedServer.signalCode===null){droppedServer.kill("SIGTERM");await droppedExit;}
    if(relay && relay.exitCode===null && relay.signalCode===null){relay.kill("SIGTERM");await relayExit;}
    if(broker && broker.exitCode===null && broker.signalCode===null){broker.kill("SIGTERM");await brokerExit;}
    if(identity) await new Promise(resolve=>identity.close(resolve));
    if(db) await db.close();
    try {await admin.query("drop database if exists "+name);for(const r of passwords.keys())await admin.query("drop role if exists "+r);if(createdDisplayRole)await admin.query("drop role ido_display_source_eraser_v1");if(createdSyncRole)await admin.query("drop role ido_consumer_sync_owner");}
    finally{await admin.close();rmSync(location,{force:true,recursive:true});}
  }
});
