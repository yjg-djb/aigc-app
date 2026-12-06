import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {prepareDesignerContinuation} from "../../server/storage/postgres/designer-continuation-input.ts";
import {createPostgresDesignerRepository} from "../../server/storage/postgres/designer-session-repository.ts";

/** Call after the ordinary fixture has completed the requested turn, before settling its intent. */
export async function checkDesignerContinuationInput(admin,worker,web,intent){
  const args=[intent.id,intent.userId,intent.sessionId,intent.version,intent.priceVersion,intent.scopeHash];
  const read="select ido_agent_runtime.designer_input($1,$2,$3,$4,$5,$6) source";
  await assert.rejects(web.query(read,args),{code:"42501"});
  for(const [index,change] of [[0,randomUUID()],[1,randomUUID()],[2,randomUUID()],[3,intent.version+1],[4,"other-price"],[5,"f".repeat(64)]]){
    const wrong=[...args];wrong[index]=change;
    assert.deepEqual((await worker.query(read,wrong)).rows,[{source:null}]);
  }
  const compiled=await worker.run(tx=>prepareDesignerContinuation(tx,intent));
  assert.equal(compiled.kind,"generate");
  // Exercise the original compiler with identical DB state and the exact same request, stopping
  // before its admission side effects. No fake worker receipt is written or counted.
  let prior;
  const halt=Error("comparison before admission");
  await admin.run(async tx=>{
    const scoped={query:(sql,params)=>tx.query(sql,params),run:op=>op(tx),health:()=>admin.health(),close:async()=>{}};
    const legacy=createPostgresDesignerRepository(scoped,true,false);
    await assert.rejects(legacy.generate(intent.userId,intent.sessionId,{idempotencyKey:intent.id,expectedVersion:intent.version,expectedPriceVersion:intent.priceVersion},
      async(_tx,command)=>{prior=command;throw halt;}),err=>err===halt);
  });
  assert.deepEqual(compiled.command,prior);
  assert.equal(compiled.snapshot.command.fingerprint,prior.fingerprint);
  assert.equal(compiled.snapshot.command.projectId,intent.sessionId);
  return compiled;
}
