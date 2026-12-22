import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { ArrowRight, Clock3, FileCheck2, History, ShieldCheck, SlidersHorizontal, Sparkles, Gift, Eye } from "lucide-react";
import { experienceTransport, suggestedExperiencePolicy, type ExperienceTransport } from "./ai-experience-client";
import { validateExperiencePolicy, type ExperienceCommand, type ExperiencePolicy, type ExperienceSnapshot } from "../../../../shared/ai-experience-policy";
import "./ai-experience-settings.css";

const DAILY_QUOTA_TARGET = "/manage/platform/ai-operations#daily-quota";

function SafeQuotaLink({ to, className, children }: { to: string; className: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

const tabs = [
  { id: "allowance", label: "基础体验", icon: Sparkles }, { id: "protection", label: "频率保护", icon: ShieldCheck },
  { id: "purchase", label: "购买赠送", icon: Gift }, { id: "history", label: "发布记录", icon: History },
  { id: "permissions", label: "权限说明", icon: Eye },
] as const;
const dateText = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short", hour12: false }).format(new Date(value));
export function AiExperienceSettings({ canEdit, canPublish, client = experienceTransport, preview = false }: {
  canEdit: boolean; canPublish: boolean; client?: ExperienceTransport; preview?: boolean;
}) {
  const [snapshot, setSnapshot] = useState<ExperienceSnapshot | null>(null);
  const [policy, setPolicy] = useState<ExperiencePolicy>(suggestedExperiencePolicy);
  const [tab, setTab] = useState<typeof tabs[number]["id"]>("allowance");
  const [reason, setReason] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false);
  const [schedule, setSchedule] = useState("now"), [effective, setEffective] = useState("");
  const inFlight = useRef(false), intent = useRef<{ signature: string; key: string } | null>(null);
  const publishButton = useRef<HTMLButtonElement>(null), dialogRef = useRef<HTMLDialogElement>(null);
  const accept = (value: ExperienceSnapshot) => { setSnapshot(value); const base = value.draft ?? value.current?.policy ?? suggestedExperiencePolicy; setPolicy({ ...base, purchase: value.current?.policy.purchase ?? suggestedExperiencePolicy.purchase }); };
  useEffect(() => {
    let alive = true;
    client.read().then(value => { if (alive) accept(value); }).catch(e => { if (alive) setError(e instanceof Error ? e.message : "读取规则失败，请重试"); });
    return () => { alive = false; };
  }, [client]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (confirm && dialog && !dialog.open) dialog.showModal();
    else if (!confirm && dialog?.open) dialog.close();
  }, [confirm]);
  const baseline = snapshot?.draft ?? snapshot?.current?.policy ?? suggestedExperiencePolicy;
  const dirty = JSON.stringify(policy) !== JSON.stringify(baseline);
  const issues = validateExperiencePolicy(policy);
  const locked = !canEdit || busy || !snapshot;
  const reasonValid = reason.trim().length >= 4 && reason.trim().length <= 500;
  type Operation = Omit<Extract<ExperienceCommand, { action: "save_draft" }>, "expectedRevision" | "idempotencyKey" | "reason">
    | Omit<Extract<ExperienceCommand, { action: "publish" }>, "expectedRevision" | "idempotencyKey" | "reason">
    | Omit<Extract<ExperienceCommand, { action: "restore" }>, "expectedRevision" | "idempotencyKey" | "reason">
    | { action: "cancel_scheduled" };
  async function execute(operation: Operation) {
    if (!snapshot || !reasonValid || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    const body = { ...operation, expectedRevision: snapshot.revision, reason: reason.trim() };
    const signature = JSON.stringify(body);
    const key = intent.current?.signature === signature ? intent.current.key : crypto.randomUUID();
    intent.current = { signature, key };
    try {
      await client.update({ ...body, idempotencyKey: key } as ExperienceCommand);
      const latest = await client.read();
      if (latest.revision <= snapshot.revision) throw Error("保存后的版本尚未核实，请刷新后确认");
      accept(latest); if (operation.action === "publish" || operation.action === "cancel_scheduled") setReason(""); intent.current = null; setConfirm(false);
      setNotice(operation.action === "save_draft" ? "草稿已保存。" : operation.action === "restore" ? "已恢复为草稿。" : operation.action === "cancel_scheduled" ? "定时发布已取消。" : "规则配置已发布。" );
    } catch (e) { setError(e instanceof Error ? e.message : "操作结果未确认，请保留当前内容重试"); setConfirm(false); }
    finally { setBusy(false); inFlight.current = false; }
  }
  async function refresh() {
    if (inFlight.current || (dirty && !window.confirm("有未保存的修改，刷新将丢弃这些修改。继续刷新？"))) return;
    inFlight.current = true; setBusy(true); setError("");
    try { accept(await client.read()); setNotice("已刷新。"); intent.current = null; }
    catch (e) { setError(e instanceof Error ? e.message : "读取规则失败"); }
    finally { setBusy(false); inFlight.current = false; }
  }
  const numberField = (label: string, field: string, value: number, min: number, max: number, set: (n: number) => void, suffix = "次", step = 1) => {
    const problem = issues.find(issue => issue.field === field);
    return <label className="experience-field"><span>{label}</span><span className="experience-number"><input aria-invalid={Boolean(problem)} aria-describedby={problem ? `error-${field}` : undefined} type="number" min={min} max={max} step={step} value={Number.isNaN(value) ? "" : value} onChange={e => set(e.target.value === "" ? NaN : Number(e.target.value))} /><span>{suffix}</span></span>{problem && <small id={`error-${field}`} className="experience-field-error">{problem.message}</small>}</label>;
  };
  const panelHeading = (heading: string, description?: string) => <div className="experience-panel-heading"><h3>{heading}</h3>{description && <p>{description}</p>}</div>;
  return <div data-console-layout="flush" className="ai-policy">
    {preview && <div className="experience-preview-label">交互预览 · 示例数据</div>}
    <div className="experience-stage"><SlidersHorizontal size={18} /><p><strong>配置管理</strong><span>{snapshot?.application === "generation_runtime" ? "已接入创作与展示，按生效规则执行。" : "计次与购买赠送尚未启用。"}</span></p><span className="experience-pill">{snapshot?.current ? `已发布 v${snapshot.current.version}` : "尚未发布"}</span><button type="button" className="experience-button" onClick={() => void refresh()} disabled={busy}>刷新配置</button></div>
    {error && <div role="alert" className="experience-error">{error}</div>}{notice && <div role="status" className="experience-notice">{notice}</div>}
    {!snapshot ? <div className="experience-loading" role="status">{error ? "请确认配置服务部署后重新读取。" : "正在读取服务端配置…"}</div> : <>
      <div className="experience-status-line"><span><i />{dirty ? "未保存修改" : snapshot.draft ? "已保存草稿" : snapshot.current ? "已发布规则" : "未发布草稿（建议值）"}</span><span>修订 {snapshot.revision} · {dateText(snapshot.checkedAt)}</span></div>
      {snapshot.scheduled && <div className="experience-scheduled"><Clock3 size={18} /><span>v{snapshot.scheduled.version} · {dateText(snapshot.scheduled.effectiveAt)}（北京时间）发布{canPublish && !reasonValid ? "（取消前请先在底部填写至少 4 字变更原因）" : ""}</span>{canPublish && <button disabled={busy || !reasonValid} onClick={() => void execute({ action: "cancel_scheduled" })}>取消定时发布</button>}</div>}
      <nav className="experience-tabs" aria-label="规则设置分组">{tabs.map(item => <button key={item.id} aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)}><item.icon size={17} />{item.label}</button>)}</nav>
      <div className="experience-workspace"><div className="experience-main">
        {tab === "allowance" && <section className="experience-panel">
          {panelHeading("基础体验", "配置每日免费次数的重置时间与时区；不同用户分组的每日免费额度已统一在「AI 运营设置」生效管理。")}
          <div className="experience-scenario">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900">
                  <Sparkles size={18} aria-hidden="true" />
                  <h4>每日免费额度已统一管理</h4>
                </div>
                <p className="text-xs leading-5 text-slate-600">
                  <strong>新注册用户 / 已实名用户 / 已下单买家 / 认证创作者</strong>的每日免费创作与展示次数，均在「AI 运营设置 · 用户每日免费额度」中统一配置并实时生效，此处不再重复设置。
                </p>
              </div>
              <SafeQuotaLink
                to={DAILY_QUOTA_TARGET}
                className="experience-button primary inline-flex items-center gap-1.5 no-underline"
              >
                前往调整每日免费额度
                <ArrowRight size={14} aria-hidden="true" />
              </SafeQuotaLink>
            </div>
          </div>
          <fieldset disabled={locked}>
            <div className="experience-divider"/><div className="experience-two-cols">{numberField("每日恢复时间", "reset.hour", policy.reset.hour, 0, 23, hour => setPolicy({ ...policy, reset: { ...policy.reset, hour } }), "点")}
              <label className="experience-field"><span>恢复时区</span><select value={policy.reset.timezone} onChange={e => setPolicy({ ...policy, reset: { ...policy.reset, timezone: e.target.value as ExperiencePolicy["reset"]["timezone"] } })}><option value="Asia/Shanghai">北京时间（UTC+8）</option><option value="UTC">协调世界时（UTC）</option></select></label></div>
          </fieldset><p className="experience-footnote">创作与展示（含穿戴、车贴）共用用户每日免费额度，当日未用完不累计；具体额度以「AI 运营设置」为准。</p>
        </section>}
        {tab === "protection" && <section className="experience-panel">{panelHeading("频率保护", "适用于所有账号。")}
          <fieldset disabled={locked} className="experience-form-grid">{numberField("同时进行的任务", "protection.concurrent", policy.protection.concurrent, 1, 10, concurrent => setPolicy({ ...policy, protection: { ...policy.protection, concurrent } }), "个")}
            {numberField("每分钟新任务上限", "protection.requestsPerMinute", policy.protection.requestsPerMinute, 1, 60, requestsPerMinute => setPolicy({ ...policy, protection: { ...policy.protection, requestsPerMinute } }))}
            {numberField("两次生成最短间隔", "protection.cooldownSeconds", policy.protection.cooldownSeconds, 0, 3600, cooldownSeconds => setPolicy({ ...policy, protection: { ...policy.protection, cooldownSeconds } }), "秒")}</fieldset>
          </section>}
        {tab === "purchase" && <section className="experience-panel">{panelHeading("购买赠送")}
          <p>购买赠送规则沿用当前生效版本。</p><fieldset disabled><label className="experience-toggle"><span><strong>购买赠送规则</strong></span><input aria-label="购买赠送规则" type="checkbox" checked={policy.purchase.enabled} onChange={e => setPolicy({ ...policy, purchase: { ...policy.purchase, enabled: e.target.checked } })}/></label>
            <div className="experience-form-grid">{numberField("最低实付商品金额", "purchase.minimumPaidFen", policy.purchase.minimumPaidFen / 100, 0.01, 1_000_000, value => setPolicy({ ...policy, purchase: { ...policy.purchase, minimumPaidFen: Math.round(value * 100) } }), "元", 0.01)}
              {numberField("每单赠送创作", "purchase.creation", policy.purchase.creation, 0, 1000, creation => setPolicy({ ...policy, purchase: { ...policy.purchase, creation } }))}
              {numberField("每单赠送展示", "purchase.display", policy.purchase.display, 0, 1000, display => setPolicy({ ...policy, purchase: { ...policy.purchase, display } }))}
              {numberField("每人每月奖励订单上限", "purchase.monthlyOrderCap", policy.purchase.monthlyOrderCap, 1, 100, monthlyOrderCap => setPolicy({ ...policy, purchase: { ...policy.purchase, monthlyOrderCap } }), "单")}
              {numberField("赠送生效后的有效期", "purchase.expiresDays", policy.purchase.expiresDays, 1, 365, expiresDays => setPolicy({ ...policy, purchase: { ...policy.purchase, expiresDays } }), "天")}</div></fieldset>
          <p className="experience-footnote">订单完成后赠送，实付商品金额不含运费。</p></section>}
        {tab === "history" && <section className="experience-panel">{panelHeading("发布记录", canEdit && !reasonValid ? "最近 50 个版本，完整记录见审计。恢复为草稿前请先在底部填写至少 4 字变更原因。" : "最近 50 个版本，完整记录见审计。")}
          {!snapshot.history.length ? <div className="experience-empty"><History size={28}/><h4>还没有发布记录</h4></div> : <div className="experience-history">{snapshot.history.map(item => <article key={item.version}><div><strong>v{item.version}</strong><span className="experience-pill">{snapshot.current?.version === item.version ? "当前配置" : snapshot.scheduled?.version === item.version ? "定时发布" : "历史版本"}</span><time>{dateText(item.effectiveAt)}</time></div><p>{item.reason}</p><small>每日 {String(item.policy.reset.hour).padStart(2, "0")}:00 恢复 · 同时 {item.policy.protection.concurrent} 个任务 · 操作账号 {item.actor}{item.restoredFrom ? ` · 恢复自 v${item.restoredFrom}` : ""}</small>{canEdit && <button disabled={busy || !reasonValid || dirty} onClick={() => void execute({ action: "restore", sourceVersion: item.version })}>恢复为草稿</button>}</article>)}</div>}</section>}
        {tab === "permissions" && <section className="experience-panel">{panelHeading("后台角色权限")}
          <div className="experience-table-wrap"><table><thead><tr><th>角色</th><th>查看规则</th><th>编辑草稿</th><th>发布 / 取消</th></tr></thead><tbody><tr><th>超级管理员</th><td>允许</td><td>允许</td><td>允许</td></tr><tr><th>AI 运营</th><td>允许</td><td>允许</td><td>无权限</td></tr><tr><th>审计员</th><td>允许</td><td>无权限</td><td>无权限</td></tr><tr><th>普通商家</th><td>无权限</td><td>无权限</td><td>无权限</td></tr></tbody></table></div>
          <div className="experience-guidance"><ShieldCheck size={20}/><p>当前权限：{canPublish ? "查看、编辑和发布" : canEdit ? "查看和编辑草稿" : "仅查看"}。在“平台管理账号”中调整。</p></div></section>}
      </div><aside className="experience-summary"><div><FileCheck2 size={19}/><h3>规则摘要</h3></div><p>{dirty ? "未保存的修改" : snapshot.draft ? "已保存草稿" : "当前表单"}</p><dl><dt>每日免费额度</dt><dd className="experience-summary-text"><SafeQuotaLink to={DAILY_QUOTA_TARGET} className="font-semibold text-slate-900 underline underline-offset-2">AI 运营设置</SafeQuotaLink><small>按用户分组统一生效</small></dd><dt>每天恢复</dt><dd className="experience-summary-text">{Number.isNaN(policy.reset.hour) ? "—" : `${String(policy.reset.hour).padStart(2, "0")}:00`}<small> {policy.reset.timezone === "Asia/Shanghai" ? "北京时间" : "UTC"}</small></dd><dt>并发上限</dt><dd className="experience-summary-text">{Number.isNaN(policy.protection.concurrent) ? "—" : `${policy.protection.concurrent} 个任务`}</dd><dt>购买赠送</dt><dd className="experience-summary-text">{policy.purchase.enabled ? "规则开启" : "规则关闭"}</dd></dl></aside></div>
      <footer className="experience-actions"><label className="experience-reason"><span>变更原因</span><input aria-label="变更原因" maxLength={500} placeholder="填写变更原因（至少 4 个字）" value={reason} onChange={e => setReason(e.target.value)} disabled={busy || (!canEdit && !canPublish)}/></label><div><span>{!canEdit && !canPublish ? "当前账号仅可查看" : dirty ? "请先保存草稿" : ""}</span><div className="experience-action-buttons">{canEdit && <button className="experience-button" disabled={busy || !reasonValid || issues.length > 0} onClick={() => void execute({ action: "save_draft", policy })}>保存草稿</button>}{canPublish && <button ref={publishButton} className="experience-button primary" disabled={busy || dirty || !snapshot.draft || !reasonValid || Boolean(snapshot.scheduled)} onClick={() => setConfirm(true)}>核对并发布</button>}</div></div></footer>
    </>}
    <dialog ref={dialogRef} className="experience-dialog" onCancel={event => { if (busy) event.preventDefault(); else setConfirm(false); }} aria-labelledby="experience-publish-title"><div><h3 id="experience-publish-title">发布规则</h3><p>每日恢复时间：<strong>{String(policy.reset.hour).padStart(2, "0")}:00</strong>（{policy.reset.timezone === "Asia/Shanghai" ? "北京时间" : "UTC"}）；同时进行 <strong>{policy.protection.concurrent}</strong> 个任务。</p><p>每日免费额度沿用「AI 运营设置」中的用户分组配置（新注册用户 / 已实名用户 / 已下单买家 / 认证创作者）。</p><p>购买赠送：{policy.purchase.enabled ? `每单创作 ${policy.purchase.creation} 次、展示 ${policy.purchase.display} 次` : "关闭"}</p><p>{snapshot?.application === "generation_runtime" ? "发布后按设定时间生效，进行中的任务沿用提交时规则。" : "仅发布配置，计次与赠送仍未启用。"}</p><label>配置生效时间<select disabled={busy} value={schedule} onChange={e => setSchedule(e.target.value)}><option value="now">立即</option><option value="later">指定时间（北京时间）</option></select></label>{schedule === "later" && <label>发布时间<input type="datetime-local" disabled={busy} value={effective} onChange={e => setEffective(e.target.value)}/></label>}<p>原因：{reason}</p><div className="experience-dialog-actions"><button className="experience-button" disabled={busy} onClick={() => { setConfirm(false); publishButton.current?.focus(); }}>返回修改</button><button className="experience-button primary" disabled={busy || (schedule === "later" && !effective)} onClick={() => { let effectiveAt: string | null = null; if (schedule === "later") { const date = new Date(`${effective}:00+08:00`); if (!Number.isFinite(date.getTime())) { setError("请选择有效的发布时间"); setConfirm(false); return; } effectiveAt = date.toISOString(); } void execute({ action: "publish", effectiveAt }); }}>{busy ? "正在发布…" : "确认发布配置"}</button></div></div></dialog>
  </div>;
}
