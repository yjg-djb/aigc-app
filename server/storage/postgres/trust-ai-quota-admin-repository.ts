import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import {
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
  defaultTrustAiQuotaSettings,
  trustError,
  type AiQuotaAlertAction,
  type AiQuotaAlertKind,
  type AiQuotaAlertStatus,
  type AiQuotaTier,
  type TrustAiQuotaAlertHandleInput,
  type TrustAiQuotaAlertRecord,
  type TrustAiQuotaSettings,
  type TrustAiQuotaUpdateInput,
} from "../../context/trust-governance.ts";
import { trustGovernanceSchemaAvailable } from "./trust-governance-schema.ts";

type Row = Record<string, unknown>;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function nullableIso(value: unknown): string | null {
  return value == null ? null : iso(value);
}

export function normalizeTrustAiQuotaSettingsRow(row: Row | null | undefined): TrustAiQuotaSettings {
  if (!row) return defaultTrustAiQuotaSettings();
  const unverifiedDaily = Number(row.unverified_daily_limit ?? row.unverified_monthly_limit ?? TRUST_DEFAULT_UNVERIFIED_AI_DAILY_LIMIT);
  const verifiedDaily = Number(row.verified_daily_limit ?? row.verified_monthly_limit ?? TRUST_DEFAULT_VERIFIED_AI_DAILY_LIMIT);
  return {
    unverified_daily_limit: unverifiedDaily,
    verified_daily_limit: verifiedDaily,
    buyer_daily_limit: Number(row.buyer_daily_limit ?? Math.max(verifiedDaily, TRUST_DEFAULT_BUYER_AI_DAILY_LIMIT)),
    vip_daily_limit: Number(row.vip_daily_limit ?? Math.max(verifiedDaily, TRUST_DEFAULT_VIP_AI_DAILY_LIMIT)),
    zero_order_window_days: Number(row.zero_order_window_days ?? TRUST_DEFAULT_ZERO_ORDER_WINDOW_DAYS),
    unverified_zero_order_real_name_threshold: Number(row.unverified_zero_order_real_name_threshold ?? TRUST_DEFAULT_UNVERIFIED_ZERO_ORDER_REAL_NAME_THRESHOLD),
    verified_zero_order_risk_alert_threshold: Number(row.verified_zero_order_risk_alert_threshold ?? TRUST_DEFAULT_VERIFIED_ZERO_ORDER_RISK_ALERT_THRESHOLD),
    auto_degrade_zero_order_risk: row.auto_degrade_zero_order_risk === undefined ? TRUST_DEFAULT_AUTO_DEGRADE_ZERO_ORDER_RISK : Boolean(row.auto_degrade_zero_order_risk),
    risk_degraded_daily_limit: Number(row.risk_degraded_daily_limit ?? TRUST_DEFAULT_RISK_DEGRADED_DAILY_LIMIT),
    buyer_alert_usage_percent: Number(row.buyer_alert_usage_percent ?? TRUST_DEFAULT_BUYER_ALERT_USAGE_PERCENT),
    unverified_monthly_limit: unverifiedDaily,
    verified_monthly_limit: verifiedDaily,
    version: Number(row.version ?? 1),
    updated_at: row.updated_at ? iso(row.updated_at) : new Date().toISOString(),
  };
}

function normalizeAlertRow(row: Row): TrustAiQuotaAlertRecord {
  const alertDayRaw = row.alert_day;
  const alertDay = alertDayRaw instanceof Date
    ? alertDayRaw.toISOString().slice(0, 10)
    : String(alertDayRaw ?? "").slice(0, 10);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    display_name: String(row.display_name ?? ""),
    kind: (row.kind === "buyer_quota_boost" ? "buyer_quota_boost" : "zero_order_risk") as AiQuotaAlertKind,
    alert_day: alertDay,
    status: (["open", "handled", "dismissed"].includes(String(row.status)) ? String(row.status) : "open") as AiQuotaAlertStatus,
    tier: (["unverified", "verified", "buyer", "vip", "restricted"].includes(String(row.tier)) ? String(row.tier) : "verified") as AiQuotaTier,
    daily_used: Number(row.daily_used ?? 0),
    daily_limit: Number(row.daily_limit ?? 0),
    window_used: Number(row.window_used ?? 0),
    valid_paid_orders: Number(row.valid_paid_orders ?? 0),
    paid_amount_fen: Number(row.paid_amount_fen ?? 0),
    message: String(row.message ?? ""),
    handle_action: row.handle_action ? (String(row.handle_action) as AiQuotaAlertAction) : null,
    handle_note: String(row.handle_note ?? ""),
    handled_at: nullableIso(row.handled_at),
    version: Number(row.version ?? 1),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

export async function adminGetTrustAiQuota(tx: QueryExecutor, managed: boolean): Promise<TrustAiQuotaSettings> {
  if (managed) {
    const row = (await tx.query<{ cfg: Row }>("select ido_trust.admin_get_ai_quota() as cfg")).rows[0];
    return normalizeTrustAiQuotaSettingsRow(row?.cfg);
  }
  if (!(await trustGovernanceSchemaAvailable(tx))) {
    return defaultTrustAiQuotaSettings();
  }
  const row = (await tx.query<Row>("select * from public.trust_ai_quota_settings where singleton=true")).rows[0];
  return normalizeTrustAiQuotaSettingsRow(row);
}

export async function adminUpdateTrustAiQuota(
  tx: QueryExecutor,
  managed: boolean,
  actorId: string,
  input: TrustAiQuotaUpdateInput,
): Promise<{ readonly replayed: boolean; readonly settings: TrustAiQuotaSettings }> {
  const fp = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  if (managed) {
    const hasV2 = (await tx.query<{ ok: boolean }>(
      "select to_regprocedure('ido_trust.admin_update_ai_quota_v2(jsonb,integer,text,uuid,text)') is not null as ok",
    )).rows[0]?.ok === true;
    const row = hasV2
      ? (await tx.query<{ outcome: string; snapshot: Row }>(
          "select * from ido_trust.admin_update_ai_quota_v2($1::jsonb,$2,$3,$4::uuid,$5)",
          [
            JSON.stringify({
              unverified_daily_limit: input.unverified_daily_limit,
              verified_daily_limit: input.verified_daily_limit,
              buyer_daily_limit: input.buyer_daily_limit,
              vip_daily_limit: input.vip_daily_limit,
              zero_order_window_days: input.zero_order_window_days,
              unverified_zero_order_real_name_threshold: input.unverified_zero_order_real_name_threshold,
              verified_zero_order_risk_alert_threshold: input.verified_zero_order_risk_alert_threshold,
              auto_degrade_zero_order_risk: input.auto_degrade_zero_order_risk,
              risk_degraded_daily_limit: input.risk_degraded_daily_limit,
              buyer_alert_usage_percent: input.buyer_alert_usage_percent,
            }),
            input.expected_version,
            input.reason,
            input.idempotency_key,
            fp,
          ],
        )).rows[0]
      : (await tx.query<{ outcome: string; snapshot: Row }>(
          "select * from ido_trust.admin_update_ai_quota($1,$2,$3,$4,$5::uuid,$6)",
          [input.unverified_daily_limit, input.verified_daily_limit, input.expected_version, input.reason, input.idempotency_key, fp],
        )).rows[0];
    if (row?.outcome === "ok" || row?.outcome === "replay") {
      return { replayed: row.outcome === "replay", settings: normalizeTrustAiQuotaSettingsRow(row.snapshot) };
    }
    if (row?.outcome === "stale") throw trustError("AI 额度与风控配置已变化，请刷新后再保存", 409, "TRUST_AI_QUOTA_VERSION_CONFLICT");
    if (row?.outcome === "conflict") throw trustError("同一幂等键不能更改配置内容", 409, "TRUST_IDEMPOTENCY_CONFLICT");
    throw trustError("AI 额度与风控配置保存失败", 500, "TRUST_AI_QUOTA_SAVE_FAILED");
  }

  const eventKey = `trust-ai-quota:${actorId}:${input.idempotency_key}`;
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
  const prior = (await tx.query<{ metadata: { fingerprint?: string; snapshot?: Row } }>(
    "select metadata from public.platform_admin_audit_events where source_event_key=$1",
    [eventKey],
  )).rows[0];
  if (prior) {
    if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键不能更改配置内容", 409, "TRUST_IDEMPOTENCY_CONFLICT");
    return { replayed: true, settings: normalizeTrustAiQuotaSettingsRow(prior.metadata.snapshot) };
  }
  const oldRow = (await tx.query<Row>("select * from public.trust_ai_quota_settings where singleton=true for update")).rows[0];
  if (!oldRow || Number(oldRow.version) !== input.expected_version) {
    throw trustError("AI 额度与风控配置已变化，请刷新后再保存", 409, "TRUST_AI_QUOTA_VERSION_CONFLICT");
  }
  const updated = (await tx.query<Row>(
    `update public.trust_ai_quota_settings
     set unverified_monthly_limit=$1,
         verified_monthly_limit=$2,
         unverified_daily_limit=$1,
         verified_daily_limit=$2,
         buyer_daily_limit=$3,
         vip_daily_limit=$4,
         zero_order_window_days=$5,
         unverified_zero_order_real_name_threshold=$6,
         verified_zero_order_risk_alert_threshold=$7,
         auto_degrade_zero_order_risk=$8,
         risk_degraded_daily_limit=$9,
         buyer_alert_usage_percent=$10,
         version=version+1,
         updated_by=$11::uuid,
         updated_at=now()
     where singleton=true
     returning *`,
    [
      input.unverified_daily_limit,
      input.verified_daily_limit,
      input.buyer_daily_limit,
      input.vip_daily_limit,
      input.zero_order_window_days,
      input.unverified_zero_order_real_name_threshold,
      input.verified_zero_order_risk_alert_threshold,
      input.auto_degrade_zero_order_risk,
      input.risk_degraded_daily_limit,
      input.buyer_alert_usage_percent,
      actorId,
    ],
  )).rows[0]!;
  const snap = normalizeTrustAiQuotaSettingsRow(updated);
  await tx.query(
    `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
     values($1::uuid,'platform.ai.manage','trust.ai_quota.update','trust_ai_quota','global',$2,$3,$4::jsonb,$5::jsonb,$6::jsonb)`,
    [actorId, eventKey, input.reason, JSON.stringify(oldRow), JSON.stringify(snap), JSON.stringify({ fingerprint: fp, snapshot: snap })],
  );
  return { replayed: false, settings: snap };
}

export async function adminListTrustAiQuotaAlerts(
  tx: QueryExecutor,
  managed: boolean,
  query: { readonly kind: AiQuotaAlertKind | "all"; readonly status: AiQuotaAlertStatus | "all"; readonly limit: number },
): Promise<{
  readonly items: readonly TrustAiQuotaAlertRecord[];
  readonly counts: { readonly open_buyer_boost: number; readonly open_zero_order_risk: number; readonly open_total: number };
}> {
  const empty = { items: [], counts: { open_buyer_boost: 0, open_zero_order_risk: 0, open_total: 0 } };
  if (managed) {
    const hasFn = (await tx.query<{ ok: boolean }>(
      "select to_regprocedure('ido_trust.admin_list_ai_quota_alerts(text,text,integer)') is not null as ok",
    )).rows[0]?.ok === true;
    if (!hasFn) return empty;
    const row = (await tx.query<{ payload: { items?: Row[]; counts?: Record<string, unknown> } }>(
      "select ido_trust.admin_list_ai_quota_alerts($1,$2,$3) as payload",
      [query.kind, query.status, query.limit],
    )).rows[0]?.payload;
    const items = Array.isArray(row?.items) ? row.items.map(normalizeAlertRow) : [];
    const counts = {
      open_buyer_boost: Number(row?.counts?.open_buyer_boost ?? 0),
      open_zero_order_risk: Number(row?.counts?.open_zero_order_risk ?? 0),
      open_total: Number(row?.counts?.open_total ?? 0),
    };
    return { items, counts };
  }
  const hasTable = (await tx.query<{ ok: boolean }>("select to_regclass('public.trust_ai_quota_alerts') is not null as ok")).rows[0]?.ok === true;
  if (!hasTable) return empty;
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (query.kind !== "all") {
    params.push(query.kind);
    clauses.push(`a.kind = $${params.length}`);
  }
  if (query.status !== "all") {
    params.push(query.status);
    clauses.push(`a.status = $${params.length}`);
  }
  params.push(query.limit);
  const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
  const rows = (await tx.query<Row>(
    `select a.*, coalesce(p.display_name, '') as display_name
     from public.trust_ai_quota_alerts a
     left join public.profiles p on p.id = a.user_id
     ${where}
     order by case a.status when 'open' then 0 when 'handled' then 1 else 2 end, a.updated_at desc, a.id desc
     limit $${params.length}`,
    params,
  )).rows;
  const countRow = (await tx.query<{ open_buyer: number; open_risk: number }>(
    `select
      count(*) filter (where status='open' and kind='buyer_quota_boost')::integer as open_buyer,
      count(*) filter (where status='open' and kind='zero_order_risk')::integer as open_risk
     from public.trust_ai_quota_alerts`,
  )).rows[0];
  const openBuyer = Number(countRow?.open_buyer ?? 0);
  const openRisk = Number(countRow?.open_risk ?? 0);
  return {
    items: rows.map(normalizeAlertRow),
    counts: { open_buyer_boost: openBuyer, open_zero_order_risk: openRisk, open_total: openBuyer + openRisk },
  };
}

export async function adminHandleTrustAiQuotaAlert(
  tx: QueryExecutor,
  managed: boolean,
  actorId: string,
  alertId: string,
  input: TrustAiQuotaAlertHandleInput,
): Promise<{ readonly replayed: boolean; readonly item: TrustAiQuotaAlertRecord }> {
  const fp = createHash("sha256").update(JSON.stringify({ alertId, ...input })).digest("hex");
  if (managed) {
    const hasFn = (await tx.query<{ ok: boolean }>(
      "select to_regprocedure('ido_trust.admin_handle_ai_quota_alert(uuid,text,integer,text,integer,uuid,text)') is not null as ok",
    )).rows[0]?.ok === true;
    if (!hasFn) throw trustError("额度提醒处置运行时尚未升级", 503, "TRUST_ALERT_RUNTIME_REQUIRED");
    const row = (await tx.query<{ outcome: string; item: Row }>(
      "select * from ido_trust.admin_handle_ai_quota_alert($1::uuid,$2,$3,$4,$5,$6::uuid,$7)",
      [alertId, input.action, input.daily_limit, input.reason, input.expected_version, input.idempotency_key, fp],
    )).rows[0];
    if (row?.outcome === "ok" || row?.outcome === "replay") {
      return { replayed: row.outcome === "replay", item: normalizeAlertRow(row.item) };
    }
    if (row?.outcome === "missing") throw trustError("AI 额度提醒记录不存在", 404, "TRUST_ALERT_NOT_FOUND");
    if (row?.outcome === "stale") throw trustError("该提醒已被更新，请刷新后重试", 409, "TRUST_ALERT_VERSION_CONFLICT");
    if (row?.outcome === "conflict") throw trustError("同一幂等键已用于其他提醒处置", 409, "TRUST_IDEMPOTENCY_CONFLICT");
    throw trustError("AI 额度提醒处置失败", 500, "TRUST_ALERT_HANDLE_FAILED");
  }

  const eventKey = `trust-ai-quota-alert:${actorId}:${input.idempotency_key}`;
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [eventKey]);
  const prior = (await tx.query<{ metadata: { fingerprint?: string; item?: Row } }>(
    "select metadata from public.platform_admin_audit_events where source_event_key=$1",
    [eventKey],
  )).rows[0];
  if (prior) {
    if (prior.metadata?.fingerprint !== fp) throw trustError("同一幂等键已用于其他提醒处置", 409, "TRUST_IDEMPOTENCY_CONFLICT");
    return { replayed: true, item: normalizeAlertRow(prior.metadata.item!) };
  }

  const rec = (await tx.query<Row>(
    `select a.*, coalesce(p.display_name, '') as display_name
     from public.trust_ai_quota_alerts a
     left join public.profiles p on p.id = a.user_id
     where a.id=$1::uuid for update of a`,
    [alertId],
  )).rows[0];
  if (!rec) throw trustError("AI 额度提醒记录不存在", 404, "TRUST_ALERT_NOT_FOUND");
  if (Number(rec.version) !== input.expected_version) throw trustError("该提醒已被更新，请刷新后重试", 409, "TRUST_ALERT_VERSION_CONFLICT");

  const targetUserId = String(rec.user_id);
  const cfg = await adminGetTrustAiQuota(tx, false);
  if (input.action !== "dismiss") {
    await tx.query("insert into public.user_risk_controls(user_id) values($1::uuid) on conflict(user_id) do nothing", [targetUserId]);
    if (input.action === "upgrade_vip") {
      await tx.query(
        `update public.user_risk_controls
         set ai_quota_tier='vip', ai_daily_limit_override=$2, ai_risk_exempt=true,
             risk_note=case when $3<>'' then $3 else risk_note end,
             version=version+1, updated_by=$4::uuid, updated_at=now()
         where user_id=$1::uuid`,
        [targetUserId, input.daily_limit, input.reason, actorId],
      );
    } else if (input.action === "custom_limit") {
      await tx.query(
        `update public.user_risk_controls
         set ai_daily_limit_override=$2,
             ai_quota_tier=case when ai_quota_tier='restricted' then 'buyer' else ai_quota_tier end,
             risk_note=case when $3<>'' then $3 else risk_note end,
             version=version+1, updated_by=$4::uuid, updated_at=now()
         where user_id=$1::uuid`,
        [targetUserId, input.daily_limit, input.reason, actorId],
      );
    } else if (input.action === "degrade_risk") {
      const limit = input.daily_limit ?? cfg.risk_degraded_daily_limit;
      await tx.query(
        `update public.user_risk_controls
         set ai_quota_tier='restricted', ai_daily_limit_override=$2, ai_risk_exempt=false,
             risk_note=case when $3<>'' then $3 else risk_note end,
             version=version+1, updated_by=$4::uuid, updated_at=now()
         where user_id=$1::uuid`,
        [targetUserId, limit, input.reason, actorId],
      );
    } else if (input.action === "exempt_risk") {
      await tx.query(
        `update public.user_risk_controls
         set ai_risk_exempt=true,
             ai_quota_tier=case when ai_quota_tier='restricted' then 'auto' else ai_quota_tier end,
             ai_daily_limit_override=case when ai_quota_tier='restricted' then null else ai_daily_limit_override end,
             risk_note=case when $2<>'' then $2 else risk_note end,
             version=version+1, updated_by=$3::uuid, updated_at=now()
         where user_id=$1::uuid`,
        [targetUserId, input.reason, actorId],
      );
    }
  }

  const nextStatus: AiQuotaAlertStatus = input.action === "dismiss" ? "dismissed" : "handled";
  const updated = (await tx.query<Row>(
    `update public.trust_ai_quota_alerts
     set status=$2, handled_by=$3::uuid, handled_at=now(), handle_action=$4, handle_note=$5, version=version+1, updated_at=now()
     where id=$1::uuid
     returning *`,
    [alertId, nextStatus, actorId, input.action, input.reason],
  )).rows[0]!;
  const item = normalizeAlertRow({ ...updated, display_name: rec.display_name });
  await tx.query(
    `insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
     values($1::uuid,'platform.ai.manage',$2,'trust_ai_quota_alert',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,
    [actorId, `trust.ai_quota_alert.${input.action}`, alertId, eventKey, input.reason, JSON.stringify(rec), JSON.stringify(item), JSON.stringify({ fingerprint: fp, item })],
  );
  return { replayed: false, item };
}
