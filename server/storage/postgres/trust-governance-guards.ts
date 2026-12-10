import type { QueryExecutor } from "../../core/database.ts";
import {
  evaluateAfterSaleFastRefundRisk,
  evaluateReviewRisk,
  TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT,
  TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT,
  TRUST_RISK_LIMITS,
  trustError,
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
  readonly monthly_limit: number;
  readonly monthly_used: number;
  readonly monthly_remaining: number;
  readonly unverified_monthly_limit: number;
  readonly verified_monthly_limit: number;
  readonly month: string;
  readonly can_upgrade_by_real_name: boolean;
}

/** Read current user's L1/L2 monthly free AI allowance based on actual free ('daily') reservations; returns null gracefully when overlay tables are not installed. */
export async function readConsumerIdentityAiQuota(
  tx: QueryExecutor,
  userId: string,
  options?: { readonly lockForAdmission?: boolean; readonly asOf?: Date },
): Promise<ConsumerIdentityAiQuotaStatus | null> {
  if (restrictedConsumer()) {
    const exists = (await tx.query<{ ok: boolean }>("select to_regprocedure('ido_trust.consumer_ai_quota_status()') is not null as ok")).rows[0]?.ok;
    if (!exists) return null;
    await tx.query("select set_config('app.account_id',$1,true)", [userId]);
    const row = (await tx.query<{ status: ConsumerIdentityAiQuotaStatus | null }>("select ido_trust.consumer_ai_quota_status() as status")).rows[0];
    return row?.status ?? null;
  }
  if (!(await trustGovernanceSchemaAvailable(tx))) return null;
  const cfg = (await tx.query<{ unverified_monthly_limit: number; verified_monthly_limit: number }>(
    "select unverified_monthly_limit, verified_monthly_limit from public.trust_ai_quota_settings where singleton=true",
  )).rows[0];
  const unverifiedLimit = Number(cfg?.unverified_monthly_limit ?? TRUST_DEFAULT_UNVERIFIED_AI_MONTHLY_LIMIT);
  const verifiedLimit = Number(cfg?.verified_monthly_limit ?? TRUST_DEFAULT_VERIFIED_AI_MONTHLY_LIMIT);
  const idRow = (await tx.query<{ id_number_hash: string }>(
    "select id_number_hash from public.user_identity_verifications where user_id=$1::uuid and status='approved' order by reviewed_at desc nulls last, updated_at desc limit 1",
    [userId],
  )).rows[0];
  const isL2 = Boolean(idRow);
  const monthlyLimit = isL2 ? verifiedLimit : unverifiedLimit;
  if (options?.lockForAdmission) {
    const lockKey = isL2 && idRow?.id_number_hash
      ? `ai-monthly-quota:id:${idRow.id_number_hash}`
      : `ai-monthly-quota:user:${userId}`;
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
  }
  const clockRow = options?.asOf
    ? (await tx.query<{ month_start: Date; month_label: string }>(
        "select date_trunc('month', $1::timestamptz at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as month_start, to_char($1::timestamptz at time zone 'Asia/Shanghai', 'YYYY-MM') as month_label",
        [options.asOf.toISOString()],
      )).rows[0]
    : (await tx.query<{ month_start: Date; month_label: string }>(
        "select date_trunc('month', clock_timestamp() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as month_start, to_char(clock_timestamp() at time zone 'Asia/Shanghai', 'YYYY-MM') as month_label",
      )).rows[0];
  const monthStart = clockRow?.month_start ?? new Date();
  const monthLabel = clockRow?.month_label ?? new Date().toISOString().slice(0, 7);
  const hasReservations = (await tx.query<{ ok: boolean }>(
    "select to_regclass('ai_experience_runtime.reservations') is not null as ok",
  )).rows[0]?.ok === true;
  // Count ONLY active/consumed free ('daily') reservations in Asia/Shanghai calendar month.
  // Purchase bonus grants ('purchase') and paid credits ('credits') never consume free monthly allowance.
  // Historical pre-experience-runtime jobs lacking reservation rows are excluded so upgraded paid jobs are never misclassified as free.
  const usedRow = hasReservations
    ? (isL2
      ? (await tx.query<{ n: number }>(
          `select count(distinct r.generation_id)::integer as n
           from ai_experience_runtime.reservations r
           where r.source = 'daily' and r.state <> 'released' and r.admitted_at >= $2::timestamptz
             and not exists (select 1 from public.ai_generation_jobs j where j.id = r.generation_id and j.status in ('cancelled', 'failed'))
             and (r.user_id = $1::uuid or r.user_id in (select v.user_id from public.user_identity_verifications v where v.id_number_hash = $3 and v.status = 'approved'))`,
          [userId, monthStart, idRow!.id_number_hash],
        )).rows[0]
      : (await tx.query<{ n: number }>(
          `select count(distinct r.generation_id)::integer as n
           from ai_experience_runtime.reservations r
           where r.user_id = $1::uuid and r.source = 'daily' and r.state <> 'released' and r.admitted_at >= $2::timestamptz
             and not exists (select 1 from public.ai_generation_jobs j where j.id = r.generation_id and j.status in ('cancelled', 'failed'))`,
          [userId, monthStart],
        )).rows[0])
    : (isL2
      ? (await tx.query<{ n: number }>(
          `select count(*)::integer as n from public.ai_generation_jobs j
           join public.ai_credit_accounts a on a.user_id = j.user_id and coalesce(a.plan_key, '') <> 'paid'
           where j.created_at >= $2::timestamptz and j.status not in ('cancelled', 'failed')
             and (j.user_id = $1::uuid or j.user_id in (select v.user_id from public.user_identity_verifications v where v.id_number_hash = $3 and v.status = 'approved'))`,
          [userId, monthStart, idRow!.id_number_hash],
        )).rows[0]
      : (await tx.query<{ n: number }>(
          `select count(*)::integer as n from public.ai_generation_jobs j
           join public.ai_credit_accounts a on a.user_id = j.user_id and coalesce(a.plan_key, '') <> 'paid'
           where j.user_id = $1::uuid and j.created_at >= $2::timestamptz and j.status not in ('cancelled', 'failed')`,
          [userId, monthStart],
        )).rows[0]);
  const monthlyUsed = Number(usedRow?.n ?? 0);
  return {
    level: isL2 ? "L2" : "L1",
    monthly_limit: monthlyLimit,
    monthly_used: monthlyUsed,
    monthly_remaining: Math.max(0, monthlyLimit - monthlyUsed),
    unverified_monthly_limit: unverifiedLimit,
    verified_monthly_limit: verifiedLimit,
    month: monthLabel,
    can_upgrade_by_real_name: !isL2 && verifiedLimit > unverifiedLimit,
  };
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
