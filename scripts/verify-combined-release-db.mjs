import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomBytes,randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {createPostgresDatabase} from "../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../server/candidates/designer-order-intents-migrations.ts";
import {aiExperienceReleaseMigrations} from "../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../server/storage/postgres/agent-output-review-schema.ts";
import {installViewingHistorySchema} from "../server/storage/postgres/viewing-history-schema.ts";
import {installMessageCenterSchema} from "../server/storage/postgres/message-center-schema.ts";
import {installOrderCancelLifecycleOverlay} from "../server/storage/postgres/order-cancel-lifecycle-schema.ts";
import {installCrowdfundingSchema} from "../server/storage/postgres/crowdfunding-schema.ts";
import {installAiOperationsSchema} from "../server/storage/postgres/ai-operations-schema.ts";
import {installExperiencePolicySchema} from "../server/storage/postgres/ai-experience-policy-schema.ts";
import {installExperienceRuntime} from "../server/storage/postgres/ai-experience-runtime-schema.ts";
import {checkDesignerWorker} from "../tests/fixtures/designer-worker-check.mjs";
import {checkConsumerPrivateResult} from "../tests/fixtures/consumer-private-result-check.mjs";
import {checkConsumerCannotRunMaintenance} from "../tests/fixtures/consumer-commerce-maintenance-check.mjs";
import {createTryOnPersonMediaService} from "../server/orchestration/try-on-person-media-service.ts";
import {createPostgresTryOnPersonMediaRepository} from "../server/storage/postgres/try-on-person-media-repository.ts";
import {checkViewerDrafts} from "../tests/fixtures/consumer-agent-draft-check.mjs";
import {verifyPriorVersionWithNewData} from "../tests/fixtures/combined-previous-release.mjs";
import {consumerDatabasePlan} from "./consumer-release-database-plan.mjs";

const dbName="synthetic_release_roles", suffix=randomBytes(6).toString("hex");
const container="ido-roles-"+suffix, label="io.ido.combined-roles";
const roles={
  web_role:"test_consumer",worker_role:"test_deletion",identity_role:"test_identity",
  payment_role:"test_finance",management_role:"test_management",ai_worker_role:"test_ai",crowdfunding_role:"test_crowdfund",python_role:"test_python",commerce_role:"test_orders",
};
const names=["postgres",...Object.values(roles)];
const passwords=new Map(names.map(name=>[name,randomBytes(32).toString("hex")]));
const run=(cmd,args,options={})=>execFileSync(cmd,args,{encoding:"utf8",stdio:["pipe","pipe","pipe"],timeout:90000,...options}).trim();
const docker=(args,opts)=>run("docker",args,opts);
assert.ok(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT,"Use the default local Docker engine");
assert.match(docker(["context","inspect","--format","{{.Endpoints.docker.Host}}"]),/^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/u);
let created=false, admin, stage="start local database", port;
const completed=[];
const url=role=>"postgresql://"+role+":"+passwords.get(role)+"@127.0.0.1:"+port+"/"+dbName;
function cli(file,args,role) {
  const output=run(process.execPath,["scripts/"+file+".mjs",...args],{env:{...process.env,DATABASE_URL:url(role)}});
  return JSON.parse(output);
}
async function fileSql(file,role="postgres",overrides={}){
  const flags=["expected_db="+dbName,...Object.entries(roles).map(pair=>pair.join("=")),"runtime_role="+roles.web_role,
    "creative_scope="+"a".repeat(64),"display_scope="+"b".repeat(64),"creative_price=synthetic-price","creative_credits=2",
    "creative_ttl=600","creative_provider=synthetic","creative_model=local-image","creative_undelivered=release_undelivered_v1","allowance_id=local-synthetic-provider",
    "display_price=synthetic-display-price","display_credits=1","display_provider=synthetic","display_model=local-image","display_ttl=600","source_grant_ttl_ms=600000","display_undelivered=release_undelivered_v1",
    "storage_identity=s3-v1:"+"d".repeat(64),"retention_ms=3600000",
    "media_url_prefix=https://media.fixture.invalid/mobile-candidate/app-api/api/ai/agent-media/content?access_token="];
  return docker(["exec","-i","-e","PGPASSWORD",container,"psql","-X","-q","-h","127.0.0.1","-U",role,"-d",dbName,
    ...[...flags,...Object.entries(overrides).map(([name,value])=>name+"="+value)].flatMap(flag=>["-v",flag])],{env:{...process.env,PGPASSWORD:passwords.get(role)},input:await readFile("ops/consumer-web-runtime-20261206/"+file)});
}
async function assertCandidateSessionsDrained() {
  const sessions=await admin.query(`select count(*)::integer as open_sessions from pg_catalog.pg_stat_activity
    where datname=current_database() and usename=any($1::text[])`,[Object.values(roles)]);
  assert.equal(sessions.rows[0].open_sessions,0,"Candidate database sessions must drain before rollback");
}
async function performDatabasePlan(mode) {
  for (const step of consumerDatabasePlan(mode,dbName,roles)) {
    const login=step.login==="admin"?"postgres":step.login;
    stage=[mode,step.file,step.args?.[0]??"",login,step.vars?.runtime_role].filter(Boolean).join(" ");
    if(step.type==="sql") {
      const result=await fileSql(step.file,login,step.vars);
      if(mode==="verify") assert.ok(result.includes(login));
      if(step.file==="fence-release-logins.sql") {
        await assertCandidateSessionsDrained();
        for(const name of Object.values(roles)){
          const reentry=createPostgresDatabase({connectionString:url(name),maxConnections:1});
          try { await assert.rejects(reentry.query("select 1"),error=>error.code==="53300"); }
          finally { await reentry.close(); }
        }
      }
    } else {
      const result=cli(step.file.replace(/\.mjs$/u,""),step.args,login);
      if(step.file==="account-deletion-runtime-schema.mjs")
        assert.equal(result.ordinaryReceiptsVersion,({install:3,rollback:2,"restore-v1":1})[step.args[0]]);
      if(step.file==="public-catalog-runtime-schema.mjs") assert.equal(result.status,"ok");
    }
    completed.push(stage);
  }
}
try {
  docker(["run","--detach","--pull=never","--name",container,"--label",label+"="+suffix,"--env","POSTGRES_PASSWORD","--env","POSTGRES_DB="+dbName,
      "-p","127.0.0.1::5432","pgvector/pgvector:pg16"],{env:{...process.env,POSTGRES_PASSWORD:passwords.get("postgres")}});
  created=true;
  const mapping=docker(["port",container,"5432/tcp"]).match(/^127\.0\.0\.1:(\d+)$/u);
  assert.ok(mapping);
  port=mapping[1];
  for(let i=0;i<80;i++){
    try{docker(["exec",container,"pg_isready","-h","127.0.0.1","-U","postgres","-d",dbName,"-q"]);break;}
    catch(error){if(i===79)throw error;await delay(250);}
  }
  admin=createPostgresDatabase({connectionString:url("postgres"),applicationName:"local-combined-acceptance",maxConnections:2});
  stage="establish existing 0149 release structure";
  for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
    await admin.query((await readFile("ido-ai-engine/backend/migrations/"+file,"utf8")).replaceAll("\r\n","\n"));
  await applyPostgresMigrations(admin,designerOrderIntentsMigrations);
  await installDesignerGenerationSchema(admin);await installCreativeMaterialSchema(admin);await installOutputReviewSchema(admin);
  await applyPostgresMigrations(admin,aiExperienceReleaseMigrations);
  await installOrderCancelLifecycleOverlay(admin);
  for(const file of ["mobile-phone-auth.sql","mobile-native-login-quota.sql"])
    await admin.query(await readFile("ops/mobile-candidate/"+file,"utf8"));
  await installViewingHistorySchema(admin);await installCrowdfundingSchema(admin);
  await installAiOperationsSchema(admin);
  await admin.query("insert into agent_model_allowances(id,policy_sha256,image_limit,vision_limit,expires_at) values('local-synthetic-provider',repeat('c',64),0,0,clock_timestamp()+interval '10 minutes')");
  await admin.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values ('image','local-synthetic-provider',repeat('c',64)),('vision','local-synthetic-provider',repeat('c',64))");
  await installExperiencePolicySchema(admin);await installExperienceRuntime(admin);
  // This optional extension is a prerequisite in the synthetic baseline. On site, verify its existing version first.
  await installMessageCenterSchema(admin);
  assert.equal(cli("message-center-schema",["verify","--database",dbName],"postgres").status,"message-center-schema-verified");
  for(const role of Object.values(roles)){
    await admin.query("create role "+role+" login nosuperuser nobypassrls nocreatedb nocreaterole noreplication password '"+passwords.get(role)+"'");
  }
  const web=roles.web_role, grant=["--grant-role",web], db=["--database",dbName];
  for(const file of ["order-reviews-schema","saved-creations-reader-schema","content-viewer-blocks-schema"]){
    const rejected=error=>error.stderr?.toString().includes("SCHEMA_INSTALL_TARGET_MISMATCH");
    assert.throws(()=>cli(file,["--database","other_database",...grant],"postgres"),rejected);
    assert.throws(()=>cli(file,[...db,"--grant-role","postgres"],"postgres"),rejected);
  }
  await performDatabasePlan("install");
  stage="existing owner private result read and revocation while bytes are in transit";
  await checkConsumerPrivateResult(admin,url(web));completed.push(stage);
  stage="two-owner designer dialogue, claim receipts, restart and credit isolation";
  await checkDesignerWorker(admin,url(roles.ai_worker_role),url(web),roles.ai_worker_role);completed.push(stage);
  await performDatabasePlan("verify");
  stage="ordinary owner-scoped login saves and retires private display drafts without creating jobs or reserving credits";
  await checkViewerDrafts(admin,url(web),roles.ai_worker_role);completed.push(stage);
  stage="ordinary buyer HTTP receipt and notifications; dedicated worker dispatch, expiry, reminders and due orders under concurrency";
  await checkConsumerCannotRunMaintenance(admin,url(web),url(roles.commerce_role));completed.push(stage);
  stage="detect accidentally shared moderation permission";
  await admin.query("grant execute on function public.moderate_order_item_review(uuid,uuid,text,text,text,text) to "+web);
  await assert.rejects(fileSql("verify-combined-roles.sql",web),err=>err.stderr?.toString().includes("Routine boundary mismatch"));
  await admin.query("revoke execute on function public.moderate_order_item_review(uuid,uuid,text,text,text,text) from "+web);
  assert.ok((await fileSql("verify-combined-roles.sql",web)).includes(web));completed.push(stage);
  stage="rollback drain detects an idle Web connection before any schema changes";
  const idleWeb=createPostgresDatabase({connectionString:url(web),maxConnections:1});
  try {
    await idleWeb.query("select 1");
    await assert.rejects(assertCandidateSessionsDrained,/Candidate database sessions must drain/);
    await assert.rejects(fileSql("fence-release-logins.sql"),error=>error.stderr?.toString().includes("Release logins still in use"));
  } finally {await idleWeb.close();}
  await assertCandidateSessionsDrained();completed.push(stage);
  stage="pending photo review prevents rollback before the nine role limits change";
  const photoOwner=randomUUID();
  await admin.query("insert into public.profiles(id,display_name) values($1,'photo rollback fixture')",[photoOwner]);
  // Represent an existing intake adopted by the candidate. This check never uploads bytes or invokes moderation.
  const photoRepo=createPostgresTryOnPersonMediaRepository(admin);
  const photoOptions={retentionMs:86400000,uploadTtlMs:900000,consentVersion:"personal-try-on-v1"};
  const oldIntake=createTryOnPersonMediaService(photoRepo,{storageIdentity:"s3-v1:"+"d".repeat(64)},
    {scopeHash:"a".repeat(64),policyVersion:"local-review"},photoOptions);
  const pendingPhoto=await oldIntake.begin(photoOwner,{idempotencyKey:randomUUID(),sha256:"d".repeat(64),
    contentType:"image/png",byteLength:32,consent:{accepted:true,version:photoOptions.consentVersion,purpose:"personal_try_on"}});
  const {source}=await photoRepo.get(photoOwner,pendingPhoto.id);
  assert.equal(await photoRepo.claimReview(source,randomUUID()),true);
  await admin.query("insert into ido_personal_photo.work(photo,legacy) values($1,true)",[pendingPhoto.id]);
  const limits=()=>admin.query("select rolname,rolconnlimit from pg_roles where rolname=any($1::text[]) order by rolname",[Object.values(roles)]);
  const before=(await limits()).rows;
  await assert.rejects(fileSql("fence-release-logins.sql"),error=>error.stderr?.toString().includes("Active personal photo reviews"));
  assert.deepEqual((await limits()).rows,before);
  const stillAvailable=createPostgresDatabase({connectionString:url(roles.ai_worker_role),maxConnections:1});
  try { assert.equal((await stillAvailable.query("select session_user as name")).rows[0].name,roles.ai_worker_role); }
  finally { await stillAvailable.close(); }
  await photoRepo.revoke(photoOwner,pendingPhoto.id);
  completed.push(stage);
  stage="original release accepts current draft and recommendations after data-preserving rollback";
  const previousRelease=await verifyPriorVersionWithNewData({admin,adminUrl:url("postgres"),webUrl:url(web),
    async undo(){
      await assertCandidateSessionsDrained();
      await performDatabasePlan("rollback");
    },async disableLogins(){
      for(const role of Object.values(roles))await admin.query("alter role "+role+" nologin");
      await assertCandidateSessionsDrained();
    }});
  completed.push("original release reads and replays current draft and recommendations "+previousRelease);
  console.log(JSON.stringify({status:"verified",environment:"disposable local PostgreSQL 16",liveTraffic:false,completed}));
} catch(error){
  const state=error.stderr?.toString().split("\n").find(line=>line.includes("ERROR:")||line.includes('"status":"not-confirmed"'));
  const detail=state??(error.stderr?error.code:String(error.message));
  const redacted=String(detail).replace(/postgres(?:ql)?:\/\/\S+/giu,"[database]").slice(0,550);
  const source=String(error.stack??"").split("\n").find(line=>line.includes("designer-worker-check.mjs"));
  console.error(JSON.stringify({status:"failed",stage,detail:redacted,source:source?.trim(),completed}));process.exitCode=1;
} finally {
  await admin?.close();
  if(created && docker(["inspect","--format",'{{index .Config.Labels "io.ido.combined-roles"}}',container])===suffix) docker(["rm","-f",container]);
}
