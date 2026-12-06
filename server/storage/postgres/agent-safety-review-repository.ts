import {claimPersonPhotoReview,finishPersonPhotoReview} from "./person-photo-runtime.ts";
import { randomUUID } from "node:crypto";
import {agentExecutionLease} from "../../candidates/agent-execution-lease.ts";
import {isAgentSchedulerDatabase,isIsolatedAgentDatabase} from "../../candidates/agent-scheduler-binding.ts";
import type { Database } from "../../core/database.ts";
import { safetyError, type SafetyDecision, type SafetyReviewInput, type SafetyReviewJournal } from "../../context/agent-safety-review.ts";
import { reserveAiOperation } from "./ai-operations-repository.ts";
import { aiOperationsChecksum,verifyAiOperationsSchema } from "./ai-operations-schema.ts";

export function createPostgresSafetyReviewJournal(database: Database, operationsEnabled = false): SafetyReviewJournal {
  return {
    async claim(input, maxCalls) {
      if(input.purpose==="personal_photo" && isIsolatedAgentDatabase(database) && !isAgentSchedulerDatabase(database))
        throw safetyError("AI_PERSON_PHOTO_WORKER_REQUIRED");
      if(isAgentSchedulerDatabase(database)){
        if(operationsEnabled && input.purpose==="personal_photo")return claimPersonPhotoReview(database,input);
        if(!operationsEnabled || input.purpose!=="asset" || !input.artifactBinding)throw safetyError("AI_SAFETY_BINDING_CONFLICT");
        const b=JSON.parse(input.artifactBinding) as {userId:string;generationId:string};
        const rows=await database.query<{result:Awaited<ReturnType<SafetyReviewJournal["claim"]>>}>("select ido_agent_output.review_request($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) result",
          [...agentExecutionLease(b.userId,b.generationId),input.artifactBinding,input.scopeHash,input.dataId,input.inputSha256,input.sha256,input.policyVersion,randomUUID()]);
        if(!rows.rows[0])throw safetyError("AI_SAFETY_BINDING_CONFLICT");return rows.rows[0].result;
      }
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`agent-safety:${input.scopeHash}`]);
        if (!operationsEnabled) {
        await tx.query("insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,$2) on conflict do nothing", [input.scopeHash, maxCalls]);
        const budget = (await tx.query("select max_calls from ai_agent_safety_budgets where scope_hash=$1", [input.scopeHash])).rows[0];
        if (budget?.max_calls !== maxCalls) throw safetyError("AI_SAFETY_BUDGET_CONFLICT");
        }
        const prior = (await tx.query("select * from ai_agent_safety_reviews where data_id=$1", [input.dataId])).rows[0];
        if (prior) {
          if (prior.scope_hash !== input.scopeHash || prior.input_sha256 !== input.inputSha256 || prior.sha256 !== input.sha256 || prior.purpose !== input.purpose || prior.policy_version !== input.policyVersion) throw safetyError("AI_SAFETY_BINDING_CONFLICT");
          const result: SafetyDecision | null = prior.state === "completed" ? { decision: prior.decision as SafetyDecision["decision"], sha256: input.sha256, reviewId: String(prior.review_id), policyVersion: input.policyVersion } : null;
          return { acquired: false, token: String(prior.dispatch_token), result };
        }
        if (operationsEnabled) {
          await verifyAiOperationsSchema(tx);
          if (!(await tx.query("select 1 from ai_agent_safety_budgets where scope_hash=$1",[input.scopeHash])).rows.length) throw safetyError("AI_SAFETY_BINDING_CONFLICT");
          await reserveAiOperation(tx,"review",input.scopeHash,input.scopeHash,input.dataId,input.inputSha256);
        } else {
        const count = (await tx.query<{ total: number }>("select count(*)::int total from ai_agent_safety_reviews where scope_hash=$1", [input.scopeHash])).rows[0]!.total;
        if (count >= maxCalls) throw safetyError("AI_SAFETY_BUDGET_EXHAUSTED");
        }
        const token = randomUUID();
        await tx.query(`insert into ai_agent_safety_reviews(data_id,scope_hash,input_sha256,sha256,purpose,policy_version,dispatch_token,state)
          values($1,$2,$3,$4,$5,$6,$7::uuid,'started')`, [input.dataId, input.scopeHash, input.inputSha256, input.sha256, input.purpose, input.policyVersion, token]);
        return { acquired: true, token, result: null };
      });
    },
    async complete(input, token, result) {
      if (result.sha256 !== input.sha256 || result.policyVersion !== input.policyVersion) throw safetyError("AI_SAFETY_BINDING_CONFLICT");
      // The update and any exceptional acknowledgement read belong to the
      // same captured command, even if its caller mutates an object while waiting.
      await finish(Object.freeze({ ...input }), token, "completed", Object.freeze({ ...result }));
    },
    async uncertain(input, token) { await finish(input, token, "uncertain"); },
    async assertAcceptance(dataId, scopeHash) {
      if (operationsEnabled) {
        if(isAgentSchedulerDatabase(database)){
          const proof=await database.query("select ido_agent_output.schema_ok($1) and ido_agent_runtime.review_accepted($2) as ok",[aiOperationsChecksum,scopeHash]);
          if(proof.rows[0]?.ok!==true)throw safetyError("AI_SAFETY_ACCEPTANCE_REQUIRED");return;
        }
        await verifyAiOperationsSchema(database);
        if(isIsolatedAgentDatabase(database)){
          const proof=await database.query("select ido_agent_runtime.review_accepted($1) ok",[scopeHash]);
          if(proof.rows[0]?.ok!==true)throw safetyError("AI_SAFETY_ACCEPTANCE_REQUIRED");
          return;
        }
        // Continuous mode needs its OWN real activation probe under the new operations ledger.
        // Old short-lived acceptance is never reused. This attests the pinned integration;
        // every delivered image still receives its own actual provider moderation decision.
        const rows=await database.query(`select 1 from ai_operations.bindings b
          join ai_operations.calls c on c.capability='review' and c.intent=b.acceptance_data_id and c.scope=b.scope and c.policy_sha256=b.policy_sha256
          join ai_agent_safety_reviews r on r.data_id=c.intent and r.input_sha256=c.fingerprint and r.scope_hash=c.scope
          where b.capability='review' and b.scope=$1 and b.policy_sha256=$1 and r.purpose='probe'
          and r.state='completed' and r.decision='allow' and c.reserved_at>=b.created_at
          and r.completed_at>=c.reserved_at and r.completed_at<=clock_timestamp()`,[scopeHash]);
        if(!rows.rows.length)throw safetyError("AI_SAFETY_ACCEPTANCE_REQUIRED");
        return;
      }
      const rows = await database.query(`select 1 from ai_agent_safety_reviews where data_id=$1 and scope_hash=$2 and purpose='probe'
        and state='completed' and decision='allow' and completed_at>clock_timestamp()-interval '24 hours' and completed_at<=clock_timestamp()`, [dataId, scopeHash]);
      if (!rows.rows.length) throw safetyError("AI_SAFETY_ACCEPTANCE_REQUIRED");
    },
  };
  async function finish(input: SafetyReviewInput, token: string, state: "completed" | "uncertain", result?: SafetyDecision) {
    if(input.purpose==="personal_photo" && isIsolatedAgentDatabase(database) && !isAgentSchedulerDatabase(database))
      throw safetyError("AI_PERSON_PHOTO_WORKER_REQUIRED");
    if(isAgentSchedulerDatabase(database)){
      if(operationsEnabled && input.purpose==="personal_photo")return finishPersonPhotoReview(database,input,token,state,result);
      if(!input.artifactBinding || input.purpose!=="asset")throw safetyError("AI_SAFETY_BINDING_CONFLICT");
      const b=JSON.parse(input.artifactBinding) as {userId:string;generationId:string;artifactId:string};
      const args=[...agentExecutionLease(b.userId,b.generationId),b.artifactId,input.scopeHash,input.dataId,input.inputSha256,token,state,result?.decision??null,result?.reviewId??null];
      const read=()=>database.query<{ok:boolean}>("select ido_agent_output.review_result($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) as ok",args);
      let response;try{response=await read();}catch(cause){if(state!=="completed")throw cause;response=await read();}
      if(response.rows[0]?.ok!==true)throw safetyError("AI_SAFETY_RECEIPT_CONFLICT");return;
    }
    let updated;
    try {
      updated = await database.query(`update ai_agent_safety_reviews set state=$4,decision=$5,review_id=$6
        where data_id=$1 and dispatch_token=$2::uuid and input_sha256=$3 and state='started'`, [input.dataId, token, input.inputSha256, state, result?.decision ?? null, result?.reviewId ?? null]);
    } catch (cause) {
      // Only a failed database acknowledgement can be reconciled here. This is
      // not another write, provider retry, or permission to reopen uncertain work.
      if (state === "completed" && result) {
        try {
          const proof = await database.query(`select 1 from ai_agent_safety_reviews
            where data_id=$1 and scope_hash=$2 and input_sha256=$3 and sha256=$4
              and purpose=$5 and policy_version=$6 and dispatch_token=$7::uuid
              and state='completed' and decision=$8 and review_id=$9
              and completed_at is not null and completed_at>=created_at and completed_at<=clock_timestamp()`,
          [input.dataId, input.scopeHash, input.inputSha256, input.sha256, input.purpose, input.policyVersion, token, result.decision, result.reviewId]);
          if (proof.rows.length === 1) return;
        } catch {
          // An unavailable proof does not replace the original UPDATE failure.
          throw cause;
        }
      }
      throw cause;
    }
    // A normal zero-row response remains a conflict, including an exact replay.
    if (updated.rowCount !== 1) throw safetyError("AI_SAFETY_RECEIPT_CONFLICT");
  }
}
