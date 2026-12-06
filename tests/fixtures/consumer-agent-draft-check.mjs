import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresAgentAppDraftRepository} from "../../server/storage/postgres/agent-app-draft-repository.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";

export async function checkViewerDrafts(admin,url,workerRole){
  const connection=new URL(url);
  assert.equal(connection.hostname,"127.0.0.1");
  assert.equal(connection.pathname,"/synthetic_release_roles");
  const db=createPostgresDatabase({connectionString:url});
  const actor=randomUUID(),peer=randomUUID(),terms={credits:1,priceVersion:"original-display-price",dispatchTtlSeconds:600,undeliveredPolicy:"release_undelivered_v1"};
  const command=(user,mode,id=randomUUID())=>({version:1,accountId:user,agent:"display",terms,body:{idempotencyKey:id,input:{mode}}});
  const fp=value=>createHash("sha256").update(JSON.stringify(value.body)).digest("hex");
  const code=expected=>error=>error.code===expected;
  try{
    await verifyAgentProcessLogin(db,{mode:"external",database:"synthetic_release_roles",role:workerRole,release:"b".repeat(40)});
    await admin.query("insert into public.profiles(id,display_name) values($1,'draft test owner'),($2,'draft control')",[actor,peer]);
    for(const [scope,mode] of [["legacy","try_on_v2"],["wearable","wearable_v1"],["vehicle_product","vehicle_product_v1"]]){
      const repository=createPostgresAgentAppDraftRepository(db,scope);
      const value=command(actor,mode),id=value.body.idempotencyKey;
      const [one,two]=await Promise.all([repository.save(actor,value,fp(value)),repository.save(actor,value,fp(value))]);
      assert.deepEqual(one,two);
      assert.deepEqual(await repository.get(actor,id),one);
      assert.deepEqual((await repository.list(actor)).items,[one]);
      assert.deepEqual((await repository.list(actor,id)).items,[]);
      assert.deepEqual((await repository.list(peer)).items,[]);
      await assert.rejects(repository.get(peer,id),code("AI_AGENT_DRAFT_UNAVAILABLE"));
      await assert.rejects(repository.list(peer,id),code("AI_AGENT_DRAFT_CURSOR_UNAVAILABLE"));
      const wrongUser=command(peer,mode,id);
      await assert.rejects(repository.save(peer,wrongUser,fp(wrongUser)),code("AI_AGENT_APP_IDEMPOTENCY_CONFLICT"));
      assert.equal(await repository.retireUnadmitted(peer,id),"unchanged");
      const changed={...value,terms:{...terms,credits:2}};
      await assert.rejects(repository.save(actor,changed,fp(changed)),code("AI_AGENT_APP_IDEMPOTENCY_CONFLICT"));
      if(scope!=="legacy"){
        const next=command(actor,mode);
        await assert.rejects(repository.save(actor,next,fp(next)),code(scope==="wearable"?"AI_WEARABLE_DRAFT_UNRESOLVED":"AI_VEHICLE_DRAFT_UNRESOLVED"));
      }
      assert.equal(await repository.retireUnadmitted(actor,id),"retired");
      await assert.rejects(repository.get(actor,id),code("AI_AGENT_DRAFT_UNAVAILABLE"));
      await assert.rejects(repository.save(actor,value,fp(value)),code("AI_AGENT_DRAFT_EXPIRED"));
    }
    await assert.rejects(db.query("select command_json from public.ai_agent_app_drafts limit 0"),code("42501"));
    const rows=await admin.query("select (select count(*) from public.ai_generation_jobs where user_id=$1)::int jobs,(select count(*) from public.ai_credit_accounts where user_id=$1)::int balances",[actor]);
    assert.deepEqual(rows.rows,[{jobs:0,balances:0}]);
  }finally{await db.close();}
}
