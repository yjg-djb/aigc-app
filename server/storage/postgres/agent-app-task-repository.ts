import { isAgentSchedulerDatabase, isIsolatedAgentDatabase } from "../../candidates/agent-scheduler-binding.ts";
import { experienceRuntimeInstalled } from "./ai-experience-runtime-schema.ts";
import {admitSpecialist,isSpecialistWeb} from "./agent-specialist-admission.ts";
import { assertAdmissionDraft } from "./agent-app-draft-repository.ts";
import { savedWorkReadTable } from "./saved-work-retention-schema.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { assessGenerationSafety, requireAiGenerationLeaseSeconds, requireAiWorkerId } from "../../context/ai-generation.ts";
import { AGENT_HISTORY_PAGE_SIZE, agentAppError, captureAgentAppHistoryQuery, type AgentAppClaim, type AgentAppTaskRepository, type AgentAppTaskView, type AppAgentKind, type AgentUndeliveredPolicy } from "../../context/agent-app-task.ts";
import { captureDisplayManifest, displayAssetPath } from "../../context/display-agent-result.ts";
import { privateResultId, privateResultPath } from "../../context/ai-private-result.ts";
import { requireAgentScope } from "../../context/creative-agent-submission.ts";
import { createPostgresAiGenerationRepository, generationJobFromRow } from "./ai-generation-repository.ts";
import { captureTryOnIntent, isTryOnIntent, assertDisplaySourceProof, type TryOnResolvedSource } from "../../context/display-try-on.ts";
import { captureTryOnSources } from "./display-try-on-repository.ts";
import { assertGenerationOperations } from "./ai-operations-repository.ts";
import { readAgentDisplaySource } from "./agent-display-source.ts";
import { agentAdmissionDiagnostic } from "../../context/agent-admission-diagnostic.ts";

type Row = { generation_id: string; user_id: string; project_id: string; agent: AppAgentKind; scope_hash: string; request_fingerprint: string; job_input?: Record<string, unknown>;
  status: string; reason: string | null; submission_state: string | null; updated_at: Date; estimated_credits: number; billing_price_version: string;
  billing_state: "reserved" | "charged" | "released"; funding_source: "daily" | "purchase" | "credits" | null; usable: boolean; expires_at: Date | null; manifest_json: string | null;
  review_reason: string | null; task_id: string | null; task_version: number | null; identity_sha256: string | null; publication: boolean;
  dispatch_expires_at: Date | null; can_cancel: boolean; termination_reason: string | null; failure_reason: string | null; undelivered_policy: AgentUndeliveredPolicy; billing_failure_policy: string | null };
const viewSql = async (tx: QueryExecutor, includeInput = true) => {
  const table = await savedWorkReadTable(tx), experience = await experienceRuntimeInstalled(tx);
  return `select a.*,${includeInput ? "j.input job_input," : ""}j.status,j.updated_at,j.estimated_credits,j.billing_price_version,c.status billing_state,${experience ? "e.source" : "null::text"} funding_source,
 coalesce(ds.state,cs.state) submission_state,dr.reason review_reason,dp.manifest_json,f.reason failure_reason,
 s.task_id,s.task_version,s.identity_sha256,r.expires_at,t.reason termination_reason,to_jsonb(j)->>'billing_failure_policy' billing_failure_policy,agent_app_can_cancel(j.id) can_cancel,
 exists(select 1 from ai_private_publications p where p.generation_id=j.id) publication,
 coalesce(j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
  and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
  and (a.agent='creative' or dp.state='published'),false) usable
 from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id and j.user_id=a.user_id
 join profiles owner on owner.id=a.user_id and owner.account_status='active'
 join ai_credit_reservations c on c.generation_id=j.id and c.attempt_count=greatest(1,j.attempt_count)
 ${experience ? "left join ai_experience_runtime.reservations e on e.generation_id=j.id and e.user_id=j.user_id and e.attempt=c.attempt_count" : ""}
 left join ai_agent_submissions cs on cs.generation_id=j.id left join ai_display_agent_submissions ds on ds.generation_id=j.id
 left join ai_display_result_reviews dr on dr.generation_id=j.id left join ai_display_publications dp on dp.generation_id=j.id
 left join ${table} r on r.generation_id=j.id left join ai_confirmed_design_sources s on s.generation_id=j.id
 left join ai_agent_app_terminations t on t.generation_id=j.id left join ai_agent_app_failures f on f.generation_id=j.id`;
};
function publicView(row: Row): AgentAppTaskView {
  let state: AgentAppTaskView["state"] = row.status === "queued" ? "queued" : "processing";
  let reason = row.review_reason ?? row.reason;
  if (row.review_reason || ["AI_AGENT_UPSTREAM_FAILED", "AI_AGENT_INPUT_REVIEW_REQUIRED", "AI_AGENT_CONTENT_REVIEW_REQUIRED"].includes(reason ?? "")) state = "needs_review";
  else if (row.status === "completed") state = row.usable ? (row.agent === "creative" && !row.task_id ? "delivering" : "completed") : "unavailable";
  else if (row.publication) state = "delivering";
  if (row.status === "cancelled") {
    state = row.termination_reason === "input_unavailable" ? "failed" : "cancelled";
    reason = row.termination_reason === "input_unavailable" ? "AI_DESIGNER_REFERENCE_UNAVAILABLE" : row.termination_reason;
  }
  if (row.failure_reason) {
    state = "needs_review";
    reason = row.failure_reason === "upstream_failed" ? "AI_AGENT_UPSTREAM_FAILED" : row.failure_reason === "partial_result" ? "AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW"
      : row.failure_reason === "review_unavailable" ? "AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE"
      : row.agent === "creative" ? "AI_AGENT_CONTENT_REVIEW_REQUIRED" : "AI_DISPLAY_CONTENT_REVIEW_REQUIRED";
  }
  // An unbound dispatch can end without a failure receipt. Never resume a terminal job.
  if (row.status === "failed") state = "failed";
  if (state === "completed") reason = null;
  const tryOn = isTryOnIntent(row.job_input?.display_agent) ? captureTryOnIntent(row.job_input.display_agent) : null;
  const assets: AgentAppTaskView["assets"][number][] = [];
  let taskVersion = row.task_version;
  if (row.usable && row.expires_at) {
    if (row.agent === "creative") assets.push({ id: row.generation_id, kind: "design", contentPath: privateResultPath(row.generation_id), expiresAt: row.expires_at.toISOString() });
    else if (row.manifest_json) {
      const manifest = captureDisplayManifest(JSON.parse(row.manifest_json)); taskVersion = manifest.taskVersion;
      for (const asset of manifest.assets) assets.push({ id: asset.assetId, kind: asset.kind, contentPath: displayAssetPath(row.generation_id, asset.assetId), expiresAt: asset.expiresAt });
    }
  }
  return { id: row.generation_id, agent: row.agent, projectId: row.project_id, state, reason, submissionState: row.submission_state,
    dispatchExpiresAt: row.dispatch_expires_at?.toISOString() ?? null, canCancel: row.can_cancel,
    taskVersion, updatedAt: row.updated_at.toISOString(), billing: { credits: Number(row.estimated_credits), priceVersion: row.billing_price_version, state: row.billing_state, undeliveredPolicy: row.undelivered_policy, ...(row.billing_failure_policy === "delivered" ? {failurePolicy:"delivered" as const} : {}), ...(row.funding_source ? { funding: { source: row.funding_source,
      reservedCredits: row.funding_source === "credits" && row.billing_state === "reserved" ? Number(row.estimated_credits) : 0,
      chargedCredits: row.funding_source === "credits" && row.billing_state === "charged" ? Number(row.estimated_credits) : 0 } } : {}) }, assets,
    design: row.usable && row.task_id && row.task_version && row.identity_sha256 ? { taskId: row.task_id, taskVersion: row.task_version, identitySha256: row.identity_sha256 } : null,
    ...(tryOn ? { tryOn: { modelId: tryOn.modelId, items: tryOn.items, scene: tryOn.scene } } : {}) };
}
export function createPostgresAgentAppTaskRepository(database: Database, operationsEnabled = false): AgentAppTaskRepository {
  const scoped = (tx: QueryExecutor): Database => ({ query: (sql, p) => tx.query(sql, p), run: fn => fn(tx), health: () => database.health(), close: async () => {} });
  type ObservationRow = Row & { created_at: Date; observed_at: Date; runtime_task_id: string | null };
  const isolatedWeb = () => isIsolatedAgentDatabase(database) && !isAgentSchedulerDatabase(database);
  async function ownedTask(ownerId: string, generationId: string) {
    return database.run(async tx => {
      await tx.query("select set_config('app.account_id',$1,true)", [privateResultId(ownerId)]);
      return (await tx.query<ObservationRow>("select * from ido_designer_web.task_read($1::uuid)", [privateResultId(generationId)])).rows[0];
    });
  }
  return {
    async observe(user, id) {
      // One MVCC statement binds public delivery facts to the owned submission.
      // Neither request_body nor upstream result/image payloads are read here.
      const row = isolatedWeb() ? await ownedTask(user,id) : (await database.query<ObservationRow>(`select v.*,clock_timestamp() observed_at,b.task_id runtime_task_id
       from (${await viewSql(database, false)}) v left join lateral (
        select task_id from ai_agent_submissions where v.agent='creative' and generation_id=v.generation_id
         and user_id=v.user_id and project_id=v.project_id and scope_hash=v.scope_hash and state='bound'
        union all
        select task_id from ai_display_agent_submissions where v.agent='display' and generation_id=v.generation_id
         and user_id=v.user_id and project_id=v.project_id and scope_hash=v.scope_hash and state='bound'
       ) b on true where v.user_id=$1::uuid and v.generation_id=$2::uuid`, [privateResultId(user), privateResultId(id)])).rows[0];
      return row ? { item: publicView({ ...row, job_input: undefined }), admittedAt: row.created_at.toISOString(), observedAt: row.observed_at.toISOString(),
        binding: row.runtime_task_id ? { userId: row.user_id, projectId: row.project_id, taskId: row.runtime_task_id, scopeHash: row.scope_hash } : null } : null;
    },
    displaySource: (user, id) => readAgentDisplaySource(database, user, id),
    async admit(user, command, policy, sourceProof, requireDraft = false) {
      const userId = privateResultId(user);
      const intent=command.input.display_agent;
      if(isSpecialistWeb(database) && command.agent==="display" && isTryOnIntent(intent)){
        return admitSpecialist(database,userId,command,policy,requireDraft,async tx=>{
          const sources=await captureTryOnSources(tx,userId,intent.items);
          assertDisplaySourceProof(sources,sourceProof);
          return sources.map(s=>s.snapshotJson);
        });
      }
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-generation:${command.id}`]);
        // Admission locks credits before the profile below; do not invert the supervisor's lock order here.
        if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active'", [userId])).rows.length) throw agentAppError("AI_AGENT_APP_UNAVAILABLE", 404);
        const prior = (await tx.query<Row>("select * from ai_agent_app_tasks where generation_id=$1::uuid", [command.id])).rows[0];
        if (prior) {
          if (prior.user_id !== userId || prior.agent !== command.agent || prior.request_fingerprint !== command.fingerprint) throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
          return { id: command.id, replayed: true };
        }
        await assertAdmissionDraft(tx, userId, command.id, command.fingerprint, requireDraft);
        if (command.expectedPriceVersion !== policy.priceVersion) throw agentAppError("AI_AGENT_APP_PRICE_CHANGED", 409);
        await tx.query(`insert into ai_agent_app_prices(agent,scope_hash,price_version,credits,provider,model,undelivered_policy)
         values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [command.agent, policy.scopeHash, policy.priceVersion, policy.credits, policy.provider, policy.model, policy.undeliveredPolicy]);
        if (!(await tx.query(`select 1 from ai_agent_app_prices where agent=$1 and scope_hash=$2 and price_version=$3
         and credits=$4 and provider=$5 and model=$6 and undelivered_policy=$7`, [command.agent, policy.scopeHash, policy.priceVersion, policy.credits, policy.provider, policy.model, policy.undeliveredPolicy])).rows.length)
          throw agentAppError("AI_AGENT_PRICE_POLICY_CONFLICT", 409);
        if ((await tx.query("select id from ai_generation_jobs where id=$1::uuid", [command.id])).rows.length) throw agentAppError("AI_AGENT_APP_IDEMPOTENCY_CONFLICT", 409);
        let tryOnSources: readonly TryOnResolvedSource[] | null = null;
        if (command.agent === "display" && isTryOnIntent(command.input.display_agent)) {
          tryOnSources = await captureTryOnSources(tx, userId, command.input.display_agent.items);
          assertDisplaySourceProof(tryOnSources, sourceProof);
        } else if (command.agent === "display") {
          const intent = command.input.display_agent as { selection: { confirmationId: string; sourceTaskId: string; sourceTaskVersion: number; identityFingerprintSha256: string } };
          const choice = intent.selection;
          const valid = await tx.query(`select c.id from ai_design_confirmations c join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
           join ${await savedWorkReadTable(tx)} r on r.generation_id=s.generation_id and r.user_id=s.user_id join ai_generation_jobs j on j.id=s.generation_id
           where c.id=$1::uuid and c.user_id=$2::uuid and s.project_id=$3::uuid and s.task_id=$4::uuid and s.task_version=$5 and s.identity_sha256=$6
            and r.state='active' and r.expires_at>clock_timestamp() and r.sha256=s.asset_sha256 and j.status='completed' and j.storage_path=r.object_key
            and j.image_url='/api/ai/private-results/'||j.id::text||'/content' for share of c,s,r,j`,
          [choice.confirmationId, userId, command.projectId, choice.sourceTaskId, choice.sourceTaskVersion, choice.identityFingerprintSha256]);
          if (!valid.rows.length) throw agentAppError("AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE", 404);
        }
        // Scan the normalized user text, never a client-supplied safety decision or price.
        const safety = assessGenerationSafety(command.input);
        if (safety.decision !== "allow") {
          console.warn(JSON.stringify(agentAdmissionDiagnostic(command.id, command.input)));
          throw agentAppError("AI_AGENT_INPUT_REVIEW_REQUIRED", 422);
        }
        if(operationsEnabled)await assertGenerationOperations(tx);
        await createPostgresAiGenerationRepository(scoped(tx)).admit(userId, { id: command.id, kind: command.agent === "creative" ? "product" : "scene",
          prompt: JSON.stringify(command.input), input: command.input, fingerprint: command.fingerprint, priceVersion: policy.priceVersion,
          estimatedCredits: policy.credits, provider: policy.provider, model: policy.model, mode: "live", safety });
        await tx.query("update ai_generation_jobs set project_id=$2::uuid where id=$1::uuid", [command.id, command.projectId]);
        await tx.query(`with stamp as materialized (select clock_timestamp() at)
         insert into ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,created_at,dispatch_expires_at,undelivered_policy)
         select $1::uuid,$2::uuid,$3::uuid,$4,$5,$6,at,at+$7*interval '1 second',$8 from stamp`,
          [command.id, userId, command.projectId, command.agent, policy.scopeHash, command.fingerprint, policy.dispatchTtlSeconds, policy.undeliveredPolicy]);
        if (tryOnSources) for (const [position, source] of tryOnSources.entries()) await tx.query(`insert into ai_try_on_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
          values($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7::uuid,$8)`, [command.id, userId, position, source.source, source.id, source.slot, source.garmentKey, source.snapshotJson]);
        return { id: command.id, replayed: false };
      });
    },
    async find(user, id) {
      const row = isolatedWeb() ? await ownedTask(user,id) : (await database.query<Row>(`${await viewSql(database)} where a.user_id=$1::uuid and a.generation_id=$2::uuid`, [privateResultId(user), privateResultId(id)])).rows[0];
      return row ? publicView(row) : null;
    },
    async list(user, project) {
      return (await database.query<Row>(`${await viewSql(database)} where a.user_id=$1::uuid and a.project_id=$2::uuid order by a.created_at desc,a.generation_id desc limit 50`, [privateResultId(user), privateResultId(project)])).rows.map(publicView);
    },
    async history(user, input) {
      const userId = privateResultId(user), query = captureAgentAppHistoryQuery(input);
      if (isolatedWeb()) {
        return database.run(async tx => {
          await tx.query("select set_config('app.account_id',$1,true)",[userId]);
          const params = [query.projectId ?? null, query.creative === "confirmed", query.after ?? null];
          const eligible = `from ido_designer_web.mobile_history_index
            where ($1::uuid is null or project_id=$1::uuid) and (not $2::boolean or in_confirmed_history)`;
          if (query.after && !(await tx.query(`select generation_id ${eligible} and generation_id=$3::uuid`,params)).rows.length)
            throw agentAppError("AI_AGENT_HISTORY_CURSOR_UNAVAILABLE",404);
          const rows = (await tx.query<Row>(`with page as materialized (
            select generation_id,created_at ${eligible}
              and ($3::uuid is null or (created_at,generation_id)<(
                select mark.created_at,mark.generation_id from ido_designer_web.mobile_history_index mark
                where mark.generation_id=$3::uuid and ($1::uuid is null or mark.project_id=$1::uuid)
                  and (not $2::boolean or mark.in_confirmed_history)))
            order by created_at desc,generation_id desc limit $4)
            select task.* from page cross join lateral ido_designer_web.task_read(page.generation_id) task
            order by page.created_at desc,page.generation_id desc`,[...params,AGENT_HISTORY_PAGE_SIZE+1])).rows;
          const items=rows.slice(0,AGENT_HISTORY_PAGE_SIZE).map(publicView);
          return {items,nextAfter:rows.length>AGENT_HISTORY_PAGE_SIZE?items.at(-1)!.id:null};
        });
      }
      const parameters = [userId, query.projectId ?? null, query.after ?? null];
      // Display recovery still needs its own pending/completed tasks. Only creative
      // entries are narrowed to explicit user saves; generation history stays intact.
      const creativeFilter = query.creative === "confirmed" ? `and (a.agent<>'creative' or exists(
        select 1 from ai_design_confirmations saved where saved.generation_id=a.generation_id and saved.user_id=a.user_id))` : "";
      if (query.after && !(await database.query(`select a.generation_id from ai_agent_app_tasks a
        join profiles owner on owner.id=a.user_id and owner.account_status='active'
        where a.user_id=$1::uuid and ($2::uuid is null or a.project_id=$2::uuid) and a.generation_id=$3::uuid ${creativeFilter}`, parameters)).rows.length)
        throw agentAppError("AI_AGENT_HISTORY_CURSOR_UNAVAILABLE", 404);
      // Compare in PostgreSQL so sub-millisecond timestamps survive pagination unchanged.
      // Admission time is immutable; progress updates cannot move an item between pages.
      const rows = (await database.query<Row>(`${await viewSql(database)}
        where a.user_id=$1::uuid and ($2::uuid is null or a.project_id=$2::uuid) ${creativeFilter}
          and ($3::uuid is null or (a.created_at,a.generation_id) < (
            select cursor.created_at,cursor.generation_id from ai_agent_app_tasks cursor
            where cursor.generation_id=$3::uuid and cursor.user_id=$1::uuid))
        order by a.created_at desc,a.generation_id desc limit $4`, [...parameters, AGENT_HISTORY_PAGE_SIZE + 1])).rows;
      const items = rows.slice(0, AGENT_HISTORY_PAGE_SIZE).map(publicView);
      return { items, nextAfter: rows.length > AGENT_HISTORY_PAGE_SIZE ? items.at(-1)!.id : null };
    },
    ...(isAgentSchedulerDatabase(database) ? { async claimedTerminalState(claim: AgentAppClaim) {
      const result = await database.query<{state: "cancelled" | "failed" | null}>(
        "select ido_agent_jobs.terminal_state($1,$2,$3,$4,$5,$6) as state",
        [claim.fence.generationId, claim.fence.userId, claim.agent, claim.scopeHash, claim.fence.workerId, claim.fence.attemptCount]);
      return result.rows[0]?.state ?? null;
    } } : {}),
    async claim(agent, scope, worker, seconds) {
      const scopeHash = requireAgentScope(scope), workerId = requireAiWorkerId(worker), leaseSeconds = requireAiGenerationLeaseSeconds(seconds);
      if (agent !== "creative" && agent !== "display") throw agentAppError();
      if (isAgentSchedulerDatabase(database)) {
        const result = await database.query("select * from ido_agent_jobs.claim($1,$2,$3,$4)", [agent, scopeHash, workerId, leaseSeconds]);
        if (!result.rows.length) return null;
        const job = generationJobFromRow(result.rows[0]!);
        return {agent, scopeHash, job, fence: {generationId: job.id, userId: job.user_id, attemptCount: job.attempt_count, workerId}};
      }
      const candidates = await database.query<{ generation_id: string; user_id: string }>(`select a.generation_id,a.user_id from ai_agent_app_tasks a
       join ai_generation_jobs j on j.id=a.generation_id join profiles owner on owner.id=a.user_id and owner.account_status='active'
       where a.agent=$1 and a.scope_hash=$2 and a.next_check_at<=clock_timestamp()
        and (a.reason is null or a.reason not in ('AI_AGENT_UPSTREAM_FAILED','AI_AGENT_INPUT_REVIEW_REQUIRED','AI_AGENT_CONTENT_REVIEW_REQUIRED'))
        and not exists(select 1 from ai_display_result_reviews r where r.generation_id=j.id)
        and not exists(select 1 from ai_agent_app_failures f where f.generation_id=j.id)
        and not exists(select 1 from ai_private_results r where r.generation_id=j.id and (r.state='revoked' or r.expires_at<=clock_timestamp()))
        and (j.status='queued' and j.available_at<=clock_timestamp() or j.status='processing' and j.lease_until<=clock_timestamp()
         or j.status='completed' and a.agent='creative' and not exists(select 1 from ai_confirmed_design_sources s where s.generation_id=j.id))
       order by a.next_check_at,a.generation_id limit 25`, [agent, scopeHash]);
      for (const candidate of candidates.rows) {
        const claimed = await database.run(async tx => {
          if (!(await tx.query<{ ok: boolean }>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) ok", [`ai-private-result:${candidate.generation_id}`])).rows[0]?.ok) return null;
          if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [candidate.user_id])).rows.length) return null;
          if (!(await tx.query("select id from ai_generation_jobs where id=$1::uuid for update skip locked", [candidate.generation_id])).rows.length) return null;
          const row = (await tx.query(`select a.generation_id from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id
           where a.generation_id=$1::uuid and a.agent=$2 and a.scope_hash=$3 and a.next_check_at<=clock_timestamp()
            and (j.status='queued' and j.available_at<=clock_timestamp() or j.status='processing' and j.lease_until<=clock_timestamp()
             or j.status='completed' and a.agent='creative' and not exists(select 1 from ai_confirmed_design_sources s where s.generation_id=j.id))
            and not exists(select 1 from ai_display_result_reviews r where r.generation_id=j.id)
            and not exists(select 1 from ai_agent_app_failures f where f.generation_id=j.id)
            and not exists(select 1 from ai_private_results r where r.generation_id=j.id and (r.state='revoked' or r.expires_at<=clock_timestamp()))
            and (a.reason is null or a.reason not in ('AI_AGENT_UPSTREAM_FAILED','AI_AGENT_INPUT_REVIEW_REQUIRED','AI_AGENT_CONTENT_REVIEW_REQUIRED')) for update of a`, [candidate.generation_id, agent, scopeHash])).rows[0];
          if (!row) return null;
          const repository = createPostgresAiGenerationRepository(scoped(tx)), job = (await repository.findJob(candidate.user_id, candidate.generation_id))!;
          await tx.query("update ai_agent_app_tasks set claim_worker=$2,next_check_at=clock_timestamp()+$3*interval '1 second' where generation_id=$1::uuid", [job.id, workerId, leaseSeconds]);
          if (job.status !== "completed") {
            await tx.query(`update ai_generation_jobs set status='processing',attempt_count=case when status='queued' then attempt_count+1 else attempt_count end,
             lease_owner=$2,lease_until=clock_timestamp()+$3*interval '1 second',started_at=coalesce(started_at,clock_timestamp()),updated_at=clock_timestamp() where id=$1::uuid`, [job.id, workerId, leaseSeconds]);
            if (job.status === "queued") await tx.query(`insert into ai_generation_cost_events(generation_id,user_id,attempt_count,provider,model,status,estimated_cost_micros)
             values($1::uuid,$2::uuid,1,$3,$4,'started',$5)`, [job.id, job.user_id, job.provider, job.model, job.estimated_credits * 1000]);
          }
          const current = (await repository.findJob(job.user_id, job.id))!;
          return { agent, scopeHash, job: current, fence: { generationId: current.id, userId: current.user_id, attemptCount: current.attempt_count, workerId } };
        });
        if (claimed) return claimed;
      }
      return null;
    },
    async defer(claim, reason, seconds) {
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 300) throw agentAppError();
      if (isAgentSchedulerDatabase(database)) {
        const f = claim.fence;
        const result = await database.query<{done: boolean}>("select ido_agent_jobs.defer_task($1,$2,$3,$4,$5,$6,$7,$8) as done",
          [f.generationId, f.userId, claim.agent, claim.scopeHash, f.workerId, f.attemptCount, reason, seconds]);
        if (!result.rows[0]?.done) throw agentAppError("AI_AGENT_APP_CLAIM_LOST", 409);
        return;
      }
      await database.run(async tx => {
        await tx.query("select id from ai_generation_jobs where id=$1::uuid for update", [claim.job.id]);
        const updated = await tx.query(`update ai_agent_app_tasks set reason=$3,next_check_at=clock_timestamp()+$4*interval '1 second'
         where generation_id=$1::uuid and user_id=$5::uuid and claim_worker=$2
          and not exists(select 1 from ai_agent_app_terminations t where t.generation_id=$1::uuid) returning generation_id`, [claim.job.id, claim.fence.workerId, reason, seconds, claim.job.user_id]);
        if (!updated.rows.length) throw agentAppError("AI_AGENT_APP_CLAIM_LOST", 409);
        await tx.query("update ai_generation_jobs set lease_until=clock_timestamp(),updated_at=clock_timestamp() where id=$1::uuid and status='processing' and lease_owner=$2", [claim.job.id, claim.fence.workerId]);
      });
    },
  };
}
