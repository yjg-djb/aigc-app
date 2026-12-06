import {admitSpecialist,isSpecialistWeb} from "./agent-specialist-admission.ts";
import { assertAdmissionDraft } from "./agent-app-draft-repository.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { assessGenerationSafety } from "../../context/ai-generation.ts";
import { agentAppError, captureAgentAppPolicy, type AgentAppPolicy } from "../../context/agent-app-task.ts";
import { captureWearableAppCommand } from "../../context/wearable-command.ts";
import { captureWearableIntent } from "../../context/wearable-display.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { createPostgresAiGenerationRepository } from "./ai-generation-repository.ts";
import { assertGenerationOperations } from "./ai-operations-repository.ts";
import { captureWearableSources } from "./display-try-on-repository.ts";
import { readWearableOverall } from "./wearable-overall-repository.ts";

import { assertDisplaySourceProof, type DisplaySourceProof } from "../../context/display-try-on.ts";

/** Candidate admission entry; callers must feature-gate on schema, model and billing readiness. */
export function createPostgresWearableAdmissionRepository(database: Database, operationsEnabled = false) {
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, params) => tx.query(sql, params), run: fn => fn(tx),
    health: () => database.health(), close: async () => {} });
  return {
    async admit(user: string, request: unknown, rawPolicy: AgentAppPolicy, sourceProof?: readonly DisplaySourceProof[], requireDraft = false) {
      const userId = privateResultId(user), command = captureWearableAppCommand(request), policy = captureAgentAppPolicy(rawPolicy);
      const intent = captureWearableIntent(command.input.display_agent);
      if(isSpecialistWeb(database))return admitSpecialist(database,userId,command,policy,requireDraft,async tx=>{
        const sources=await captureWearableSources(tx,userId,intent.items);
        assertDisplaySourceProof(sources,sourceProof);
        return sources.map(s=>s.snapshotJson);
      });
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-generation:${command.id}`]);
        // Serialize admission with account deactivation so an older snapshot cannot write after deletion begins.
        if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [userId])).rows.length)
          throw agentAppError("AI_AGENT_APP_UNAVAILABLE", 404);
        const prior = (await tx.query<{ user_id: string; agent: string; request_fingerprint: string }>(
          "select user_id,agent,request_fingerprint from ai_agent_app_tasks where generation_id=$1::uuid", [command.id])).rows[0];
        if (prior) {
          if (prior.user_id !== userId || prior.agent !== "display" || prior.request_fingerprint !== command.fingerprint)
            throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
          return { id: command.id, replayed: true };
        }
        await assertAdmissionDraft(tx, userId, command.id, command.fingerprint, requireDraft);
        if (command.expectedPriceVersion !== policy.priceVersion) throw agentAppError("AI_AGENT_APP_PRICE_CHANGED", 409);
        if ((await tx.query("select id from ai_generation_jobs where id=$1::uuid", [command.id])).rows.length)
          throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
        const sources = await captureWearableSources(tx, userId, intent.items);
        assertDisplaySourceProof(sources, sourceProof);
        if (intent.overallGenerationId !== null) {
          const parent = await readWearableOverall(tx, userId, intent.overallGenerationId);
          const priorIntent = parent.record.intent;
          if (priorIntent.projectId !== intent.projectId || priorIntent.modelId !== intent.modelId || priorIntent.scene !== intent.scene
            || JSON.stringify(priorIntent.items) !== JSON.stringify(intent.items)) throw agentAppError("AI_WEARABLE_ANCHOR_CHANGED", 409);
          const original = (await tx.query<{ snapshot_json: string }>(
            "select snapshot_json from ai_wearable_items where generation_id=$1::uuid and user_id=$2::uuid order by position for share",
            [intent.overallGenerationId, userId])).rows;
          if (original.length !== sources.length || sources.some((source, index) => source.snapshotJson !== original[index]!.snapshot_json))
            throw agentAppError("AI_WEARABLE_ANCHOR_CHANGED", 409);
        }
        const safety = assessGenerationSafety(command.input);
        if (safety.decision !== "allow") throw agentAppError("AI_AGENT_INPUT_REVIEW_REQUIRED", 422);
        if (operationsEnabled) await assertGenerationOperations(tx);
        await tx.query(`insert into ai_agent_app_prices(agent,scope_hash,price_version,credits,provider,model,undelivered_policy)
          values('display',$1,$2,$3,$4,$5,$6) on conflict do nothing`,
        [policy.scopeHash, policy.priceVersion, policy.credits, policy.provider, policy.model, policy.undeliveredPolicy]);
        if (!(await tx.query(`select 1 from ai_agent_app_prices where agent='display' and scope_hash=$1 and price_version=$2
          and credits=$3 and provider=$4 and model=$5 and undelivered_policy=$6`,
        [policy.scopeHash, policy.priceVersion, policy.credits, policy.provider, policy.model, policy.undeliveredPolicy])).rows.length)
          throw agentAppError("AI_AGENT_PRICE_POLICY_CONFLICT", 409);
        await createPostgresAiGenerationRepository(scoped(tx)).admit(userId, { id: command.id, kind: "scene", prompt: JSON.stringify(command.input),
          input: command.input, fingerprint: command.fingerprint, priceVersion: policy.priceVersion, estimatedCredits: policy.credits,
          provider: policy.provider, model: policy.model, mode: "live", safety });
        await tx.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [command.id, command.projectId]);
        await tx.query(`with stamp as materialized (select clock_timestamp() at)
          insert into ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,created_at,dispatch_expires_at,undelivered_policy)
          select $1::uuid,$2::uuid,$3::uuid,'display',$4,$5,at,at+$6*interval '1 second',$7 from stamp`,
        [command.id, userId, command.projectId, policy.scopeHash, command.fingerprint, policy.dispatchTtlSeconds, policy.undeliveredPolicy]);
        for (const [position, source] of sources.entries()) await tx.query(`insert into ai_wearable_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
          values($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7::uuid,$8)`,
        [command.id, userId, position, source.source, source.id, source.slot, source.garmentKey, source.snapshotJson]);
        return { id: command.id, replayed: false };
      });
    },
  };
}
