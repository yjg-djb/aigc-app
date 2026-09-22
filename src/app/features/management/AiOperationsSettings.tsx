import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../services/httpClient";

const capabilities = ["dialogue", "image", "vision", "review"] as const;
const labels = { dialogue: "设计师对话", image: "图片生成", vision: "图片理解与检查", review: "内容审核" };
type Capability = typeof capabilities[number];
type Limits = Record<`${Capability}_limit`, number>;
interface Settings extends Limits { enabled: boolean; alert_percent: number; version: number; updated_at: string }
type Status = { available: false; message: string } | { available: true; settings: Settings;
  usage: { capability: Capability; reserved_calls: number; last_reserved_at: string }[];
  bound_capabilities: Capability[]; checked_at: string; month: string; timezone: string };

export function AiOperationsSettings({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<Status | null>(null), [draft, setDraft] = useState<Settings | null>(null);
  const [reason, setReason] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false), [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null), requestActive = useRef(false);
  const accept = (value: Status) => { setStatus(value); setDraft(value.available ? value.settings : null); };
  const load = async () => {const value=await apiRequest<Status>("/api/admin/ai-operations");accept(value);return value;};
  useEffect(() => { let active = true;
    void apiRequest<Status>("/api/admin/ai-operations").then(value => { if (active) accept(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "AI 设置读取失败"); });
    return () => { active = false; };
  }, []);
  const refresh = async () => {
    if (requestActive.current) return; requestActive.current = true; setBusy(true); setError(""); setNotice("");
    try { await load(); setIntent(null); setReason(""); } catch (e) { setError(e instanceof Error ? e.message : "AI 设置读取失败"); }
    finally { requestActive.current = false; setBusy(false); }
  };
  const valid = draft && capabilities.every(key => Number.isSafeInteger(draft[`${key}_limit`]) && draft[`${key}_limit`] >= 0 && draft[`${key}_limit`] <= 1_000_000)
    && Number.isInteger(draft.alert_percent) && draft.alert_percent >= 50 && draft.alert_percent <= 95;
  const save = async () => {
    if (!draft || !valid || !canManage || requestActive.current || reason.trim().length < 4) return;
    requestActive.current = true; setBusy(true); setError(""); setNotice("");
    const { version, enabled, dialogue_limit, image_limit, vision_limit, review_limit, alert_percent } = draft;
    const body = { enabled, dialogue_limit, image_limit, vision_limit, review_limit, alert_percent, expected_version: version, reason: reason.trim() };
    const signature = JSON.stringify(body), key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      await apiRequest("/api/admin/ai-operations", { method: "PATCH", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...body, idempotency_key: key }) });
      const latest=await load();
      if(!latest.available||latest.settings.version<=version)throw Error("保存后的配置尚未核实，请刷新核对。");
      setIntent(null); setReason("");
      const unchanged=capabilities.every(key=>latest.settings[`${key}_limit`]===draft[`${key}_limit`])&&latest.settings.enabled===draft.enabled&&latest.settings.alert_percent===draft.alert_percent;
      setNotice(unchanged?"设置已保存并重新读取。服务是否正常出图仍以实际任务结果为准。":"保存后配置又发生了变化，页面已显示服务端最新值，请核对。");
    } catch (e) { setError(e instanceof Error ? e.message : "保存未确认，请保留当前设置重试或刷新核对"); setTimeout(() => errorRef.current?.focus(), 0); }
    finally { requestActive.current = false; setBusy(false); }
  };
  return <section className="max-w-5xl space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">AI 运营设置</h2>
      <button type="button" onClick={() => void refresh()} disabled={busy||(!status&&!error)} className="min-h-11 rounded-lg border bg-white px-4 disabled:opacity-50">刷新配置与用量</button></div>
    <p className="leading-7 text-slate-600">这里管理平台调用 AI 服务的总量保护。启用持续服务后，正常对话不再按测试次数或短期有效期限制；用户无需分别购买对话、出图和审核额度。</p>
    {error && <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-4 text-emerald-800">{notice}</p>}
    {!status ? !error && <p role="status">正在读取当前设置…</p> : !status.available ? <p role="status" className="rounded-lg border bg-amber-50 p-5 text-amber-900">{status.message}</p> : <>
      <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">服务端当前配置：{status.settings.enabled ? "允许新调用" : "已暂停新调用"}</h3>
        <p className="mt-2 text-sm leading-6 text-slate-600">统计周期：{status.month}（北京时间自然月） · 配置版本 {status.settings.version}。设置不自动到期；每月独立记账，历史记录保留。</p>
        <p className="mt-2 text-sm leading-6 text-slate-600">以下是已预留调用次数，包含失败或结果待核对的调用，不是作品数或供应商账单。当前尚不支持人民币账单对账或按金额硬停。</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">{capabilities.map(capability => {
          const used = status.usage.find(row => row.capability === capability)?.reserved_calls ?? 0, cap = status.settings[`${capability}_limit`];
          const alert = used > 0 && used >= cap * status.settings.alert_percent / 100;
          return <div key={capability} className="rounded-lg border p-4"><h4 className="font-medium">{labels[capability]}</h4><p className="mt-2 text-lg tabular-nums">{used.toLocaleString()} / {cap.toLocaleString()} 次</p>
            <p className="mt-1 text-sm text-slate-600">{!status.bound_capabilities.includes(capability) ? "尚未绑定运行服务" : used === 0 ? "本月尚无持续服务调用记录" : alert ? "已达告警线，请检查用量" : "未达告警线"}</p></div>;
        })}</div>
      </div>
      {canManage && draft ? <form className="space-y-4 rounded-xl border bg-white p-5" onSubmit={event => { event.preventDefault(); void save(); }}>
        <h3 className="font-semibold">调整后续调用</h3>
        <fieldset disabled={busy} className="space-y-4 disabled:opacity-60"><label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })}/>允许新的 AI 服务调用</label>
          <p className="text-sm leading-6 text-slate-600">关闭后停止新调用，正在进行的请求继续核对结果。达到总量后暂停对应调用；提高上限不会清零已用量。填 0 表示关闭该类新调用。</p>
          <div className="grid gap-4 sm:grid-cols-2">{capabilities.map(capability => <label key={capability} className="block">{labels[capability]}每月上限（次）
            <input required type="number" min={0} max={1_000_000} step={1} value={Number.isNaN(draft[`${capability}_limit`]) ? "" : draft[`${capability}_limit`]} onChange={event => setDraft({ ...draft, [`${capability}_limit`]: event.target.value === "" ? NaN : Number(event.target.value) })} className="mt-2 min-h-11 w-full rounded-lg border px-3 text-base" /></label>)}</div>
          <label className="block">用量告警线（50%–95%）<input required type="number" min={50} max={95} step={1} value={Number.isNaN(draft.alert_percent) ? "" : draft.alert_percent} onChange={event => setDraft({ ...draft, alert_percent: event.target.value === "" ? NaN : Number(event.target.value) })} className="mt-2 min-h-11 w-full rounded-lg border px-3 text-base" /></label>
          <p className="text-sm text-slate-600">告警显示在本页；短信和邮件通知尚未开通。</p>
          <label className="block">变更原因<textarea required minLength={4} maxLength={500} rows={2} value={reason} onChange={event => setReason(event.target.value)} className="mt-2 w-full rounded-lg border p-3 text-base" /></label>
          <button disabled={!valid || reason.trim().length < 4} className="min-h-11 rounded-lg bg-slate-900 px-5 text-white disabled:opacity-50">{busy ? "正在保存并核对…" : "保存设置"}</button>
        </fieldset>
      </form> : <p className="text-sm text-slate-600">当前角色仅可查看，由具有 AI 管理权限的管理员修改。</p>}
    </>}
  </section>;
}
