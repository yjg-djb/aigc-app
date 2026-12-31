import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useInRouterContext, useLocation, useNavigate } from "react-router";
import { Activity, ArrowLeft, ChevronDown, ChevronRight, ExternalLink, History, KeyRound, Loader2, RefreshCw, Scale, ShieldCheck, Users } from "lucide-react";
import {
  changePlatformRole,
  changeTakeoverPlan,
  createPolicyRule,
  getPlatformAccess,
  getPlatformOverview,
  getPolicySummary,
  listAuditEvents,
  listPlatformRoles,
  listPolicies,
  listTakeoverPlans,
  transitionPolicy,
} from "./api";
import type { AuditEvent, PlatformAccess, PlatformOverview, PolicyResource, PolicySummary, RoleAssignment, TakeoverPlan } from "./types";
import { OperationsObservabilityPanel } from "./OperationsObservabilityPanel";
import { hasPlatformPermission } from "./platformPermissions";
import { RefundReviewPanel } from "./RefundReviewPanel";
import { WechatpayRefundPanel } from "./WechatpayRefundPanel";
import { platformRoleLabel } from "../management/managementLabels";

const PrivateRecoveryPanel = lazy(() => import("./PrivateRecoveryPanel").then(module => ({ default: module.PrivateRecoveryPanel })));

type Section = "overview" | "roles" | "takeover" | "policies" | "operations" | "alipay-refunds" | "wechatpay-refunds" | "private-recovery" | "audit";

const sections: [Section, string, typeof ShieldCheck][] = [
  ["overview", "总览", ShieldCheck],
  ["roles", "角色", Users],
  ["takeover", "应急接管", KeyRound],
  ["policies", "敏感词与策略", Scale],
  ["operations", "运行监控", Activity],
  ["alipay-refunds", "支付宝退款", RefreshCw],
  ["wechatpay-refunds", "微信退款", RefreshCw],
  ["private-recovery", "AI 产物复核", Activity],
  ["audit", "操作审计", History],
];

const QUEUE_LABELS: Record<string, string> = {
  stores: "待审店铺",
  store_renewals: "待审资质续期",
  products: "待审商品",
  crowdfunding: "待审众筹",
  publications: "待审作品",
  order_reviews: "待审买家评价",
  real_name_verifications: "待审实名认证",
  creator_certifications: "待审创作者认证",
  orders: "未完结订单",
  after_sales: "进行中售后",
  platform_after_sales: "待平台介入售后",
  content: "内容安全案件",
  ai: "AI 人工任务",
  finance: "待审财务/调账",
};

const QUEUE_ROUTES: Record<string, string> = {
  stores: "/manage/platform/stores",
  store_renewals: "/manage/platform/stores?status=active&qualification=renewal_pending",
  products: "/manage/platform/products",
  crowdfunding: "/manage/platform/crowdfunding",
  publications: "/manage/platform/publications",
  order_reviews: "/manage/platform/content?tab=reviews",
  real_name_verifications: "/manage/platform/users?tab=real-name",
  creator_certifications: "/manage/platform/users?tab=creator",
  orders: "/manage/platform/orders",
  after_sales: "/manage/platform/after-sales?bucket=pending",
  platform_after_sales: "/manage/platform/after-sales?bucket=pending",
  content: "/manage/platform/content",
  ai: "/manage/platform/ai-tasks",
  finance: "/manage/platform/finance",
};

const POLICY_GROUP_LABELS: Record<string, string> = {
  brands: "品牌登记",
  licenses: "IP 授权",
  rules: "敏感词规则",
};

const POLICY_STATUS_LABELS: Record<string, string> = {
  active: "生效中",
  pending: "待审核",
  disabled: "已停用",
  suspended: "已停用",
  rejected: "已驳回",
  revoked: "已撤销",
};

const TAKEOVER_STATUS_LABELS: Record<string, string> = {
  armed: "待激活",
  active: "已生效",
  used: "已使用",
  revoked: "已撤销",
  expired: "已过期",
  pending: "待处理",
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  "admin_role.assign": "分配平台角色",
  "admin_role.revoke": "撤销平台角色",
  "takeover.arm": "创建应急接管计划",
  "takeover.activate": "激活应急接管",
  "takeover.revoke": "撤销应急接管计划",
  "policy.create": "新增治理规则",
  "policy.transition": "变更规则状态",
  "content.review_policy": "更新作品发布审核策略",
  "content_publication.review_approve": "作品审核通过",
  "content_publication.review_reject": "作品审核驳回",
  "content_publication.appeal_approve": "作品申诉通过",
  "content_publication.appeal_reject": "作品申诉驳回",
  "content_moderation.start_review": "内容举报开始复核",
  "content_moderation.hide": "内容违规隐藏",
  "content_moderation.dismiss": "驳回内容举报",
  "content_moderation.restore": "恢复被隐藏内容",
  "content_moderation.appeal_reject": "驳回内容申诉",
  "user.suspend": "停用用户账号",
  "user.restore": "恢复用户账号",
  "user.quota": "调整用户 AI 额度",
};

const RESOURCE_TYPE_LABELS: Record<string, string> = {
  user_account: "用户账号",
  content_creation: "作品内容",
  content_comment: "用户评论",
  content_settings: "发布规则",
  store: "店铺",
  product: "商品",
  order: "订单",
  after_sale: "售后单",
  policy_resource: "治理策略",
  platform_role: "平台角色",
};

function SafeLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

function resolveAdminCenterSection(search: string): Section {
  const params = new URLSearchParams(search);
  const tab = params.get("tab")?.trim().toLowerCase() ?? "";
  const channel = params.get("channel")?.trim().toLowerCase() ?? "";
  if (tab === "wechatpay-refunds" || tab === "wechat-refunds" || (tab === "refunds" && (channel.includes("wechat") || channel === "wx"))) {
    return "wechatpay-refunds";
  }
  if (tab === "refunds" || tab === "alipay-refunds") return "alipay-refunds";
  if (["overview", "roles", "takeover", "policies", "operations", "private-recovery", "audit"].includes(tab)) {
    return tab as Section;
  }
  return "overview";
}

function activationToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function Metric({ label, value }: { label: string; value: number }) {
  const target = QUEUE_ROUTES[label];
  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">{QUEUE_LABELS[label] || label}</p>
        {target && <ChevronRight size={14} aria-hidden="true" className="text-slate-400" />}
      </div>
      <strong className="mt-1.5 block text-2xl font-bold tabular-nums text-slate-900">{value}</strong>
    </>
  );
  if (target) {
    return (
      <SafeLink to={target} className="block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-300 hover:shadow-sm">
        {content}
      </SafeLink>
    );
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      {content}
    </div>
  );
}

interface PlatformAdminCenterProps {
  onBack: () => void;
  layout?: "panel" | "console";
}

export function PlatformAdminCenterPage(props: PlatformAdminCenterProps) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <PlatformAdminCenterInRouter {...props} />
    : <PlatformAdminCenterInner {...props} locationSearch={typeof window === "undefined" ? "" : window.location.search} />;
}

function PlatformAdminCenterInRouter(props: PlatformAdminCenterProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const syncSection = useCallback((next: Section) => {
    const params = new URLSearchParams(location.search);
    if (next === "overview") params.delete("tab");
    else params.set("tab", next);
    params.delete("channel");
    const searchStr = params.toString();
    navigate({ pathname: location.pathname, search: searchStr ? `?${searchStr}` : "", hash: location.hash }, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return <PlatformAdminCenterInner {...props} locationSearch={location.search} onSyncSection={syncSection} />;
}

function PlatformAdminCenterInner({
  onBack,
  layout = "panel",
  locationSearch,
  onSyncSection,
}: PlatformAdminCenterProps & { locationSearch: string; onSyncSection?: (next: Section) => void }) {
  const isConsole = layout === "console";
  const [section, setSection] = useState<Section>(() => resolveAdminCenterSection(locationSearch));
  const [prevSearch, setPrevSearch] = useState(locationSearch);
  if (prevSearch !== locationSearch) {
    setPrevSearch(locationSearch);
    setSection(resolveAdminCenterSection(locationSearch));
  }

  const switchSection = (next: Section) => {
    setSection(next);
    if (onSyncSection) {
      onSyncSection(next);
    } else if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (next === "overview") url.searchParams.delete("tab");
        else url.searchParams.set("tab", next);
        url.searchParams.delete("channel");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { /* ignore history sync failure */ }
    }
  };
  const [access, setAccess] = useState<PlatformAccess | null>(null);
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [roles, setRoles] = useState<RoleAssignment[]>([]);
  const [takeovers, setTakeovers] = useState<TakeoverPlan[]>([]);
  const [takeoverUnavailable, setTakeoverUnavailable] = useState(false);
  const [policies, setPolicies] = useState<PolicyResource[]>([]);
  const [summary, setSummary] = useState<PolicySummary | null>(null);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditFilters, setAuditFilters] = useState({ permission: "", action: "", resourceType: "" });
  const [auditBusy, setAuditBusy] = useState(false);
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [targetUser, setTargetUser] = useState("");
  const [targetRole, setTargetRole] = useState("auditor");
  const [ruleTerm, setRuleTerm] = useState("");
  const [ruleDecision, setRuleDecision] = useState<"review" | "block">("review");
  const [ruleReason, setRuleReason] = useState("");

  const can = (permission: string) => hasPlatformPermission(access?.permissions, permission);

  const loadAudit = useCallback(async (filters: { permission: string; action: string; resourceType: string }, cursor?: string | null, append = false) => {
    setAuditBusy(true);
    try {
      const page = await listAuditEvents({
        permission: filters.permission.trim() || undefined,
        action: filters.action.trim() || undefined,
        resourceType: filters.resourceType.trim() || undefined,
        cursor: cursor ?? undefined,
        limit: 40,
      });
      setAudit(prev => (append ? [...prev, ...page.items] : page.items));
      setAuditCursor(page.nextCursor ?? page.next_cursor ?? null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "审计事件读取失败");
    } finally {
      setAuditBusy(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice("");
    try {
      const current = await getPlatformAccess();
      setAccess(current);
      const tasks: Promise<void>[] = [getPlatformOverview().then(setOverview)];
      if (current.permissions.includes("*") || current.permissions.includes("platform.roles.manage")) {
        tasks.push(listPlatformRoles().then(page => setRoles(page.items)));
      }
      if (current.permissions.includes("*") || current.permissions.includes("platform.policy.read")) {
        tasks.push(
          getPolicySummary().then(setSummary),
          Promise.all([listPolicies("brands"), listPolicies("licenses"), listPolicies("rules")]).then(pages => setPolicies(pages.flatMap(page => page.items))),
        );
      }
      if (current.permissions.includes("*") || current.permissions.includes("platform.audit.read")) {
        tasks.push(
          listAuditEvents({ limit: 40 }).then(page => {
            setAudit(page.items);
            setAuditCursor(page.nextCursor ?? page.next_cursor ?? null);
          }),
        );
      }
      const results = await Promise.allSettled(tasks);
      const firstError = results.find((result): result is PromiseRejectedResult => result.status === "rejected")?.reason;
      if (firstError) {
        setNotice(firstError instanceof Error ? firstError.message : "部分平台治理数据读取失败");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "平台治理数据读取失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Emergency takeover is intentionally disabled on restricted production stacks (single-audit boundary);
  // load it lazily only when the user opens the takeover tab so overview/policies/roles never fail.
  useEffect(() => {
    if (section !== "takeover" || !access) return;
    if (!(access.permissions.includes("*") || access.permissions.includes("platform.roles.manage"))) return;
    let active = true;
    setTakeoverUnavailable(false);
    void listTakeoverPlans()
      .then(page => {
        if (!active) return;
        setTakeovers(page.items);
      })
      .catch(() => {
        if (!active) return;
        setTakeovers([]);
        setTakeoverUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [access, section]);

  const queues = useMemo(() => Object.entries(overview?.queues ?? {}), [overview]);
  const mutate = async (operation: () => Promise<unknown>) => {
    setBusy(true);
    setNotice("");
    try {
      await operation();
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "治理操作失败");
    } finally {
      setBusy(false);
    }
  };

  const assign = () =>
    mutate(() =>
      changePlatformRole({
        action: "assign",
        user_id: targetUser,
        role: targetRole,
        reason: "通过平台治理台分配岗位角色",
        expires_at: null,
      }),
    );

  const arm = () => {
    const token = activationToken();
    void mutate(async () => {
      const result = await changeTakeoverPlan({
        action: "arm",
        candidate_user_id: targetUser,
        activation_token: token,
        reason: "通过平台治理台创建应急接管计划",
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      });
      setNotice(`一次性接管凭证（仅显示一次）：${result.activation_token ?? token}`);
    });
  };

  const addRule = () =>
    mutate(async () => {
      await createPolicyRule({
        term: ruleTerm.trim(),
        match_mode: "contains",
        scopes: ["product", "content", "ai"],
        decision: ruleDecision,
        reason: ruleReason.trim().length >= 4 ? ruleReason.trim() : "通过平台治理台新增敏感词规则",
      });
      setRuleTerm("");
      setRuleReason("");
    });

  const visibleSections = sections.filter(
    ([id]) =>
      id === "overview" ||
      (id === "roles" && can("platform.roles.manage")) ||
      (id === "takeover" && can("platform.roles.manage")) ||
      (id === "policies" && can("platform.policy.read")) ||
      (id === "operations" && can("platform.observability.read")) ||
      (id === "alipay-refunds" && can("platform.finance.read")) ||
      (id === "wechatpay-refunds" && can("platform.finance.read")) ||
      (id === "private-recovery" && (can("platform.ai.read") || can("platform.ai.manage"))) ||
      (id === "audit" && can("platform.audit.read")),
  );

  return (
    <div
      data-console-layout={isConsole ? "flush" : undefined}
      className={isConsole ? "space-y-4" : "h-full overflow-y-auto bg-[#F7F8FB] p-5"}
      data-testid="platform-admin-center"
      aria-busy={loading || busy}
    >
      {!isConsole && (
        <header className="flex items-center justify-between">
          <button onClick={onBack} className="flex h-11 w-11 items-center justify-center rounded-full bg-white ring-1 ring-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500" aria-label="返回市场">
            <ArrowLeft aria-hidden="true" size={17} />
          </button>
          <div className="text-center">
            <h1 className="text-[18px] font-extrabold">平台治理中心</h1>
            <p className="text-[10px] text-slate-400">角色授权、安全策略与操作审计</p>
          </div>
          <button onClick={() => void load()} disabled={loading} className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-50 text-indigo-700 disabled:opacity-40" aria-label="刷新平台治理数据">
            <RefreshCw aria-hidden="true" size={15} />
          </button>
        </header>
      )}

      {notice && <p role="status" className="break-all rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">{notice}</p>}

      {loading ? (
        <div className="flex justify-center rounded-xl border border-slate-200 bg-white py-20">
          <Loader2 className="animate-spin text-slate-400" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <nav aria-label="平台治理导航" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
              {visibleSections.map(([id, label, Icon]) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={section === id}
                  onClick={() => switchSection(id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${
                    section === id ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Icon aria-hidden="true" size={13} />
                  {label}
                </button>
              ))}
            </nav>
            {isConsole && (
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                aria-label="刷新平台治理数据"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <RefreshCw aria-hidden="true" size={13} />
                刷新数据
              </button>
            )}
          </div>

          {section === "overview" && (
            <section className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {queues.map(([label, value]) => <Metric key={label} label={label} value={value} />)}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-6 text-slate-600">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p><strong className="text-slate-800">当前角色：</strong>{access?.roles.map(platformRoleLabel).join("、") || "无"}</p>
                  <SafeLink to="/manage/platform" className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-950 hover:underline">
                    前往平台运营看板
                    <ExternalLink size={11} aria-hidden="true" />
                  </SafeLink>
                </div>
                <p>
                  <strong className="text-slate-800">权限来源：</strong>{access?.source === "postgres" ? "平台权限库" : (access?.source || "平台权限")}
                  {" · "}
                  <strong className="text-slate-800">安全验证：</strong>{access?.aal === "aal2" ? "已完成二次验证" : "基础验证"}
                </p>
                <p><strong className="text-slate-800">检查时间：</strong>{overview?.checked_at ? new Date(overview.checked_at).toLocaleString("zh-CN") : "--"}</p>
              </div>
            </section>
          )}

          {section === "roles" && (
            <section className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-sm font-bold text-slate-900">快速岗位授权</h3>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  <input value={targetUser} onChange={event => setTargetUser(event.target.value)} placeholder="目标平台管理账号编号" className="h-9 min-w-[260px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-500 focus:bg-white" />
                  <select value={targetRole} onChange={event => setTargetRole(event.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800">
                    <option value="auditor">只读审计</option>
                    <option value="merchant_reviewer">店铺审核</option>
                    <option value="catalog_reviewer">商品审核</option>
                    <option value="catalog_operator">商品运营</option>
                    <option value="order_operator">订单售后</option>
                    <option value="finance_operator">财务运营</option>
                    <option value="content_moderator">内容审核</option>
                    <option value="ai_operator">AI 运营</option>
                  </select>
                  <button type="button" disabled={busy || !targetUser} onClick={() => void assign()} className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40">分配角色</button>
                </div>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                    <tr><th className="px-4 py-2.5">管理员</th><th className="px-3 py-2.5">岗位</th><th className="px-3 py-2.5">状态</th><th className="px-4 py-2.5">授权说明</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {roles.map(item => (
                      <tr key={item.id}>
                        <td className="px-4 py-3 text-xs font-semibold text-slate-900">{item.display_name || item.user_id}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{platformRoleLabel(item.role)}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{POLICY_STATUS_LABELS[item.status] || item.status}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{item.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {section === "takeover" && (
            <section className="space-y-4">
              {takeoverUnavailable ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-800">
                  当前部署环境已按安全基线关闭应急接管接口，仅保留平台角色、政策规则与审计日志查看。
                </div>
              ) : (
              <>
              <div className="rounded-xl border border-rose-200 bg-white p-4">
                <p className="text-xs leading-5 text-slate-600">应急接管计划需先在「角色」页或下方填入目标平台管理账号编号，生成的一次性凭证仅展示一次且 24 小时后自动失效。</p>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  <input value={targetUser} onChange={event => setTargetUser(event.target.value)} placeholder="候选接管管理员账号编号" className="h-9 min-w-[260px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-500 focus:bg-white" />
                  <button type="button" disabled={busy || !targetUser} onClick={arm} className="h-9 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40">
                    生成一次性接管计划
                  </button>
                </div>
              </div>
              <div className="space-y-2.5">
                {takeovers.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-400">当前没有应急接管记录</p>
                ) : (
                  takeovers.map(item => (
                    <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex justify-between text-xs font-bold text-slate-900">
                        <span>{item.display_name || item.candidate_user_id}</span>
                        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-700" title={item.status}>
                          {TAKEOVER_STATUS_LABELS[item.status] || POLICY_STATUS_LABELS[item.status] || item.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">凭证尾号 {item.token_last4} · 有效期至 {new Date(item.expires_at).toLocaleString("zh-CN")}</p>
                    </article>
                  ))
                )}
              </div>
              </>
              )}
            </section>
          )}

          {section === "policies" && (
            <section className="space-y-4">
              {can("platform.policy.manage") && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <h3 className="text-sm font-bold text-slate-900">新增敏感词治理规则</h3>
                  <div className="mt-3 flex flex-wrap gap-2.5">
                    <input value={ruleTerm} onChange={event => setRuleTerm(event.target.value)} placeholder="敏感词关键词" className="h-9 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-500 focus:bg-white" />
                    <select value={ruleDecision} onChange={event => setRuleDecision(event.target.value as "review" | "block")} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800">
                      <option value="review">命中转人工复核</option>
                      <option value="block">命中直接拦截</option>
                    </select>
                    <input value={ruleReason} onChange={event => setRuleReason(event.target.value)} placeholder="规则依据（可选，默认记录治理台创建）" className="h-9 min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-slate-500 focus:bg-white" />
                    <button type="button" disabled={busy || !ruleTerm.trim()} onClick={() => void addRule()} className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40">
                      新增规则
                    </button>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                {Object.entries(summary?.summary ?? {}).map(([name, values]) => (
                  <div key={name} className="rounded-xl border border-slate-200 bg-white p-4">
                    <strong className="text-xs font-bold text-slate-900">{POLICY_GROUP_LABELS[name] || name}</strong>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {Object.entries(values).map(([st, count]) => `${POLICY_STATUS_LABELS[st] || st} ${count}`).join(" · ") || "暂无记录"}
                    </p>
                  </div>
                ))}
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                    <tr><th className="px-4 py-2.5">条目</th><th className="px-3 py-2.5">类型</th><th className="px-3 py-2.5">状态</th><th className="px-4 py-2.5 text-right">操作</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policies.map(item => (
                      <tr key={`${item.resource_type}:${item.id}`}>
                        <td className="px-4 py-3 text-xs font-semibold text-slate-900">
                          {item.name || item.ip_name || item.term || item.id}
                          {item.decision && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{item.decision === "block" ? "拦截" : "转复核"}</span>}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-500">{item.resource_type === "sensitive_term" ? "敏感词" : item.resource_type === "brand" ? "品牌" : "IP 授权"}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{POLICY_STATUS_LABELS[item.status] || item.status}</td>
                        <td className="px-4 py-3 text-right">
                          {item.resource_type === "sensitive_term" && item.status === "active" && can("platform.policy.manage") ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void mutate(() => transitionPolicy("rules", item.id, "disabled", "通过平台治理台停用敏感词规则"))}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              停用
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">--</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {section === "audit" && (
            <section className="space-y-4">
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void loadAudit(auditFilters, null, false);
                }}
                className="flex flex-wrap items-end gap-2.5 rounded-xl border border-slate-200 bg-white p-4"
              >
                <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-xs font-semibold text-slate-700">
                  权限标识
                  <input value={auditFilters.permission} onChange={e => setAuditFilters(f => ({ ...f, permission: e.target.value }))} placeholder="如 platform.catalog.manage" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-normal outline-none focus:border-slate-500 focus:bg-white" />
                </label>
                <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-xs font-semibold text-slate-700">
                  动作类型
                  <input value={auditFilters.action} onChange={e => setAuditFilters(f => ({ ...f, action: e.target.value }))} placeholder="如 admin_role.assign" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-normal outline-none focus:border-slate-500 focus:bg-white" />
                </label>
                <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-xs font-semibold text-slate-700">
                  资源类型
                  <input value={auditFilters.resourceType} onChange={e => setAuditFilters(f => ({ ...f, resourceType: e.target.value }))} placeholder="如 product / store" className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-normal outline-none focus:border-slate-500 focus:bg-white" />
                </label>
                <button type="submit" disabled={auditBusy} className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40">
                  {auditBusy ? "查询中…" : "筛选审计"}
                </button>
              </form>

              <div className="space-y-2.5">
                {audit.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-white py-12 text-center text-xs text-slate-400">当前筛选下暂无审计事件</p>
                ) : (
                  audit.map(item => {
                    const expanded = expandedAuditId === item.id;
                    const hasState = Boolean(
                      (item.before_state && Object.keys(item.before_state as object).length > 0) ||
                        (item.after_state && Object.keys(item.after_state as object).length > 0),
                    );
                    return (
                      <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <strong className="text-slate-900" title={item.action}>{AUDIT_ACTION_LABELS[item.action] || item.action}</strong>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">{item.permission}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <time className="text-xs tabular-nums text-slate-400">{new Date(item.created_at).toLocaleString("zh-CN")}</time>
                            {hasState && (
                              <button
                                type="button"
                                onClick={() => setExpandedAuditId(expanded ? null : item.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                {expanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                                变更前后
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-600">
                          <span className="text-slate-500" title={item.resource_type}>
                            {RESOURCE_TYPE_LABELS[item.resource_type] || item.resource_type}
                            {item.resource_id ? <span className="ml-1 font-mono">{item.resource_id}</span> : ""}
                          </span>
                          {item.reason && ` · ${item.reason}`}
                        </p>
                        {expanded && (
                          <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                            <div>
                              <p className="text-[11px] font-semibold text-slate-500">变更前</p>
                              <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700">
                                {JSON.stringify(item.before_state ?? {}, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold text-slate-500">变更后</p>
                              <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700">
                                {JSON.stringify(item.after_state ?? {}, null, 2)}
                              </pre>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>

              {auditCursor && (
                <div className="text-center">
                  <button
                    type="button"
                    disabled={auditBusy}
                    onClick={() => void loadAudit(auditFilters, auditCursor, true)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    {auditBusy ? "正在加载…" : "加载更多审计"}
                  </button>
                </div>
              )}
            </section>
          )}

          {section === "alipay-refunds" && can("platform.finance.read") && <RefundReviewPanel key="alipay" provider="alipay" permissions={access?.permissions} />}
          {section === "wechatpay-refunds" && can("platform.finance.read") && <WechatpayRefundPanel key="wechatpay" provider="wechatpay" permissions={access?.permissions} />}
          {(section === "alipay-refunds" || section === "wechatpay-refunds") && !can("platform.finance.read") && (
            <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              当前角色无权查看退款通道核对记录。
            </p>
          )}
          {section === "private-recovery" && (can("platform.ai.read") || can("platform.ai.manage")) && (
            <Suspense fallback={<p role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">正在加载任务复核页面…</p>}>
              <PrivateRecoveryPanel permissions={access?.permissions} />
            </Suspense>
          )}
          {section === "operations" && can("platform.observability.read") && <OperationsObservabilityPanel />}
        </>
      )}
    </div>
  );
}

