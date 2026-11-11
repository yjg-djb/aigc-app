import { verifyExperienceAdmission } from "./ai-experience-admission-schema.ts";
import { experienceRuntimeInstalled } from "./ai-experience-runtime-schema.ts";
import { normalizeExperiencePolicy, validateExperiencePolicy, type ExperiencePolicy, type ExperienceSnapshot, type PolicyRevision } from "../../../shared/ai-experience-policy.ts";
import type { ExperiencePolicyRepository } from "../../context/ai-experience-policy.ts";
import { governanceError, governanceFingerprint } from "../../context/platform-governance.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { verifyExperiencePolicySchema } from "./ai-experience-policy-schema.ts";
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
function release(row: Record<string, unknown>): PolicyRevision {
  return { version: Number(row.version), policy: normalizeExperiencePolicy(row.policy) as ExperiencePolicy, effectiveAt: iso(row.effective_at), createdAt: iso(row.created_at), actor: String(row.actor), reason: String(row.reason), restoredFrom: row.restored_from === null ? null : Number(row.restored_from) };
}
async function snapshot(tx: QueryExecutor): Promise<ExperienceSnapshot> {
  const state = (await tx.query("select * from ai_experience_policy.state where singleton=true")).rows[0];
  if (!state) throw governanceError("规则配置缺失", 503);
  // Preserve PostgreSQL microseconds for the comparison; a JS Date rounds them down.
  const clock = String((await tx.query("select clock_timestamp()::text checked_at")).rows[0]?.checked_at);
  const checkedAt = iso(clock);
  const current = (await tx.query("select * from ai_experience_policy.releases where cancelled_at is null and effective_at <= $1 order by effective_at desc,version desc limit 1", [clock])).rows[0];
  const scheduled = (await tx.query("select * from ai_experience_policy.releases where cancelled_at is null and effective_at > $1 order by effective_at limit 1", [clock])).rows[0];
  const history = (await tx.query("select * from ai_experience_policy.releases where cancelled_at is null order by version desc limit 50")).rows.map(release);
  return { revision: Number(state.revision), draft: state.draft === null ? null : normalizeExperiencePolicy(state.draft) as ExperiencePolicy, current: current ? release(current) : null, scheduled: scheduled ? release(scheduled) : null, history, checkedAt, application: await experienceRuntimeInstalled(tx) ? "generation_runtime" : "configuration_only" };
}
export function createPostgresExperiencePolicyRepository(db: Database): ExperiencePolicyRepository {
  return {
    async read() {
      await verifyExperiencePolicySchema(db);
      return db.run(async tx => { await tx.query("set transaction isolation level repeatable read read only"); return snapshot(tx); });
    },
    async execute(actor, command) {
      await verifyExperiencePolicySchema(db);
      return db.run(async tx => {
        // Serialize all configuration writes, including repeated intents and scheduled cancellation.
        const state = (await tx.query("select * from ai_experience_policy.state where singleton=true for update")).rows[0];
        const fingerprint = governanceFingerprint(command);
        const prior = (await tx.query("select fingerprint,response from ai_experience_policy.requests where actor=$1 and key=$2", [actor, command.idempotencyKey])).rows[0];
        if (prior) {
          if (prior.fingerprint !== fingerprint) throw governanceError("同一请求不能更改内容", 409, "EXPERIENCE_POLICY_INTENT_CONFLICT");
          return { replayed: true, snapshot: prior.response as ExperienceSnapshot };
        }
        if (!state || state.revision !== command.expectedRevision) throw governanceError("配置已被其他管理员修改，请刷新后重新核对", 409, "EXPERIENCE_POLICY_VERSION_CONFLICT");
        const before = await snapshot(tx);
        const next = command.expectedRevision + 1;
        if (command.action === "save_draft") {
          await tx.query("update ai_experience_policy.state set draft=$1::jsonb,restored_from=null where singleton=true", [JSON.stringify(command.policy)]);
        } else if (command.action === "restore") {
          const source = (await tx.query("select policy from ai_experience_policy.releases where version=$1 and cancelled_at is null", [command.sourceVersion])).rows[0];
          if (!source) throw governanceError("没有可恢复的版本", 404);
          await tx.query("update ai_experience_policy.state set draft=$1::jsonb,restored_from=$2 where singleton=true", [JSON.stringify(normalizeExperiencePolicy(source.policy)), command.sourceVersion]);
        } else if (command.action === "publish") {
          if (await experienceRuntimeInstalled(tx)) await verifyExperienceAdmission(tx);
          if (!state.draft) throw governanceError("请先保存草稿再发布", 409);
          // Publish exactly a valid current-shape policy (a draft saved before the shared allowance is converted first).
          const draft = normalizeExperiencePolicy(state.draft);
          if (validateExperiencePolicy(draft).length) throw governanceError("草稿规则无效，请检查后重新保存", 409);
          if (before.scheduled) throw governanceError("已有定时发布，请先取消或等待生效", 409);
          if (command.effectiveAt !== null) {
            const delay = Date.parse(command.effectiveAt) - Date.parse(before.checkedAt);
            if (delay < 60_000 || delay > 90 * 86_400_000) throw governanceError("定时发布须在 1 分钟至 90 天内");
          }
          await tx.query("insert into ai_experience_policy.releases(version,policy,effective_at,actor,reason,restored_from) values($1,$2::jsonb,coalesce($3::timestamptz,clock_timestamp()),$4,$5,$6)", [next, JSON.stringify(draft), command.effectiveAt, actor, command.reason, state.restored_from]);
          await tx.query("update ai_experience_policy.state set draft=null,restored_from=null where singleton=true");
        } else {
          if (!before.scheduled) throw governanceError("当前没有待生效的定时发布", 409);
          // Recheck using the database clock so a just-effective release cannot be cancelled.
          const result = await tx.query("update ai_experience_policy.releases set cancelled_at=clock_timestamp() where version=$1 and effective_at>clock_timestamp() and cancelled_at is null returning version", [before.scheduled.version]);
          if (!result.rowCount) throw governanceError("该版本已经生效，请刷新后核对", 409);
        }
        await tx.query("update ai_experience_policy.state set revision=$1 where singleton=true", [next]);
        const after = await snapshot(tx);
        const permission = ["publish", "cancel_scheduled"].includes(command.action) ? "platform.ai.policy.publish" : "platform.ai.policy.edit";
        await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
          values($1,$2,$3,'ai_experience_policy','global',$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
        [actor, permission, `ai.experience.${command.action}`, `ai-experience:${actor}:${command.idempotencyKey}`, command.reason, JSON.stringify(before), JSON.stringify(after), JSON.stringify({ fingerprint })]);
        await tx.query("insert into ai_experience_policy.requests values($1,$2,$3,$4::jsonb)", [actor, command.idempotencyKey, fingerprint, JSON.stringify(after)]);
        return { replayed: false, snapshot: after };
      });
    },
  };
}
