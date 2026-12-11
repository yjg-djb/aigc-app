import type { Database, QueryExecutor } from "../../core/database.ts";
import {
  AI_QUOTA_TIER_LABELS,
  TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK,
  TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT,
  TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT,
  TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT,
  TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT,
  TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD,
  TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT,
  TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD,
  TRUST_DEFAULT_VIP_AI_DAILY_LIMIT,
  TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS,
  TRUST_RISK_LIMITS,
  evaluateAfterSaleFastRefundRisk,
  evaluateReviewRisk,
  evaluateUserAiQuotaPolicy,
  trustError,
  type AiQuotaTier,
  type AiQuotaTierOverride,
} from "../../context/trust-governance.ts";
import { trustGovernanceSchemaAvailable } from "./trust-governance-schema.ts";

function restrictedConsumer(): boolean {
  return process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
}

function pgCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
}

export function mapTrustPgError(error: unknown): unknown {
  const code = pgCode(error);
  const msg = error instanceof Error ? error.message : "";
  if (code === "P4212" || msg.includes("ACCOUNT_INACTIVE")) return trustError("当前账号状态不可操作", 403, "ACCOUNT_INACTIVE");
  if (code === "P4220") return trustError("当前账号已被风控限制下单，请联系平台客服核实", 403, "CHECKOUT_RISK_RESTRICTED");
  if (code === "P4221") return trustError("不可购买自己经营店铺的商品", 403, "CHECKOUT_SELF_DEALING_FORBIDDEN");
  if (code === "P4222") return trustError(`待支付订单已达上限（${TRUST_RISK_LIMITS.maxPendingPaymentOrders} 笔），请先完成支付或取消后再下单`, 429, "CHECKOUT_PENDING_ORDER_LIMIT");
  if (code === "P4223") return trustError("近期取消订单较多，请 30 分钟后再试；完成实名认证可立即解除限制", 429, "CHECKOUT_CANCEL_COOLDOWN");
  if (code === "P4230") return trustError("不可评价自己经营店铺的商品", 403, "ORDER_REVIEW_SELF_DEALING_FORBIDDEN");
  if (code === "P4241") return trustError("同一幂等键已用于其他文件上传", 409, "TRUST_FILE_IDEMPOTENCY_CONFLICT");
  if (code === "P4242") return trustError("该身份证号已绑定其他实名账号，同一身份仅支持认证 1 个账号", 409, "TRUST_ID_ALREADY_BOUND");
  if (code === "P4243") return trustError("证件图片不存在或不属于当前账号，请重新上传", 404, "TRUST_FILE_NOT_FOUND");
  if (code === "P4244") return trustError("您已完成实名认证，无需重复提交", 409, "REAL_NAME_ALREADY_APPROVED");
  if (code === "P4245") return trustError("您的实名认证正在审核中，请耐心等待", 409, "REAL_NAME_ALREADY_PENDING");
  if (code === "P4246") return trustError("申请个人创作者认证须先完成实名认证", 409, "CREATOR_REAL_NAME_REQUIRED");
  if (code === "P4247") return trustError("您已是平台认证创作者，无需重复申请", 409, "CREATOR_ALREADY_APPROVED");
  if (code === "P4248") return trustError("您的创作者认证申请正在审核中，请耐心等待", 409, "CREATOR_ALREADY_PENDING");
  if (code === "P4249") return trustError("当前已有待审核的资质续期申请，请等待平台处理", 409, "STORE_RENEWAL_ALREADY_PENDING");
  if (code === "P4250") return trustError("人工实名核验须同时上传本人身份证人像面与国徽面照片", 400, "REAL_NAME_EVIDENCE_REQUIRED");
  if (code === "P4251") return trustError("当前没有待审核的实名认证申请可供补件", 404, "REAL_NAME_PENDING_NOT_FOUND");
  if (code === "23505") {
    const constraint = String((error as { constraint?: unknown }).constraint ?? "");
    if (constraint.includes("approved_hash")) return trustError("该身份证号已绑定其他实名账号", 409, "TRUST_ID_ALREADY_BOUND");
    if (constraint.includes("active_user")) return trustError("已有审核中或已通过的申请记录", 409, "TRUST_RECORD_ALREADY_ACTIVE");
    if (constraint.includes("renewals_pending")) return trustError("当前已有待审核的资质续期申请", 409, "STORE_RENEWAL_ALREADY_PENDING");
  }
  return error;
}

export interface ConsumerIdentityAiQuotaStatus {
  readonly level: "L1" | "L2";
  readonly tier: AiQuotaTier;
  readonly tier_label: string;
  readonly daily_limit: number;
  readonly daily_used: number;
  readonly daily_remaining: number;
  readonly day: string;
  readonly resets_at: string;
  readonly unverified_daily_limit: number;
  readonly verified_daily_limit: number;
  readonly buyer_daily_limit: number;
  readonly vip_daily_limit: number;
  readonly valid_paid_orders: number;
  readonly paid_amount_fen: number;
  readonly window_days: number;
  readonly window_used: number;
  readonly is_buyer: boolean;
  readonly requires_real_name_for_quota: boolean;
  readonly zero_order_risk_flagged: boolean;
  readonly risk_degraded: boolean;
  readonly can_upgrade_by_real_name: boolean;
  readonly should_alert_zero_order_risk: boolean;
  readonly should_alert_buyer_boost: boolean;
  readonly ai_quota_tier_override: AiQuotaTierOverride;
  readonly ai_daily_limit_override: number | null;
  readonly ai_risk_exempt: boolean;
  readonly verified_zero_order_risk_alert_threshold: number;
  readonly buyer_alert_usage_percent: number;
  /** Backward-compatible aliases kept in sync with daily tier quotas. */
  readonly monthly_limit: number;
  readonly monthly_used: number;
  readonly monthly_remaining: number;
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly month: string;
}

function normalizeQuotaRow(raw: Record<string, unknown> | null | undefined): ConsumerIdentityAiQuotaStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const level: "L1" | "L2" = raw.level === "L2" ? "L2" : "L1";
  const dailyLimit = Number(raw.daily_limit ?? raw.monthly_limit ?? TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT);
  const dailyUsed = Number(raw.daily_used ?? raw.monthly_used ?? 0);
  const dailyRemaining = Number(raw.daily_remaining ?? raw.monthly_remaining ?? Math.max(0, dailyLimit - dailyUsed));
  const unverifiedDaily = Number(raw.unverified_daily_limit ?? raw.unverified_monthly_limit ?? TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT);
  const verifiedDaily = Number(raw.verified_daily_limit ?? raw.verified_monthly_limit ?? TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT);
  const buyerDaily = Number(raw.buyer_daily_limit ?? TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT);
  const vipDaily = Number(raw.vip_daily_limit ?? TRUST_DEFAULT_VIP_AI_DAILY_LIMIT);
  const rawTier = String(raw.tier ?? (level === "L2" ? "verified" : "unverified"));
  const tier: AiQuotaTier = (["unverified", "verified", "buyer", "vip", "restricted"].includes(rawTier) ? rawTier : (level === "L2" ? "verified" : "unverified")) as AiQuotaTier;
  const rawOverride = String(raw.ai_quota_tier_override ?? "auto");
  const overrideTier: AiQuotaTierOverride = (["auto", "unverified", "verified", "buyer", "vip", "restricted"].includes(rawOverride) ? rawOverride : "auto") as AiQuotaTierOverride;
  const day = typeof raw.day === "string" && raw.day ? raw.day : new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const month = typeof raw.month === "string" && raw.month ? raw.month : day.slice(0, 7);
  const shanghaiTomorrow = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + 1, 0, 0, 0) - 8 * 3600_000).toISOString();
  const resetsAt = typeof raw.resets_at === "string" && raw.resets_at ? raw.resets_at : shanghaiTomorrow;
  const validPaidOrders = Number(raw.valid_paid_orders ?? 0);
  const paidAmountFen = Number(raw.paid_amount_fen ?? 0);
  return {
    level,
    tier,
    tier_label: typeof raw.tier_label === "string" && raw.tier_label ? raw.tier_label : AI_QUOTA_TIER_LABELS[tier],
    daily_limit: dailyLimit,
    daily_used: dailyUsed,
    daily_remaining: dailyRemaining,
    day,
    resets_at: resetsAt,
    unverified_daily_limit: unverifiedDaily,
    verified_daily_limit: verifiedDaily,
    buyer_daily_limit: buyerDaily,
    vip_daily_limit: vipDaily,
    valid_paid_orders: validPaidOrders,
    paid_amount_fen: paidAmountFen,
    window_days: Number(raw.window_days ?? TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS),
    window_used: Number(raw.window_used ?? dailyUsed),
    is_buyer: raw.is_buyer === true || validPaidOrders >= 1,
    requires_real_name_for_quota: raw.requires_real_name_for_quota === true,
    zero_order_risk_flagged: raw.zero_order_risk_flagged === true,
    risk_degraded: raw.risk_degraded === true || tier === "restricted",
    can_upgrade_by_real_name: raw.can_upgrade_by_real_name === true,
    should_alert_zero_order_risk: raw.should_alert_zero_order_risk === true || raw.zero_order_risk_flagged === true,
    should_alert_buyer_boost: raw.should_alert_buyer_boost === true,
    ai_quota_tier_override: overrideTier,
    ai_daily_limit_override: typeof raw.ai_daily_limit_override === "number" ? raw.ai_daily_limit_override : null,
    ai_risk_exempt: raw.ai_risk_exempt === true,
    verified_zero_order_risk_alert_threshold: Number(raw.verified_zero_order_risk_alert_threshold ?? TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD),
    buyer_alert_usage_percent: Number(raw.buyer_alert_usage_percent ?? TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT),
    monthly_limit: dailyLimit,
    monthly_used: dailyUsed,
    monthly_remaining: dailyRemaining,
    unverified_monthly_limit: unverifiedDaily,
    verified_monthly_limit: verifiedDaily,
    month,
  };
}

/** Read current user's 4-tier daily free AI quota & zero-order risk status; returns null gracefully when overlay tables are not installed. */
export async function readConsumerIdentityAiQuota(
  tx: QueryExecutor,
  userId: string,
  options?: { readonly lockForAdmission?: boolean; readonly asOf?: Date },
): Promise<ConsumerIdentityAiQuotaStatus | null> {
  if (restrictedConsumer()) {
    const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.consumer_ai_quota_status()') is not null as ok")).rows[0]?.ok;
    if (!exists) return null;
    await tx.query("select set_config('app.account_id',$1,true)", [userId]);
    const row = (await tx.query<{ status: Record<string, unknown> | null }>("select ido_trust.consumer_ai_quota_status() as status")).rows[0];
    return normalizeQuotaRow(row?.status ?? null);
  }
  if (!(await trustGovernanceSchemaAvailable(tx))) return null;
  const cfg = (await tx.query<Record<string, unknown>>(
    "select * from public.trust_ai_quota_settings where singleton=true",
  )).rows[0];
  const settings = {
    unverified_daily_limit: Number(cfg?.unverified_daily_limit ?? cfg?.unverified_monthly_limit ?? TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT),
    verified_daily_limit: Number(cfg?.verified_daily_limit ?? cfg?.verified_monthly_limit ?? TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT),
    buyer_daily_limit: Number(cfg?.buyer_daily_limit ?? TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT),
    vip_daily_limit: Number(cfg?.vip_daily_limit ?? TRUST_DEFAULT_VIP_AI_DAILY_LIMIT),
    zero_order_window_days: Number(cfg?.zero_order_window_days ?? TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS),
    unverified_zero_order_real_name_threshold: Number(cfg?.unverified_zero_order_real_name_threshold ?? TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD),
    verified_zero_order_risk_alert_threshold: Number(cfg?.verified_zero_order_risk_alert_threshold ?? TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD),
    auto_degrade_zero_order_risk: cfg?.auto_degrade_zero_order_risk === undefined ? TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK : Boolean(cfg.auto_degrade_zero_order_risk),
    risk_degraded_daily_limit: Number(cfg?.risk_degraded_daily_limit ?? TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT),
    buyer_alert_usage_percent: Number(cfg?.buyer_alert_usage_percent ?? TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT),
  };
  const idRow = (await tx.query<{ id_number_hash: string }>(
    "select id_number_hash from public.user_identity_verifications where user_id=$1::uuid and status='approved' order by reviewed_at desc nulls last, updated_at desc limit 1",
    [userId],
  )).rows[0];
  const isL2 = Boolean(idRow);
  const rcRow = (await tx.query<Record<string, unknown>>(
    "select * from public.user_risk_controls where user_id=$1::uuid",
    [userId],
  )).rows[0];
  if (options?.lockForAdmission) {
    const lockKey = isL2 && idRow?.id_number_hash
      ? `ai-daily-quota:id:${idRow.id_number_hash}`
      : `ai-daily-quota:user:${userId}`;
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
  }
  const clockRow = options?.asOf
    ? (await tx.query<{ day_start: Date; next_day_start: Date; day_label: string; month_label: string; window_start: Date }>(
        `select
          date_trunc('day', $1::timestamptz at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as day_start,
          (date_trunc('day', $1::timestamptz at time zone 'Asia/Shanghai') + interval '1 day') at time zone 'Asia/Shanghai' as next_day_start,
          to_char($1::timestamptz at time zone 'Asia/Shanghai', 'YYYY-MM-DD') as day_label,
          to_char($1::timestamptz at time zone 'Asia/Shanghai', 'YYYY-MM') as month_label,
          $1::timestamptz - make_interval(days => $2::integer) as window_start`,
        [options.asOf.toISOString(), settings.zero_order_window_days],
      )).rows[0]
    : (await tx.query<{ day_start: Date; next_day_start: Date; day_label: string; month_label: string; window_start: Date }>(
        `select
          date_trunc('day', clock_timestamp() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as day_start,
          (date_trunc('day', clock_timestamp() at time zone 'Asia/Shanghai') + interval '1 day') at time zone 'Asia/Shanghai' as next_day_start,
          to_char(clock_timestamp() at time zone 'Asia/Shanghai', 'YYYY-MM-DD') as day_label,
          to_char(clock_timestamp() at time zone 'Asia/Shanghai', 'YYYY-MM') as month_label,
          clock_timestamp() - make_interval(days => $1::integer) as window_start`,
        [settings.zero_order_window_days],
      )).rows[0];
  const dayStart = clockRow?.day_start ?? new Date();
  const nextDayStart = clockRow?.next_day_start ?? new Date(dayStart.getTime() + 86400_000);
  const dayLabel = clockRow?.day_label ?? new Date().toISOString().slice(0, 10);
  const monthLabel = clockRow?.month_label ?? dayLabel.slice(0, 7);
  const windowStart = clockRow?.window_start ?? new Date(Date.now() - settings.zero_order_window_days * 86400_000);

  const orderStats = (await tx.query<{ valid_orders: number; paid_fen: string }>(
    `select
      count(*)::integer as valid_orders,
      coalesce(sum(round(o.total * 100)::bigint), 0)::text as paid_fen
     from public.orders o
     where o.user_id = $1::uuid
       and o.payment_status = 'paid'
       and o.status not in ('pending_payment', 'cancelled', 'refunded')
       and not exists (
         select 1 from public.after_sale_requests ar
         where ar.order_id = o.id
           and ar.request_type in ('cancel_refund', 'refund_only', 'return_refund')
           and ar.status not in ('rejected', 'withdrawn')
           and coalesce(ar.approved_amount, ar.requested_amount) >= o.total
       )`,
    [userId],
  )).rows[0];
  const validPaidOrders = Number(orderStats?.valid_orders ?? 0);
  const paidAmountFen = Number(orderStats?.paid_fen ?? 0);

  const hasReservations = (await tx.query<{ ok: boolean }>(
    "select to_regclass('ai_experience_runtime.reservations') is not null as ok",
  )).rows[0]?.ok === true;
  // Count ONLY active/consumed free ('daily') reservations in Asia/Shanghai natural day & rolling window.
  // Purchase bonus grants ('purchase') and paid credits ('credits') never consume free daily allowance.
  const usageRow = hasReservations
    ? (isL2
      ? (await tx.query<{ daily_n: number; window_n: number }>(
          `select
            count(distinct r.generation_id) filter (where r.admitted_at >= $2::timestamptz)::integer as daily_n,
            count(distinct r.generation_id) filter (where r.admitted_at >= $3::timestamptz)::integer as window_n
           from ai_experience_runtime.reservations r
           where r.source = 'daily' and r.state <> 'released' and r.admitted_at >= least($2::timestamptz, $3::timestamptz)
             and not exists (select 1 from public.ai_generation_jobs j where j.id = r.generation_id and j.status in ('cancelled', 'failed'))
             and (r.user_id = $1::uuid or r.user_id in (select v.user_id from public.user_identity_verifications v where v.id_number_hash = $4 and v.status = 'approved'))`,
          [userId, dayStart, windowStart, idRow!.id_number_hash],
        )).rows[0]
      : (await tx.query<{ daily_n: number; window_n: number }>(
          `select
            count(distinct r.generation_id) filter (where r.admitted_at >= $2::timestamptz)::integer as daily_n,
            count(distinct r.generation_id) filter (where r.admitted_at >= $3::timestamptz)::integer as window_n
           from ai_experience_runtime.reservations r
           where r.user_id = $1::uuid and r.source = 'daily' and r.state <> 'released' and r.admitted_at >= least($2::timestamptz, $3::timestamptz)
             and not exists (select 1 from public.ai_generation_jobs j where j.id = r.generation_id and j.status in ('cancelled', 'failed'))`,
          [userId, dayStart, windowStart],
        )).rows[0])
    : { daily_n: 0, window_n: 0 };

  const rawTierOverride = String(rcRow?.ai_quota_tier ?? "auto");
  const tierOverride = (["auto", "unverified", "verified", "buyer", "vip", "restricted"].includes(rawTierOverride) ? rawTierOverride : "auto") as AiQuotaTierOverride;
  const limitOverride = rcRow?.ai_daily_limit_override === null || rcRow?.ai_daily_limit_override === undefined
    ? null
    : Number(rcRow.ai_daily_limit_override);

  const evaluated = evaluateUserAiQuotaPolicy({
    settings,
    isL2,
    validPaidOrders,
    paidAmountFen,
    dailyUsed: Number(usageRow?.daily_n ?? 0),
    windowUsed: Number(usageRow?.window_n ?? 0),
    aiQuotaTierOverride: tierOverride,
    aiDailyLimitOverride: limitOverride,
    aiRiskExempt: rcRow?.ai_risk_exempt === true,
  });

  return {
    ...evaluated,
    day: dayLabel,
    resets_at: nextDayStart.toISOString(),
    unverified_daily_limit: settings.unverified_daily_limit,
    verified_daily_limit: settings.verified_daily_limit,
    buyer_daily_limit: settings.buyer_daily_limit,
    vip_daily_limit: settings.vip_daily_limit,
    verified_zero_order_risk_alert_threshold: settings.verified_zero_order_risk_alert_threshold,
    buyer_alert_usage_percent: settings.buyer_alert_usage_percent,
    monthly_limit: evaluated.daily_limit,
    monthly_used: evaluated.daily_used,
    monthly_remaining: evaluated.daily_remaining,
    unverified_monthly_limit: settings.unverified_daily_limit,
    verified_monthly_limit: settings.verified_daily_limit,
    month: monthLabel,
  };
}

/** Upsert deduplicated platform alerts (1 per user/kind/Shanghai-day) inside an active transaction. */
export async function recordConsumerAiQuotaAlerts(
  tx: QueryExecutor,
  userId: string,
  quota: ConsumerIdentityAiQuotaStatus,
  options?: { readonly usedDelta?: number; readonly hitLimit?: boolean },
): Promise<void> {
  const delta = Math.max(0, Math.floor(options?.usedDelta ?? 0));
  const dailyUsedAfter = quota.daily_used + delta;
  const windowUsedAfter = quota.window_used + delta;
  const buyerCutoff = quota.daily_limit > 0
    ? Math.max(1, Math.ceil((quota.daily_limit * quota.buyer_alert_usage_percent) / 100))
    : 0;
  const emitBuyerBoost = quota.is_buyer && (options?.hitLimit === true || (quota.daily_limit > 0 && dailyUsedAfter >= buyerCutoff));
  const emitZeroOrderRisk = quota.should_alert_zero_order_risk
    || (
      quota.level === "L2"
      && !quota.is_buyer
      && !quota.ai_risk_exempt
      && quota.tier !== "vip"
      && quota.tier !== "buyer"
      && quota.verified_zero_order_risk_alert_threshold > 0
      && windowUsedAfter >= quota.verified_zero_order_risk_alert_threshold
    );
  if (!emitBuyerBoost && !emitZeroOrderRisk) return;

  if (restrictedConsumer()) {
    const hasFn = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.record_ai_quota_alert(text,text,integer,integer,integer,integer,bigint,text)') is not null as ok")).rows[0]?.ok === true;
    if (!hasFn) return;
    await tx.query("select set_config('app.account_id',$1,true)", [userId]);
    if (emitZeroOrderRisk) {
      const msg = `实名用户近 ${quota.window_days} 天免费生图 ${windowUsedAfter} 次且无有效支付订单，已触发只生图未下单风控提示`;
      await tx.query("select ido_trust.record_ai_quota_alert('zero_order_risk',$1,$2,$3,$4,$5,$6,$7)", [
        quota.tier, dailyUsedAfter, quota.daily_limit, windowUsedAfter, quota.valid_paid_orders, quota.paid_amount_fen, msg,
      ]);
    }
    if (emitBuyerBoost) {
      const yuan = (quota.paid_amount_fen / 100).toFixed(2);
      const msg = `真实下单用户（${quota.valid_paid_orders} 笔有效订单，实付 ¥${yuan}）今日免费 AI 已用 ${dailyUsedAfter}/${quota.daily_limit} 次，建议评估提额或升级 VIP`;
      await tx.query("select ido_trust.record_ai_quota_alert('buyer_quota_boost',$1,$2,$3,$4,$5,$6,$7)", [
        quota.tier, dailyUsedAfter, quota.daily_limit, windowUsedAfter, quota.valid_paid_orders, quota.paid_amount_fen, msg,
      ]);
    }
    return;
  }

  const hasAlertsTable = (await tx.query<{ ok: boolean }>("select to_regclass('public.trust_ai_quota_alerts') is not null as ok")).rows[0]?.ok === true;
  if (!hasAlertsTable) return;
  const upsert = async (kind: "zero_order_risk" | "buyer_quota_boost", message: string) => {
    await tx.query(
      `insert into public.trust_ai_quota_alerts(user_id,kind,alert_day,status,tier,daily_used,daily_limit,window_used,valid_paid_orders,paid_amount_fen,message)
       values($1::uuid,$2,$3::date,'open',$4,$5,$6,$7,$8,$9::bigint,$10)
       on conflict(user_id,kind,alert_day) do update set
         tier=excluded.tier,
         daily_used=greatest(public.trust_ai_quota_alerts.daily_used, excluded.daily_used),
         daily_limit=excluded.daily_limit,
         window_used=greatest(public.trust_ai_quota_alerts.window_used, excluded.window_used),
         valid_paid_orders=excluded.valid_paid_orders,
         paid_amount_fen=excluded.paid_amount_fen,
         message=excluded.message,
         updated_at=now()`,
      [userId, kind, quota.day, quota.tier, dailyUsedAfter, quota.daily_limit, windowUsedAfter, quota.valid_paid_orders, quota.paid_amount_fen, message],
    );
  };
  if (emitZeroOrderRisk) {
    await upsert(
      "zero_order_risk",
      `实名用户近 ${quota.window_days} 天免费生图 ${windowUsedAfter} 次且无有效支付订单，已触发只生图未下单风控提示`,
    );
  }
  if (emitBuyerBoost) {
    const yuan = (quota.paid_amount_fen / 100).toFixed(2);
    await upsert(
      "buyer_quota_boost",
      `真实下单用户（${quota.valid_paid_orders} 笔有效订单，实付 ¥${yuan}）今日免费 AI 已用 ${dailyUsedAfter}/${quota.daily_limit} 次，建议评估提额或升级 VIP`,
    );
  }
}

/** Non-throwing independent transaction alert recorder for rejected (429) admission paths so rolled-back tx never drops platform alerts. */
export async function recordConsumerAiQuotaAlertBestEffort(
  database: Database,
  userId: string,
  options?: { readonly hitLimit?: boolean },
): Promise<void> {
  try {
    await database.run(async tx => {
      const quota = await readConsumerIdentityAiQuota(tx, userId);
      if (!quota) return;
      await recordConsumerAiQuotaAlerts(tx, userId, quota, { usedDelta: 0, hitLimit: options?.hitLimit ?? true });
    });
  } catch {
    // Best-effort alert write must never mask the primary user-facing error.
  }
}

/** Generous checkout anti-abuse guard (self-dealing hard block, pending order cap=5, 24h>=8 cancel cooldown for L1). */
export async function assertCheckoutTrustRisk(
  tx: QueryExecutor,
  userId: string,
  productIds: readonly string[],
): Promise<void> {
  if (!productIds.length) return;
  if (restrictedConsumer()) {
    const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.evaluate_checkout_risk(uuid[])') is not null as ok")).rows[0]?.ok;
    if (!exists) return;
    try {
      await tx.query("select ido_trust.evaluate_checkout_risk($1::uuid[])", [productIds]);
    } catch (error) {
      throw mapTrustPgError(error);
    }
    return;
  }
  const hasTrust = await trustGovernanceSchemaAvailable(tx);
  if (hasTrust) {
    const rc = (await tx.query<{ restrict_checkout: boolean }>(
      "select restrict_checkout from public.user_risk_controls where user_id=$1::uuid",
      [userId],
    )).rows[0];
    if (rc?.restrict_checkout) {
      throw trustError("当前账号已被风控限制下单，请联系平台客服核实", 403, "CHECKOUT_RISK_RESTRICTED");
    }
  }
  const buyerIdentity = hasTrust
    ? (await tx.query<{ id_number_hash: string; compat_id_hashes: string[] | null }>(
        "select id_number_hash, compat_id_hashes from public.user_identity_verifications where user_id=$1::uuid and status='approved' limit 1",
        [userId],
      )).rows[0] ?? null
    : null;
  const buyerHash = buyerIdentity?.id_number_hash ?? null;
  const buyerHashes = buyerIdentity
    ? [...new Set([buyerIdentity.id_number_hash, ...(buyerIdentity.compat_id_hashes ?? [])])]
    : [];
  const hasMgmt = (await tx.query<{ ok: boolean }>("select to_regclass('public.management_accounts') is not null as ok")).rows[0]?.ok === true;
  const selfDealing = (await tx.query<{ hit: boolean }>(
    `select exists(
      select 1 from public.products p join public.stores s on s.id = p.store_id
      where p.id = any($2::uuid[]) and (
        s.owner_id = $1::uuid
        ${hasMgmt ? "or exists(select 1 from public.management_accounts ma where ma.id = $1::uuid and ma.store_id = s.id and ma.status = 'active')" : ""}
        ${hasTrust && buyerHashes.length > 0 ? "or (s.owner_id is not null and exists(select 1 from public.user_identity_verifications ov where ov.user_id = s.owner_id and ov.status = 'approved' and (ov.id_number_hash = any($3::text[]) or ov.compat_id_hashes && $3::text[])))" : ""}
      )
    ) as hit`,
    hasTrust && buyerHashes.length > 0 ? [userId, productIds, buyerHashes] : [userId, productIds],
  )).rows[0]?.hit === true;
  if (selfDealing) {
    throw trustError("不可购买自己经营店铺的商品", 403, "CHECKOUT_SELF_DEALING_FORBIDDEN");
  }
  const pendingCount = Number((await tx.query<{ n: number }>(
    "select count(*)::integer as n from public.orders where user_id=$1::uuid and status='pending_payment'",
    [userId],
  )).rows[0]?.n ?? 0);
  if (pendingCount >= TRUST_RISK_LIMITS.maxPendingPaymentOrders) {
    throw trustError(
      `待支付订单已达上限（${TRUST_RISK_LIMITS.maxPendingPaymentOrders} 笔），请先完成支付或取消后再下单`,
      429,
      "CHECKOUT_PENDING_ORDER_LIMIT",
      { pendingCount, maxPendingOrders: TRUST_RISK_LIMITS.maxPendingPaymentOrders },
    );
  }
  if (!buyerHash) {
    const cancelRow = (await tx.query<{ n: number; latest: Date | null }>(
      `select count(*)::integer as n, max(coalesce(cancelled_at, updated_at)) as latest
       from public.orders where user_id=$1::uuid and status='cancelled'
         and coalesce(cancelled_at, updated_at) >= now() - interval '24 hours'`,
      [userId],
    )).rows[0];
    const cancelCount = Number(cancelRow?.n ?? 0);
    const latestMs = cancelRow?.latest ? new Date(cancelRow.latest).getTime() : 0;
    const cooldownMs = TRUST_RISK_LIMITS.cancelCooldownMinutes * 60_000;
    if (cancelCount >= TRUST_RISK_LIMITS.cancelCooldownThreshold && latestMs + cooldownMs > Date.now()) {
      throw trustError(
        "近期取消订单较多，请 30 分钟后再试；完成实名认证可立即解除限制",
        429,
        "CHECKOUT_CANCEL_COOLDOWN",
        {
          cancels24h: cancelCount,
          cooldownUntil: new Date(latestMs + cooldownMs).toISOString(),
          canUpgradeByRealName: true,
        },
      );
    }
  }
}

/** Evaluate review self-dealing (hard block) and soft moderation routing (never blocks normal buyers). */
export async function evaluateOrderReviewTrustRisk(
  tx: QueryExecutor,
  userId: string,
  orderId: string,
  orderItemId: string,
  rating: number,
): Promise<{ readonly requireModeration: boolean; readonly reasons: readonly string[] }> {
  if (restrictedConsumer()) {
    const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.evaluate_review_risk(uuid,uuid,integer)') is not null as ok")).rows[0]?.ok;
    if (!exists) return { requireModeration: false, reasons: [] };
    const row = (await tx.query<{ blocked_self_dealing: boolean; require_moderation: boolean; reasons: string[] }>(
      "select * from ido_trust.evaluate_review_risk($1::uuid, $2::uuid, $3::integer)",
      [orderId, orderItemId, rating],
    )).rows[0];
    if (row?.blocked_self_dealing) {
      throw trustError("不可评价自己经营店铺的商品", 403, "ORDER_REVIEW_SELF_DEALING_FORBIDDEN");
    }
    return { requireModeration: row?.require_moderation === true, reasons: row?.reasons ?? [] };
  }
  const hasTrust = await trustGovernanceSchemaAvailable(tx);
  const itemRow = (await tx.query<{ store_id: string | null; line_total: string | number; address_snapshot: Record<string, unknown> | null; owner_id: string | null }>(
    `select oi.store_id, oi.line_total, o.address_snapshot, s.owner_id
     from public.order_items oi
     join public.orders o on o.id = oi.order_id
     left join public.stores s on s.id = oi.store_id
     where oi.id = $1::uuid and oi.order_id = $2::uuid and o.user_id = $3::uuid`,
    [orderItemId, orderId, userId],
  )).rows[0];
  if (!itemRow) return { requireModeration: false, reasons: [] };
  const buyerIdentity = hasTrust
    ? (await tx.query<{ id_number_hash: string; compat_id_hashes: string[] | null }>(
        "select id_number_hash, compat_id_hashes from public.user_identity_verifications where user_id=$1::uuid and status='approved' limit 1",
        [userId],
      )).rows[0] ?? null
    : null;
  const buyerHash = buyerIdentity?.id_number_hash ?? null;
  const buyerHashes = buyerIdentity
    ? [...new Set([buyerIdentity.id_number_hash, ...(buyerIdentity.compat_id_hashes ?? [])])]
    : [];
  const hasMgmt = (await tx.query<{ ok: boolean }>("select to_regclass('public.management_accounts') is not null as ok")).rows[0]?.ok === true;
  let isSelfDealing = itemRow.owner_id === userId;
  if (!isSelfDealing && hasMgmt && itemRow.store_id) {
    isSelfDealing = (await tx.query<{ hit: boolean }>(
      "select exists(select 1 from public.management_accounts where id=$1::uuid and store_id=$2::uuid and status='active') as hit",
      [userId, itemRow.store_id],
    )).rows[0]?.hit === true;
  }
  if (!isSelfDealing && hasTrust && buyerHashes.length > 0 && itemRow.owner_id) {
    isSelfDealing = (await tx.query<{ hit: boolean }>(
      "select exists(select 1 from public.user_identity_verifications where user_id=$1::uuid and status='approved' and (id_number_hash = any($2::text[]) or compat_id_hashes && $2::text[])) as hit",
      [itemRow.owner_id, buyerHashes],
    )).rows[0]?.hit === true;
  }
  if (isSelfDealing) {
    throw trustError("不可评价自己经营店铺的商品", 403, "ORDER_REVIEW_SELF_DEALING_FORBIDDEN");
  }
  const adminRestrict = hasTrust
    ? (await tx.query<{ restrict_review_direct: boolean }>(
        "select restrict_review_direct from public.user_risk_controls where user_id=$1::uuid",
        [userId],
      )).rows[0]?.restrict_review_direct === true
    : false;
  const phone = String(itemRow.address_snapshot?.phone ?? "").trim();
  let samePhoneReviews = 0;
  if (phone && itemRow.store_id) {
    samePhoneReviews = Number((await tx.query<{ n: number }>(
      `select count(*)::integer as n
       from public.order_item_reviews r
       join public.order_items ri on ri.id = r.order_item_id
       join public.orders ro on ro.id = r.order_id
       where ri.store_id = $1::uuid and ro.address_snapshot->>'phone' = $2
         and r.created_at >= now() - interval '7 days'`,
      [itemRow.store_id, phone],
    )).rows[0]?.n ?? 0);
  }
  const profileRow = (await tx.query<{ created_at: Date }>("select created_at from public.profiles where id=$1::uuid", [userId])).rows[0];
  const accountAgeDays = profileRow?.created_at ? (Date.now() - new Date(profileRow.created_at).getTime()) / 86_400_000 : 365;
  return evaluateReviewRisk({
    paidAmountYuan: Number(itemRow.line_total ?? 0),
    samePhoneStoreReviews7d: samePhoneReviews,
    accountAgeDays,
    isVerifiedL2: Boolean(buyerHash),
    rating,
    adminRestrictReviewDirect: adminRestrict,
  });
}

/** Evaluate whether buyer should skip automatic fast refund and route to merchant/platform review. */
export async function evaluateAfterSaleFastRefundTrustRisk(
  tx: QueryExecutor,
  buyerId: string,
): Promise<{ readonly disableFastRefund: boolean; readonly reasons: readonly string[] }> {
  if (restrictedConsumer()) {
    const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.evaluate_after_sale_fast_refund_risk(uuid)') is not null as ok")).rows[0]?.ok;
    if (!exists) return { disableFastRefund: false, reasons: [] };
    const row = (await tx.query<{ disable_fast_refund: boolean; reasons: string[] }>(
      "select * from ido_trust.evaluate_after_sale_fast_refund_risk($1::uuid)",
      [buyerId],
    )).rows[0];
    return { disableFastRefund: row?.disable_fast_refund === true, reasons: row?.reasons ?? [] };
  }
  const hasTrust = await trustGovernanceSchemaAvailable(tx);
  const adminRestrict = hasTrust
    ? (await tx.query<{ restrict_fast_refund: boolean }>(
        "select restrict_fast_refund from public.user_risk_controls where user_id=$1::uuid",
        [buyerId],
      )).rows[0]?.restrict_fast_refund === true
    : false;
  const counts = (await tx.query<{ as_30d: number; ord_30d: number }>(
    `select
      (select count(*)::integer from public.after_sale_requests where user_id=$1::uuid and created_at >= now() - interval '30 days' and status <> 'withdrawn') as as_30d,
      (select count(*)::integer from public.orders where user_id=$1::uuid and created_at >= now() - interval '30 days' and payment_status in ('paid','refunding','refunded')) as ord_30d`,
    [buyerId],
  )).rows[0];
  return evaluateAfterSaleFastRefundRisk({
    afterSales30d: Number(counts?.as_30d ?? 0),
    orders30d: Number(counts?.ord_30d ?? 0),
    adminRestrictFastRefund: adminRestrict,
  });
}
