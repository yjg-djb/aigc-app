import { useEffect, useRef, useState } from "react";
import { getCurrentSession, onAuthStateChange, type AuthSession } from "../../services/identity";
import { canOpenPlatformPanel, parsePermissionsEffectKey, permissionsEffectKey } from "./platformPermissions";
import { createPrivateRecoveryApi, recoveryReasons, ownershipReasons, validRecoveryNote, type RecoveryApi } from "./privateRecoveryApi";
import { usePrivateRecovery, usePrivateOwnershipBlocks } from "./usePrivateRecovery";

const button = "min-h-11 rounded-xl px-4 py-2 text-sm font-semibold transition-colors motion-reduce:transition-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2";
const card = "min-w-0 rounded-2xl bg-white p-4 ring-1 ring-slate-200";
const time = (value: string | null) => value ? new Date(value).toLocaleString("zh-CN") : "暂无记录";
const yes = (value: boolean) => value ? "已有记录" : "尚无记录";
const jobLabels: Record<string, string> = { queued: "等待处理", processing: "处理中", completed: "已完成", failed: "失败", cancel_requested: "正在取消", cancelled: "已取消" };
export function PrivateRecoveryPage({ api }: { api: RecoveryApi }) {
  const model = usePrivateRecovery(api), locked = model.busy || Boolean(model.intent), row = model.detail?.snapshot;
  const ownership = usePrivateOwnershipBlocks(api);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (row) heading.current?.focus(); }, [row]);
  if (ownership.denied || model.error === "管理员身份或双重验证已失效，请重新登录。") return <p role="alert" className={`${card} mt-4 text-sm text-amber-950`}>管理员身份或双重验证已失效，请重新登录。</p>;
  return <section className="mt-4 min-w-0 space-y-4 text-base leading-6 text-slate-950" aria-labelledby="private-recovery-title" aria-busy={model.loading || model.busy}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold tracking-wide text-slate-600">AI 创作 · 运行与复核</p><h2 id="private-recovery-title" className="mt-1 text-xl font-bold">私有任务复核</h2><p className="mt-1 text-sm text-slate-600">查看原任务进度、等待原因和已有复核记录。</p></div><button className={`${button} bg-slate-950 text-white hover:bg-slate-800`} disabled={model.loading || locked} onClick={() => void model.load()}>刷新至首页</button></div>
    {model.error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">{model.error}</p>}
    {model.notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">{model.notice}</p>}
    <section className={card} aria-labelledby="private-ownership-title" aria-busy={ownership.loading}>
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 id="private-ownership-title" className="text-lg font-bold">存储归属待核对</h3><p className="mt-1 max-w-3xl text-sm text-slate-600">本候选库的只读诊断，包含未关联 Agent 的历史记录。每页最多20项，按任务编号排列。</p></div><button className={`${button} bg-slate-100 text-slate-900 hover:bg-slate-200`} disabled={ownership.loading} onClick={() => void ownership.load()}>重新读取归属首页</button></div>
      {ownership.error && <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{ownership.error}</p>}
      {ownership.loading && <p role="status" className="py-6 text-center text-slate-600">正在读取存储归属…</p>}
      {ownership.items?.length === 0 && <p className="py-6 text-center text-slate-600">本页没有存储归属待核对记录。</p>}
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">{ownership.items?.map(item => <li key={item.generationId} className="min-w-0 rounded-xl border border-slate-200 p-4"><strong className="text-sm text-amber-950">{ownershipReasons[item.reason]}</strong><p className="mt-2 break-all text-sm leading-6">任务编号：{item.generationId}</p><p className="mt-2 text-sm text-slate-600">{item.agentScope === "missing" ? "缺少 Agent 范围记录（历史任务）" : "已有 Agent 范围记录"}</p></li>)}</ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-600">这里只展示核对原因，后续处置需另行确认原来源证据。</p><button className={`${button} bg-slate-100 text-slate-900 hover:bg-slate-200`} disabled={!ownership.nextCursor || ownership.loading} onClick={() => void ownership.load(ownership.nextCursor)}>归属记录下一页</button></div>
    </section>
    <section className={card} aria-label="任务列表"><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-600">每页最多20项 · 按任务编号排列</p><button className={`${button} bg-slate-100 text-slate-900 hover:bg-slate-200`} disabled={!model.nextCursor || model.loading || locked} onClick={() => void model.load(model.nextCursor)}>下一页</button></div>
      {model.loading && !model.selected && <p role="status" className="py-8 text-center text-slate-600">正在读取任务…</p>}
      {model.rows?.length === 0 && <p className="py-8 text-center text-slate-600">本页没有可查看的任务。</p>}
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">{model.rows?.map(item => <li key={item.snapshot.generationId} className="min-w-0 rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-base">{jobLabels[item.snapshot.generationStatus]}</strong><span className={`rounded-full px-3 py-1 text-xs font-semibold ${item.snapshot.reason === "completed" ? "bg-emerald-50 text-emerald-900" : ["lease_active", "retry_wait"].includes(item.snapshot.reason) ? "bg-indigo-50 text-indigo-900" : "bg-amber-50 text-amber-950"}`}>{recoveryReasons[item.snapshot.reason]}</span></div><p className="mt-3 break-all text-xs leading-5 text-slate-600">任务编号：{item.snapshot.generationId}</p><p className="mt-1 text-sm text-slate-600">已记录 {item.snapshot.reviewCount} 次人工复核</p><button className={`${button} mt-3 w-full bg-slate-100 text-slate-900 hover:bg-slate-200`} disabled={locked || model.loading} aria-pressed={model.selected === item.snapshot.generationId} aria-label={`查看任务 ${item.snapshot.generationId}`} onClick={() => void model.open(item.snapshot.generationId)}>查看详情</button></li>)}</ul>
    </section>
    {model.selected && <section className={card} aria-labelledby="private-recovery-detail"><h3 ref={heading} tabIndex={-1} id="private-recovery-detail" className="text-lg font-bold focus-visible:outline-indigo-600">任务详情与复核</h3>
      {model.loading && <p role="status" className="mt-3 text-slate-600">正在读取最新状态…</p>}
      {!row && !model.loading && <button className={`${button} mt-3 bg-slate-100`} onClick={() => void model.open(model.selected!, true)}>重读最新状态</button>}
      {row && <><p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm font-semibold text-slate-800">{recoveryReasons[row.reason]}</p>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">{[["任务编号", row.generationId], ["账号编号", row.userId], ["任务状态", jobLabels[row.generationStatus]], ["任务更新时间", time(row.generationUpdatedAt)], ["下次恢复核对", time(row.nextAttemptAt)], ["原结果到期时间", time(row.expiresAt)], ["原任务号", yes(row.hasTask)], ["原发布意图", yes(row.hasPublication)], ["原审核回执", yes(row.hasReviewReceipt)], ["恢复核对次数", `${row.recoveryAttempt ?? 0}次`], ["文件当前是否存在", "尚未检查"], ["最近缺失观察", time(row.absenceObservedAt)]].map(([label, value]) => <div className="min-w-0" key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1 break-all text-sm font-semibold">{value}</dd></div>)}</dl>
        <form className="mt-5 space-y-3 border-t border-slate-200 pt-4" onSubmit={event => { event.preventDefault(); void model.review(); }}><label htmlFor="private-recovery-note" className="block text-sm font-semibold">复核说明</label><textarea id="private-recovery-note" rows={3} maxLength={500} value={model.intent?.command.note ?? model.note} disabled={locked || model.loading} onChange={event => model.setNote(event.target.value)} aria-describedby="private-recovery-note-help" className="w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-base focus-visible:outline-indigo-600 disabled:bg-slate-50"/><p id="private-recovery-note-help" className="text-sm text-slate-600">填写8至500字单行说明，记录核对结果与后续事项。备注不会将任务标记为完成，也不会替代内容审核。</p><button type="submit" className={`${button} bg-slate-950 text-white hover:bg-slate-800`} disabled={model.busy || model.loading || (!model.intent && !validRecoveryNote(model.note))}>{model.busy ? "正在保存并核对…" : model.intent?.accepted ? "重读保存后的状态" : model.intent ? "使用原操作重试" : "保存复核记录"}</button></form>
        <section className="mt-5 border-t border-slate-200 pt-4" aria-label="最近复核记录"><h4 className="font-semibold">最近复核记录</h4><p className="mt-1 text-sm text-slate-600">共 {row.reviewCount} 条，最多显示最近20条。</p>{model.detail?.reviews.length === 0 && <p className="mt-3 text-sm text-slate-600">尚无人工复核记录。</p>}<ol className="mt-3 space-y-3">{model.detail?.reviews.map(item => <li key={item.reviewId} className="min-w-0 rounded-xl bg-slate-50 p-3"><p className="break-words text-sm">{item.note}</p><p className="mt-2 break-all text-xs text-slate-600">管理员：{item.actorId}</p><time className="text-xs text-slate-600" dateTime={item.createdAt}>{time(item.createdAt)}</time></li>)}</ol></section>
      </>}
    </section>}
  </section>;
}
const PRIVATE_RECOVERY_REQUIRED_PERMISSIONS = ["platform.ai.read", "platform.ai.manage"] as const;

export function PrivateRecoveryPanel({ permissions }: { permissions?: readonly string[] | null } = {}) {
  const [connection, setConnection] = useState<{ id: number; api: RecoveryApi } | null>(null), [message, setMessage] = useState("正在核验管理员身份…");
  const permissionsKey = permissionsEffectKey(permissions);
  useEffect(() => {
    let active = true, version = 0, revoke = () => {};
    const resolvedPermissions = parsePermissionsEffectKey(permissionsKey);
    const apply = (session: AuthSession | null) => {
      revoke(); const id = ++version; setConnection(null);
      const decision = canOpenPlatformPanel(session, {
        permissions: resolvedPermissions,
        requiredPermissions: PRIVATE_RECOVERY_REQUIRED_PERMISSIONS,
      });
      if (!decision.allowed) {
        setMessage(
          decision.reason === "permission_denied"
            ? "当前平台角色无 AI 任务复核权限，请联系管理员调整岗位权限。"
            : "任务复核需要管理员身份及双重验证，请重新登录后进入。",
        );
        return;
      }
      if (!session) return;
      let valid = true; revoke = () => { valid = false; };
      setConnection({ id, api: createPrivateRecoveryApi({ accessToken: session.access_token, isCurrent: () => active && valid }, session.user.id) });
    };
    const unsubscribe = onAuthStateChange(session => { if (active) apply(session); });
    void getCurrentSession().then(session => { if (active && version === 0) apply(session); }).catch(() => { if (active && version === 0) setMessage("管理员身份读取失败，请重新进入后重试。"); });
    return () => { active = false; revoke(); unsubscribe(); };
  }, [permissionsKey]);
  return connection ? <PrivateRecoveryPage key={connection.id} api={connection.api}/> : <p role="status" className="mt-4 rounded-2xl bg-white p-4 text-sm leading-6 text-slate-700 ring-1 ring-slate-200">{message}</p>;
}
