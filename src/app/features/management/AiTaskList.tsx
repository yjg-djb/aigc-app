import { useEffect, useState } from "react";
import { Link } from "react-router";
import { apiRequest } from "../../services/httpClient";
interface Generation { generationId: string; userRef?: string; userName?: string | null; subjectTitle?: string | null; subjectType?: string | null; kind: string; status: string; createdAt: string; updatedAt: string; resultAvailable: boolean; errorCode: string | null; billing: { estimatedCredits: number; priceVersion: string } }
const kinds: Record<string, string> = { product: "创作", scene: "展示" };
// What a failure means for the user, in plain words; the code stays available on hover.
const failures: Record<string, string> = { AI_AGENT_UNDELIVERED: "AI 服务没有返回结果", UPSTREAM_FAILURE: "AI 服务出错", AI_PROVIDER_FAILED: "AI 服务出错", AI_AGENT_UPSTREAM_FAILED: "AI 服务出错", AI_PROVIDER_INVALID_RESPONSE: "AI 服务返回的结果无法使用", AI_PROVIDER_INVALID_ASSET: "AI 服务返回的图片无法使用", AI_WORKER_LEASE_EXPIRED: "处理超时", AI_AGENT_INPUT_REVIEW_REQUIRED: "输入内容需要人工复核", AI_AGENT_CONTENT_REVIEW_REQUIRED: "生成内容需要人工复核" };
const statusTone: Record<string, string> = { completed: "text-emerald-700", failed: "text-rose-700", processing: "text-indigo-700", queued: "text-slate-600", cancelled: "text-slate-500", cancel_requested: "text-amber-700" };
interface Page { items: Generation[]; has_more: boolean; next_cursor: string | null }
const statuses: Record<string, string> = { all: "全部状态", queued: "排队中", processing: "处理中", completed: "已完成", failed: "失败", cancel_requested: "申请取消", cancelled: "已取消" };
export function AiTaskList() {
  const [status, setStatus] = useState("all"), [revision, setRevision] = useState(0);
  return <section><div className="flex flex-wrap items-center justify-between gap-4"><h2 className="text-2xl font-bold">创作与试穿任务</h2><button className="min-h-11 rounded-lg border px-4" onClick={() => setRevision(v => v + 1)}>刷新任务</button></div><p className="my-4 text-sm leading-6 text-slate-600">用户在 APP 里发起的创作和展示生成，按时间倒序。失败的任务会自动进入“AI 人工处理”；积分为预估，不代表实际扣费。</p><label className="block text-sm">任务状态<select value={status} onChange={event => setStatus(event.target.value)} className="mx-3 min-h-11 rounded-lg border bg-white px-3">{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><TaskPage key={`${status}:${revision}`} status={status} /></section>;
}
function TaskPage({ status }: { status: string }) {
  const [page, setPage] = useState<Page | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { let active = true; void apiRequest<Page>(`/api/admin/operations/ai/generations?status=${encodeURIComponent(status)}&limit=40`).then(value => { if (active) setPage(value); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "任务读取失败"); }); return () => { active = false; }; }, [status]);
  const more = async () => { if (!page?.next_cursor || busy) return; setBusy(true); setError(""); try { const next = await apiRequest<Page>(`/api/admin/operations/ai/generations?status=${encodeURIComponent(status)}&limit=40&cursor=${encodeURIComponent(page.next_cursor)}`); setPage({ ...next, items: [...page.items, ...next.items] }); } catch (e) { setError(e instanceof Error ? e.message : "任务读取失败"); } finally { setBusy(false); } };
  return <div className="mt-5">{error && <p role="alert" className="my-3 rounded-lg bg-rose-50 p-4 text-rose-700">{error}，请刷新重试。</p>}{!page && !error ? <p role="status">正在读取生成任务…</p> : page?.items.length === 0 ? <p>当前筛选下暂无任务。</p> : page?.items.map(item => <article key={item.generationId} className="mb-3 flex flex-wrap items-center gap-4 rounded-xl border bg-white p-4">
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold text-slate-900">{item.subjectTitle || "未命名商品"}<span className="ml-2 text-sm font-normal text-slate-500">{[item.subjectType, kinds[item.kind] || item.kind].filter(Boolean).join(" · ")}</span><strong className={`ml-3 text-sm ${statusTone[item.status] || "text-slate-600"}`}>{statuses[item.status] || item.status}</strong></h3>
        <p className="mt-1 text-sm text-slate-500">{item.userName || "未设置昵称"}{item.userRef && ` · IDO 号 ${item.userRef.replaceAll("-", "").slice(0, 8).toUpperCase()}`} · {new Date(item.updatedAt).toLocaleString("zh-CN")} · {item.billing.estimatedCredits} 积分</p>
        {item.status === "failed" && <p className="mt-1 text-sm text-rose-700" title={item.errorCode || undefined}>{(item.errorCode && failures[item.errorCode]) || "生成失败"}</p>}
        <p className="mt-1 break-all font-mono text-[11px] text-slate-400" title="任务编号">{item.generationId}</p>
      </div>
      {item.status === "failed" && <Link to="/manage/platform/ai-tasks" className="min-h-10 rounded-lg border px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">去人工处理</Link>}
    </article>)}{page?.has_more && <button disabled={busy} className="min-h-11 rounded-lg border px-4" onClick={() => void more()}>{busy ? "正在读取…" : "加载更多任务"}</button>}</div>;
}
