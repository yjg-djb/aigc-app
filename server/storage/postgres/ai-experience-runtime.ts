import type { QueryExecutor } from "../../core/database.ts";
import { aiGenerationError, type GenerationKind } from "../../context/ai-generation.ts";
import { formatAiQuotaBlockMessage } from "../../context/trust-governance.ts";
import { normalizeExperiencePolicy, validateExperiencePolicy, type ExperiencePolicy, type ExperienceAvailability } from "../../../shared/ai-experience-policy.ts";
import { experienceRuntimeInstalled } from "./ai-experience-runtime-schema.ts";
import { readConsumerIdentityAiQuota, recordConsumerAiQuotaAlerts } from "./trust-governance-guards.ts";

export type ExperienceFeature = "creation" | "display";
type Clock = { at: Date; starts: Date; ends: Date };
export function experienceWindow(at: Date, policy: ExperiencePolicy): Clock {
  const offset = policy.reset.timezone === "Asia/Shanghai" ? 8 : 0;
  const boundary = (policy.reset.hour - offset) * 3600_000;
  const starts = Math.floor((at.getTime() - boundary) / 86400_000) * 86400_000 + boundary;
  return { at, starts: new Date(starts), ends: new Date(starts + 86400_000) };
}
async function current(tx: QueryExecutor) {
  if (!await experienceRuntimeInstalled(tx)) return null;
  const row = (await tx.query<{ version: number; policy: ExperiencePolicy; at: Date }>(`select version,policy,clock_timestamp() at
    from ai_experience_policy.releases where cancelled_at is null and effective_at<=clock_timestamp()
    order by effective_at desc,version desc limit 1`)).rows[0];
  if (!row) return null;
  const policy = normalizeExperiencePolicy(row.policy);
  if (validateExperiencePolicy(policy).length) throw Error("EXPERIENCE_RUNTIME_POLICY_INVALID");
  return { ...row, policy: policy as ExperiencePolicy };
}
export async function experiencePolicyActive(tx: QueryExecutor) { return await current(tx) !== null; }
export async function sponsoredExperience(tx: QueryExecutor, id: string, attempt: number): Promise<boolean> {
  return await experienceRuntimeInstalled(tx) && (await tx.query<{ sponsored: boolean }>(
    "select ai_experience_runtime.sponsored($1::uuid,$2) sponsored", [id, attempt])).rows[0]?.sponsored === true;
}
export async function hasExperienceReservation(tx: QueryExecutor, id: string, attempt: number): Promise<boolean> {
  return await experienceRuntimeInstalled(tx) && (await tx.query("select 1 from ai_experience_runtime.reservations where generation_id=$1 and attempt=$2", [id, attempt])).rows.length === 1;
}

async function inspect(tx: QueryExecutor, user: string, kind: GenerationKind, lockForAdmission = false) {
  const revision = await current(tx); if (!revision) return null;
  const { policy, version } = revision, feature: ExperienceFeature = kind === "product" ? "creation" : "display";
  const clock = experienceWindow(revision.at, policy);
  const identityQuota = await readConsumerIdentityAiQuota(tx, user, { lockForAdmission, asOf: clock.at });
  const cycle = (await tx.query<{ starts_at: Date; ends_at: Date }>("select * from ai_experience_runtime.cycles where user_id=$1", [user])).rows[0];
  // A reset-time edit never mints a second daily grant in the existing cycle.
  if (cycle && cycle.ends_at > clock.at) { clock.starts = cycle.starts_at; clock.ends = cycle.ends_at; }
  else if (cycle && cycle.ends_at > clock.starts) clock.starts = cycle.ends_at;
  // One daily allowance shared by creation and display (user decision 2026-11-08): count both features together.
  // Purchase grants keep their per-feature counts (the installed grant trigger stores creation/display separately).
  const used = Number((await tx.query(`select count(*)::integer n from ai_experience_runtime.reservations
    where user_id=$1 and source='daily' and state<>'released' and admitted_at >= $2`, [user, clock.starts])).rows[0]?.n ?? 0);
  const grants = (await tx.query<{ order_id: string; remaining: number }>(`select g.order_id,
    (case when $2='creation' then g.creation else g.display end - (select count(*) from ai_experience_runtime.reservations r
      where r.order_id=g.order_id and r.feature=$2 and r.state<>'released'))::integer remaining
    from ai_experience_runtime.grants g where g.user_id=$1 and g.expires_at>$3 order by g.expires_at,g.order_id`, [user, feature, clock.at])).rows;
  const usage = (await tx.query<{ active: number; recent: number; last_at: Date | null; oldest_at: Date | null }>(`select
    (select count(*)::integer from ai_generation_jobs where user_id=$1 and status in ('queued','processing','cancel_requested')) active,
    count(*)::integer recent,max(admitted_at) last_at,min(admitted_at) oldest_at from ai_experience_runtime.reservations
    where user_id=$1 and admitted_at>$2::timestamptz-interval '1 minute'`, [user, clock.at])).rows[0]!;
  // Cooldowns can exceed the per-minute window.
  const last = (await tx.query<{ at: Date | null }>("select max(admitted_at) at from ai_experience_runtime.reservations where user_id=$1", [user])).rows[0]?.at;
  const accountLimit = (await tx.query<{ active_limit?: number }>("select to_jsonb(a)->>'active_limit' active_limit from ai_credit_accounts a where user_id=$1", [user])).rows[0]?.active_limit;
  const activeLimit = accountLimit == null ? policy.protection.concurrent : Math.min(policy.protection.concurrent, Number(accountLimit));
  const cooldownUntil = last ? last.getTime() + policy.protection.cooldownSeconds * 1000 : 0;
  let blockedReason: ExperienceAvailability["blockedReason"] = null, retryAt: string | null = null;
  if (usage.active >= activeLimit) blockedReason = "AI_ACTIVE_LIMIT_EXCEEDED";
  else if (usage.recent >= policy.protection.requestsPerMinute || cooldownUntil > clock.at.getTime()) {
    blockedReason = "AI_EXPERIENCE_RATE_LIMIT";
    retryAt = new Date(Math.max(cooldownUntil, usage.recent >= policy.protection.requestsPerMinute && usage.oldest_at ? usage.oldest_at.getTime() + 60000 : 0)).toISOString();
  }
  const rawDailyRemaining = Math.max(0, policy.daily.total - used);
  // Global policy.daily.total === 0 acts as an emergency free-tier kill-switch.
  // Otherwise, the user's 4-tier daily identity quota (L1 15 / L2 30 / L3 50 / L4 100 / custom) is authoritative.
  const effectiveDailyLimit = identityQuota
    ? (policy.daily.total === 0 ? 0 : identityQuota.daily_limit)
    : policy.daily.total;
  const effectiveDailyRemaining = identityQuota
    ? (policy.daily.total === 0 ? 0 : identityQuota.daily_remaining)
    : rawDailyRemaining;
  const availability: ExperienceAvailability = { version, feature, dailyLimit: effectiveDailyLimit, dailyRemaining: effectiveDailyRemaining,
    bonusRemaining: grants.reduce((sum, g) => sum + Math.max(0, g.remaining), 0), resetsAt: identityQuota?.resets_at ?? clock.ends.toISOString(),
    activeCount: usage.active, activeLimit, blockedReason, retryAt };
  return { availability, grants, clock, identityQuota };
}
export async function readExperienceAvailability(tx: QueryExecutor, user: string, kind: GenerationKind) {
  return (await inspect(tx, user, kind, false))?.availability ?? null;
}
/** Caller holds the user's credit account row lock, serializing all generation admissions.
 * The same transaction also inserts the job, escrow reservation and source evidence. */
export async function reserveExperience(tx: QueryExecutor, user: string, id: string, kind: GenerationKind, attempt: number, credits: number) {
  if (attempt > 1 && (!await experienceRuntimeInstalled(tx) || !(await tx.query("select 1 from ai_experience_runtime.reservations where generation_id=$1 limit 1", [id])).rows.length)) return {enabled:false,sponsored:false};
  const inspected = await inspect(tx, user, kind, true); if (!inspected) return { enabled: false, sponsored: false };
  if (!(await tx.query("select id from profiles where id=$1 and account_status='active' for share", [user])).rows.length) throw aiGenerationError("账号当前不可生成", 403, "ACCOUNT_ACCESS_DISABLED");
  const { availability: a, grants, clock, identityQuota } = inspected;
  const reject = (code: string, retryAt: string | null) => {
    const message = code === "AI_EXPERIENCE_LIMIT" ? "今天的体验次数已用完，将在下次恢复时间自动补充。"
      : code === "AI_EXPERIENCE_RATE_LIMIT" ? "操作较频繁，请稍后再试。" : "已有生成任务进行中，请完成后再试。";
    throw Object.assign(aiGenerationError(message, 429, code), { details: { retryAt, resetsAt: a.resetsAt }, retryable: true });
  };
  if (a.blockedReason) reject(a.blockedReason, a.retryAt);
  const grant = grants.find(g => g.remaining > 0);
  const source = a.dailyRemaining > 0 ? "daily" : grant ? "purchase" : "credits";
  if (source === "credits" && !(await tx.query("select 1 from ai_credit_accounts where user_id=$1 and available_credits>=$2 and cycle_ends_at>$3", [user, credits, clock.at])).rows.length) {
    if (identityQuota && (identityQuota.requires_real_name_for_quota || identityQuota.daily_remaining <= 0)) {
      const code = identityQuota.requires_real_name_for_quota ? "AI_REAL_NAME_REQUIRED_FOR_QUOTA" : "AI_DAILY_IDENTITY_QUOTA_EXCEEDED";
      const msg = formatAiQuotaBlockMessage(identityQuota);
      throw Object.assign(aiGenerationError(msg, 429, code), {
        details: {
          ...identityQuota,
          retryAt: identityQuota.requires_real_name_for_quota ? null : identityQuota.resets_at,
          resetsAt: identityQuota.resets_at,
        },
        retryable: false,
      });
    }
    reject("AI_EXPERIENCE_LIMIT", a.dailyLimit > 0 ? a.resetsAt : null);
  }
  await tx.query(`insert into ai_experience_runtime.cycles values($1,$2,$3) on conflict(user_id) do update
    set starts_at=excluded.starts_at,ends_at=excluded.ends_at`, [user, clock.starts, clock.ends]);
  await tx.query(`insert into ai_experience_runtime.reservations(generation_id,attempt,user_id,feature,source,order_id,policy_version,cycle_start,cycle_end,admitted_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, attempt, user, a.feature, source, source === "purchase" ? grant!.order_id : null, a.version, clock.starts, clock.ends, clock.at]);
  if (source === "daily" && identityQuota) {
    await recordConsumerAiQuotaAlerts(tx, user, identityQuota, { usedDelta: 1 });
  }
  return { enabled: true, sponsored: source !== "credits" };
}

export async function rememberExperienceRefusal(tx: QueryExecutor, user: string, intent: string, cause: unknown) {
  const error = cause && typeof cause === "object" ? cause as { code?: unknown; details?: unknown } : {};
  if (!["AI_EXPERIENCE_LIMIT", "AI_EXPERIENCE_RATE_LIMIT"].includes(String(error.code)) || !await experienceRuntimeInstalled(tx)) return;
  const details = error.details && typeof error.details === "object" ? error.details as { retryAt?: unknown } : {};
  const retry = typeof details.retryAt === "string" && Number.isFinite(Date.parse(details.retryAt)) ? details.retryAt : null;
  await tx.query("insert into ai_experience_runtime.refusals values($1,$2,$3,$4) on conflict(intent_id) do nothing", [intent, user, error.code, retry]);
}
export async function experienceRefusalTime(tx: QueryExecutor, user: string, intent: string): Promise<string | null> {
  if (!await experienceRuntimeInstalled(tx)) return null;
  const row = (await tx.query<{ retry_at: Date | null }>("select retry_at from ai_experience_runtime.refusals where intent_id=$1 and user_id=$2", [intent, user])).rows[0];
  return row?.retry_at?.toISOString() ?? null;
}
