import { generationGuidanceMessageId, generationGuidanceRecords, preflightGuide, withGenerationGuidance } from "../../context/designer-generation-preflight.ts";
import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import { rememberExperienceRefusal, experienceRefusalTime } from "./ai-experience-runtime.ts";
import { requireMaterialAccess } from "./creative-material-repository.ts";
import { materialIds } from "../../context/creative-material.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { normalizeAiGuideResult, type AiGuideInput, type AiGuideResult } from "../../context/ai-guide.ts";
import { captureDesignerCreate, captureDesignerGenerate, captureDesignerTurn, designerError, designerFingerprint,
  type DesignerAllowance, type DesignerClaim, type DesignerSession, type DesignerTemplate, type DesignerGenerationIntent } from "../../context/designer-session.ts";
import type { AgentAppCommand } from "../../context/agent-app-task.ts";
import { runDesignerContinuation } from "./designer-worker-admission.ts";
import { generateForConsumer } from "./designer-consumer-generation.ts";
import { recordConsumerAiQuotaAlertBestEffort } from "./trust-governance-guards.ts";
import {composeDesignerDialogue,enqueueConsumerDialogue} from "./designer-consumer-dialogue.ts";
import { prepareDesignerDecision } from "./designer-continuation-input.ts";
import { resolveProductVariantSelection, type ProductVariantSpecRow } from "../../context/product-variant-matching.ts";
import { designerGenerationProductType } from "../../context/designer-product-type.ts";

import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";

import { reserveAiOperation } from "./ai-operations-repository.ts";
import { verifyAiOperationsSchema } from "./ai-operations-schema.ts";
import { verifyDesignerGenerationSchema } from "./designer-generation-schema.ts";
import { requireAgentScope } from "../../context/creative-agent-submission.ts";

import { manufacturingConstraintsFromRow, readManufacturingConstraints, type ManufacturingSourceRow } from "./manufacturing-constraints-repository.ts";
import { isAgentSchedulerDatabase } from "../../candidates/agent-scheduler-binding.ts";

type SessionRow = { id: string; user_id: string; create_fingerprint: string; template: DesignerTemplate; attributes: Record<string,string>;
  version: number; design: AiGuideResult | null; updated_at: Date };
type TurnRow = { id: string; user_id: string; session_id: string; expected_version: number; fingerprint: string; message: string;
  attributes: Record<string,string>; input: AiGuideInput; state: DesignerSession["status"] | "completed"; result: AiGuideResult | null;
  failure_code: string | null; claim_token: string; created_at: Date; finished_at: Date | null };
type IntentRow = { id: string; user_id: string; session_id: string; expected_version: number; expected_price_version: string;
  state: DesignerGenerationIntent["state"]; failure_code: string | null; task_id: string | null };
const terminalGenerationRefusals = new Set(["AI_DESIGNER_GENERATION_DISABLED", "AI_DESIGNER_RESPONSE_INVALID", "AI_OPERATIONS_PAUSED", "AI_OPERATIONS_UNAVAILABLE"]);
export function createPostgresDesignerRepository(database: Database, operationsEnabled = false, generationFlowEnabled = false) {
  const standalone = isAgentSchedulerDatabase(database);
  const ordinaryWeb=process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"&&!standalone;
  if(standalone && !operationsEnabled)throw designerError("OPERATIONS_REQUIRED",503);
  async function actor(tx: QueryExecutor, user: string) {
    // Match quota/suspension and image admission: credit row before profile row.
    await ensureAiCreditAccount(tx,user);
    await tx.query("select user_id from ai_credit_accounts where user_id=$1::uuid for update", [user]);
    if (!(await tx.query("select id from profiles where id=$1::uuid and account_status='active' for share", [user])).rows.length) throw designerError("NOT_FOUND",404);
  }
  async function session(tx: QueryExecutor, user: string, id: string): Promise<SessionRow> {
    await actor(tx,user);
    const row=(await tx.query<SessionRow>("select * from ai_designer_sessions where id=$1::uuid and user_id=$2::uuid for update",[id,user])).rows[0];
    if (!row) throw designerError("NOT_FOUND",404); return row;
  }
  async function webActor(tx:QueryExecutor,user:string){
    await tx.query("select set_config('app.account_id',$1,true)",[user]);
    if((await tx.query<{actor:string|null}>("select ido_designer_web.actor() actor")).rows[0]?.actor!==user)throw designerError("NOT_FOUND",404);
  }
  async function webSession(tx:QueryExecutor,user:string,id:string){
    const row=(await tx.query<SessionRow>("select * from ido_designer_web.sessions where id=$1::uuid and user_id=$2::uuid",[id,user])).rows[0];
    if(!row)throw designerError("NOT_FOUND",404);
    return row;
  }
  async function view(tx: QueryExecutor, row: SessionRow, limited=false): Promise<DesignerSession> {
    // A turn can emit two messages. Keep the existing mobile contract's 200-message bound;
    // older turns stay in the database and do not impose an admission quota.
    const turnsTable=limited?"ido_designer_web.turns":"ai_designer_turns";
    const generationsTable=limited?"ido_designer_web.generations":"ai_designer_generations";
    const intentsTable=limited?"ido_designer_web.intents":"designer_generation.intents";
    const turns=(await tx.query<TurnRow>(`select * from (select * from ${turnsTable} where session_id=$1::uuid and user_id=$2::uuid order by created_at desc,id desc limit 100) recent order by created_at,id`,[row.id,row.user_id])).rows;
    const latest=turns.at(-1), generation=(await tx.query<{id:string;session_version:number}>(`select id,session_version from ${generationsTable} where session_id=$1::uuid and user_id=$2::uuid order by created_at desc,id desc limit 1`,[row.id,row.user_id])).rows[0];
    const intent=generationFlowEnabled&&latest?(await tx.query<IntentRow>(`select * from ${intentsTable} where id=$1::uuid and user_id=$2::uuid and session_id=$3::uuid`,[latest.id,row.user_id,row.id])).rows[0]:undefined;
    const retry=async(intentId:string)=>limited?(await tx.query<{at:Date|null}>("select ido_designer_web.retry_time($1) at",[intentId])).rows[0]?.at?.toISOString()??null:experienceRefusalTime(tx,row.user_id,intentId);
    const guidanceMessages=generationGuidanceRecords(row.design).map(record=>({id:generationGuidanceMessageId(record.requestId),role:"assistant" as const,content:record.content,createdAt:record.createdAt}));
    const messages=[...turns.flatMap(turn=>[ {id:turn.id,role:"user" as const,content:turn.message,createdAt:turn.created_at.toISOString()},
      ...(turn.state==="completed"&&turn.result ? [{id:`${turn.id}:assistant`,role:"assistant" as const,
        content:turn.result.reply+(turn.result.nextQuestion&&!turn.result.reply.includes(turn.result.nextQuestion)?`\n${turn.result.nextQuestion}`:""),createdAt:turn.finished_at!.toISOString()}] : []) ]),...guidanceMessages]
      .sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id)).slice(-200);
    return { id:row.id,projectId:row.id,template:row.template,attributes:row.attributes,version:row.version,
      status:!latest || latest.state==="completed" ? "idle" : latest.state as DesignerSession["status"],
      messages,
      design:row.design?normalizeAiGuideResult(row.design):null,failureCode:latest?.failure_code??null,updatedAt:row.updated_at.toISOString(),
      latestGeneration:generation?{id:generation.id,sessionVersion:generation.session_version}:null,
      ...(generationFlowEnabled?{generationContinuationEnabled:true,generationIntent:intent?{id:intent.id,state:intent.state,failureCode:intent.failure_code,taskId:intent.task_id,...(["AI_EXPERIENCE_LIMIT","AI_EXPERIENCE_RATE_LIMIT"].includes(intent.failure_code??"")?{retryAt:await retry(intent.id)}:{})}:null}:{}) };
  }
  async function resolveTemplate(tx: QueryExecutor, input: ReturnType<typeof captureDesignerCreate>["template"]): Promise<DesignerTemplate> {
    if (!input.productId) return {...input,storeId:null,storeName:null};
    const row=(await tx.query<{id:string;name:string;category:string;store_id:string;store_name:string}>(`select product.id,product.name,product.category,product.store_id,store.name store_name
      from products product join stores store on store.id=product.store_id where product.id=$1::uuid and product.status='active' and product.customizable
      and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
      ${productPolicyAuthorityPredicate} for share of product,store`,[input.productId])).rows[0];
    if (!row) throw designerError("PRODUCT_UNAVAILABLE",404);
    return {id:input.id,title:row.name,productType:row.category||"product",productId:row.id,storeId:row.store_id,storeName:row.store_name};
  }
  const repository={
    async create(user: string, input: ReturnType<typeof captureDesignerCreate>) {
      const fingerprint=designerFingerprint(input);
      return database.run(async tx=>{
        if(ordinaryWeb){
          await webActor(tx,user);
          let status:string|undefined;
          try{status=(await tx.query<{status:string}>("select ido_designer_web.open_session($1,$2,$3::jsonb,$4::jsonb) status",[input.idempotencyKey,fingerprint,JSON.stringify(input.template),JSON.stringify(input.attributes)])).rows[0]?.status;}
          catch(error){
            const e=error as {code?:string;message?:string};
            if(e.code!=="P0001")throw error;
            if(e.message==="AI_DESIGNER_IDEMPOTENCY_CONFLICT")throw designerError("IDEMPOTENCY_CONFLICT");
            if(e.message==="AI_DESIGNER_PRODUCT_UNAVAILABLE")throw designerError("PRODUCT_UNAVAILABLE",404);
            if(e.message==="AI_DESIGNER_NOT_FOUND")throw designerError("NOT_FOUND",404);
            throw error;
          }
          if(status!=="created"&&status!=="replayed")throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
          return {item:await view(tx,await webSession(tx,user,input.idempotencyKey),true),replayed:status==="replayed"};
        }
        await actor(tx,user);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`designer-create:${input.idempotencyKey}`]);
        const prior=(await tx.query<SessionRow>("select * from ai_designer_sessions where id=$1::uuid",[input.idempotencyKey])).rows[0];
        if(prior) {if(prior.user_id!==user||prior.create_fingerprint!==fingerprint)throw designerError("IDEMPOTENCY_CONFLICT");return{item:await view(tx,await session(tx,user,prior.id)),replayed:true};}
        const template=await resolveTemplate(tx,input.template);
        const row=(await tx.query<SessionRow>(`insert into ai_designer_sessions(id,user_id,create_fingerprint,template_id,template,attributes)
          values($1::uuid,$2::uuid,$3,$4,$5::jsonb,$6::jsonb) returning *`,[input.idempotencyKey,user,fingerprint,template.id,JSON.stringify(template),JSON.stringify(input.attributes)])).rows[0]!;
        return {item:await view(tx,row),replayed:false};
      });
    },
    get(user:string,id:string) {return database.run(async tx=>{
      if(ordinaryWeb){await webActor(tx,user);return view(tx,await webSession(tx,user,id),true);}
      return view(tx,await session(tx,user,id));
    });},
    latest(user:string,templateId:string) {return database.run(async tx=>{
      if(ordinaryWeb){await webActor(tx,user);
        const row=(await tx.query<SessionRow>("select * from ido_designer_web.sessions where user_id=$1 and template_id=$2 order by updated_at desc,id desc limit 1",[user,templateId])).rows[0];
        return {item:row?await view(tx,row,true):null};
      }
      await actor(tx,user);
      const row=(await tx.query<SessionRow>("select * from ai_designer_sessions where user_id=$1::uuid and template_id=$2 order by updated_at desc,id desc limit 1 for update",[user,templateId])).rows[0];
      return {item:row?await view(tx,row):null};
    });},
    async enqueue(user:string,id:string,input:ReturnType<typeof captureDesignerTurn>,policy:DesignerAllowance,provider:string,model:string,generationScope:string) {
      if(input.generation&&!generationFlowEnabled)throw designerError("GENERATION_FLOW_UNAVAILABLE",503);
      const fingerprint=designerFingerprint({sessionId:id,...input});
      return database.run(async tx=>{
        if(generationFlowEnabled)await verifyDesignerGenerationSchema(tx);
        if(ordinaryWeb){
          if(!operationsEnabled)throw designerError("OPERATIONS_REQUIRED",503);
          await webActor(tx,user);
          const replayed=await enqueueConsumerDialogue(tx,id,input,fingerprint,policy,provider,model,requireAgentScope(generationScope));
          return {item:await view(tx,await webSession(tx,user,id),true),replayed};
        }
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`designer-turn:${input.idempotencyKey}`]);
        const row=await session(tx,user,id);
        const prior=(await tx.query<TurnRow>("select * from ai_designer_turns where id=$1::uuid",[input.idempotencyKey])).rows[0];
        if(prior) {if(prior.user_id!==user||prior.session_id!==id||prior.fingerprint!==fingerprint)throw designerError("IDEMPOTENCY_CONFLICT");return{item:await view(tx,row),replayed:true};}
        if(row.version!==input.expectedVersion)throw designerError("VERSION_CONFLICT");
        if(generationFlowEnabled&&(await tx.query("select id from designer_generation.intents where session_id=$1::uuid and user_id=$2::uuid and state='pending'",[id,user])).rows.length)throw designerError("GENERATION_PENDING");
        const history=(await tx.query<TurnRow>("select * from (select * from ai_designer_turns where session_id=$1::uuid order by created_at desc,id desc limit 200) recent order by created_at,id",[id])).rows;
        if(history.some(turn=>["queued","running","outcome_unknown"].includes(turn.state)))throw designerError("TURN_PENDING");
        if(!operationsEnabled&&history.length>=40)throw designerError("SESSION_LIMIT",429);
        // Serialize both global and per-user reservations. A queued/unknown call still consumes its cap.
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`designer-user:${user}`]);
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`designer-allowance:${policy.id}`]);
        const rate=(await tx.query<{recent_min:number;recent_day:number}>(
          `select count(*) filter (where created_at >= clock_timestamp() - interval '1 minute')::integer as recent_min,
                  count(*)::integer as recent_day
           from ai_designer_turns
           where user_id=$1::uuid and created_at >= clock_timestamp() - interval '24 hours'`,
          [user],
        )).rows[0];
        if(Number(rate?.recent_min??0)>=15 || Number(rate?.recent_day??0)>=200){
          throw Object.assign(new Error("对话过于频繁，请稍后再试"),{code:"AI_DIALOGUE_RATE_LIMITED",statusCode:429,expose:true});
        }
        if (operationsEnabled) {
          await verifyAiOperationsSchema(tx);
          // Keep the old row as the journal's immutable scope identity; never renew it or reset counters.
          if (!(await tx.query("select id from ai_designer_allowances where id=$1",[policy.id])).rows.length) throw designerError("ALLOWANCE_INVALID",503);
          await reserveAiOperation(tx,"dialogue",policy.id,designerFingerprint({provider,model}),input.idempotencyKey,fingerprint);
        } else {
        await tx.query(`insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit) values($1,$2,$3::timestamptz,$4) on conflict do nothing`,[policy.id,policy.maximumCalls,policy.expiresAt,policy.dailyUserLimit]);
        const allowed=(await tx.query(`update ai_designer_allowances set used_calls=used_calls+1 where id=$1 and maximum_calls=$2 and expires_at=$3::timestamptz
          and daily_user_limit=$4 and expires_at>clock_timestamp() and used_calls<maximum_calls
          and (select count(*) from ai_designer_turns where user_id=$5::uuid and created_at>=date_trunc('day',clock_timestamp()))<$4 returning id`,[policy.id,policy.maximumCalls,policy.expiresAt,policy.dailyUserLimit,user])).rows.length;
        if(!allowed)throw designerError("ALLOWANCE_EXHAUSTED",429);
        }
        for (const materialId of input.referenceMaterialIds ?? []) {
          const material=await requireMaterialAccess(tx,user,materialId);
          if(!material.contentType.startsWith("image/"))throw designerError("REFERENCE_TYPE_INVALID",400);
        }
        // Snapshot the product's effective manufacturing constraints with the turn: the designer
        // and the later generation command see exactly the same producible boundary.
        const constraints=await readManufacturingConstraints(tx,row.template.productId);
        const guideInput=composeDesignerDialogue(row,input,history.filter(turn=>turn.state==="completed"&&turn.result)
          .slice(-5).map(turn=>({message:turn.message,reply:turn.result!.reply})),constraints);
        await tx.query(`insert into ai_designer_turns(id,user_id,session_id,expected_version,fingerprint,message,attributes,input,allowance_id,provider,model,state)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,'queued')`,[input.idempotencyKey,user,id,row.version,fingerprint,input.message,JSON.stringify(input.attributes),JSON.stringify(guideInput),policy.id,provider,model]);
        if(input.generation)await tx.query(`insert into designer_generation.intents(id,user_id,session_id,expected_version,expected_price_version,scope_hash)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)`,[input.idempotencyKey,user,id,row.version,input.generation.expectedPriceVersion,requireAgentScope(generationScope)]);
        const updated=(await tx.query<SessionRow>("update ai_designer_sessions set attributes=$3::jsonb,updated_at=clock_timestamp() where id=$1::uuid and user_id=$2::uuid returning *",[id,user,JSON.stringify(input.attributes)])).rows[0]!;
        return {item:await view(tx,updated),replayed:false};
      });
    },
    async claim(policy:DesignerAllowance,provider:string,model:string):Promise<DesignerClaim|null> {
      if(standalone){
        const row=(await database.query<Pick<TurnRow,"id"|"user_id"|"session_id"|"expected_version"|"input"|"claim_token">>(
          "select * from ido_agent_runtime.designer_claim($1,$2,$3,$4)",
          [policy.id,provider,model,designerFingerprint({provider,model})])).rows[0];
        return row?{id:row.id,userId:row.user_id,sessionId:row.session_id,version:row.expected_version,input:row.input,claimToken:row.claim_token}:null;
      }
      return database.run(async tx=>{
        if (operationsEnabled) {
          await verifyAiOperationsSchema(tx);
          // Same lock order as budget admission/settings. Pausing prevents new provider dispatches,
          // including previously queued reservations; in-flight calls retain their receipt authority.
          const settings=(await tx.query("select enabled from ai_operations.settings where singleton=true for share")).rows[0];
          if(settings?.enabled!==true)return null;
        }
        const admission = operationsEnabled
          ? "join ai_operations.calls c on c.capability='dialogue' and c.intent=t.id::text and c.scope=t.allowance_id and c.fingerprint=t.fingerprint join ai_operations.bindings b on b.capability=c.capability and b.scope=c.scope and b.policy_sha256=c.policy_sha256 and b.policy_sha256=$4"
          : "join ai_designer_allowances a on a.id=t.allowance_id and a.expires_at>clock_timestamp()";
        const row=(await tx.query<TurnRow>(`select t.* from ai_designer_turns t join profiles p on p.id=t.user_id and p.account_status='active'
          ${admission}
          where t.state='queued' and t.allowance_id=$1 and t.provider=$2 and t.model=$3 order by t.created_at,t.id for update of t skip locked limit 1`,[policy.id,provider,model,...(operationsEnabled?[designerFingerprint({provider,model})]:[])])).rows[0];
        if(!row)return null;
        const token=randomUUID();
        await tx.query("update ai_designer_turns set state='running',claim_token=$2::uuid,started_at=clock_timestamp() where id=$1::uuid",[row.id,token]);
        return{id:row.id,userId:row.user_id,sessionId:row.session_id,version:row.expected_version,input:row.input,claimToken:token};
      });
    },
    async finish(claim:DesignerClaim,result:AiGuideResult) {
      return database.run(async tx=>{
        const limited = standalone ? (await tx.query<{version:number;design:SessionRow["design"];manufacturing:ManufacturingSourceRow|null}>(
          "select * from ido_agent_runtime.designer_finish_context($1::uuid,$2::uuid)",[claim.id,claim.claimToken])).rows[0] : undefined;
        if(standalone && !limited)throw designerError("TURN_RECEIPT_CONFLICT");
        const legacy = limited ? undefined : await session(tx,claim.userId,claim.sessionId);
        const row=limited??legacy!;
        if(row.version!==claim.version)throw designerError("VERSION_CONFLICT");
        const constraints=limited?manufacturingConstraintsFromRow(limited.manufacturing):await readManufacturingConstraints(tx,legacy!.template.productId);
        const checked=preflightGuide(result,constraints,{manufacturing:claim.input.manufacturing,attributes:claim.input.attributes,productType:claim.input.productType,source:claim.input.source});
        // Keep the real provider result beside deterministic capability guidance;
        // the public normalizer exposes only the valid, actionable dialogue.
        const requiresDirectionChoice=claim.input.directionChoice===true&&result.concepts.length>1&&checked.result.status==="ready_to_generate"&&checked.result.concepts.length<result.concepts.length;
        const storedResult=checked.guidance?{...checked.result,_providerResult:result,_preflightReason:checked.guidance.reason,
          ...(requiresDirectionChoice?{_requiresDirectionChoice:true}:{})}:result;
        const design=withGenerationGuidance(checked.result,generationGuidanceRecords(row.design));
        if(standalone){
          const done=await tx.query<{ok:boolean}>("select ido_agent_runtime.designer_finish($1::uuid,$2::uuid,$3::jsonb,$4::jsonb) ok",
            [claim.id,claim.claimToken,JSON.stringify(storedResult),JSON.stringify(design)]);
          if(done.rows[0]?.ok!==true)throw designerError("TURN_RECEIPT_CONFLICT");
          return;
        }
        const updated=await tx.query(`update ai_designer_turns set state='completed',result=$4::jsonb,finished_at=clock_timestamp()
          where id=$1::uuid and user_id=$2::uuid and claim_token=$3::uuid and state='running' returning id`,[claim.id,claim.userId,claim.claimToken,JSON.stringify(storedResult)]);
        if(!updated.rows.length)throw designerError("TURN_RECEIPT_CONFLICT");
        await tx.query("update ai_designer_sessions set version=version+1,design=$3::jsonb,updated_at=clock_timestamp() where id=$1::uuid and user_id=$2::uuid",[claim.sessionId,claim.userId,JSON.stringify(design)]);
      });
    },
    async fail(claim:DesignerClaim,unknown:boolean) {
      if(standalone){
        await database.query("select ido_agent_runtime.designer_fail($1::uuid,$2::uuid,$3)",[claim.id,claim.claimToken,unknown]);
        return;
      }
      await database.query(`update ai_designer_turns set state=$4,failure_code=$5,finished_at=clock_timestamp()
        where id=$1::uuid and user_id=$2::uuid and claim_token=$3::uuid and state='running'`,[claim.id,claim.userId,claim.claimToken,unknown?"outcome_unknown":"failed",unknown?"AI_DESIGNER_OUTCOME_UNKNOWN":"AI_DESIGNER_RESPONSE_INVALID"]);
    },
    async recover() {
      if(standalone){await database.query("select ido_agent_runtime.designer_recover()");return;}
      // Never requeue a potentially paid call after restart. Expired queued work never calls the model.
      await database.query(`update ai_designer_turns set state='outcome_unknown',failure_code='AI_DESIGNER_OUTCOME_UNKNOWN',finished_at=clock_timestamp()
        where state='running' and started_at<clock_timestamp()-interval '2 minutes'`);
      await database.query(`update ai_designer_turns t set state='failed',failure_code='AI_DESIGNER_ALLOWANCE_EXPIRED',finished_at=clock_timestamp()
        from ai_designer_allowances a where t.allowance_id=a.id and t.state='queued' and a.expires_at<=clock_timestamp()
        ${operationsEnabled?"and not exists(select 1 from ai_operations.calls c where c.capability='dialogue' and c.intent=t.id::text and c.scope=t.allowance_id and c.fingerprint=t.fingerprint)":""}`);
    },
    async continueGeneration(binding:{allowanceId:string;provider:string;model:string;scopeHash:string;generationEnabled?:boolean},admit:(user:string,tx:QueryExecutor,command:AgentAppCommand)=>Promise<{id:string;replayed:boolean}>):Promise<boolean> {
      if(!generationFlowEnabled)return false;
      // Only completed/terminal dialogue is eligible. Taking a continuation never
      // invokes the dialogue model and never replays an uncertain paid call.
      const query = standalone ? "select * from ido_agent_runtime.designer_next_intent($1,$2,$3,$4)" :
        `select i.* from designer_generation.intents i join ai_designer_turns t on t.id=i.id
        join profiles p on p.id=i.user_id and p.account_status='active'
        where i.state='pending' and t.state in ('completed','failed','outcome_unknown')
          and i.scope_hash=$1 and t.allowance_id=$2 and t.provider=$3 and t.model=$4
        order by i.created_at,i.id limit 1`;
      const candidate=(await database.query<Pick<IntentRow,"id"|"user_id"|"session_id">>(query,
        [requireAgentScope(binding.scopeHash),binding.allowanceId,binding.provider,binding.model])).rows[0];
      if(!candidate)return false;
      if(standalone)return database.run(tx=>runDesignerContinuation(tx,candidate,binding.scopeHash,binding.generationEnabled===true));
      return database.run(async tx=>{
        // Match explicit admission's global request lock before account/session locks.
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`designer-generate:${candidate.id}`]);
        const row=await session(tx,candidate.user_id,candidate.session_id);
        const intent=(await tx.query<IntentRow>("select * from designer_generation.intents where id=$1::uuid and state='pending' for update",[candidate.id])).rows[0];
        if(!intent)return false;
        const turn=(await tx.query<TurnRow>("select * from ai_designer_turns where id=$1::uuid and user_id=$2::uuid and session_id=$3::uuid",[intent.id,intent.user_id,intent.session_id])).rows[0];
        const finish=async(state:DesignerGenerationIntent["state"],code:string|null=null,taskId:string|null=null)=>{
          await tx.query("update designer_generation.intents set state=$2,failure_code=$3,task_id=$4::uuid,updated_at=clock_timestamp() where id=$1::uuid and state='pending'",[intent.id,state,code,taskId]);
        };
        if(!turn)throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
        if(turn.state==="failed"||turn.state==="outcome_unknown") {await finish("rejected",turn.failure_code??"AI_DESIGNER_RESPONSE_INVALID");return true;}
        if(turn.state!=="completed")return false;
        if(turn.result?.status==="needs_clarification") {await finish("needs_clarification");return true;}
        // Directions offered for the user to choose (2026-10-20): wait for the pick; the APP then generates that direction.
        if(turn.result?.status==="ready_to_generate"&&((turn.input?.directionChoice===true&&Array.isArray(turn.result.concepts)&&turn.result.concepts.length>=2)
          || ("_requiresDirectionChoice" in turn.result&&turn.result._requiresDirectionChoice===true))) {await finish("needs_clarification");return true;}
        if(row.version!==intent.expected_version+1) {await finish("rejected","AI_DESIGNER_VERSION_CONFLICT");return true;}
        // Nested admission uses this exact transaction. Either credit reservation,
        // job, designer snapshot and intent receipt all commit, or none do. A
        // process crash can therefore retry admission by the same UUID safely.
        const scoped:Database={query:(sql,p)=>tx.query(sql,p),run:work=>work(tx),health:()=>database.health(),close:async()=>{}};
        await tx.query("savepoint designer_generation_admission");
        try {
          const receipt=await createPostgresDesignerRepository(scoped,operationsEnabled).generate(intent.user_id,intent.session_id,{
            idempotencyKey:intent.id,expectedVersion:intent.expected_version+1,expectedPriceVersion:intent.expected_price_version,
          },(transaction,command)=>admit(intent.user_id,transaction,command));
          if("guidanceRequired" in receipt)await finish("needs_clarification");
          else await finish("admitted",null,receipt.id);
          await tx.query("release savepoint designer_generation_admission");
        } catch(cause) {
          await tx.query("rollback to savepoint designer_generation_admission");
          const {code,statusCode}=(cause??{}) as {code?:unknown;statusCode?:unknown};
          // A known refusal means no generation was admitted. Infrastructure or
          // transaction uncertainty leaves the durable intent pending for recovery.
          if(typeof code!=="string"||!/^AI_[A-Z0-9_]+$/u.test(code)
            || !(typeof statusCode==="number"&&statusCode>=400&&statusCode<500||terminalGenerationRefusals.has(code)))throw cause;
          await rememberExperienceRefusal(tx,intent.user_id,intent.id,cause);
          await finish("rejected",code);
        }
        return true;
      });
    },
    async generate(user:string,id:string,input:ReturnType<typeof captureDesignerGenerate>,admit:(tx:QueryExecutor,command:AgentAppCommand)=>Promise<{id:string;replayed:boolean}>,enabled=false) {
      const fingerprint=designerFingerprint({sessionId:id,...input});
      try {
      return await database.run(async tx=>{
        if(ordinaryWeb){await webActor(tx,user);return generateForConsumer(tx,user,id,input,enabled);}
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`designer-generate:${input.idempotencyKey}`]);
        const row=await session(tx,user,id);
        const prior=(await tx.query<{user_id:string;session_id:string;fingerprint:string}>("select * from ai_designer_generations where id=$1::uuid",[input.idempotencyKey])).rows[0];
        if(prior&&prior.user_id===user&&prior.session_id===id&&prior.fingerprint===fingerprint)return{id:input.idempotencyKey,replayed:true};
        // Business refusals are account-scoped: use the existing user_id index,
        // never scan other accounts' JSON. A foreign account's later job cannot
        // erase this account's own previously committed refusal replay.
        const refusals=(await tx.query<Pick<SessionRow,"id"|"user_id"|"design">>("select id,user_id,design from ai_designer_sessions where user_id=$1::uuid and design->'_generationGuidance'->'records' @> $2::jsonb limit 2",[user,JSON.stringify([{requestId:input.idempotencyKey}])])).rows;
        if(refusals.length){
          const owner=refusals[0]!,record=generationGuidanceRecords(owner.design).find(item=>item.requestId===input.idempotencyKey);
          if(refusals.length!==1||owner.user_id!==user||owner.id!==id||!record||record.fingerprint!==fingerprint)throw designerError("IDEMPOTENCY_CONFLICT");
          return {guidanceRequired:true as const,replayed:true};
        }
        if(prior)throw designerError("IDEMPOTENCY_CONFLICT");
        if(row.version!==input.expectedVersion)throw designerError("VERSION_CONFLICT");
        if(generationFlowEnabled){
          // Intent UUIDs belong to the durable worker, including refused intents.
          // A legacy POST cannot replace the acknowledged price/concept or revive
          // a terminal intent. An already committed matching receipt replays above.
          const intent=(await tx.query<IntentRow>("select * from designer_generation.intents where id=$1::uuid",[input.idempotencyKey])).rows[0];
          if(intent)throw designerError(intent.state==="pending"?"GENERATION_PENDING":"IDEMPOTENCY_CONFLICT");
          if((await tx.query("select id from designer_generation.intents where session_id=$1::uuid and state='pending'",[id])).rows.length)throw designerError("GENERATION_PENDING");
        }
        const current=await view(tx,row);
        if(current.status!=="idle"||!current.design||current.design.status!=="ready_to_generate"||current.design.mode!=="live")throw designerError("DESIGN_NOT_READY");
        // Revalidate availability now; historical source remains immutable even if a shop later closes.
        let referenceCatalog:{productId:string;storeId:string;address:string|null;variantId?:string|null;variantSwitched?:boolean}|null=null;
        let selectedVariant:ProductVariantSpecRow|null=null;
        let selectedVariantAddress:string|null=null;
        let resolvedVariantRows:readonly ProductVariantSpecRow[]=[];
        let generationProductType=current.template.productType;
        if(row.template.productId){
          const template=await resolveTemplate(tx,{...row.template,productId:row.template.productId});
          if(template.storeId!==row.template.storeId||template.productType!==row.template.productType)throw designerError("PRODUCT_CHANGED");
          const source=(await tx.query<{cover_url:string|null;catalog_attributes:unknown;metadata:unknown}>("select cover_url,catalog_attributes,metadata from products where id=$1::uuid and store_id=$2::uuid for share",[template.productId,template.storeId])).rows[0];
          const variantRows=(await tx.query<{id:string;name:string;image_url:string|null;attributes:unknown;stock:number;sale_paused:boolean}>(
            "select id,name,image_url,attributes,stock,coalesce(manufacturing_spec->>'sale_paused','false')='true' as sale_paused from product_variants where product_id=$1::uuid order by created_at,id for share",
            [template.productId],
          )).rows.map((item): ProductVariantSpecRow => ({
            id:String(item.id),name:String(item.name),image_url:item.image_url?String(item.image_url):null,
            attributes:item.attributes&&typeof item.attributes==="object"&&!Array.isArray(item.attributes)
              ? Object.fromEntries(Object.entries(item.attributes as Record<string,unknown>).map(([k,v])=>[k,String(v)]))
              : {},
            stock:Number(item.stock??0),
            sale_paused:item.sale_paused===true,
          }));
          resolvedVariantRows=variantRows;
          const resolution=resolveProductVariantSelection(variantRows,current.attributes);
          if(resolution.status==="unavailable"){
            throw Object.assign(designerError("VARIANT_UNAVAILABLE",409),{message:"所选规格已停售、缺货或不存在，请在属性设置中重新选择在售规格"});
          }
          selectedVariant=resolution.variant;
          selectedVariantAddress=selectedVariant?.image_url?.trim()||null;
          generationProductType=designerGenerationProductType(template.productType,source?.catalog_attributes,source?.metadata);
          referenceCatalog={
            productId:template.productId!,storeId:template.storeId!,
            address:selectedVariantAddress??source?.cover_url??null,
            ...(selectedVariant?{variantId:selectedVariant.id}:{}),
          };
        }
        let previous:{taskId:string;brief:Readonly<Record<string,unknown>>;instruction:string}|undefined;
        if(current.latestGeneration&&current.latestGeneration.sessionVersion<current.version){
          const source=(await tx.query<{task_id:string;brief_json:string;product_type:string|null;prev_variant_id:string|null}>(`select s.task_id,s.brief_json,
            j.input->'creative_agent'->'creative'->>'product_type' as product_type,
            g.snapshot#>>'{referenceCatalog,variantId}' as prev_variant_id
            from ai_confirmed_design_sources s
            join ai_generation_jobs j on j.id=s.generation_id and j.status='completed'
            join ai_designer_generations g on g.id=s.generation_id and g.user_id=s.user_id
            where s.generation_id=$1::uuid and s.user_id=$2::uuid and s.project_id=$3::uuid for share of s,j`,[current.latestGeneration.id,user,id])).rows[0];
          if(source){
            // A revision belongs to the completed design, not today's catalog metadata.
            // The admitted command also covers accepted briefs without product_type.
            generationProductType=source.product_type??current.template.productType;
            const selected=input.conceptId?current.design.concepts.find(item=>item.id===input.conceptId):null;
            // The cumulative prompt already contains every retained edit. Appending
            // all historical turns would exceed the upstream limit as a session grows.
            const instruction=`本次累计设计要求（属性修改已合并，以此为准）：${selected?.generationPrompt??current.design.generationPrompt}`;
            if(instruction.length>2000)throw designerError("REVISION_TOO_LARGE",400);
            if(instruction)previous={taskId:source.task_id,brief:JSON.parse(source.brief_json) as Record<string,unknown>,instruction};
            if(source.prev_variant_id && !selectedVariant && (!resolvedVariantRows.length || !resolvedVariantRows.some(item=>item.id===source.prev_variant_id && item.sale_paused!==true && item.stock>0))){
              throw Object.assign(designerError("VARIANT_UNAVAILABLE",409),{message:"原锁定规格已停售或无货，请在属性设置中重新选择在售规格"});
            }
            if(referenceCatalog && selectedVariant && selectedVariant.id !== (source.prev_variant_id ?? null) && selectedVariantAddress){
              referenceCatalog={...referenceCatalog,variantSwitched:true};
            }
          }
        }
        // Public dialogue identity and historical templates stay unchanged. Only
        // the immutable generation command carries the governed concrete type.
        const materialTurn=(await tx.query<{input:AiGuideInput}>("select input from ai_designer_turns where session_id=$1::uuid and user_id=$2::uuid and state='completed' and expected_version=$3 order by created_at desc,id desc limit 1",[id,user,row.version-1])).rows[0];
        const referenceMaterialIds=materialIds(materialTurn?.input.referenceMaterialIds ?? []);
        for(const materialId of referenceMaterialIds){
          const material=await requireMaterialAccess(tx,user,materialId);
          if(!material.contentType.startsWith("image/"))throw designerError("REFERENCE_TYPE_INVALID",400);
        }
        const live=row.template.productId?await readManufacturingConstraints(tx,row.template.productId):null;
        const decision=prepareDesignerDecision(user,current,row.design,input,fingerprint,generationProductType,previous,
          materialTurn?.input,live,referenceCatalog,referenceMaterialIds,selectedVariant);
        if(decision.kind==="guidance"){
          await tx.query("update ai_designer_sessions set version=$3,design=$4::jsonb,updated_at=clock_timestamp() where id=$1::uuid and user_id=$2::uuid",
            [row.id,row.user_id,row.version+1,JSON.stringify(decision.design)]);
          return {guidanceRequired:true as const,replayed:false};
        }
        const receipt=await admit(tx,decision.command);
        await tx.query(`insert into ai_designer_generations(id,user_id,session_id,session_version,fingerprint,snapshot)
          values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb)`,[receipt.id,user,id,row.version,fingerprint,JSON.stringify(decision.snapshot)]);
        return receipt;
      });
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
        if (["AI_DAILY_IDENTITY_QUOTA_EXCEEDED", "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED", "AI_EXPERIENCE_LIMIT", "AI_DAILY_QUOTA_EXCEEDED"].includes(code)) {
          await recordConsumerAiQuotaAlertBestEffort(database, user, { hitLimit: true });
        }
        throw error;
      }
    },
  };
  return repository;
}
