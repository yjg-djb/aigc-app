import {isAgentSchedulerDatabase} from "../../candidates/agent-scheduler-binding.ts";
import {leasedFilm,leasedSelection} from "./agent-specialist-inputs.ts";
import type {VehicleDisplaySource} from "../../context/vehicle-product-display.ts";
import {readSpecialistLibrary} from "./agent-specialist-read.ts";
import {admitSpecialist,isSpecialistWeb} from "./agent-specialist-admission.ts";
import { assertAdmissionDraft } from "./agent-app-draft-repository.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { assessGenerationSafety } from "../../context/ai-generation.ts";
import { agentAppError, captureAgentAppPolicy, type AgentAppPolicy } from "../../context/agent-app-task.ts";
import { captureVehicleProductAppCommand } from "../../context/vehicle-product-command.ts";
import { captureVehicleProductIntent } from "../../context/vehicle-product-display.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { tryOnError } from "../../context/display-try-on.ts";
import { createPostgresAiGenerationRepository } from "./ai-generation-repository.ts";
import { assertGenerationOperations } from "./ai-operations-repository.ts";
import { assertVehicleDisplaySource, resolveVehicleDisplaySource } from "./vehicle-display-source.ts";

/** Caller must check provider capability and selected vehicle access before admission. */
export function createPostgresVehicleProductAdmissionRepository(database: Database, operationsEnabled = false) {
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, params) => tx.query(sql, params), run: fn => fn(tx),
    health: () => database.health(), close: async () => {} });
  return {
    async admit(user: string, request: unknown, rawPolicy: AgentAppPolicy, requireDraft = false) {
      const userId = privateResultId(user), command = captureVehicleProductAppCommand(request), policy = captureAgentAppPolicy(rawPolicy);
      const intent = captureVehicleProductIntent(command.input.display_agent);
      if(isSpecialistWeb(database))return admitSpecialist(database,userId,command,policy,requireDraft,async tx=>{
        const source=await resolveVehicleDisplaySource(tx,userId,intent.item);
        return [source.snapshotJson];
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
        const source = await resolveVehicleDisplaySource(tx, userId, intent.item);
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
        // The existing job input is already immutable after routing and is owned by account erasure.
        // Keep the server-only snapshot out of the public intent and client fingerprint.
        const input = Object.freeze({ ...command.input, vehicle_product_source: source.snapshotJson });
        await createPostgresAiGenerationRepository(scoped(tx)).admit(userId, { id: command.id, kind: "scene", prompt: JSON.stringify(command.input),
          input, fingerprint: command.fingerprint, priceVersion: policy.priceVersion, estimatedCredits: policy.credits,
          provider: policy.provider, model: policy.model, mode: "live", safety });
        await tx.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [command.id, command.projectId]);
        await tx.query(`with stamp as materialized (select clock_timestamp() at)
          insert into ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,created_at,dispatch_expires_at,undelivered_policy)
          select $1::uuid,$2::uuid,$3::uuid,'display',$4,$5,at,at+$6*interval '1 second',$7 from stamp`,
        [command.id, userId, command.projectId, policy.scopeHash, command.fingerprint, policy.dispatchTtlSeconds, policy.undeliveredPolicy]);
        return { id: command.id, replayed: false };
      });
    },
    async admitted(user: string, generation: string) {
      if(isAgentSchedulerDatabase(database))return leasedFilm(database,user,generation);
      const userId = privateResultId(user), generationId = privateResultId(generation);
      return database.run(async tx => {
        const row = (await tx.query<{ intent: unknown; snapshot: unknown }>(`select j.input->'display_agent' intent,j.input->>'vehicle_product_source' snapshot
          from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.user_id=j.user_id
          where j.id=$1::uuid and j.user_id=$2::uuid and a.agent='display' for share of j,a`, [generationId, userId])).rows[0];
        if (!row || typeof row.snapshot !== "string") throw tryOnError("AI_VEHICLE_ADMISSION_REQUIRED", 409);
        const intent = captureVehicleProductIntent(row.intent);
        return assertVehicleDisplaySource(tx, userId, intent.item, row.snapshot);
      });
    },
    resolve(user: string, item: { source: "work" | "favorite" | "cart"; id: string }) {
      if(isAgentSchedulerDatabase(database))return leasedSelection<VehicleDisplaySource>(database,user,item);
      return readSpecialistLibrary(database,user,tx => resolveVehicleDisplaySource(tx, privateResultId(user), item));
    },
  };
}
