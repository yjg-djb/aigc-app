// Runs only inside the disposable Linux companion started by verify-separated-native-auth.mjs.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema } from "../server/storage/postgres/agent-output-review-schema.ts";
import { installContentMutationReceiptSchema } from "../server/storage/postgres/content-mutation-receipt-schema.ts";
import { installContentRecommendationSchema } from "../server/storage/postgres/content-recommendation-schema.ts";
import { installViewingHistorySchema } from "../server/storage/postgres/viewing-history-schema.ts";
import { installContentViewerBlocksSchema } from "../server/storage/postgres/content-viewer-blocks-schema.ts";
import { installOrderReviewsSchema } from "../server/storage/postgres/order-reviews-schema.ts";
import { installOrderCancelLifecycleOverlay } from "../server/storage/postgres/order-cancel-lifecycle-schema.ts";
import { installDeletionRuntime } from "../server/storage/postgres/account-deletion-runtime-schema.ts";
import { startNativeIdentityService } from "../server/candidates/native-identity-service.ts";
import { createExternalMobileAuth, identityChannel, socketCall } from "../server/candidates/native-identity-channel.ts";
import { webDeletionBinding, externalDeletionAvailable } from "../server/candidates/account-deletion-process-binding.ts";
import { assertDisplayErasureCoverage } from "../server/storage/postgres/account-display-erasure.ts";
import { createPostgresContentRepository } from "../server/storage/postgres/content-community-repository.ts";
import { contentFingerprint } from "../server/context/content-community.ts";

const input = [];
for await (const chunk of process.stdin) input.push(chunk);
const {databaseHost,password,realmName,secrets}=JSON.parse(Buffer.concat(input));
assert.match(databaseHost,/^ido-synthetic-business-[a-f0-9]{10}$/u);
assert.match(realmName,/^ido-candidate-[a-f0-9]{32}$/u);
assert.match(password,/^[a-f0-9]{64}$/u);
const dbName="isolated_login", local="http://127.0.0.1:8080", logical="https://identity.example.invalid";
const issuer=logical+"/realms/"+realmName;
const checks=[];
let stage="initialization";
const loginUrl=(role,pw)=>"postgresql://"+role+":"+pw+"@"+databaseHost+"/"+dbName;
const connect=(role,pw)=>createPostgresDatabase({connectionString:loginUrl(role,pw),maxConnections:2});
const owner=connect("postgres",password);
const webRole="synthetic_web",workerRole="synthetic_worker",identityRole="synthetic_identity";
const passwords=new Map();
let web,worker,service,server;

async function prepareDatabase() {
  const info=await owner.query("select current_database() name, to_regclass('public.profiles') profiles");
  assert.equal(info.rows[0].name,dbName); assert.equal(info.rows[0].profiles,null);
  for(const role of [webRole,workerRole,identityRole]){
    const pw=randomBytes(32).toString("hex");
    passwords.set(role,pw);
    await owner.query("create role "+role+" login nosuperuser nobypassrls nocreatedb nocreaterole password '"+pw+"'");
  }
  for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"]){
    await owner.query((await readFile("ido-ai-engine/backend/migrations/"+file,"utf8")).replaceAll("\r\n","\n"));
  }
  await applyPostgresMigrations(owner,designerOrderIntentsMigrations);
  await installDesignerGenerationSchema(owner); await installCreativeMaterialSchema(owner); await installOutputReviewSchema(owner);
  await applyPostgresMigrations(owner,aiExperienceReleaseMigrations);
  for(const file of ["mobile-phone-auth.sql","mobile-native-login-quota.sql"])await owner.query(await readFile("ops/mobile-candidate/"+file,"utf8"));
  await installContentMutationReceiptSchema(owner); await installContentRecommendationSchema(owner,{grantRole:webRole});
  await installViewingHistorySchema(owner); await installOrderReviewsSchema(owner,{grantRole:webRole});
  await installOrderCancelLifecycleOverlay(owner);
  await installContentViewerBlocksSchema(owner,{grantRole:webRole});
  await installDeletionRuntime(owner,dbName,webRole,workerRole,identityRole);
}
async function form(url,data) {
  const resp=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
    headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams(data)});
  return {status:resp.status,body:await resp.json()};
}
function requireStatus(result,expected){
  if(result.status!==expected)throw Error("HTTP_"+result.status+"_"+String(result.body?.error??"unexpected").replace(/[^a-zA-Z_]/gu,"").slice(0,50));
}
async function run(){
  stage="database fixture";await prepareDatabase();
  web=connect(webRole,passwords.get(webRole));worker=connect(workerRole,passwords.get(workerRole));
  const pa=await mkdtemp("/tmp/ido-");const secret=async(name,data)=>{
    const p=pa+"/"+name;await writeFile(p,data,{mode:0o600,flag:"wx"});return p;
  };
  await mkdir(pa+"/web",{mode:0o700});await mkdir(pa+"/worker",{mode:0o700});
  const base={ACCOUNT_DELETION_DATABASE_NAME:dbName,ACCOUNT_DELETION_WEB_ROLE:webRole,ACCOUNT_DELETION_WORKER_ROLE:workerRole,
    ACCOUNT_DELETION_IDENTITY_ROLE:identityRole,APP_RELEASE_SHA:"d".repeat(40),OIDC_ISSUER_URL:issuer,
    ACCOUNT_DELETION_REMOVAL_CLIENT_ID:"ido-native-accounts"};
  const wc={NATIVE_IDENTITY_WEB_SOCKET:pa+"/web/id.sock",NATIVE_IDENTITY_WEB_TOKEN_FILE:await secret("web.token",randomBytes(32).toString("base64url"))};
  const xc={NATIVE_IDENTITY_WORKER_SOCKET:pa+"/worker/id.sock",NATIVE_IDENTITY_WORKER_TOKEN_FILE:await secret("worker.token",randomBytes(32).toString("base64url"))};
  const conf={gatewayClientId:"ido-native-gateway",mobileClientId:"ido-mobile",accountsClientId:"ido-native-accounts",...secrets,
    quotaSecret:randomBytes(32).toString("base64"),sms:{keyId:"testlocal01",secret:randomBytes(32).toString("hex"),signName:"fixture",
    templateCode:"SMS_1000",pepper:randomBytes(32).toString("base64")},policy:{version:"2026-10",termsUrl:"https://policy.invalid/terms",privacyUrl:"https://policy.invalid/privacy"}};
  const inbox=new Map();
  stage="private service start";
  service=await startNativeIdentityService({...base,...wc,...xc,ACCOUNT_DELETION_MODE:"identity",
    MOBILE_NATIVE_AUTH_CONFIG_PATH:await secret("native.json",JSON.stringify(conf)),
    NATIVE_IDENTITY_DATABASE_URL_FILE:await secret("identity.db",loginUrl(identityRole,passwords.get(identityRole)))},{
    async fetch(url,init){
      const u=new URL(String(url));
      assert.equal(u.origin,logical);
      const response=await fetch(local+u.pathname+u.search,{...init,redirect:"error"});
      return new Response(response.body,{status:response.status,headers:response.headers});
    },delivery:{async sendVerificationCode(record){inbox.set(record.phone,record.code);}},
  });
  const we={...base,...wc,ACCOUNT_DELETION_MODE:"external"};
  stage="display deletion readiness";
  await owner.query("grant select(id,checksum) on public.app_schema_migrations to synthetic_web");
  assert.equal(await assertDisplayErasureCoverage(web,"isolated-web"),true);
  await assert.rejects(assertDisplayErasureCoverage(web),/ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED/u);
  const expected=webDeletionBinding(we);
  assert.equal(await externalDeletionAvailable(web,expected),false);
  await worker.query("select account_deletion_runtime.report_health($1,$2,true)",[expected.release,expected.issuer]);
  assert.equal(await externalDeletionAvailable(web,expected),true);
  assert.equal(await externalDeletionAvailable(web,{...expected,release:"e".repeat(40)}),false);
  checks.push("display-api-requires-live-matching-worker-and-cannot-erase-directly");
  const client=await createExternalMobileAuth(we,web,webDeletionBinding(we),1);
  server=createServer((req,res)=>{void client.dispatch({req,res,url:new URL(req.url,"http://localhost")}).catch(()=>res.destroy());});
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  const api="http://127.0.0.1:"+server.address().port+"/api/mobile-auth/";
  const ready=await fetch(api+"availability");
  assert.equal(ready.status,200);assert.equal((await ready.json()).sms,true);checks.push("web-availability-over-private-socket");
  const pkce=()=>{const verifier=randomBytes(32).toString("base64url");return {verifier,params:{response_type:"code",client_id:"ido-mobile",
    code_challenge_method:"S256",code_challenge:createHash("sha256").update(verifier).digest("base64url")}};};
  const sms=async(phone,purpose)=>{const binding=randomBytes(32).toString("base64url");
    const r=await form(api+"sms",{client_id:"ido-mobile",login_hint:phone,purpose,sms_binding:binding});requireStatus(r,200);
    return {login_hint:phone,sms_binding:binding,sms_challenge:r.body.sms_challenge,sms_code:inbox.get(phone)};};
  const token=local+"/realms/"+realmName+"/protocol/openid-connect/token";
  const redeem=async(result,verifier)=>{requireStatus(result,200);
    const r=await form(token,{client_id:"ido-mobile",grant_type:"authorization_code",redirect_uri:"fcztcx://oauth/callback",
      code:result.body.authorization_code,code_verifier:verifier});requireStatus(r,200);return {sub:JSON.parse(Buffer.from(r.body.access_token.split(".")[1],"base64url")).sub,refresh:r.body.refresh_token};};
  const login=async(phone,pass)=>{const p=pkce();return redeem(await form(api+"challenge",{...p.params,login_hint:phone,password:pass}),p.verifier);};
  const phone="+8613800138061",existing="+8613800138000";
  stage="existing password login"; const before=await login(existing,"oldpass2026");checks.push("existing-account-signs-in");
  stage="legacy account binding";
  const legacyPhone="+8613800138063", legacyProof=await sms(legacyPhone,"login"), legacy=pkce();
  const legacyAccount=await redeem(await form(api+"challenge",{...legacy.params,...legacyProof,consent:"2026-10"}),legacy.verifier);
  assert.equal(legacyAccount.sub,"fbb02013-5902-4851-a5aa-e71c51543981");
  assert.equal((await login(legacyPhone,"oldpass2026")).sub,legacyAccount.sub);
  checks.push("legacy-phone-account-keeps-original-subject-and-password");
  stage="SMS purpose binding";
  const wrongPurpose=await sms("+8613800138064","login");
  requireStatus(await form(api+"password-reset",{...pkce().params,...wrongPurpose,new_password:"FixtureOnly2026"}),400);
  checks.push("login-code-cannot-authorize-password-reset");
  stage="registration";const p=pkce(),proof=await sms(phone,"login");
  const registration={...p.params,...proof,consent:"2026-10"};
  const account=await redeem(await form(api+"challenge",registration),p.verifier);assert.notEqual(account.sub,before.sub);
  checks.push("registered-with-consent-and-pkce");
  stage="single-use";requireStatus(await form(api+"challenge",registration),400);checks.push("used-code-rejected");
  stage="reset";const reset=pkce(), resetProof=await sms(existing,"reset"), newPass="Synthetic"+randomBytes(9).toString("hex");
  const changed=await redeem(await form(api+"password-reset",{...reset.params,...resetProof,new_password:newPass}),reset.verifier);
  assert.equal(changed.sub,before.sub);
  requireStatus(await form(token,{grant_type:"refresh_token",client_id:"ido-mobile",refresh_token:before.refresh}),400);
  assert.equal((await login(existing,newPass)).sub,before.sub);checks.push("verified-reset-keeps-identity-and-revokes-old-session");
  const stillRegistered=await form(token,{grant_type:"refresh_token",client_id:"ido-mobile",refresh_token:account.refresh});
  requireStatus(stillRegistered,200);checks.push("other-account-session-preserved");
  stage="unapproved-deletion";
  const wcChannel=identityChannel(wc,"WEB"), xcChannel=identityChannel(xc,"WORKER");
  const remove=(channel,req,uid)=>socketCall(channel,"POST","/remove-due",Buffer.from(JSON.stringify({requestId:req,userId:uid})),"application/json");
  assert.equal((await remove(wcChannel,randomUUID(),randomUUID())).status,404);
  assert.notEqual((await remove(xcChannel,randomUUID(),randomUUID())).status,200);
  checks.push("web-cannot-remove-and-worker-needs-approved-request");
  const content=createPostgresContentRepository(owner);
  const uid=randomUUID();
  await content.ensurePrincipal({accountId:uid,subject:account.sub,issuer,email:null,displayName:"Disposable owner",avatarUrl:null,
    role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]});
  const draft={product_id:null,title:"Test draft",payload:{story:"Synthetic private text"}};
  await content.saveCreation(uid,draft,randomUUID(),contentFingerprint(draft));
  stage="due-deletion";
  await owner.query("update public.profiles set account_status='deletion_scheduled' where id=$1",[uid]);
  // This synthetic account is seeded as having completed its cooling-off period in this disposable database.
  const subjectHash=createHash("sha256").update(uid).digest("hex");
  const {rows}=await owner.query("insert into public.account_deletion_requests(user_id,subject_hash,status,requested_at,scheduled_for) values($1,$2,'scheduled',now()-interval '8 days',now()-interval '1 day') returning id",[uid,subjectHash]);
  const req=rows[0].id;
  const claimed=(await worker.query("select account_deletion_runtime.claim() result")).rows[0].result;
  assert.equal(claimed.requestId,req);
  const removed=await remove(xcChannel,req,uid);assert.equal(removed.status,200);
  assert.equal(JSON.parse(removed.body).outcome,"removed");
  await worker.query("select account_deletion_runtime.erase($1,$2)",[req,uid]);
  assert.equal((await owner.query("select status from account_deletion_requests where id=$1",[req])).rows[0].status,"completed");
  assert.equal((await owner.query("select count(*)::int n from content_mutation_receipts.receipts where owner_id=$1",[uid])).rows[0].n,0);
  requireStatus(await form(token,{grant_type:"refresh_token",client_id:"ido-mobile",refresh_token:stillRegistered.body.refresh_token}),400);
  assert.equal((await login(existing,newPass)).sub,before.sub);checks.push("due-account-identity-and-draft-erased-other-account-still-signs-in");
}
try{
  await run();
  console.log(JSON.stringify({status:"verified",database:"PostgreSQL 16",identity:"Keycloak 26.7.0",syntheticSms:true,checks}));
}catch(error){
  const safeCode=String(error.code??"").replace(/[^A-Z0-9_]/gu,"").slice(0,60);
  const safeMessage=/^(?:HTTP_|ACCOUNT_DELETION_|IDENTITY_|DELETION_|MOBILE_)[A-Za-z0-9_]{1,90}$/u.test(error.message)?error.message:"fixture-check-failed";
  console.error(JSON.stringify({stage,code:safeCode,message:safeMessage,location:String(error.stack).split("\n").find(s=>s.includes("verify-separated-native-runtime.mjs"))?.trim().slice(-160)}));
  process.exitCode=1;
}finally{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  await service?.stop();await Promise.all([owner.close(),web?.close(),worker?.close()]);
}
