import { useEffect, useRef, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { getTrustAiQuota, updateTrustAiQuota, type TrustAiQuotaSettings } from "./trustApi";

const capabilities = ["dialogue", "image", "vision", "review"] as const;
const labels = { dialogue: "设计师对话", image: "图片生成", vision: "图片理解与检查", review: "内容审核" };
type Capability = typeof capabilities[number];
type Limits = Record<`${Capability}_limit`, number>;
interface Settings extends Limits {
  enabled: boolean;
  alert_percent: number;
  version: number;
  updated_at: string;
}
type Status =
  | { available: false; message: string }
  | {
      available: true;
      settings: Settings;
      usage: { capability: Capability; reserved_calls: number; last_reserved_at: string }[];
      bound_capabilities: Capability[];
      checked_at: string;
      month: string;
      timezone: string;
    };

const inputClass = "h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white";

export function AiOperationsSettings({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);
  const [trustQuota, setTrustQuota] = useState<TrustAiQuotaSettings | null>(null);
  const [trustDraft, setTrustDraft] = useState<{ unverified: number; verified: number } | null>(null);
  const [trustReason, setTrustReason] = useState("");
  const [trustBusy, setTrustBusy] = useState(false);
  const [trustLoadError, setTrustLoadError] = useState("");
  const [trustError, setTrustError] = useState("");
  const [trustNotice, setTrustNotice] = useState("");
  const [trustIntent, setTrustIntent] = useState<{ signature: string; key: string } | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const requestActive = useRef(false);

  const acceptTrust = (value: TrustAiQuotaSettings | null) => {
    setTrustQuota(value);
    setTrustDraft(value ? { unverified: value.unverified_monthly_limit, verified: value.verified_monthly_limit } : null);
  };
  const accept = (value: Status) => {
    setStatus(value);
    setDraft(value.available ? value.settings : null);
  };
  const load = async () => {
    const value = await apiRequest<Status>("/api/admin/ai-operations");
    accept(value);
    return value;
  };
  const loadTrustQuota = async () => {
    setTrustLoadError("");
    try {
      const value = await getTrustAiQuota();
      acceptTrust(value);
    } catch (e) {
      setTrustLoadError(e instanceof Error ? e.message : "实名月度额度读取失败");
    }
  };
  useEffect(() => {
    let active = true;
    void apiRequest<Status>("/api/admin/ai-operations")
      .then(value => { if (active) accept(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "AI 设置读取失败"); });
    void getTrustAiQuota()
      .then(value => { if (active) { setTrustLoadError(""); acceptTrust(value); } })
      .catch(e => { if (active) setTrustLoadError(e instanceof Error ? e.message : "实名月度额度读取失败"); });
    return () => { active = false; };
  }, []);

  const refresh = async () => {
    if (requestActive.current) return;
    requestActive.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setTrustLoadError("");
    setTrustError("");
    setTrustNotice("");
    try {
      await Promise.all([load(), loadTrustQuota()]);
      setIntent(null);
      setReason("");
      setTrustIntent(null);
      setTrustReason("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI 设置读取失败");
    } finally {
      requestActive.current = false;
      setBusy(false);
    }
  };

  const trustValid =
    Boolean(trustQuota && trustDraft) &&
    Number.isSafeInteger(trustDraft!.unverified) &&
    trustDraft!.unverified >= 0 &&
    trustDraft!.unverified <= 10_000 &&
    Number.isSafeInteger(trustDraft!.verified) &&
    trustDraft!.verified >= trustDraft!.unverified &&
    trustDraft!.verified <= 10_000;

  const saveTrustQuota = async () => {
    if (!trustQuota || !trustDraft || !trustValid || !canManage || trustBusy || trustReason.trim().length < 4) return;
    setTrustBusy(true);
    setTrustError("");
    setTrustNotice("");
    const body = {
      unverified_monthly_limit: trustDraft.unverified,
      verified_monthly_limit: trustDraft.verified,
      expected_version: trustQuota.version,
      reason: trustReason.trim(),
    };
    const signature = JSON.stringify(body);
    const key = trustIntent?.signature === signature ? trustIntent.key : crypto.randomUUID();
    setTrustIntent({ signature, key });
    try {
      await updateTrustAiQuota({ ...body, idempotency_key: key });
      const latest = await getTrustAiQuota();
      if (!latest || latest.version <= trustQuota.version) {
        throw new Error("实名额度更新结果未核实，请点击上方刷新核对。");
      }
      acceptTrust(latest);
      setTrustIntent(null);
      setTrustReason("");
      setTrustNotice(`已生效：未实名（L1）每月 ${latest.unverified_monthly_limit} 次，已实名（L2）每月 ${latest.verified_monthly_limit} 次。`);
    } catch (e) {
      setTrustError(e instanceof Error ? e.message : "实名额度保存失败，请重试");
    } finally {
      setTrustBusy(false);
    }
  };

  const valid =
    draft &&
    capabilities.every(key => Number.isSafeInteger(draft[`${key}_limit`]) && draft[`${key}_limit`] >= 0 && draft[`${key}_limit`] <= 1_000_000) &&
    Number.isInteger(draft.alert_percent) &&
    draft.alert_percent >= 50 &&
    draft.alert_percent <= 95;

  const save = async () => {
    if (!draft || !valid || !canManage || requestActive.current || reason.trim().length < 4) return;
    requestActive.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const { version, enabled, dialogue_limit, image_limit, vision_limit, review_limit, alert_percent } = draft;
    const body = { enabled, dialogue_limit, image_limit, vision_limit, review_limit, alert_percent, expected_version: version, reason: reason.trim() };
    const signature = JSON.stringify(body);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      await apiRequest("/api/admin/ai-operations", {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ ...body, idempotency_key: key }),
      });
      const latest = await load();
      if (!latest.available || latest.settings.version <= version) throw Error("保存后的配置尚未核实，请刷新核对。");
      setIntent(null);
      setReason("");
      const unchanged =
        capabilities.every(k => latest.settings[`${k}_limit`] === draft[`${k}_limit`]) &&
        latest.settings.enabled === draft.enabled &&
        latest.settings.alert_percent === draft.alert_percent;
      setNotice(unchanged ? "设置已保存并重新读取。服务是否正常出图仍以实际任务结果为准。" : "保存后配置又发生了变化，页面已显示服务端最新值，请核对。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存未确认，请保留当前设置重试或刷新核对");
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally {
      requestActive.current = false;
      setBusy(false);
    }
  };

  return (
    <section data-console-layout="flush" className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="max-w-3xl text-xs leading-5 text-slate-600">
          这里管理平台调用 AI 服务的总量保护。启用持续服务后，正常对话不再按测试次数或短期有效期限制；用户无需分别购买对话、出图和审核额度。
        </p>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy || (!status && !error)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={13} aria-hidden="true" />
          刷新配置与用量
        </button>
      </div>

      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}

      {!status ? (
        !error && <p role="status" className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">正在读取当前设置…</p>
      ) : !status.available ? (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">{status.message}</p>
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900">服务端当前配置：{status.settings.enabled ? "允许新调用" : "已暂停新调用"}</h3>
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${status.settings.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
                配置版本 v{status.settings.version}
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-600">统计周期：{status.month}（北京时间自然月）。设置不自动到期；每月独立记账，历史记录保留。</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">以下是已预留调用次数，包含失败或结果待核对的调用，不是作品数或供应商账单。当前尚不支持人民币账单对账或按金额硬停。</p>

            <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
              {capabilities.map(capability => {
                const row = status.usage.find(r => r.capability === capability);
                const used = row?.reserved_calls ?? 0;
                const cap = status.settings[`${capability}_limit`];
                const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 1000) / 10) : 0;
                const alert = cap > 0 && used > 0 && used >= (cap * status.settings.alert_percent) / 100;
                const bound = status.bound_capabilities.includes(capability);
                return (
                  <div key={capability} className={`rounded-xl border p-4 ${alert ? "border-rose-200 bg-rose-50/40" : "border-slate-200 bg-slate-50/60"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-slate-900">{labels[capability]}</h4>
                      <span className={`text-xs font-semibold tabular-nums ${alert ? "text-rose-700" : "text-slate-500"}`}>
                        {cap > 0 ? `${pct}%` : "已关闭"}
                      </span>
                    </div>
                    <p className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
                      {used.toLocaleString()} / {cap.toLocaleString()} 次
                    </p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div className={`h-full rounded-full ${alert ? "bg-rose-500" : cap === 0 ? "bg-slate-400" : "bg-emerald-500"}`} style={{ width: `${cap > 0 ? Math.max(used > 0 ? 2 : 0, pct) : 0}%` }} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs text-slate-600">
                      <span>
                        {!bound ? "尚未绑定运行服务" : cap === 0 ? "已关闭此类新调用" : used === 0 ? "本月尚无持续服务调用记录" : alert ? "已达告警线，请检查用量" : "未达告警线"}
                      </span>
                      {row?.last_reserved_at && (
                        <span className="text-[11px] text-slate-400">最近：{new Date(row.last_reserved_at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {canManage && draft ? (
            <form
              className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
              onSubmit={event => {
                event.preventDefault();
                void save();
              }}
            >
              <h3 className="text-base font-bold text-slate-900">调整后续调用</h3>
              <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={event => setDraft({ ...draft, enabled: event.target.checked })}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  允许新的 AI 服务调用
                </label>
                <p className="text-xs leading-5 text-slate-500">关闭后停止新调用，正在进行的请求继续核对结果。达到总量后暂停对应调用；提高上限不会清零已用量。填 0 表示关闭该类新调用。</p>

                <div className="grid gap-4 sm:grid-cols-2">
                  {capabilities.map(capability => (
                    <label key={capability} className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                      {labels[capability]}每月上限（次）
                      <input
                        required
                        type="number"
                        min={0}
                        max={1_000_000}
                        step={1}
                        value={Number.isNaN(draft[`${capability}_limit`]) ? "" : draft[`${capability}_limit`]}
                        onChange={event => setDraft({ ...draft, [`${capability}_limit`]: event.target.value === "" ? NaN : Number(event.target.value) })}
                        className={inputClass}
                      />
                    </label>
                  ))}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    用量告警线（50%–95%）
                    <input
                      required
                      type="number"
                      min={50}
                      max={95}
                      step={1}
                      value={Number.isNaN(draft.alert_percent) ? "" : draft.alert_percent}
                      onChange={event => setDraft({ ...draft, alert_percent: event.target.value === "" ? NaN : Number(event.target.value) })}
                      className={inputClass}
                    />
                  </label>
                  <p className="self-end pb-2.5 text-xs text-slate-500">告警显示在本页；短信和邮件通知尚未开通。</p>
                </div>

                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                  变更原因
                  <textarea
                    required
                    minLength={4}
                    maxLength={500}
                    rows={2}
                    value={reason}
                    placeholder="填写至少 4 个字符的变更说明，将写入审计记录"
                    onChange={event => setReason(event.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm font-normal text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                  />
                </label>

                <button type="submit" disabled={!valid || reason.trim().length < 4} className="h-10 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                  {busy ? "正在保存并核对…" : "保存设置"}
                </button>
              </fieldset>
            </form>
          ) : (
            <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">当前角色仅可查看，由具有 AI 管理权限的管理员修改。</p>
          )}
        </>
      )}

      {trustLoadError && !trustQuota && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <span>用户月度免费 AI 额度读取失败：{trustLoadError}</span>
          <button type="button" onClick={() => void loadTrustQuota()} className="h-8 rounded-lg bg-white px-3 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">
            重试读取实名额度
          </button>
        </div>
      )}

      {trustQuota && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-slate-600" aria-hidden="true" />
              <h3 className="text-base font-bold text-slate-900">用户月度免费 AI 额度（按实名等级动态生效）</h3>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              规则版本 v{trustQuota.version}
            </span>
          </div>
          <p className="text-xs leading-5 text-slate-600">
            普通手机号用户（L1）默认零门槛体验，完成实名认证（L2）后自动升级更高月度免费 AI 次数；调整后实时生效于 APP 创作/展示与后端额度拦截，无需发版。
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs font-semibold text-slate-500">未实名用户（L1 手机注册）</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{trustQuota.unverified_monthly_limit} 次 / 自然月</p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
              <p className="text-xs font-semibold text-emerald-700">已实名用户（L2 实名认证）</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-emerald-900">{trustQuota.verified_monthly_limit} 次 / 自然月</p>
            </div>
          </div>

          {trustError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">{trustError}</p>}
          {trustNotice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">{trustNotice}</p>}

          {canManage && trustDraft ? (
            <form
              className="space-y-4 border-t border-slate-100 pt-4"
              onSubmit={e => {
                e.preventDefault();
                void saveTrustQuota();
              }}
            >
              <fieldset disabled={trustBusy} className="space-y-4 disabled:opacity-60">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    未实名月度免费次数（L1）
                    <input
                      required
                      type="number"
                      min={0}
                      max={10_000}
                      step={1}
                      value={Number.isNaN(trustDraft.unverified) ? "" : trustDraft.unverified}
                      onChange={e => setTrustDraft({ ...trustDraft, unverified: e.target.value === "" ? NaN : Number(e.target.value) })}
                      className={inputClass}
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    已实名月度免费次数（L2，需 ≥ 未实名）
                    <input
                      required
                      type="number"
                      min={0}
                      max={10_000}
                      step={1}
                      value={Number.isNaN(trustDraft.verified) ? "" : trustDraft.verified}
                      onChange={e => setTrustDraft({ ...trustDraft, verified: e.target.value === "" ? NaN : Number(e.target.value) })}
                      className={inputClass}
                    />
                  </label>
                </div>
                {Number.isFinite(trustDraft.unverified) && Number.isFinite(trustDraft.verified) && trustDraft.verified < trustDraft.unverified && (
                  <p role="alert" className="text-xs font-medium text-rose-700">
                    已实名（L2）月度免费次数不能低于未实名（L1）次数。
                  </p>
                )}
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                  实名额度变更原因
                  <input
                    required
                    minLength={4}
                    maxLength={500}
                    value={trustReason}
                    placeholder="填写至少 4 个字符的调整说明，将写入不可变审计日志"
                    onChange={e => setTrustReason(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <button
                  type="submit"
                  disabled={!trustValid || trustReason.trim().length < 4}
                  className="h-10 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {trustBusy ? "正在保存实名额度…" : "保存实名额度配置"}
                </button>
              </fieldset>
            </form>
          ) : (
            <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              当前角色仅可查看实名月度额度，由具备 AI 管理权限的管理员修改。
            </p>
          )}
        </div>
      )}
    </section>
  );
}

