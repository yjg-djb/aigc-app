import { useCallback, useState, type ReactNode } from "react";
import { Link, useInRouterContext, useLocation, useNavigate } from "react-router";
import { ArrowLeft, ExternalLink, RefreshCw, X } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { managementLabel } from "./managementLabels";
import { useManagementPage } from "./useManagementPage";

function SafeLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

const generationStatusLabels: Record<string, string> = {
  queued: "排队中",
  processing: "处理中",
  completed: "已完成",
  failed: "失败",
  cancel_requested: "申请取消",
  cancelled: "已取消",
};

const idoCode = (userRef: string) => userRef.replaceAll("-", "").slice(0, 8).toUpperCase();

interface Task {
  capabilities?: { retryGeneration: boolean };
  id: string;
  title: string;
  taskType: string;
  status: string;
  priority: string;
  version: number;
  userRef: string;
  reason: string;
  assignedTo: string | null;
  generationId?: string | null;
  resolution?: string | null;
  createdAt?: string | null;
  resolvedAt?: string | null;
  generation?: { generationId: string; status: string; attemptCount: number; retryable: boolean } | null;
}

interface TaskEvent {
  id: string;
  action: string;
  reason: string;
  createdAt: string;
}

const button = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const primaryButton = "inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40";

const priorityTone: Record<string, string> = {
  critical: "border-rose-200 bg-rose-50 text-rose-700",
  high: "border-amber-200 bg-amber-50 text-amber-800",
  medium: "border-blue-200 bg-blue-50 text-blue-700",
  low: "border-slate-200 bg-slate-100 text-slate-600",
};

const statusTabs = [
  ["open", "待处理"],
  ["in_progress", "处理中"],
  ["resolved", "已解决"],
  ["dismissed", "已关闭"],
  ["all", "全部"],
] as const;

const validStatuses = new Set<string>(statusTabs.map(([id]) => id));

function resolveManualTaskParams(search: string): { status: string; generation: string } {
  const params = new URLSearchParams(search);
  const rawStatus = params.get("status")?.trim() ?? "";
  const generation = (params.get("generation") ?? params.get("q") ?? "").trim();
  const status = validStatuses.has(rawStatus) ? rawStatus : generation ? "all" : "open";
  return { status, generation };
}

export function AiManualTasks({ canManage }: { canManage: boolean }) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <AiManualTasksInRouter canManage={canManage} />
    : <AiManualTasksInner canManage={canManage} locationSearch={typeof window === "undefined" ? "" : window.location.search} />;
}

function AiManualTasksInRouter({ canManage }: { canManage: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const clearGeneration = useCallback(() => {
    const params = new URLSearchParams(location.search);
    params.delete("generation");
    params.delete("q");
    const searchStr = params.toString();
    navigate({ pathname: location.pathname, search: searchStr ? `?${searchStr}` : "", hash: location.hash }, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return <AiManualTasksInner canManage={canManage} locationSearch={location.search} onClearGeneration={clearGeneration} />;
}

function AiManualTasksInner({
  canManage,
  locationSearch,
  onClearGeneration,
}: {
  canManage: boolean;
  locationSearch: string;
  onClearGeneration?: () => void;
}) {
  const initial = resolveManualTaskParams(locationSearch);
  const [status, setStatus] = useState(initial.status);
  const [generationFilter, setGenerationFilter] = useState(initial.generation);
  const [prevSearch, setPrevSearch] = useState(locationSearch);
  const [revision, setRevision] = useState(0);

  if (prevSearch !== locationSearch) {
    setPrevSearch(locationSearch);
    const next = resolveManualTaskParams(locationSearch);
    setStatus(next.status);
    setGenerationFilter(next.generation);
  }

  const handleClearGeneration = () => {
    setGenerationFilter("");
    setStatus("open");
    if (onClearGeneration) {
      onClearGeneration();
    } else if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("generation");
        url.searchParams.delete("q");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { /* ignore history sync failure */ }
    }
  };

  return (
    <section data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="人工任务状态" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {statusTabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={status === id}
              onClick={() => setStatus(id)}
              className={`h-8 rounded-md px-3 text-xs transition ${status === id ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className={button} onClick={() => setRevision(value => value + 1)}>
          <RefreshCw size={13} aria-hidden="true" />
          刷新
        </button>
      </div>
      {generationFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs text-indigo-900">
          <span>
            正在筛选关联生成任务：<strong className="font-mono">{generationFilter}</strong>
          </span>
          <button
            type="button"
            onClick={handleClearGeneration}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            <X size={12} aria-hidden="true" />
            清除筛选
          </button>
        </div>
      )}
      <p className="text-xs text-slate-500">处理生成失败、内容复核和额度异常任务。领取后再填写结案或重试原因，所有处理操作均会留档记录。</p>
      <TaskQueue key={`${status}:${revision}`} status={status} generationFilter={generationFilter} canManage={canManage} />
    </section>
  );
}

function TaskQueue({ status, generationFilter, canManage }: { status: string; generationFilter: string; canManage: boolean }) {
  const state = useManagementPage<Task>(`/api/admin/operations/ai/tasks?status=${status}`);
  const [selected, setSelected] = useState<Task | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const open = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      setSelected(await apiRequest<Task>(`/api/admin/operations/ai/tasks/${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "任务读取失败");
    } finally {
      setBusy(false);
    }
  };

  if (selected) {
    return (
      <TaskDetail
        key={`${selected.id}:${selected.version}`}
        task={selected}
        canManage={canManage}
        onBack={() => {
          setSelected(null);
          state.refresh();
        }}
        reload={async () => setSelected(await apiRequest<Task>(`/api/admin/operations/ai/tasks/${selected.id}`))}
      />
    );
  }

  const visibleItems = (state.page?.items ?? []).filter(task => {
    if (!generationFilter) return true;
    const needle = generationFilter.toLowerCase();
    const genId = (task.generation?.generationId ?? task.generationId ?? "").toLowerCase();
    return genId.includes(needle) || task.id.toLowerCase().includes(needle) || task.title.toLowerCase().includes(needle);
  });

  return (
    <div className="space-y-3">
      {(state.error || error) && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{state.error || error}</p>}
      {!state.page && !state.error && <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取任务…</p>}
      {state.page && visibleItems.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">
          {generationFilter ? "当前列表中未找到匹配该生成任务的人工工单。" : "当前没有人工任务。"}
        </div>
      )}
      {visibleItems.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">工单标题与类型</th>
                  <th className="px-3 py-2.5">优先级</th>
                  <th className="px-3 py-2.5">状态</th>
                  <th className="px-3 py-2.5">用户 / 版本</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.map(task => (
                  <tr key={task.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void open(task.id)}
                        className="text-left font-semibold text-slate-900 hover:underline disabled:opacity-50"
                      >
                        {task.title}
                      </button>
                      <p className="mt-0.5 text-xs text-slate-500">{managementLabel(task.taskType)}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${priorityTone[task.priority] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
                        {managementLabel(task.priority)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs font-medium text-slate-700">{managementLabel(task.status)}</td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-500">
                      <SafeLink
                        to={`/manage/platform/users?q=${encodeURIComponent(idoCode(task.userRef))}`}
                        className="text-slate-700 hover:text-slate-950 hover:underline"
                      >
                        {idoCode(task.userRef)}
                      </SafeLink>
                      {" · v"}{task.version}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <button type="button" disabled={busy} onClick={() => void open(task.id)} className={button}>
                        查看 / 处理
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {state.page?.next_cursor && (
        <div className="text-center">
          <button type="button" className={button} disabled={state.busy} onClick={() => void state.more()}>加载更多</button>
        </div>
      )}
    </div>
  );
}

function TaskDetail({ task, canManage, onBack, reload }: { task: Task; canManage: boolean; onBack: () => void; reload: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);
  const events = useManagementPage<TaskEvent>(`/api/admin/operations/ai/tasks/${task.id}/events`);

  const act = async (action: string) => {
    const body = {
      action,
      reason,
      expected_version: task.version,
      expected_status: task.status,
      ...(action === "retry_generation"
        ? { expected_generation_status: task.generation?.status, expected_generation_attempt_count: task.generation?.attemptCount }
        : {}),
    };
    const signature = JSON.stringify(body);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/admin/operations/ai/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ ...body, idempotency_key: key }),
      });
      await reload();
      events.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "当前任务刷新失败");
    } finally {
      setBusy(false);
    }
  };

  const canRetry = task.capabilities?.retryGeneration !== false && task.generation?.status === "failed" && task.generation.retryable;
  const actions: [string, string, boolean][] = [
    ...(task.status === "open" ? [["claim", "领取任务", true] as [string, string, boolean]] : []),
    ...(task.status === "in_progress" ? [["resolve", "标记已解决", true] as [string, string, boolean], ["dismiss", "关闭任务", false] as [string, string, boolean]] : []),
    ...(canRetry ? [["retry_generation", "重试生成（可能消耗额度）", false] as [string, string, boolean]] : []),
  ];

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={onBack}>
          <ArrowLeft size={13} aria-hidden="true" />
          返回任务列表
        </button>
        <button type="button" className={button} disabled={busy} onClick={() => void refresh()}>
          <RefreshCw size={13} aria-hidden="true" />
          刷新当前任务
        </button>
      </div>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-slate-900">{task.title}</h3>
            <p className="mt-1 text-xs text-slate-500">
              {managementLabel(task.taskType)} · 状态：{managementLabel(task.status)} · 优先级：{managementLabel(task.priority)} · 版本 v{task.version}
            </p>
          </div>
          <span className={`rounded-md border px-2.5 py-0.5 text-xs font-semibold ${priorityTone[task.priority] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
            {managementLabel(task.priority)}
          </span>
        </div>

        <p className="rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">{task.reason}</p>

        <dl className="grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
          <div><dt className="inline text-slate-400">处理人：</dt><dd className="inline font-mono text-slate-800">{task.assignedTo || "未领取"}</dd></div>
          <div>
            <dt className="inline text-slate-400">关联用户：</dt>
            <dd className="inline font-mono text-slate-800">
              <SafeLink
                to={`/manage/platform/users?q=${encodeURIComponent(idoCode(task.userRef))}`}
                className="inline-flex items-center gap-1 font-semibold text-slate-800 hover:text-slate-950 hover:underline"
              >
                {task.userRef}
                <ExternalLink size={11} aria-hidden="true" />
              </SafeLink>
            </dd>
          </div>
          {(task.generationId || task.generation?.generationId) && (
            <div className="sm:col-span-2">
              <dt className="inline text-slate-400">关联生成任务：</dt>
              <dd className="inline break-all font-mono text-slate-800">
                <SafeLink
                  to={`/manage/platform/ai?generation=${encodeURIComponent(task.generation?.generationId || task.generationId || "")}`}
                  className="inline-flex items-center gap-1 font-semibold text-slate-800 hover:text-slate-950 hover:underline"
                >
                  {task.generation?.generationId || task.generationId}
                  <ExternalLink size={11} aria-hidden="true" />
                </SafeLink>
                {task.generation
                  ? `（${generationStatusLabels[task.generation.status] || managementLabel(task.generation.status)} · 第 ${task.generation.attemptCount} 次）`
                  : ""}
              </dd>
            </div>
          )}
          {task.createdAt && <div><dt className="inline text-slate-400">创建时间：</dt><dd className="inline">{new Date(task.createdAt).toLocaleString("zh-CN")}</dd></div>}
          {task.resolvedAt && <div><dt className="inline text-slate-400">结案时间：</dt><dd className="inline">{new Date(task.resolvedAt).toLocaleString("zh-CN")}</dd></div>}
        </dl>

        {task.resolution && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            <strong>结案说明：</strong>{task.resolution}
          </p>
        )}

        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

        {canManage && ["open", "in_progress"].includes(task.status) && actions.length > 0 && (
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
              处理原因
              <textarea
                value={reason}
                maxLength={500}
                onChange={event => setReason(event.target.value)}
                placeholder="填写至少 4 个字符的处理依据"
                className="min-h-24 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm font-normal text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
              />
            </label>
            <div className="flex flex-wrap gap-2.5">
              {actions.map(([action, label, isPrimary]) => (
                <button key={action} type="button" className={isPrimary ? primaryButton : button} disabled={busy || reason.trim().length < 4} onClick={() => void act(action)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-bold text-slate-900">处理记录</h3>
        {events.error && <p role="alert" className="mt-2 text-xs text-rose-700">{events.error}</p>}
        <div className="mt-3 space-y-2">
          {events.page?.items.length === 0 && <p className="text-xs text-slate-400">暂无处理记录</p>}
          {events.page?.items.map(event => (
            <p key={event.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700">
              <strong className="text-slate-900">{managementLabel(event.action)}</strong> · {event.reason} · <span className="text-slate-400">{new Date(event.createdAt).toLocaleString("zh-CN")}</span>
            </p>
          ))}
        </div>
        {events.page?.next_cursor && (
          <button type="button" className={`${button} mt-3`} disabled={events.busy} onClick={() => void events.more()}>更多处理记录</button>
        )}
      </section>
    </div>
  );
}

