import { useEffect, useState, type MouseEventHandler, type ReactNode } from "react";
import { Link, useInRouterContext, useLocation } from "react-router";
import { AlertCircle, ExternalLink, RefreshCw, Sparkles } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { ManagementSplitView } from "./ManagementSplitView";

function SafeLink({ to, className, children, onClick }: { to: string; className?: string; children: ReactNode; onClick?: MouseEventHandler<HTMLAnchorElement> }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className} onClick={onClick}>{children}</Link> : <a href={to} className={className} onClick={onClick}>{children}</a>;
}

interface Generation {
  generationId: string;
  userRef?: string;
  userName?: string | null;
  subjectTitle?: string | null;
  subjectType?: string | null;
  taskMode?: string | null;
  provider?: string;
  model?: string;
  attemptCount?: number;
  maxAttempts?: number;
  kind: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  resultAvailable: boolean;
  errorCode: string | null;
  billing: { estimatedCredits: number; priceVersion: string };
}

const kinds: Record<string, string> = { product: "创作", scene: "展示" };
const taskModeLabels: Record<string, string> = {
  creative: "AI 创作",
  try_on: "AI 试穿",
  wearable_v1: "AI 穿戴",
  vehicle_product_v1: "车身改色",
  display: "场景展示",
  product: "AI 创作",
  scene: "场景展示",
};

// What a failure means for the user, in plain words; the code stays available on hover.
const failures: Record<string, string> = {
  AI_AGENT_UNDELIVERED: "AI 服务没有返回结果",
  UPSTREAM_FAILURE: "AI 服务出错",
  AI_PROVIDER_FAILED: "AI 服务出错",
  AI_AGENT_UPSTREAM_FAILED: "AI 服务出错",
  AI_PROVIDER_INVALID_RESPONSE: "AI 服务返回的结果无法使用",
  AI_PROVIDER_INVALID_ASSET: "AI 服务返回的图片无法使用",
  AI_WORKER_LEASE_EXPIRED: "处理超时",
  AI_AGENT_INPUT_REVIEW_REQUIRED: "输入内容需要人工复核",
  AI_AGENT_CONTENT_REVIEW_REQUIRED: "生成内容需要人工复核",
};

const statusBadge: Record<string, string> = {
  completed: "border-emerald-200 bg-emerald-50 text-emerald-700",
  failed: "border-rose-200 bg-rose-50 text-rose-700",
  processing: "border-indigo-200 bg-indigo-50 text-indigo-700",
  queued: "border-slate-200 bg-slate-100 text-slate-600",
  cancelled: "border-slate-200 bg-slate-100 text-slate-500",
  cancel_requested: "border-amber-200 bg-amber-50 text-amber-800",
};

interface Page {
  items: Generation[];
  has_more: boolean;
  next_cursor: string | null;
}

const statuses: Record<string, string> = {
  all: "全部状态",
  queued: "排队中",
  processing: "处理中",
  completed: "已完成",
  failed: "失败",
  cancel_requested: "申请取消",
  cancelled: "已取消",
};

function modeLabel(item: Generation): string {
  if (item.taskMode && taskModeLabels[item.taskMode]) return taskModeLabels[item.taskMode]!;
  if (item.subjectType && taskModeLabels[item.subjectType]) return taskModeLabels[item.subjectType]!;
  return kinds[item.kind] || item.kind;
}

function idoCode(userRef?: string): string {
  return userRef ? userRef.replaceAll("-", "").slice(0, 8).toUpperCase() : "";
}

function resolveGenerationParam(search: string): string {
  return (new URLSearchParams(search).get("generation") ?? "").trim();
}

export function AiTaskList() {
  const inRouter = useInRouterContext();
  return inRouter
    ? <AiTaskListInRouter />
    : <AiTaskListInner locationSearch={typeof window === "undefined" ? "" : window.location.search} />;
}

function AiTaskListInRouter() {
  const { search } = useLocation();
  return <AiTaskListInner locationSearch={search} />;
}

function AiTaskListInner({ locationSearch }: { locationSearch: string }) {
  const [status, setStatus] = useState("all");
  const [revision, setRevision] = useState(0);
  const targetGeneration = resolveGenerationParam(locationSearch);

  return (
    <section data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="任务状态筛选" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {Object.entries(statuses).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => setStatus(key)}
              className={`h-8 rounded-md px-3 text-xs transition ${status === key ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          onClick={() => setRevision(v => v + 1)}
        >
          <RefreshCw size={13} aria-hidden="true" />
          刷新任务
        </button>
      </div>
      <p className="text-xs text-slate-500">用户在 APP 发起的创作、试穿与展示任务（按时间倒序）。失败任务自动进入「AI 人工处理」；积分为预估，不代表实际扣费。</p>
      <TaskPage key={`${status}:${revision}`} status={status} targetGeneration={targetGeneration} />
    </section>
  );
}

function TaskPage({ status, targetGeneration }: { status: string; targetGeneration: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(targetGeneration || null);
  const [prevTarget, setPrevTarget] = useState(targetGeneration);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (prevTarget !== targetGeneration) {
    setPrevTarget(targetGeneration);
    if (targetGeneration) setSelectedId(targetGeneration);
  }

  useEffect(() => {
    let active = true;
    void apiRequest<Page>(`/api/admin/operations/ai/generations?status=${encodeURIComponent(status)}&limit=40`)
      .then(value => { if (active) setPage(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "任务读取失败"); });
    return () => { active = false; };
  }, [status]);

  const more = async () => {
    if (!page?.next_cursor || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await apiRequest<Page>(`/api/admin/operations/ai/generations?status=${encodeURIComponent(status)}&limit=40&cursor=${encodeURIComponent(page.next_cursor)}`);
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "任务读取失败");
    } finally {
      setBusy(false);
    }
  };

  const items = page?.items ?? [];
  const selected = items.find(item => item.generationId === selectedId) ?? null;

  const list = (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}，请刷新重试。</p>}
      {!page && !error ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取生成任务…</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-14 text-center text-sm text-slate-500">当前筛选下暂无任务。</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">任务主题与模式</th>
                  <th className="px-3 py-2.5">发起用户</th>
                  <th className="px-3 py-2.5">模型 / 尝试</th>
                  <th className="px-3 py-2.5">状态</th>
                  <th className="px-3 py-2.5">更新时间</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map(item => (
                  <tr
                    key={item.generationId}
                    aria-selected={item.generationId === selectedId}
                    onClick={() => setSelectedId(item.generationId)}
                    className={`cursor-pointer transition ${item.generationId === selectedId ? "bg-slate-900/[0.04]" : "hover:bg-slate-50/60"}`}
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{item.subjectTitle || `${modeLabel(item)}任务`}</span>
                        <span className="inline-flex items-center gap-0.5 rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700">
                          <Sparkles size={10} aria-hidden="true" />
                          {modeLabel(item)}
                        </span>
                      </div>
                      {item.subjectType && item.subjectType !== item.taskMode && (
                        <p className="mt-0.5 text-xs text-slate-500">{item.subjectType}</p>
                      )}
                      {item.status === "failed" && (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs text-rose-700" title={item.errorCode || undefined}>
                          <AlertCircle size={12} aria-hidden="true" />
                          {(item.errorCode && failures[item.errorCode]) || "生成失败"}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 align-top text-xs" onClick={e => e.stopPropagation()}>
                      {item.userRef ? (
                        <SafeLink
                          to={`/manage/platform/users?q=${encodeURIComponent(idoCode(item.userRef))}`}
                          className="group inline-block text-left"
                        >
                          <p className="font-medium text-slate-800 group-hover:text-slate-950 group-hover:underline">{item.userName || "未设置昵称"}</p>
                          <p className="font-mono text-slate-400 group-hover:text-slate-600">IDO {idoCode(item.userRef)}</p>
                        </SafeLink>
                      ) : (
                        <p className="font-medium text-slate-800">{item.userName || "未设置昵称"}</p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 align-top text-xs text-slate-600">
                      <p className="max-w-[140px] truncate font-mono text-[11px]">{item.model || item.provider || "--"}</p>
                      <p className="mt-0.5 text-slate-400">
                        {item.attemptCount !== undefined ? `第 ${item.attemptCount}/${item.maxAttempts ?? 1} 次 · ` : ""}
                        {item.billing.estimatedCredits} 积分
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 align-top">
                      <span className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${statusBadge[item.status] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
                        {statuses[item.status] || item.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 align-top text-xs tabular-nums text-slate-500">
                      {new Date(item.updatedAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right align-top" onClick={e => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-2">
                        <button type="button" onClick={() => setSelectedId(item.generationId)} className="h-8 rounded-md px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                          详情
                        </button>
                        {item.status === "failed" && (
                          <SafeLink
                            to={`/manage/platform/ai-tasks?generation=${encodeURIComponent(item.generationId)}`}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            去人工处理
                          </SafeLink>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {page?.has_more && (
        <div className="text-center">
          <button type="button" disabled={busy} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40" onClick={() => void more()}>
            {busy ? "正在读取…" : "加载更多任务"}
          </button>
        </div>
      )}
    </div>
  );

  const detail = selected ? (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <span className="inline-flex items-center gap-1 rounded bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">{modeLabel(selected)}</span>
          <h3 className="mt-1.5 text-base font-bold text-slate-900">{selected.subjectTitle || `${modeLabel(selected)}任务`}</h3>
        </div>
        <span className={`shrink-0 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${statusBadge[selected.status] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
          {statuses[selected.status] || selected.status}
        </span>
      </div>
      <dl className="space-y-2 text-xs">
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500">发起用户</dt>
          <dd className="font-semibold text-slate-900">
            {selected.userRef ? (
              <SafeLink
                to={`/manage/platform/users?q=${encodeURIComponent(idoCode(selected.userRef))}`}
                className="inline-flex items-center gap-1 hover:underline"
              >
                {selected.userName || "未设置昵称"} (IDO {idoCode(selected.userRef)})
                <ExternalLink size={11} aria-hidden="true" />
              </SafeLink>
            ) : (
              selected.userName || "未设置昵称"
            )}
          </dd>
        </div>
        <div className="flex justify-between gap-2"><dt className="text-slate-500">任务类别</dt><dd className="text-slate-800">{[selected.subjectType, kinds[selected.kind] || selected.kind].filter(Boolean).join(" · ")}</dd></div>
        {selected.provider && <div className="flex justify-between gap-2"><dt className="text-slate-500">服务 / 模型</dt><dd className="font-mono text-slate-800">{selected.provider} / {selected.model}</dd></div>}
        {selected.attemptCount !== undefined && <div className="flex justify-between gap-2"><dt className="text-slate-500">执行尝试</dt><dd className="tabular-nums text-slate-800">{selected.attemptCount} / {selected.maxAttempts ?? 1}</dd></div>}
        <div className="flex justify-between gap-2"><dt className="text-slate-500">预估积分</dt><dd className="tabular-nums text-slate-800">{selected.billing.estimatedCredits}（{selected.billing.priceVersion}）</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-slate-500">结果产物</dt><dd className="text-slate-800">{selected.resultAvailable ? "已生成可用" : "暂无产物"}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-slate-500">创建时间</dt><dd className="tabular-nums text-slate-700">{new Date(selected.createdAt).toLocaleString("zh-CN")}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-slate-500">更新时间</dt><dd className="tabular-nums text-slate-700">{new Date(selected.updatedAt).toLocaleString("zh-CN")}</dd></div>
      </dl>
      {selected.status === "failed" && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
          <p className="font-semibold">{(selected.errorCode && failures[selected.errorCode]) || "生成失败"}</p>
          {selected.errorCode && <p className="mt-1 font-mono text-[11px] text-rose-600">错误码：{selected.errorCode}</p>}
          <SafeLink
            to={`/manage/platform/ai-tasks?generation=${encodeURIComponent(selected.generationId)}`}
            className="mt-2 inline-flex items-center gap-1 font-semibold text-rose-900 underline underline-offset-2"
          >
            前往 AI 人工处理队列 <ExternalLink size={11} aria-hidden="true" />
          </SafeLink>
        </div>
      )}
      <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
        任务编号：<span className="break-all font-mono text-slate-700">{selected.generationId}</span>
      </div>
    </section>
  ) : null;

  return <ManagementSplitView list={list} detail={detail} detailKey={selectedId} detailTitle="生成任务详情" onCloseDetail={() => setSelectedId(null)} notice={null} />;
}

