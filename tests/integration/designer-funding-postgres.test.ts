// @vitest-environment node
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {installExperiencePolicySchema} from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import {installExperienceRuntime} from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {readExperienceAvailability} from "../../server/storage/postgres/ai-experience-runtime.ts";

const url=process.env.IDO_AGENT_JOBS_TEST_URL,container=process.env.IDO_AGENT_JOBS_TEST_CONTAINER;
if(url && (new URL(url).hostname!=="127.0.0.1" || new URL(url).pathname!=="/agent_jobs_test" || !/^ido-agent-jobs-[a-f0-9]{16}$/.test(container??"")))throw Error("Synthetic funding database required");
describe.skipIf(!url).sequential("designer automatic admission funding under the original 0149 trigger",()=>{
 type DB=ReturnType<typeof createPostgresDatabase>;
 let db:DB,worker:DB,web:DB,publisher:string,version=0;
 const secret=randomUUID().replaceAll("-","");
 function apply(file:string){
  execFileSync("docker",["--context","desktop-linux","exec","-i",container!,"psql","-X","-q","-v","ON_ERROR_STOP=1","-U","postgres","-d","agent_jobs_test",
    "-v","expected_db=agent_jobs_test","-v","web_role=funding_test_web","-v","ai_worker_role=funding_test_worker"],
   {input:readFileSync("ops/consumer-web-runtime-20261206/"+file+".sql"),stdio:["pipe","pipe","pipe"]});
 }
 async function actor(balance:number){
  const id=randomUUID();
  await db.query("insert into public.profiles(id,display_name,identity_subject,identity_issuer) values($1,'Funding test',$1::uuid::text,'https://local.invalid')",[id]);
  await db.query("insert into public.ai_credit_accounts(user_id,available_credits,active_limit) values($1,$2,8) on conflict(user_id) do update set available_credits=$2,active_limit=8",[id,balance]);return id;
 }
 async function publish(total:number,cooldown=0,legacy=false,hour=0){
  const policy={...(legacy?{creation:{daily:total},display:{daily:0}}:{daily:{total}}),reset:{hour,timezone:"Asia/Shanghai"},
   protection:{concurrent:8,requestsPerMinute:10,cooldownSeconds:cooldown},purchase:{enabled:true,minimumPaidFen:100,creation:1,display:1,monthlyOrderCap:4,expiresDays:7}};
  await db.query("insert into ai_experience_policy.releases(version,policy,effective_at,actor,reason) values($1,$2,clock_timestamp(),$3,'funding local test')",
   [++version,JSON.stringify(policy),publisher]);
 }
 async function verifiedOrder(user:string){
  const order=randomUUID(),payment=randomUUID(),event=randomUUID();
  await db.query("insert into public.orders(id,order_no,user_id,status,payment_status,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint,paid_at) values($1,$1::uuid::text,$2,'shipped','paid',150,0,150,$1,repeat('a',64),clock_timestamp())",[order,user]);
  await db.query("insert into public.payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) values($1,$2,'alipay',$3,150,15000,'succeeded')",[payment,order,event]);
  await db.query("insert into public.payment_provider_events(payment_id,order_id,source_event_key,outcome,provider,provider_event_id,provider_payment_id,verification_method,signature_verified,payload_hash,amount_minor,currency,occurred_at) values($1,$2,$3,'succeeded','alipay',$3,$3,'webhook_signature',true,repeat('a',64),15000,'CNY',clock_timestamp())",[payment,order,event]);
  await db.query("update public.orders set status='completed',completed_at=clock_timestamp() where id=$1",[order]);return order;
 }
 async function admit(user:string,id=randomUUID(),cost=2){
  return db.run(async tx=>{
   const result=await tx.query<{source:string}>("select ido_agent_runtime.designer_reserve_funding($1,$2,$3) source",[user,id,cost]);
   const source=result.rows[0]!.source;
   await tx.query("insert into public.ai_generation_jobs(id,user_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits) values($1,$2,'product','synthetic','local','demo','local','{}',repeat('a',64),'local-price',$3)",[id,user,cost]);
   await tx.query("update public.ai_credit_accounts set reserved_credits=reserved_credits+$2,available_credits=available_credits-case when $3 then 0 else $2 end where user_id=$1",[user,cost,["daily","purchase"].includes(source)]);
   await tx.query("insert into public.ai_credit_reservations(generation_id,user_id,attempt_count,credits,price_version,status) values($1,$2,1,$3,'local-price','reserved')",[id,user,cost]);
   return source;
  });
 }
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!});
  for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
   await db.query(readFileSync("ido-ai-engine/backend/migrations/"+file,"utf8"));
  await applyPostgresMigrations(db,aiExperienceReleaseMigrations);await installExperiencePolicySchema(db);await installExperienceRuntime(db);
  const open=async(role:string)=>{await db.query("create role "+role+" login password '"+secret+"'");const u=new URL(url!);u.username=role;u.password=secret;return createPostgresDatabase({connectionString:u.href});};
  worker=await open("funding_test_worker");web=await open("funding_test_web");apply("install-agent-scheduler");apply("install-designer-funding");apply("install-designer-funding");
  publisher=await actor(0);
 },90000);
 afterAll(async()=>{await Promise.all([db?.close(),worker?.close(),web?.close()]);});
 it("preserves legacy paid funding before the first active policy and hides the internal helper",async()=>{
  const u=await actor(4);
  for(const login of [worker,web])await expect(login.query("select ido_agent_runtime.designer_reserve_funding($1,$2,2)",[u,randomUUID()])).rejects.toMatchObject({code:"42501"});
  expect(await admit(u)).toBe("legacy");expect((await db.query("select available_credits from public.ai_credit_accounts where user_id=$1",[u])).rows[0]?.available_credits).toBe(2);
  expect((await db.query("select count(*)::int n from ai_experience_runtime.reservations where user_id=$1",[u])).rows[0]?.n).toBe(0);
 });
 it("draws shared daily, verified paid-order grant, then credits; preserves another buyer's grant",async()=>{
  await publish(1,0,true);const user=await actor(4),other=await actor(0);const order=await verifiedOrder(user);await verifiedOrder(other);
  expect(await admit(user)).toBe("daily");expect((await readExperienceAvailability(db,user,"scene"))?.dailyRemaining).toBe(0);
  expect(await admit(user)).toBe("purchase");expect(await admit(user)).toBe("credits");
  const rows=await db.query("select source,order_id from ai_experience_runtime.reservations where user_id=$1 order by admitted_at",[user]);
  expect(rows.rows).toEqual([{source:"daily",order_id:null},{source:"purchase",order_id:order},{source:"credits",order_id:null}]);
  expect((await readExperienceAvailability(db,other,"product"))?.bonusRemaining).toBe(1);
  expect((await db.query("select available_credits,reserved_credits from public.ai_credit_accounts where user_id=$1",[user])).rows[0]).toEqual({available_credits:2,reserved_credits:6});
 });
 it("serializes different and duplicate requests against the final shared use and leaves no failed debit",async()=>{
  await publish(1);const u=await actor(0);const result=await Promise.allSettled([admit(u),admit(u)]);
  expect(result.filter(r=>r.status==="fulfilled")).toHaveLength(1);expect(result.find(r=>r.status==="rejected")).toMatchObject({reason:{message:"AI_EXPERIENCE_LIMIT"}});
  expect((await db.query("select count(*)::int n from public.ai_generation_jobs where user_id=$1",[u])).rows[0]?.n).toBe(1);
  const other=await actor(2),same=randomUUID();const duplicates=await Promise.allSettled([admit(other,same),admit(other,same)]);
  expect(duplicates.filter(r=>r.status==="fulfilled")).toHaveLength(1);expect(duplicates.find(r=>r.status==="rejected")).toMatchObject({reason:{message:"AI_GENERATION_RECEIPT_ALREADY_EXISTS"}});
  expect((await db.query("select count(*)::int n from public.ai_credit_reservations where generation_id=$1",[same])).rows[0]?.n).toBe(1);
 });
 it("returns authoritative cooldown/reset, refuses expired credits, keeps the cycle through policy changes and rolls back a failed outer transaction",async()=>{
  await publish(1,180);const u=await actor(0);expect(await admit(u)).toBe("daily");const a=await readExperienceAvailability(db,u,"product");
  await expect(admit(u)).rejects.toMatchObject({message:"AI_EXPERIENCE_RATE_LIMIT"});expect(a?.blockedReason).toBe("AI_EXPERIENCE_RATE_LIMIT");
  await publish(1,0,false,12);await expect(admit(u)).rejects.toMatchObject({message:"AI_EXPERIENCE_LIMIT"});expect((await readExperienceAvailability(db,u,"product"))?.resetsAt).toBe(a?.resetsAt);
  const newUser=await actor(5);await db.query("update public.ai_credit_accounts set cycle_ends_at=clock_timestamp()-interval '1 day' where user_id=$1",[newUser]);
  const badId=randomUUID();await expect(db.run(async tx=>{await tx.query("select ido_agent_runtime.designer_reserve_funding($1,$2,2)",[newUser,badId]);throw Error("outer failure");})).rejects.toThrow("outer failure");
  expect((await db.query("select count(*)::int n from ai_experience_runtime.cycles where user_id=$1",[newUser])).rows[0]?.n).toBe(0);
  await publish(0);await expect(admit(newUser,badId)).rejects.toMatchObject({message:"AI_EXPERIENCE_LIMIT"});
  expect((await db.query("select available_credits,reserved_credits from public.ai_credit_accounts where user_id=$1",[newUser])).rows[0]).toEqual({available_credits:5,reserved_credits:0});
  apply("rollback-designer-funding");expect((await db.query("select to_regprocedure('ido_agent_runtime.designer_reserve_funding(uuid,uuid,integer)') is null gone")).rows[0]?.gone).toBe(true);
 });
});
