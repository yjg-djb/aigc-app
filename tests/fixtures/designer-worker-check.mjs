import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresDesignerRepository} from "../../server/storage/postgres/designer-session-repository.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {captureDesignerCreate,captureDesignerTurn,designerFingerprint} from "../../server/context/designer-session.ts";
import {designerGuide} from "./designer-guide.ts";
import {compileDesignerGeneration} from "../../server/context/designer-generation.ts";
import {assessGenerationSafety} from "../../server/context/ai-generation.ts";
import {checkDesignerContinuationInput} from "./designer-continuation-input-check.mjs";

export async function checkDesignerWorker(admin,workerUrl,webUrl,role){
  const worker=createPostgresDatabase({connectionString:workerUrl}),web=createPostgresDatabase({connectionString:webUrl});
  try {
    const database=new URL(workerUrl).pathname.slice(1);
    assert.equal(database,"synthetic_release_roles");
    await verifyAgentProcessLogin(worker,{mode:"worker",release:"a".repeat(40),database,role});
    const source=createPostgresDesignerRepository(admin,true,true),tasks=createPostgresDesignerRepository(worker,true,true);
    const allowance={id:randomUUID(),maximumCalls:20,dailyUserLimit:10,expiresAt:new Date(Date.now()+600000).toISOString()};
    const provider="synthetic",model="local-dialogue",scope="a".repeat(64),hash=designerFingerprint({provider,model});
    await admin.query("insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit) values($1,20,$2,10)",[allowance.id,allowance.expiresAt]);
    await admin.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values('dialogue',$1,$2)",[allowance.id,hash]);
    await admin.query("update ai_operations.settings set enabled=true where singleton");
    async function queue(wantsImage=false,existingUser=null,price="synthetic-price"){
      const user=existingUser??randomUUID(),id=randomUUID(),turn=randomUUID();
      if(!existingUser)await admin.query("insert into profiles(id,display_name,identity_subject,identity_issuer) values($1,'Design test',$1::uuid::text,'https://fixture.invalid')",[user]);
      await source.create(user,captureDesignerCreate({idempotencyKey:id,template:{id:"jacket",title:"夹克",productType:"服装"},attributes:{}}));
      await source.enqueue(user,id,captureDesignerTurn({idempotencyKey:turn,expectedVersion:1,message:"设计一件灰色夹克",attributes:{},
        ...(wantsImage?{generation:{expectedPriceVersion:price}}:{})}),allowance,provider,model,scope);
      return {user,id,turn};
    }
    const first=await queue(),second=await queue(),requests=await Promise.all([1,2,3].map(()=>tasks.claim(allowance,provider,model)));
    const previousMode=process.env.WEB_CONSUMER_IDENTITY_SYNC;
    let consumer;
    try{process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";consumer=createPostgresDesignerRepository(web,true,true);}
    finally{if(previousMode===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=previousMode;}
    const draft=captureDesignerCreate({idempotencyKey:randomUUID(),template:{id:"free-jacket",title:"免费建会话",productType:"服装"},attributes:{}});
    const opened=await consumer.create(first.user,draft);
    assert.equal(opened.replayed,false);assert.deepEqual(opened.item.messages,[]);
    assert.deepEqual((await consumer.create(first.user,draft)),{item:opened.item,replayed:true});
    assert.deepEqual(await consumer.latest(first.user,draft.template.id),{item:opened.item});
    assert.deepEqual(await consumer.get(first.user,draft.idempotencyKey),opened.item);
    await assert.rejects(consumer.get(second.user,draft.idempotencyKey),{code:"AI_DESIGNER_NOT_FOUND"});
    await assert.rejects(consumer.create(second.user,draft),{code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
    assert.equal((await admin.query("select count(*)::int n from ai_designer_turns where session_id=$1",[draft.idempotencyKey])).rows[0].n,0);
    const claims=requests.filter(Boolean);assert.equal(claims.length,2);
    assert.deepEqual(claims.map(v=>v.id).sort(),[first.turn,second.turn].sort());
    const [a,b]=claims;
    await assert.rejects(tasks.finish({...a,claimToken:b.claimToken},designerGuide()),{code:"AI_DESIGNER_TURN_RECEIPT_CONFLICT"});
    await tasks.finish(a,designerGuide());await tasks.fail(b,true);
    await assert.rejects(tasks.finish(a,designerGuide()),{code:"AI_DESIGNER_TURN_RECEIPT_CONFLICT"});
    const states=(await admin.query("select state from ai_designer_turns where id=any($1::uuid[]) order by state",[[a.id,b.id]])).rows;
    assert.deepEqual(states.map(v=>v.state),["completed","outcome_unknown"]);
    const interrupted=await queue();const running=await tasks.claim(allowance,provider,model);assert.equal(running.id,interrupted.turn);
    await admin.query("update ai_designer_turns set started_at=clock_timestamp()-interval '3 minutes' where id=$1",[running.id]);
    await tasks.recover();assert.equal((await admin.query("select state from ai_designer_turns where id=$1",[running.id])).rows[0].state,"outcome_unknown");
    assert.equal(await tasks.claim(allowance,provider,model),null);
    const auto=await queue(true),autoClaim=await tasks.claim(allowance,provider,model);assert.equal(autoClaim.id,auto.turn);
    await tasks.finish(autoClaim,designerGuide());
    const intentArgs=[scope,allowance.id,provider,model];
    assert.equal((await worker.query("select id from ido_agent_runtime.designer_next_intent($1,$2,$3,$4)",intentArgs)).rows[0]?.id,auto.turn);
    await assert.rejects(web.query("select * from ido_agent_runtime.designer_next_intent($1,$2,$3,$4)",intentArgs),{code:"42501"});
    await assert.rejects(worker.query("select message from public.ai_designer_turns limit 0"),{code:"42501"});
    await assert.rejects(worker.query("update public.ai_credit_accounts set reserved_credits=reserved_credits where false"),{code:"42501"});
    assert.equal((await admin.query("select count(*)::int n from ai_generation_jobs where id=$1",[auto.turn])).rows[0].n,0);
    assert.equal((await admin.query("select count(*)::int n from ai_operations.calls where capability='dialogue'")).rows[0].n,4);
    await admin.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values('review','synthetic-review',repeat('c',64),repeat('d',64))");
    const policy={daily:{total:1},reset:{hour:0,timezone:"Asia/Shanghai"},protection:{concurrent:8,requestsPerMinute:10,cooldownSeconds:0},
      purchase:{enabled:true,minimumPaidFen:100,creation:1,display:1,monthlyOrderCap:4,expiresDays:7}};
    await admin.query("insert into ai_experience_policy.releases(version,policy,effective_at,actor,reason) values(1,$1,clock_timestamp(),$2,'Synthetic acceptance')",[JSON.stringify(policy),auto.user]);
    await admin.query("update ai_credit_accounts set available_credits=2,active_limit=8 where user_id=$1",[auto.user]);
    const order=randomUUID(),payment=randomUUID(),event=randomUUID();
    await admin.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,shipping_fee,total,idempotency_key,checkout_request_fingerprint,paid_at) values($1,$1::uuid::text,$2,'shipped','paid',150,0,150,$1,repeat('a',64),clock_timestamp())",[order,auto.user]);
    await admin.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) values($1,$2,'alipay',$3,150,15000,'succeeded')",[payment,order,event]);
    await admin.query("insert into payment_provider_events(payment_id,order_id,source_event_key,outcome,provider,provider_event_id,provider_payment_id,verification_method,signature_verified,payload_hash,amount_minor,currency,occurred_at) values($1,$2,$3,'succeeded','alipay',$3,$3,'webhook_signature',true,repeat('d',64),15000,'CNY',clock_timestamp())",[payment,order,event]);
    await admin.query("update orders set status='completed',completed_at=clock_timestamp() where id=$1",[order]);
    async function commandFor(job){
      const data=await source.get(job.user,job.id);
      const input={idempotencyKey:job.turn,expectedVersion:data.version,expectedPriceVersion:"synthetic-price"};
      const command=compileDesignerGeneration(data,input),fingerprint=designerFingerprint({sessionId:job.id,...input});
      const snapshot={template:data.template,attributes:data.attributes,design:data.design,command,referenceCatalog:null,referenceMaterialIds:[],compositionRouting:{mode:"whole_image",reason:"NO_PRODUCT_BOUNDARY",version:1}};
      return [job.turn,job.user,job.id,input.expectedPriceVersion,scope,JSON.stringify(command),JSON.stringify(snapshot),command.fingerprint,fingerprint,JSON.stringify(assessGenerationSafety(command.input))];
    }
    const submit=async(conn,args)=>(await conn.query("select ido_agent_runtime.designer_admit($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10::jsonb) ok",args)).rows[0].ok;
    const args=await commandFor(auto);
    await checkDesignerContinuationInput(admin,worker,web,{id:auto.turn,userId:auto.user,sessionId:auto.id,version:2,priceVersion:"synthetic-price",scopeHash:scope});
    const continueNext=(generationEnabled=true)=>tasks.continueGeneration({allowanceId:allowance.id,provider,model,scopeHash:scope,generationEnabled},()=>assert.fail("independent worker called interactive admission"));
    for(const [i,value] of [[0,randomUUID()],[1,first.user],[2,first.id],[3,"other-price"],[4,"d".repeat(64)]]){
      const changed=[...args];changed[i]=value;assert.equal(await submit(worker,changed),false);
    }
    await assert.rejects(submit(web,args),{code:"42501"});
    await assert.rejects(worker.run(async tx=>{assert.equal(await submit(tx,args),true);throw Error("synthetic interrupted transaction");}),/synthetic interrupted transaction/);
    assert.equal((await admin.query("select count(*)::int n from ai_generation_jobs where id=$1",[auto.turn])).rows[0].n,0);
    assert.equal((await admin.query("select count(*)::int n from ai_experience_runtime.reservations where user_id=$1",[auto.user])).rows[0].n,0);
    const parallel=await Promise.all([submit(worker,args),submit(worker,args)]);assert.deepEqual(parallel.sort(),[false,true]);
    const admitted=[auto];
    for(const n of [1,2]){
      const job=await queue(true,auto.user),claim=await tasks.claim(allowance,provider,model);assert.equal(claim.id,job.turn);
      await tasks.finish(claim,designerGuide());assert.equal(await continueNext(),true);admitted[n]=job;
    }
    const funds=await admin.query("select source,order_id from ai_experience_runtime.reservations where user_id=$1 order by admitted_at",[auto.user]);
    assert.deepEqual(funds.rows,[{source:"daily",order_id:null},{source:"purchase",order_id:order},{source:"credits",order_id:null}]);
    const balance=await admin.query("select available_credits,reserved_credits from ai_credit_accounts where user_id=$1",[auto.user]);
    assert.deepEqual(balance.rows,[{available_credits:0,reserved_credits:6}]);
    for(const job of admitted){
      assert.equal((await admin.query("select i.state,g.id from designer_generation.intents i join ai_designer_generations g on g.id=i.task_id join ai_credit_reservations c on c.generation_id=g.id where i.id=$1",[job.turn])).rows[0]?.state,"admitted");
    }
    for(const [price,expected] of [["previous-price","AI_AGENT_APP_PRICE_CHANGED"],["synthetic-price","AI_EXPERIENCE_LIMIT"]]){
      const job=await queue(true,auto.user,price),turn=await tasks.claim(allowance,provider,model);
      assert.equal(turn.id,job.turn);await tasks.finish(turn,designerGuide());assert.equal(await continueNext(),true);
      const state=await admin.query("select state,failure_code,task_id from designer_generation.intents where id=$1",[job.turn]);
      assert.deepEqual(state.rows,[{state:"rejected",failure_code:expected,task_id:null}]);
      assert.equal((await admin.query("select count(*)::int n from ai_credit_reservations where generation_id=$1",[job.turn])).rows[0].n,0);
    }
    assert.equal(await continueNext(),false);
    const disabled=await queue(true),newTurn=await tasks.claim(allowance,provider,model);
    await tasks.finish(newTurn,designerGuide());assert.equal(await continueNext(false),true);
    assert.deepEqual((await admin.query("select state,failure_code,task_id from designer_generation.intents where id=$1",[disabled.turn])).rows,
      [{state:"rejected",failure_code:"AI_DESIGNER_GENERATION_DISABLED",task_id:null}]);
    const manual=await queue(),manualTurn=await tasks.claim(allowance,provider,model);
    const guide=designerGuide(),chosen=designerGuide("深蓝色").concepts[0];
    const conceptId="direction-blue";
    await tasks.finish(manualTurn,{...guide,concepts:[...guide.concepts,{...chosen,id:conceptId}]});
    const confirm={idempotencyKey:randomUUID(),expectedVersion:2,expectedPriceVersion:"synthetic-price",conceptId};
    const request=(owner,input,enabled=true)=>consumer.generate(owner,manual.id,input,()=>assert.fail("interactive route used a privileged login"),enabled);
    await assert.rejects(request(second.user,confirm),{code:"AI_DESIGNER_NOT_FOUND"});
    await assert.rejects(request(manual.user,{...confirm,expectedPriceVersion:"old-price"}),{code:"AI_AGENT_APP_PRICE_CHANGED"});
    await assert.rejects(request(manual.user,{...confirm,conceptId:"unknown"}),{code:"AI_DESIGNER_CONCEPT_NOT_FOUND"});
    await assert.rejects(request(manual.user,confirm,false),{code:"AI_DESIGNER_GENERATION_DISABLED"});
    assert.equal((await admin.query("select count(*)::int n from ai_credit_reservations where generation_id=$1",[confirm.idempotencyKey])).rows[0].n,0);
    const receipts=await Promise.all([request(manual.user,confirm),request(manual.user,confirm)]);
    assert.deepEqual(receipts.map(r=>r.replayed).sort(),[false,true]);assert.ok(receipts.every(r=>r.id===confirm.idempotencyKey));
    await assert.rejects(request(manual.user,{...confirm,conceptId:"direction-1"}),{code:"AI_DESIGNER_IDEMPOTENCY_CONFLICT"});
    const saved=await admin.query("select j.input#>>'{creative_agent,creative,text}' selection,c.credits,c.status,e.source from ai_generation_jobs j join ai_credit_reservations c on c.generation_id=j.id join ai_experience_runtime.reservations e on e.generation_id=j.id where j.id=$1 and j.user_id=$2",[confirm.idempotencyKey,manual.user]);
    assert.deepEqual(saved.rows,[{selection:chosen.generationPrompt,credits:2,status:"reserved",source:"daily"}]);
    await admin.query("update profiles set account_status='suspended' where id=$1",[manual.user]);
    await assert.rejects(request(manual.user,confirm),{code:"AI_DESIGNER_NOT_FOUND"});
  }finally{await Promise.all([worker.close(),web.close()]);}
}
