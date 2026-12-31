import { useCallback, useEffect, useState } from "react";
import { Link, useInRouterContext, useLocation, useNavigate } from "react-router";
import { ArrowLeft, Search } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import type { ExperienceAvailability } from "../../../../shared/ai-experience-policy";
import { CreatorCertReviewQueue, RealNameReviewQueue, UserDetailTrustSection } from "./UserTrustWorkspace";

interface User {
  id: string;
  display_name: string;
  account_status: string;
  management_version: number;
  created_at: string;
  ai_month?: number;
  order_count?: number;
}

// The number the APP shows on the profile page ("IDO 号"); support can search by it.
const idoNumber = (id: string) => id.replaceAll("-", "").slice(0, 8).toUpperCase();

interface Quota {
  plan_key?: string;
  available_credits: number;
  reserved_credits: number;
  lifetime_charged_credits: number;
  daily_limit: number;
  active_limit: number;
  quota_version: number;
  cycle_ends_at: string;
  daily_used: number;
  active_count: number;
}

interface Detail {
  quota_controls?: { paid_adjustments: boolean; account_status_controls?: boolean };
  user: User;
  quota: Quota | null;
  experience?: ExperienceAvailability;
  deletion: { status: string; scheduled_for: string } | null;
  platform_roles: { role: string; status: string }[];
}

interface Page {
  items: User[];
  next_cursor: string | null;
  has_more: boolean;
}

const accountStatus = (value: string) =>
  ({ active: "正常", suspended: "已停用", deletion_scheduled: "注销冷静期", deletion_executing: "注销处理中", deleted: "已注销" }[value] || value);

const accountTone = (value: string) =>
  value === "active"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : value === "suspended"
      ? "border-rose-200 bg-rose-50 text-rose-700"
      : "border-amber-200 bg-amber-50 text-amber-800";

const button = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";
const primaryButton = "inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40";
const inputClass = "h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500";

type UserWorkspaceTab = "users" | "real-name" | "creator";

function resolveUserWorkspaceTab(search: string, canReadTrust: boolean): UserWorkspaceTab {
  if (!canReadTrust) return "users";
  const tab = new URLSearchParams(search).get("tab");
  return tab === "real-name" || tab === "creator" ? tab : "users";
}

function resolveUserQuery(search: string): string {
  const params = new URLSearchParams(search);
  return (params.get("q") ?? params.get("query") ?? "").trim();
}

interface UserManagementProps {
  canManage: boolean;
  canQuota: boolean;
  canReadTrust?: boolean;
  canReviewTrust?: boolean;
}

export function UserManagement(props: UserManagementProps) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <UserManagementInRouter {...props} />
    : <UserManagementInner {...props} locationSearch={typeof window === "undefined" ? "" : window.location.search} />;
}

function UserManagementInRouter(props: UserManagementProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const syncTab = useCallback((next: UserWorkspaceTab) => {
    const params = new URLSearchParams(location.search);
    if (next === "users") params.delete("tab");
    else params.set("tab", next);
    const searchStr = params.toString();
    navigate({ pathname: location.pathname, search: searchStr ? `?${searchStr}` : "", hash: location.hash }, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return <UserManagementInner {...props} locationSearch={location.search} onSyncTab={syncTab} />;
}

function UserManagementInner({
  canManage,
  canQuota,
  canReadTrust = false,
  canReviewTrust = false,
  locationSearch,
  onSyncTab,
}: UserManagementProps & { locationSearch: string; onSyncTab?: (next: UserWorkspaceTab) => void }) {
  const [workspaceTab, setWorkspaceTab] = useState<UserWorkspaceTab>(() => resolveUserWorkspaceTab(locationSearch, canReadTrust));
  const [search, setSearch] = useState(() => resolveUserQuery(locationSearch));
  const [query, setQuery] = useState(() => resolveUserQuery(locationSearch));
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended" | "deleting">("all");
  const [revision, setRevision] = useState(0);
  const [prevSearch, setPrevSearch] = useState(locationSearch);

  if (prevSearch !== locationSearch) {
    setPrevSearch(locationSearch);
    setWorkspaceTab(resolveUserWorkspaceTab(locationSearch, canReadTrust));
    const urlQuery = resolveUserQuery(locationSearch);
    setSearch(urlQuery);
    setQuery(urlQuery);
  }

  const activeTab = canReadTrust ? workspaceTab : "users";

  const switchTab = (next: UserWorkspaceTab) => {
    setWorkspaceTab(next);
    if (onSyncTab) {
      onSyncTab(next);
    } else if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (next === "users") url.searchParams.delete("tab");
        else url.searchParams.set("tab", next);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { /* ignore history sync failure */ }
    }
  };

  return (
    <section data-console-layout="flush" className="space-y-4">
      {canReadTrust && (
        <div role="tablist" aria-label="用户治理子视图" className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {([
            ["users", "用户列表与风控"],
            ["real-name", "实名认证审核"],
            ["creator", "创作者认证审核"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              onClick={() => switchTab(key)}
              className={`h-8 rounded-lg px-3.5 text-xs font-semibold transition ${activeTab === key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {activeTab === "real-name" ? (
        <RealNameReviewQueue canManage={canReviewTrust} />
      ) : activeTab === "creator" ? (
        <CreatorCertReviewQueue canManage={canReviewTrust} />
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={event => {
                event.preventDefault();
                setQuery(search.trim());
                setRevision(v => v + 1);
              }}
            >
              <label className="flex min-w-[240px] flex-1 flex-col gap-1.5 text-xs font-semibold text-slate-700">
                IDO 号 / 昵称 / 用户 ID
                <div className="relative">
                  <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    placeholder="如 1862094C，或输入昵称关键词"
                    onChange={event => setSearch(event.target.value)}
                    maxLength={120}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                  />
                </div>
              </label>
              <div role="group" aria-label="账号状态筛选" className="inline-flex h-10 items-center gap-1 rounded-lg bg-slate-100 p-1">
                {([
                  ["all", "全部"],
                  ["active", "正常"],
                  ["suspended", "已停用"],
                  ["deleting", "注销中"],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                    className={`h-8 rounded-md px-3 text-xs transition ${statusFilter === key ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button type="submit" className={primaryButton}>查询 / 刷新</button>
            </form>
            <p className="mt-3 text-xs leading-5 text-slate-500">
              停用会阻止后续业务 API 访问，恢复不修改密码；注销流程不能由此恢复。{canReadTrust ? "点入用户详情可查看实名等级、创作者认证与风控指标。" : "点入用户详情可查看账号 AI 额度与状态。"}
            </p>
          </div>
          <Users key={`${query}:${revision}`} query={query} statusFilter={statusFilter} canManage={canManage} canQuota={canQuota} canReadTrust={canReadTrust} canReviewTrust={canReviewTrust} />
        </>
      )}
    </section>
  );
}

function Users({
  query,
  statusFilter,
  canManage,
  canQuota,
  canReadTrust,
  canReviewTrust,
}: {
  query: string;
  statusFilter: "all" | "active" | "suspended" | "deleting";
  canManage: boolean;
  canQuota: boolean;
  canReadTrust: boolean;
  canReviewTrust: boolean;
}) {
  const [pageRevision, setPageRevision] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void apiRequest<Page>(`/api/admin/users?query=${encodeURIComponent(query)}&limit=30`)
      .then(result => { if (active) setPage(result); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "用户读取失败"); });
    return () => { active = false; };
  }, [query, pageRevision]);

  const more = async () => {
    if (!page?.next_cursor || busy) return;
    setBusy(true);
    try {
      const next = await apiRequest<Page>(`/api/admin/users?query=${encodeURIComponent(query)}&limit=30&cursor=${page.next_cursor}`);
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "用户读取失败");
    } finally {
      setBusy(false);
    }
  };

  if (selected) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          className={button}
          onClick={() => {
            setSelected(null);
            setPage(null);
            setError("");
            setPageRevision(value => value + 1);
          }}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          返回用户列表
        </button>
        <UserDetail key={selected} id={selected} canManage={canManage} canQuota={canQuota} canReadTrust={canReadTrust} canReviewTrust={canReviewTrust} />
      </div>
    );
  }

  const visible = (page?.items ?? []).filter(user => {
    if (statusFilter === "all") return true;
    if (statusFilter === "deleting") return ["deletion_scheduled", "deletion_executing", "deleted"].includes(user.account_status);
    return user.account_status === statusFilter;
  });

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {!page && !error ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取用户…</p>
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">没有匹配用户。</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">用户 / IDO 号</th>
                  <th className="px-3 py-2.5">状态</th>
                  <th className="px-3 py-2.5 text-right">本月 AI</th>
                  <th className="px-3 py-2.5 text-right">订单数</th>
                  <th className="px-3 py-2.5">注册日期</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map(user => (
                  <tr key={user.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                          {(user.display_name || "用").slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <button type="button" onClick={() => setSelected(user.id)} className="text-left font-semibold text-slate-900 hover:underline">
                            {user.display_name || "未设置昵称"}
                          </button>
                          <p className="font-mono text-xs text-slate-400">IDO {idoNumber(user.id)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${accountTone(user.account_status)}`}>
                        {accountStatus(user.account_status)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-xs text-slate-700">
                      {user.ai_month !== undefined ? `${user.ai_month} 次` : "--"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-xs text-slate-700">
                      {user.order_count ?? 0}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                      {new Date(user.created_at).toLocaleDateString("zh-CN")}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <button type="button" onClick={() => setSelected(user.id)} className="h-8 rounded-md px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                        {canManage || canQuota ? "查看 / 管理" : "查看详情"}
                      </button>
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
          <button type="button" className={button} disabled={busy} onClick={() => void more()}>加载更多用户</button>
        </div>
      )}
    </div>
  );
}

function UserDetail({
  id,
  canManage,
  canQuota,
  canReadTrust,
  canReviewTrust,
}: {
  id: string;
  canManage: boolean;
  canQuota: boolean;
  canReadTrust: boolean;
  canReviewTrust: boolean;
}) {
  const inRouter = useInRouterContext();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    let active = true;
    void apiRequest<Detail>(`/api/admin/users/${id}`)
      .then(value => { if (active) setDetail(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "用户详情读取失败"); });
    return () => { active = false; };
  }, [id]);

  const mutate = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    setNotice("");
    const signature = JSON.stringify({ ...body, reason });
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    try {
      await apiRequest(`/api/admin/users/${id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ ...body, reason, idempotency_key: key }),
      });
      setDetail(await apiRequest<Detail>(`/api/admin/users/${id}`));
      setIntent(null);
      setReason("");
      setNotice("操作已保存，账号数据已刷新");
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
      if (e && typeof e === "object" && "code" in e && e.code === "SUPERVISION_LEGACY_DAILY_LIMIT_INACTIVE") {
        setIntent(null);
        try {
          setDetail(await apiRequest<Detail>(`/api/admin/users/${id}`));
        } catch {
          setError(previous => `${previous} 详情刷新失败，请点击“查询 / 刷新”重新读取。`);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-5">
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
      {!detail ? (
        !error && <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-500">正在读取详情…</p>
      ) : (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{detail.user.display_name || "未设置昵称"}</h3>
                <p className="mt-1 break-all text-xs text-slate-600">
                  IDO 号 <span className="font-mono font-semibold text-slate-900">{idoNumber(id)}</span> · {accountStatus(detail.user.account_status)}
                  <span className="ml-2 font-mono text-slate-400" title="用户 ID">{id}</span>
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  注销状态：{detail.deletion ? `${accountStatus(detail.deletion.status)}（预计 ${new Date(detail.deletion.scheduled_for).toLocaleString("zh-CN")}）` : "未申请"}
                </p>
              </div>
              <span className={`rounded-md border px-2.5 py-0.5 text-xs font-semibold ${accountTone(detail.user.account_status)}`}>
                {accountStatus(detail.user.account_status)}
              </span>
            </div>

            <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                本次操作原因（至少 4 个字符）
                <input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} placeholder="操作原因将记入平台操作日志" className={inputClass} />
              </label>
              {canManage && detail.quota_controls?.account_status_controls !== false && ["active", "suspended"].includes(detail.user.account_status) && (
                <button
                  type="button"
                  disabled={busy || reason.trim().length < 4}
                  className={detail.user.account_status === "active" ? "h-9 rounded-lg border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40" : primaryButton}
                  onClick={() => void mutate({ action: detail.user.account_status === "active" ? "suspend" : "restore", expected_version: detail.user.management_version })}
                >
                  {detail.user.account_status === "active" ? "停用业务账号" : "恢复业务账号"}
                </button>
              )}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-base font-bold text-slate-900">AI 次数与积分</h3>
            {detail.quota ? (
              <>
                {detail.experience && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm" aria-label="当前免费次数规则">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <p>每日免费次数：{detail.experience.dailyLimit} 次（创作与展示共用）</p>
                      <p>本周期剩余：{detail.experience.dailyRemaining} 次</p>
                      <p>下次恢复：{new Date(detail.experience.resetsAt).toLocaleString("zh-CN")}</p>
                      <p>当前活动任务上限：{detail.experience.activeLimit}（按账号与平台并发限制取较小值）</p>
                      {detail.experience.bonusRemaining > 0 && <p>购买赠送剩余：{detail.experience.bonusRemaining} 次</p>}
                    </div>
                    <p className="mt-3 text-xs leading-5 text-slate-600">
                      免费次数不受付费积分有效期影响。
                      {inRouter ? (
                        <Link to="/manage/platform/ai-operations#daily-quota" className="font-semibold text-slate-900 underline underline-offset-2">
                          前往每日免费 AI 额度设置
                        </Link>
                      ) : (
                        <a href="/manage/platform/ai-operations#daily-quota" className="font-semibold text-slate-900 underline underline-offset-2">
                          前往每日免费 AI 额度设置
                        </a>
                      )}
                      {" "}查看或调整全平台免费次数；修改权限以管理角色为准。
                    </p>
                  </div>
                )}

                {detail.experience ? (
                  <details className="rounded-xl border border-slate-200 bg-white">
                    <summary className="cursor-pointer select-none px-4 py-3 text-xs font-semibold text-slate-600 hover:text-slate-900">
                      旧积分模式与历史并发限额（已由每日免费额度替代，点击展开查看或调整）
                    </summary>
                    <div className="space-y-4 border-t border-slate-100 p-4">
                      <div className="grid gap-3 text-sm sm:grid-cols-2">
                        <p>旧积分模式今日逻辑任务（当前不限制免费次数）：{detail.quota.daily_used} / {detail.quota.daily_limit}</p>
                        <p>活动任务：{detail.quota.active_count} / {detail.experience.activeLimit}</p>
                        <p>可用付费积分：{detail.quota.available_credits}</p>
                        <p>预留积分：{detail.quota.reserved_credits}</p>
                        <p>累计扣费积分：{detail.quota.lifetime_charged_credits}</p>
                        <p>付费积分有效期：{new Date(detail.quota.cycle_ends_at).toLocaleString("zh-CN")}</p>
                        {detail.quota.plan_key && <p>套餐标识：<span className="font-mono text-xs">{detail.quota.plan_key}</span></p>}
                      </div>

                      {canQuota && (
                        <form
                          key={`${detail.quota.quota_version}:${detail.experience.version}`}
                          className="border-t border-slate-100 pt-4"
                          onSubmit={event => {
                            event.preventDefault();
                            const fields = new FormData(event.currentTarget);
                            void mutate({
                              action: "quota",
                              expected_version: detail.quota!.quota_version,
                              daily_limit: detail.quota!.daily_limit,
                              active_limit: Number(fields.get("active_limit")),
                              ...(detail.quota_controls?.paid_adjustments === false
                                ? {}
                                : {
                                    credit_delta: Number(fields.get("credit_delta")),
                                    expires_at: new Date(String(fields.get("expires_at"))).toISOString(),
                                  }),
                            });
                          }}
                        >
                          <fieldset disabled={busy} className="space-y-4">
                            <div className="grid gap-4 sm:grid-cols-2">
                              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                                旧积分模式每日逻辑任务上限
                                <input
                                  name="daily_limit"
                                  type="number"
                                  defaultValue={detail.quota.daily_limit}
                                  min={0}
                                  max={10000}
                                  step={1}
                                  required
                                  disabled
                                  aria-describedby="legacy-daily-limit-help"
                                  className={inputClass}
                                />
                              </label>
                              {(
                                [
                                  ["active_limit", "账号同时活动任务上限", detail.quota.active_limit, 0, 10],
                                  ["credit_delta", "可用付费积分增减（0 表示不调整余额）", 0, -100000, 100000],
                                ] as const
                              )
                                .filter(([name]) => name !== "credit_delta" || detail.quota_controls?.paid_adjustments !== false)
                                .map(([name, label, value, min, max]) => (
                                  <label key={name} className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                                    {label}
                                    <input name={String(name)} type="number" defaultValue={Number(value)} min={Number(min)} max={Number(max)} step={1} required className={inputClass} />
                                  </label>
                                ))}
                              {detail.quota_controls?.paid_adjustments !== false && (
                                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                                  新的付费积分有效期（本地时间）
                                  <input
                                    name="expires_at"
                                    type="datetime-local"
                                    required
                                    defaultValue={new Date(new Date(detail.quota.cycle_ends_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                                    className={inputClass}
                                  />
                                </label>
                              )}
                            </div>
                            <p id="legacy-daily-limit-help" className="text-xs leading-5 text-slate-600">
                              已启用每日免费额度规则，此旧上限仅保留历史设置，不能在这里更改每日免费次数。
                            </p>
                            <p className="text-xs leading-5 text-slate-500">
                              账号活动任务上限与平台并发限制取较小值，设为 0 将暂停新生成。
                              {detail.quota_controls?.paid_adjustments === false
                                ? "此处仅可调整任务限额，付费积分余额与有效期供查询。"
                                : "积分增减和有效期仅影响付费积分，不修改免费次数、已预留积分或累计扣费，不取消已运行任务。"}
                            </p>
                            <button type="submit" className={primaryButton} disabled={busy || reason.trim().length < 4}>保存额度规则</button>
                          </fieldset>
                        </form>
                      )}
                    </div>
                  </details>
                ) : (
                  <>
                    <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:grid-cols-2">
                      <p>今日逻辑任务：{detail.quota.daily_used} / {detail.quota.daily_limit}</p>
                      <p>活动任务：{detail.quota.active_count} / {detail.quota.active_limit}</p>
                      <p>可用付费积分：{detail.quota.available_credits}</p>
                      <p>预留积分：{detail.quota.reserved_credits}</p>
                      <p>累计扣费积分：{detail.quota.lifetime_charged_credits}</p>
                      <p>付费积分有效期：{new Date(detail.quota.cycle_ends_at).toLocaleString("zh-CN")}</p>
                      {detail.quota.plan_key && <p>套餐标识：<span className="font-mono text-xs">{detail.quota.plan_key}</span></p>}
                    </div>

                    {canQuota && (
                      <form
                        key={`${detail.quota.quota_version}:legacy`}
                        className="border-t border-slate-100 pt-4"
                        onSubmit={event => {
                          event.preventDefault();
                          const fields = new FormData(event.currentTarget);
                          void mutate({
                            action: "quota",
                            expected_version: detail.quota!.quota_version,
                            daily_limit: Number(fields.get("daily_limit")),
                            active_limit: Number(fields.get("active_limit")),
                            ...(detail.quota_controls?.paid_adjustments === false
                              ? {}
                              : {
                                  credit_delta: Number(fields.get("credit_delta")),
                                  expires_at: new Date(String(fields.get("expires_at"))).toISOString(),
                                }),
                          });
                        }}
                      >
                        <fieldset disabled={busy} className="space-y-4">
                          <div className="grid gap-4 sm:grid-cols-2">
                            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                              旧积分模式每日逻辑任务上限
                              <input
                                name="daily_limit"
                                type="number"
                                defaultValue={detail.quota.daily_limit}
                                min={0}
                                max={10000}
                                step={1}
                                required
                                className={inputClass}
                              />
                            </label>
                            {(
                              [
                                ["active_limit", "账号同时活动任务上限", detail.quota.active_limit, 0, 10],
                                ["credit_delta", "可用付费积分增减（0 表示不调整余额）", 0, -100000, 100000],
                              ] as const
                            )
                              .filter(([name]) => name !== "credit_delta" || detail.quota_controls?.paid_adjustments !== false)
                              .map(([name, label, value, min, max]) => (
                                <label key={name} className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                                  {label}
                                  <input name={String(name)} type="number" defaultValue={Number(value)} min={Number(min)} max={Number(max)} step={1} required className={inputClass} />
                                </label>
                              ))}
                            {detail.quota_controls?.paid_adjustments !== false && (
                              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                                新的付费积分有效期（本地时间）
                                <input
                                  name="expires_at"
                                  type="datetime-local"
                                  required
                                  defaultValue={new Date(new Date(detail.quota.cycle_ends_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                                  className={inputClass}
                                />
                              </label>
                            )}
                          </div>
                          <p className="text-xs leading-5 text-slate-500">
                            账号活动任务上限与平台并发限制取较小值，设为 0 将暂停新生成。
                            {detail.quota_controls?.paid_adjustments === false
                              ? "此处仅可调整任务限额，付费积分余额与有效期供查询。"
                              : "积分增减和有效期仅影响付费积分，不修改免费次数、已预留积分或累计扣费，不取消已运行任务。"}
                          </p>
                          <button type="submit" className={primaryButton} disabled={busy || reason.trim().length < 4}>保存额度规则</button>
                        </fieldset>
                      </form>
                    )}
                  </>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-600">
                {["deleted", "deletion_executing"].includes(detail.user.account_status)
                  ? "账号已进入注销处理，不再建立 AI 额度。"
                  : "AI 额度资料暂不可用，请点击查询 / 刷新重新读取。"}
              </p>
            )}
          </section>

          {canReadTrust && <UserDetailTrustSection id={id} canManage={canReviewTrust} />}
        </>
      )}
    </div>
  );
}
