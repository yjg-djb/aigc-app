import { useEffect, useRef, useState } from "react";
import { getCurrentSession, onAuthStateChange, type AuthSession } from "../../services/identity";
import { canOpenPlatformPanel, parsePermissionsEffectKey, permissionsEffectKey } from "./platformPermissions";
import { createRefundReviewApi, refundWorkLabels, refundProviderLabels, type RefundProvider, type RefundOperation, type RefundReviewApi } from "./refundReviewApi";
import { useRefundReview } from "./useRefundReview";

const button = "min-h-11 rounded-xl px-4 py-2 text-sm font-semibold transition-colors motion-reduce:transition-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2";
const card = "min-w-0 rounded-2xl bg-white p-4 ring-1 ring-slate-200";
const statusStyle = { scheduled: "bg-slate-100 text-slate-700", leased: "bg-indigo-50 text-indigo-800", retry_wait: "bg-sky-50 text-sky-900", needs_review: "bg-amber-50 text-amber-900", completed: "bg-emerald-50 text-emerald-900" };
const businessLabels = { pending: "待处理", processing: "退款处理中", succeeded: "退款成功", failed: "退款失败" };
const amount = (row: RefundOperation) => new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" }).format(row.amountMinor / 100);
function reason(code: string | null, provider: RefundProvider) {
  const prefix = provider === "alipay" ? "ALIPAY" : "WECHATPAY";
  if (!code) return "暂无异常记录";
  if (code === `${prefix}_REFUND_RETRY_BUDGET_EXHAUSTED`) return "多次查询仍未确认，需要人工复核。";
  if ([`${prefix}_REFUND_CHANNEL_REVIEW_REQUIRED`, `${prefix}_REFUND_EXECUTION_REVIEW_REQUIRED`].includes(code)) return "渠道状态或退款路径需要人工复核。";
  if ([`${prefix}_REFUND_OUTCOME_UNKNOWN`, `${prefix}_REFUND_QUERY_UNCONFIRMED`].includes(code)) return "渠道结果暂未确认，将按计划再次查询。";
  return "执行异常，请核对原退款记录后安排复核。";
}
export function RefundReviewPage({ api, provider = "wechatpay" }: { api: RefundReviewApi; provider?: RefundProvider }) {
  const model = useRefundReview(api), [filter, setFilter] = useState("all"), [note, setNote] = useState("");
  const locked = model.busy || Boolean(model.intent), row = model.detail;
  const detailHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (row) detailHeading.current?.focus(); }, [row]);
  const shown = model.rows?.filter(item => filter === "all" || (filter === "review" ? item.workStatus === "needs_review" : filter === "completed" ? item.refundStatus === "succeeded" : item.refundStatus !== "succeeded" && item.workStatus !== "needs_review"));
  const eligible = row?.refundStatus === "processing" && row.dispatched && row.workStatus !== "leased";
  return <section className="mt-4 min-w-0 space-y-4 text-base leading-6 text-slate-950" aria-labelledby={`${provider}-refund-title`} aria-busy={model.loading || model.busy}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold tracking-wide text-slate-600">交易与售后</p><h2 id={`${provider}-refund-title`} className="mt-1 text-xl font-bold">{refundProviderLabels[provider]}退款核对</h2><p className="mt-1 text-sm text-slate-600">查看退款进度，对异常记录安排原单复核。</p></div><button className={`${button} bg-slate-950 text-white hover:bg-slate-800`} disabled={model.loading || locked} onClick={() => void model.load()}>刷新列表</button></div>
    {model.error && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">{model.error}</p>}
    {model.notice && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">{model.notice}</p>}
    <div className={card}><div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-600">最近最多50笔退款 · 筛选仅作用于当前列表</p><label className="flex flex-wrap items-center gap-2 text-sm font-semibold">显示状态<select className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 focus-visible:outline-indigo-600" value={filter} disabled={locked} onChange={event => setFilter(event.target.value)}><option value="all">全部</option><option value="processing">处理中</option><option value="review">待人工复核</option><option value="completed">已完成</option></select></label></div>
      {model.loading && !model.selected && <p role="status" className="py-8 text-center text-slate-600">正在读取退款记录…</p>}
      {shown?.length === 0 && <p className="py-8 text-center text-slate-600">{model.rows?.length ? "当前筛选下没有退款记录。" : "当前列表没有退款记录。"}</p>}
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">{shown?.map(item => <li key={item.refundId} className="min-w-0 rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap justify-between gap-2"><strong className="text-lg tabular-nums">{amount(item)}</strong><span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusStyle[item.workStatus]}`}>{refundWorkLabels[item.workStatus]}</span></div><p className="mt-2 text-sm font-medium">{businessLabels[item.refundStatus]}</p><p className="mt-1 break-all text-xs leading-5 text-slate-600">退款编号：{item.refundId}</p><button className={`${button} mt-3 w-full bg-slate-100 text-slate-900 hover:bg-slate-200`} disabled={locked} aria-pressed={model.selected === item.refundId} aria-label={`查看退款 ${item.refundId}`} onClick={() => { setNote(""); void model.open(item.refundId); }}>查看详情</button></li>)}</ul>
    </div>
    {model.selected && <section className={card} aria-labelledby="refund-detail-title"><h3 ref={detailHeading} tabIndex={-1} id="refund-detail-title" className="text-lg font-bold focus-visible:outline-indigo-600">退款详情</h3>
      {model.loading && <p role="status" className="mt-3 text-slate-600">正在核对最新状态…</p>}
      {!row && !model.loading && <button className={`${button} mt-3 bg-slate-100`} onClick={() => void model.open(model.selected!)}>重读详情</button>}
      {row && <><dl className="mt-4 grid gap-4 sm:grid-cols-2">{[["退款金额", amount(row)], ["业务状态", businessLabels[row.refundStatus]], ["核对状态", refundWorkLabels[row.workStatus]], ["累计核对", `${row.attempt}次`], ["下次核对", row.nextAttemptAt ? new Date(row.nextAttemptAt).toLocaleString("zh-CN") : "暂无计划"], ["退款编号", row.refundId], ["订单编号", row.orderId], ["售后编号", row.afterSaleId]].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1 break-all text-sm font-semibold">{value}</dd></div>)}</dl><p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{reason(row.errorCode, provider)}</p>
        {eligible ? <form className="mt-5 space-y-3 border-t border-slate-200 pt-4" onSubmit={event => { event.preventDefault(); void model.recheck(note); }}><label className="block text-sm font-semibold" htmlFor="refund-review-note">核对说明</label><textarea id="refund-review-note" rows={3} maxLength={500} disabled={locked} value={model.intent?.command.note ?? note} onChange={event => setNote(event.target.value)} aria-describedby="refund-review-help" className="w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-base focus-visible:outline-indigo-600 disabled:bg-slate-50"/><p id="refund-review-help" className="text-sm text-slate-600">填写8至500字单行说明。复核只查询这笔原退款；请求受理后仍需等待服务端确认结果。{provider === "alipay" && "支付宝首次查询需等待退款发起满10秒；安排复核后，请以下次核对时间为准。"}</p><button type="submit" className={`${button} bg-slate-950 text-white hover:bg-slate-800`} disabled={model.busy || model.loading || (!model.intent && note.trim().length < 8)}>{model.busy ? "正在核对…" : model.intent?.accepted ? "重读最新状态" : model.intent ? "使用原操作重试" : "安排原单复核"}</button></form> : <p className="mt-4 text-sm text-slate-600">{row.refundStatus === "succeeded" ? "此退款已完成，无需再次复核。" : row.workStatus === "leased" ? "正在核对，请稍后刷新查看结果。" : !row.dispatched ? "退款任务已入队等待核算调度器首次发起，无需手动安排原单复核。" : row.refundStatus === "failed" ? "支付渠道已返回退款失败，请核对上方失败原因与原订单支付记录，并在渠道侧确认后再行处置。" : "当前退款状态不支持复核。"}</p>}</>}
    </section>}
  </section>;
}

const REFUND_REVIEW_REQUIRED_PERMISSIONS = ["platform.finance.read", "platform.finance.manage"] as const;

export function RefundReviewPanel({
  provider = "wechatpay",
  permissions,
}: {
  provider?: RefundProvider;
  permissions?: readonly string[] | null;
}) {
  const [connection, setConnection] = useState<{ id: number; provider: RefundProvider; api: RefundReviewApi } | null>(null), [message, setMessage] = useState("正在核验管理员身份…");
  const permissionsKey = permissionsEffectKey(permissions);
  useEffect(() => {
    let active = true, version = 0, revoke = () => {};
    const resolvedPermissions = parsePermissionsEffectKey(permissionsKey);
    const apply = (session: AuthSession | null) => {
      revoke(); const id = ++version; setConnection(null);
      const decision = canOpenPlatformPanel(session, {
        permissions: resolvedPermissions,
        requiredPermissions: REFUND_REVIEW_REQUIRED_PERMISSIONS,
      });
      if (!decision.allowed) {
        setMessage(
          decision.reason === "permission_denied"
            ? "当前平台角色无退款核对权限，请联系管理员调整岗位权限。"
            : "退款核对需要管理员身份及双重验证，请重新登录后进入。",
        );
        return;
      }
      if (!session) return;
      let valid = true; revoke = () => { valid = false; };
      setConnection({ id, provider, api: createRefundReviewApi({ accessToken: session.access_token, isCurrent: () => active && valid }, provider) });
    };
    const unsubscribe = onAuthStateChange(session => { if (active) apply(session); });
    void getCurrentSession().then(session => { if (active && version === 0) apply(session); }).catch(() => { if (active && version === 0) setMessage("管理员身份读取失败，请重新进入后重试。"); });
    return () => { active = false; revoke(); unsubscribe(); };
  }, [provider, permissionsKey]);
  return connection?.provider === provider ? <RefundReviewPage key={`${provider}:${connection.id}`} api={connection.api} provider={provider}/> : <p role="status" className="mt-4 rounded-2xl bg-white p-4 text-sm leading-6 text-slate-700 ring-1 ring-slate-200">{message}</p>;
}
