import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { aiCapabilities, type AiCapability, type AiOperationsUpdate } from "../../context/ai-operations.ts";
import { governanceError } from "../../context/platform-governance.ts";
import { verifyAiOperationsSchema } from "./ai-operations-schema.ts";

async function snapshot(tx: QueryExecutor) {
  const clock = (await tx.query("select clock_timestamp() checked_at,to_char(clock_timestamp() at time zone 'Asia/Shanghai','YYYY-MM') as \"month\"")).rows[0];
  const settings = (await tx.query("select * from ai_operations.settings where singleton=true")).rows[0];
  if (!settings) throw governanceError("AI 运营配置缺失", 503);
  const usage = (await tx.query(`select c.capability,count(*)::int reserved_calls,max(c.reserved_at) last_reserved_at
    from ai_operations.calls c where c.month=$1::date group by c.capability`,[`${clock?.month}-01`])).rows;
  const bindings = (await tx.query<{ capability: string }>("select capability from ai_operations.bindings order by capability")).rows;
  return { settings, usage, bound_capabilities: bindings.map(row => row.capability), ...clock, timezone: "Asia/Shanghai", accounting: "reserved_calls", monetary_budget_enforced: false };
}
export function createPostgresAiOperationsRepository(database: Database) {
  return {
    async read() { await verifyAiOperationsSchema(database); return database.run(async tx=>{await tx.query("set transaction isolation level repeatable read read only");return snapshot(tx);}); },
    async update(actor: string, input: AiOperationsUpdate) {
      await verifyAiOperationsSchema(database);
      return database.run(async tx => {
        const eventKey = `ai-operations:${actor}:${input.idempotency_key}`;
        const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
        const prior = (await tx.query("select metadata from platform_admin_audit_events where source_event_key=$1", [eventKey])).rows[0];
        if (prior) {
          const metadata = prior.metadata as { fingerprint: string; snapshot: unknown };
          if (metadata.fingerprint !== fingerprint) throw governanceError("同一请求不能更改 AI 运营设置", 409, "AI_OPERATIONS_INTENT_CONFLICT");
          return { replayed: true, snapshot: metadata.snapshot };
        }
        const before = (await tx.query("select * from ai_operations.settings where singleton=true for update")).rows[0];
        if (!before || before.version !== input.expected_version) throw governanceError("AI 运营设置已变化，请刷新后再保存", 409, "AI_OPERATIONS_VERSION_CONFLICT");
        const bound = (await tx.query<{ capability: AiCapability }>("select capability from ai_operations.bindings for share")).rows;
        if (input.enabled && aiCapabilities.some(capability => !bound.some(row => row.capability === capability))) throw governanceError("AI 服务尚未完成部署绑定，暂不能启用", 409, "AI_OPERATIONS_BINDING_REQUIRED");
        await tx.query(`update ai_operations.settings set enabled=$1,dialogue_limit=$2,image_limit=$3,vision_limit=$4,review_limit=$5,
          alert_percent=$6,version=version+1,updated_at=clock_timestamp() where singleton=true`,
        [input.enabled, input.dialogue_limit, input.image_limit, input.vision_limit, input.review_limit, input.alert_percent]);
        const after = await snapshot(tx);
        await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
          values($1,'platform.ai.manage','ai.operations.update','ai_operations','global',$2,$3,$4::jsonb,$5::jsonb,$6::jsonb)`,
        [actor, eventKey, input.reason, JSON.stringify(before), JSON.stringify(after.settings), JSON.stringify({ fingerprint, snapshot: after })]);
        return { replayed: false, snapshot: after };
      });
    },
  };
}

/** Shared by the dialogue and moderation journals; commit before calling the provider. */
export async function reserveAiOperation(tx: QueryExecutor, capability: AiCapability, scope: string, policy: string, intent: string, fingerprint: string) {
  let row: { acquired: boolean } | undefined;
  try { row=(await tx.query<{ acquired: boolean }>("select ai_operations.reserve($1,$2,$3,$4,$5) acquired", [capability, scope, policy, intent, fingerprint])).rows[0]; }
  catch(cause){
    const message=cause instanceof Error?cause.message:"";
    if(message==="AI_OPERATIONS_MONTHLY_LIMIT")throw governanceError("平台本月 AI 服务用量已达上限，请由平台管理员调整",429,"AI_OPERATIONS_MONTHLY_LIMIT");
    if(message==="AI_OPERATIONS_PAUSED")throw governanceError("平台已暂停新的 AI 服务调用",503,"AI_OPERATIONS_PAUSED");
    throw governanceError("AI 运营配置或调用记录需核对",503,"AI_OPERATIONS_UNAVAILABLE");
  }
  // The domain journal must have returned an existing receipt before reaching here.
  // An orphan reservation is not permission to issue another potentially paid call.
  if(row?.acquired!==true)throw governanceError("调用已有预留但没有可确认回执，请核对原请求",409,"AI_OPERATIONS_RECEIPT_REQUIRED");
}

/** Reject known unavailability before reserving user credits. Provider journals still make
 * the atomic final decision: this observation is not a reservation of an entire future graph. */
export async function assertGenerationOperations(tx: QueryExecutor): Promise<void> {
  await verifyAiOperationsSchema(tx);
  const settings=(await tx.query("select * from ai_operations.settings where singleton=true for share")).rows[0];
  if(settings?.enabled!==true)throw governanceError("平台已暂停新的 AI 服务调用",503,"AI_OPERATIONS_PAUSED");
  const rows=(await tx.query<{capability:string;used:number}>(`select b.capability,count(c.intent)::int used
    from ai_operations.bindings b left join ai_operations.calls c on c.capability=b.capability
    and c.month=date_trunc('month',clock_timestamp() at time zone 'Asia/Shanghai')::date
    where b.capability in('image','vision','review') group by b.capability`)).rows;
  for(const capability of ["image","vision","review"]){
    const row=rows.find(row=>row.capability===capability);
    if(!row)throw governanceError("AI 运营服务尚未完成绑定",503,"AI_OPERATIONS_UNAVAILABLE");
    if(row.used>=Number(settings[`${capability}_limit`]))throw governanceError("平台本月 AI 服务用量已达上限，请由平台管理员调整",429,"AI_OPERATIONS_MONTHLY_LIMIT");
  }
}
