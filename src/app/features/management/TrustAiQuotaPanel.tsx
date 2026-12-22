import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Crown, RefreshCw, ShieldCheck } from "lucide-react";
import {
  getTrustAiQuota,
  handleTrustAiQuotaAlert,
  listTrustAiQuotaAlerts,
  updateTrustAiQuota,
  type AiQuotaAlertAction,
  type AiQuotaAlertKind,
  type AiQuotaAlertStatus,
  type TrustAiQuotaAlertRecord,
  type TrustAiQuotaAlertsResponse,
  type TrustAiQuotaSettings,
} from "./trustApi";

const inputClass =
  "h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white";

interface QuotaDraft {
  unverified_daily_limit: number;
  verified_daily_limit: number;
  buyer_daily_limit: number;
  vip_daily_limit: number;
  zero_order_window_days: number;
  unverified_zero_order_real_name_threshold: number;
  verified_zero_order_risk_alert_threshold: number;
  auto_degrade_zero_order_risk: boolean;
  risk_degraded_daily_limit: number;
  buyer_alert_usage_percent: number;
}

function toDraft(s: TrustAiQuotaSettings): QuotaDraft {
  return {
    unverified_daily_limit: s.unverified_daily_limit,
    verified_daily_limit: s.verified_daily_limit,
    buyer_daily_limit: s.buyer_daily_limit,
    vip_daily_limit: s.vip_daily_limit,
    zero_order_window_days: s.zero_order_window_days,
    unverified_zero_order_real_name_threshold: s.unverified_zero_order_real_name_threshold,
    verified_zero_order_risk_alert_threshold: s.verified_zero_order_risk_alert_threshold,
    auto_degrade_zero_order_risk: s.auto_degrade_zero_order_risk,
    risk_degraded_daily_limit: s.risk_degraded_daily_limit,
    buyer_alert_usage_percent: s.buyer_alert_usage_percent,
  };
}

const tierBadges: Record<string, string> = {
  unverified: "新注册用户",
  verified: "已实名用户",
  buyer: "已下单买家",
  vip: "认证创作者",
  restricted: "风控限流",
};

const actionLabels: Record<AiQuotaAlertAction, string> = {
  upgrade_vip: "已升至认证创作者档",
  custom_limit: "已自定义提额",
  degrade_risk: "已降档限流",
  exempt_risk: "已豁免风控",
  dismiss: "已阅忽略",
};

export function TrustAiQuotaPanel({ canManage }: { canManage: boolean }) {
  const [settings, setSettings] = useState<TrustAiQuotaSettings | null>(null);
  const [draft, setDraft] = useState<QuotaDraft | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  const [alerts, setAlerts] = useState<TrustAiQuotaAlertsResponse>({
    items: [],
    counts: { open_buyer_boost: 0, open_zero_order_risk: 0, open_total: 0 },
  });
  const [alertTab, setAlertTab] = useState<"open_all" | "buyer" | "risk" | "handled">("open_all");
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertError, setAlertError] = useState("");
  const [alertNotice, setAlertNotice] = useState("");
  const [customLimitMap, setCustomLimitMap] = useState<Record<string, string>>({});
  const [handlingId, setHandlingId] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    setLoadError("");
    try {
      const value = await getTrustAiQuota();
      setSettings(value);
      setDraft(value ? toDraft(value) : null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "每日 AI 额度与风控策略读取失败");
    }
  }, []);

  const loadAlerts = useCallback(async (tab: "open_all" | "buyer" | "risk" | "handled") => {
    setAlertsLoading(true);
    setAlertError("");
    try {
      const kind: AiQuotaAlertKind | "all" = tab === "buyer" ? "buyer_quota_boost" : tab === "risk" ? "zero_order_risk" : "all";
      const status: AiQuotaAlertStatus | "all" = tab === "handled" ? "handled" : "open";
      const data = await listTrustAiQuotaAlerts({ kind, status, limit: 50 });
      setAlerts(data);
    } catch (e) {
      setAlertError(e instanceof Error ? e.message : "额度提醒列表读取失败");
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getTrustAiQuota()
      .then(value => {
        if (!active) return;
        setLoadError("");
        setSettings(value);
        setDraft(value ? toDraft(value) : null);
      })
      .catch(e => {
        if (!active) return;
        setLoadError(e instanceof Error ? e.message : "每日 AI 额度与风控策略读取失败");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const kind: AiQuotaAlertKind | "all" = alertTab === "buyer" ? "buyer_quota_boost" : alertTab === "risk" ? "zero_order_risk" : "all";
    const status: AiQuotaAlertStatus | "all" = alertTab === "handled" ? "handled" : "open";
    void listTrustAiQuotaAlerts({ kind, status, limit: 50 })
      .then(data => {
        if (!active) return;
        setAlertError("");
        setAlerts(data);
      })
      .catch(e => {
        if (!active) return;
        setAlertError(e instanceof Error ? e.message : "额度提醒列表读取失败");
      });
    return () => { active = false; };
  }, [alertTab]);

  const draftValid = Boolean(
    settings
      && draft
      && Number.isSafeInteger(draft.unverified_daily_limit) && draft.unverified_daily_limit >= 0 && draft.unverified_daily_limit <= 10_000
      && Number.isSafeInteger(draft.verified_daily_limit) && draft.verified_daily_limit >= draft.unverified_daily_limit && draft.verified_daily_limit <= 10_000
      && Number.isSafeInteger(draft.buyer_daily_limit) && draft.buyer_daily_limit >= draft.verified_daily_limit && draft.buyer_daily_limit <= 10_000
      && Number.isSafeInteger(draft.vip_daily_limit) && draft.vip_daily_limit >= draft.buyer_daily_limit && draft.vip_daily_limit <= 10_000
      && Number.isSafeInteger(draft.zero_order_window_days) && draft.zero_order_window_days >= 1 && draft.zero_order_window_days <= 365
      && Number.isSafeInteger(draft.unverified_zero_order_real_name_threshold) && draft.unverified_zero_order_real_name_threshold >= 0 && draft.unverified_zero_order_real_name_threshold <= 100_000
      && Number.isSafeInteger(draft.verified_zero_order_risk_alert_threshold) && draft.verified_zero_order_risk_alert_threshold >= 0 && draft.verified_zero_order_risk_alert_threshold <= 100_000
      && Number.isSafeInteger(draft.risk_degraded_daily_limit) && draft.risk_degraded_daily_limit >= 0 && draft.risk_degraded_daily_limit <= 1000
      && Number.isSafeInteger(draft.buyer_alert_usage_percent) && draft.buyer_alert_usage_percent >= 50 && draft.buyer_alert_usage_percent <= 100,
  );

  const saveSettings = async () => {
    if (!settings || !draft || !draftValid || !canManage || busy || reason.trim().length < 4) return;
    setBusy(true);
    setError("");
    setNotice("");
    const body = { ...draft, expected_version: settings.version, reason: reason.trim() };
    const signature = JSON.stringify(body);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      const result = await updateTrustAiQuota({ ...body, idempotency_key: key });
      const latest = result.settings;
      setSettings(latest);
      setDraft(toDraft(latest));
      setIntent(null);
      setReason("");
      setNotice(
        `已生效（v${latest.version}）：每日免费 AI 额度 新注册用户 ${latest.unverified_daily_limit} / 已实名用户 ${latest.verified_daily_limit} / 已下单买家 ${latest.buyer_daily_limit} / 认证创作者 ${latest.vip_daily_limit} 次/天。`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请刷新后重试");
    } finally {
      setBusy(false);
    }
  };

  const handleAlert = async (item: TrustAiQuotaAlertRecord, action: AiQuotaAlertAction) => {
    if (!canManage || handlingId) return;
    let customLimit: number | null = null;
    if (action === "custom_limit") {
      const parsed = Number(customLimitMap[item.id] ?? "");
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 10_000) {
        setAlertError("请填写 1 至 10000 的自定义每日 AI 次数");
        return;
      }
      customLimit = parsed;
    }
    const defaultReason: Record<AiQuotaAlertAction, string> = {
      upgrade_vip: `已下单买家额度需求高（有效订单 ${item.valid_paid_orders} 笔），升级为认证创作者档额度`,
      custom_limit: `已下单买家定制需求高，设置专属每日 AI 额度为 ${customLimit} 次/天`,
      degrade_risk: `只生图未下单触发风控（近周期免费生图 ${item.window_used} 次、0 有效订单），设为风控限流档`,
      exempt_risk: `经平台复核确认为正常定制体验，豁免只生图未下单风控限制`,
      dismiss: "平台已阅，暂不调整",
    };
    setHandlingId(item.id);
    setAlertError("");
    setAlertNotice("");
    try {
      await handleTrustAiQuotaAlert(item.id, {
        action,
        daily_limit: customLimit,
        reason: defaultReason[action],
        expected_version: item.version,
        idempotency_key: crypto.randomUUID(),
      });
      setAlertNotice(`已处置「${item.display_name || item.user_id.slice(0, 8)}」：${actionLabels[action]}。`);
      await loadAlerts(alertTab);
    } catch (e) {
      setAlertError(e instanceof Error ? e.message : "提醒处置失败，请刷新后重试");
    } finally {
      setHandlingId(null);
    }
  };

  const numInput = (key: keyof Omit<QuotaDraft, "auto_degrade_zero_order_risk">, value: number) => (
    <input
      required
      type="number"
      step={1}
      min={0}
      value={Number.isNaN(value) ? "" : value}
      onChange={e => draft && setDraft({ ...draft, [key]: e.target.value === "" ? NaN : Number(e.target.value) })}
      className={inputClass}
    />
  );

  return (
    <div id="daily-quota" className="space-y-5 scroll-mt-6">
      {loadError && !settings && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>每日 AI 额度与风控策略读取失败：{loadError}</span>
          <button type="button" onClick={() => void loadSettings()} className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
            重试读取
          </button>
        </div>
      )}

      {settings && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-slate-700" aria-hidden="true" />
              <h3 className="text-base font-bold text-slate-900">用户每日免费 AI 额度与无单风控（每天 00:00 自动重置）</h3>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              规则版本 v{settings.version}
            </span>
          </div>
          <p className="text-xs leading-5 text-slate-600">
            按北京时间每天 00:00 自动重置，创作与展示共用（失败/未交付自动释放不扣次）。有效支付订单自动剔除未支付、取消和全额退款订单。
          </p>

          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs font-semibold text-slate-600">新注册用户</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{settings.unverified_daily_limit} 次 / 天</p>
              <p className="mt-1 text-[11px] text-slate-500">0 单满 {settings.unverified_zero_order_real_name_threshold} 次需实名</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs font-semibold text-slate-700">已实名用户</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{settings.verified_daily_limit} 次 / 天</p>
              <p className="mt-1 text-[11px] text-slate-500">0 单满 {settings.verified_zero_order_risk_alert_threshold} 次风控提示</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs font-semibold text-slate-700">已下单买家</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{settings.buyer_daily_limit} 次 / 天</p>
              <p className="mt-1 text-[11px] text-slate-500">达 {settings.buyer_alert_usage_percent}% 提示平台提额</p>
            </div>
            <div className="rounded-xl border border-slate-900/15 bg-slate-900/[0.03] p-3.5">
              <p className="text-xs font-semibold text-slate-900">认证创作者</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-slate-950">{settings.vip_daily_limit} 次 / 天</p>
              <p className="mt-1 text-[11px] text-slate-600">后台可一键升档或自定义</p>
            </div>
          </div>

          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">{error}</p>}
          {notice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">{notice}</p>}

          {canManage && draft ? (
            <form
              className="space-y-4 border-t border-slate-100 pt-4"
              onSubmit={e => {
                e.preventDefault();
                void saveSettings();
              }}
            >
              <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
                <div className="grid gap-3 sm:grid-cols-4">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    新注册用户每日次数
                    {numInput("unverified_daily_limit", draft.unverified_daily_limit)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    已实名用户每日次数
                    {numInput("verified_daily_limit", draft.verified_daily_limit)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    已下单买家每日次数
                    {numInput("buyer_daily_limit", draft.buyer_daily_limit)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    认证创作者每日次数
                    {numInput("vip_daily_limit", draft.vip_daily_limit)}
                  </label>
                </div>

                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-3">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    无单统计滚动窗口（天）
                    {numInput("zero_order_window_days", draft.zero_order_window_days)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    新注册 0 单要求实名阈值（0=关闭）
                    {numInput("unverified_zero_order_real_name_threshold", draft.unverified_zero_order_real_name_threshold)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    已实名 0 单触发风控提示阈值（0=关闭）
                    {numInput("verified_zero_order_risk_alert_threshold", draft.verified_zero_order_risk_alert_threshold)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    风控限流每日次数
                    {numInput("risk_degraded_daily_limit", draft.risk_degraded_daily_limit)}
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    已下单买家提额提醒比例（50%–100%）
                    {numInput("buyer_alert_usage_percent", draft.buyer_alert_usage_percent)}
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 self-end rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={draft.auto_degrade_zero_order_risk}
                      onChange={e => setDraft({ ...draft, auto_degrade_zero_order_risk: e.target.checked })}
                    />
                    <span>已实名 0 单达阈值时自动降为限流档</span>
                  </label>
                </div>

                {!draftValid && (
                  <p role="alert" className="text-xs font-medium text-rose-700">
                    请确认每日次数满足 新注册用户 ≤ 已实名用户 ≤ 已下单买家 ≤ 认证创作者（0–10000）、窗口 1–365 天、提醒比例 50%–100%。
                  </p>
                )}

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                  策略变更原因
                  <input
                    required
                    minLength={4}
                    maxLength={500}
                    value={reason}
                    placeholder="填写至少 4 个字符的调整说明，将写入不可变审计日志"
                    onChange={e => setReason(e.target.value)}
                    className={inputClass}
                  />
                </label>

                <button
                  type="submit"
                  disabled={!draftValid || reason.trim().length < 4}
                  className="h-10 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy ? "正在保存策略…" : "保存每日额度与风控策略"}
                </button>
              </fieldset>
            </form>
          ) : (
            <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              当前角色仅可查看，由具备 AI 管理权限的管理员修改。
            </p>
          )}
        </div>
      )}

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Crown size={16} className="text-amber-600" aria-hidden="true" />
            <h3 className="text-base font-bold text-slate-900">真实买家提额提醒 &amp; 只生图未下单风控待办</h3>
            {alerts.counts.open_total > 0 && (
              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">
                {alerts.counts.open_total} 待处理
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={alertsLoading}
            onClick={() => void loadAlerts(alertTab)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw size={13} className={alertsLoading ? "animate-spin" : ""} aria-hidden="true" />
            刷新待办
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {([
            ["open_all", `全部待办 (${alerts.counts.open_total})`],
            ["buyer", `真实买家提额 (${alerts.counts.open_buyer_boost})`],
            ["risk", `只生图未下单风控 (${alerts.counts.open_zero_order_risk})`],
            ["handled", "已处置记录"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAlertTab(key)}
              className={`h-8 rounded-lg px-3 text-xs font-semibold ${
                alertTab === key
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {alertError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">{alertError}</p>}
        {alertNotice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">{alertNotice}</p>}

        {alertsLoading ? (
          <p className="py-6 text-center text-xs text-slate-500">正在加载提醒列表…</p>
        ) : alerts.items.length === 0 ? (
          <p className="rounded-lg bg-slate-50 py-6 text-center text-xs text-slate-500">当前分类暂无提醒记录。</p>
        ) : (
          <div className="space-y-3">
            {alerts.items.map(item => {
              const isBuyerAlert = item.kind === "buyer_quota_boost";
              const paidYuan = (item.paid_amount_fen / 100).toFixed(2);
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-4 ${
                    isBuyerAlert ? "border-sky-200 bg-sky-50/40" : "border-amber-200 bg-amber-50/40"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isBuyerAlert ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                            <Crown size={11} aria-hidden="true" /> 真实买家提额
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                            <AlertTriangle size={11} aria-hidden="true" /> 只生图未下单风控
                          </span>
                        )}
                        <span className="text-sm font-bold text-slate-900">{item.display_name || item.user_id.slice(0, 8)}</span>
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {tierBadges[item.tier] || item.tier}
                        </span>
                        <span className="text-[11px] text-slate-500">日期：{item.alert_day}</span>
                      </div>
                      <p className="text-xs text-slate-700">{item.message}</p>
                      <p className="text-[11px] text-slate-500">
                        今日已用 {item.daily_used}/{item.daily_limit} 次 · 滚动窗口 {item.window_used} 次 · 有效支付订单 {item.valid_paid_orders} 笔（¥{paidYuan}）
                      </p>
                    </div>
                    {item.status !== "open" && item.handle_action && (
                      <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {actionLabels[item.handle_action]}
                      </span>
                    )}
                  </div>

                  {canManage && item.status === "open" && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-3">
                      {isBuyerAlert ? (
                        <>
                          <button
                            type="button"
                            disabled={handlingId === item.id}
                            onClick={() => void handleAlert(item, "upgrade_vip")}
                            className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            一键升至认证创作者档（{settings?.vip_daily_limit ?? 100}次/天）
                          </button>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              max={10000}
                              placeholder="自定义次/天"
                              value={customLimitMap[item.id] ?? ""}
                              onChange={e => setCustomLimitMap(cur => ({ ...cur, [item.id]: e.target.value }))}
                              className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-slate-500"
                            />
                            <button
                              type="button"
                              disabled={handlingId === item.id}
                              onClick={() => void handleAlert(item, "custom_limit")}
                              className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                            >
                              设为专属额度
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={handlingId === item.id}
                            onClick={() => void handleAlert(item, "dismiss")}
                            className="h-8 rounded-lg px-2.5 text-xs font-semibold text-slate-500 hover:bg-white"
                          >
                            暂不调整
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={handlingId === item.id}
                            onClick={() => void handleAlert(item, "degrade_risk")}
                            className="h-8 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                          >
                            限流降档（{settings?.risk_degraded_daily_limit ?? 5}次/天）
                          </button>
                          <button
                            type="button"
                            disabled={handlingId === item.id}
                            onClick={() => void handleAlert(item, "exempt_risk")}
                            className="h-8 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                          >
                            标记豁免
                          </button>
                          <button
                            type="button"
                            disabled={handlingId === item.id}
                            onClick={() => void handleAlert(item, "dismiss")}
                            className="h-8 rounded-lg px-2.5 text-xs font-semibold text-slate-500 hover:bg-white"
                          >
                            已阅
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
