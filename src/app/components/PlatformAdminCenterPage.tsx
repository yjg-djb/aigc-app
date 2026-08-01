import { lazy, Suspense, useCallback, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Bot,
  Boxes,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  FolderTree,
  FileKey2,
  History,
  LayoutDashboard,
  Loader2,
  PanelsTopLeft,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  UserRoundCog,
  Store,
  TriangleAlert,
} from "lucide-react";

import { useAsyncLoad } from "../hooks/useAsyncLoad";
import type { PlatformAdminSection } from "../navigation/routes";
import {
  getPlatformAdminAccess,
  getPlatformAdminOverview,
  type PlatformAdminAccess,
  type PlatformAdminOverview,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { AsyncPageFallback } from "./AsyncPageFallback";

const PlatformStoreReviewPage = lazy(() => import("./PlatformStoreReviewPage").then(module => ({ default:module.PlatformStoreReviewPage })));
const PlatformProductReviewPage = lazy(() => import("./PlatformProductReviewPage").then(module => ({ default:module.PlatformProductReviewPage })));
const PlatformMarketOperationsPage = lazy(() => import("./PlatformMarketOperationsPage").then(module => ({ default:module.PlatformMarketOperationsPage })));
const PlatformOrderManagementPage = lazy(() => import("./PlatformOrderManagementPage").then(module => ({ default:module.PlatformOrderManagementPage })));
const PlatformCategoryManagementPage = lazy(() => import("./PlatformCategoryManagementPage").then(module => ({ default:module.PlatformCategoryManagementPage })));
const PlatformFinancePage = lazy(() => import("./PlatformFinancePage").then(module => ({ default:module.PlatformFinancePage })));
const PlatformRoleManagementPage = lazy(() => import("./PlatformRoleManagementPage").then(module => ({ default:module.PlatformRoleManagementPage })));
const PlatformContentSafetyPage = lazy(() => import("./PlatformContentSafetyPage").then(module => ({ default:module.PlatformContentSafetyPage })));
const PlatformAiOperationsPage = lazy(() => import("./PlatformAiOperationsPage").then(module => ({ default:module.PlatformAiOperationsPage })));
const PlatformAuditCenterPage = lazy(() => import("./PlatformAuditCenterPage").then(module => ({ default:module.PlatformAuditCenterPage })));
const PlatformPolicyGovernancePage = lazy(() => import("./PlatformPolicyGovernancePage").then(module => ({ default:module.PlatformPolicyGovernancePage })));

const DEMO_ACCESS: PlatformAdminAccess = {
  userId:"platform-demo-admin",
  roles:["super_admin"],
  permissions:["*"],
  source:"local_development",
  aal:"aal2",
  authenticatedAt:new Date().toISOString(),
};

const DEMO_OVERVIEW: PlatformAdminOverview = {
  generatedAt:new Date().toISOString(),
  merchants:{ pending:4, active:28, disabled:2, qualificationExpiring:3 },
  catalog:{ pendingReview:7 },
  orders:{ operating:16 },
  afterSales:{ open:5 },
  finance:{ exceptions:2 },
  content:{ pendingReports:6 },
  ai:{ failedJobs:1 },
};

const ROLE_LABELS: Record<string, string> = {
  super_admin:"超级管理员",
  merchant_reviewer:"商家审核员",
  catalog_reviewer:"商品审核员",
  catalog_operator:"类目运营",
  order_operator:"订单运营",
  finance_operator:"财务运营",
  content_moderator:"内容安全",
  ai_operator:"AI 运营",
  auditor:"审计员",
};

const NAV_ITEMS: Array<{
  id: PlatformAdminSection;
  label: string;
  shortLabel: string;
  permission: string;
  Icon: typeof LayoutDashboard;
}> = [
  { id:"overview", label:"平台总览", shortLabel:"总览", permission:"platform.dashboard.read", Icon:LayoutDashboard },
  { id:"merchants", label:"商家治理", shortLabel:"商家", permission:"platform.merchant.read", Icon:Store },
  { id:"products", label:"商品治理", shortLabel:"商品", permission:"platform.catalog.read", Icon:Boxes },
  { id:"market", label:"市场运营", shortLabel:"市场", permission:"platform.market.read", Icon:PanelsTopLeft },
  { id:"orders", label:"订单与售后", shortLabel:"订单", permission:"platform.orders.read", Icon:ClipboardList },
  { id:"categories", label:"类目与属性", shortLabel:"类目", permission:"platform.catalog.read", Icon:FolderTree },
  { id:"policies", label:"品牌与规则", shortLabel:"品牌", permission:"platform.policy.read", Icon:FileKey2 },
  { id:"finance", label:"财务与对账", shortLabel:"财务", permission:"platform.finance.read", Icon:CircleDollarSign },
  { id:"content", label:"内容安全", shortLabel:"内容", permission:"platform.content.read", Icon:ShieldAlert },
  { id:"ai", label:"AI 运营", shortLabel:"AI", permission:"platform.ai.read", Icon:Bot },
  { id:"audit", label:"审计中心", shortLabel:"审计", permission:"platform.audit.read", Icon:History },
  { id:"roles", label:"管理员权限", shortLabel:"权限", permission:"platform.roles.manage", Icon:UserRoundCog },
];

function hasPermission(access: PlatformAdminAccess | null, permission: string) {
  return Boolean(access?.permissions.includes("*") || access?.permissions.includes(permission));
}

function PlatformShell({
  access,
  section,
  onSectionChange,
  children,
}: {
  access: PlatformAdminAccess;
  section: PlatformAdminSection;
  onSectionChange: (section: PlatformAdminSection) => void;
  children: ReactNode;
}) {
  const visibleItems = NAV_ITEMS.filter(item => hasPermission(access, item.permission));
  return (
    <div className="flex h-full min-h-0 bg-[#F7F8FB]">
      <aside className="hidden w-[230px] flex-shrink-0 flex-col border-r border-slate-200 bg-white p-4 md:flex">
        <div className="px-2 py-3"><p className="text-[10px] font-extrabold text-indigo-600">IDO PLATFORM</p><p className="mt-1 text-[16px] font-extrabold text-slate-950">管理中心</p></div>
        <nav className="mt-3 space-y-1" aria-label="平台管理模块">
          {visibleItems.map(({ id, label, Icon }) => <button key={id} onClick={() => onSectionChange(id)} aria-current={section === id ? "page" : undefined} className={`flex w-full items-center gap-3 rounded-[13px] px-3 py-3 text-left text-[11px] font-extrabold ${section === id ? "bg-slate-950 text-white" : "text-slate-500"}`}><Icon size={16} />{label}</button>)}
        </nav>
        <div className="mt-auto rounded-[13px] bg-emerald-50 p-3 text-[9px] font-bold leading-4 text-emerald-700">AAL2 会话已验证<br />服务端权限校验开启</div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <nav className="flex flex-shrink-0 gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:hidden scrollbar-hide" aria-label="平台管理模块">
          {visibleItems.map(({ id, shortLabel, Icon }) => <button key={id} onClick={() => onSectionChange(id)} aria-current={section === id ? "page" : undefined} className={`flex flex-shrink-0 flex-col items-center gap-1 rounded-[10px] px-2 py-1.5 text-[9px] font-extrabold ${section === id ? "bg-slate-950 text-white" : "text-slate-500"}`} style={{minWidth:56}}><Icon size={14} />{shortLabel}</button>)}
        </nav>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

function PlatformOverview({
  access,
  overview,
  loading,
  error,
  onBack,
  onOpen,
  onReload,
}: {
  access: PlatformAdminAccess;
  overview: PlatformAdminOverview | null;
  loading: boolean;
  error: string;
  onBack: () => void;
  onOpen: (section: PlatformAdminSection) => void;
  onReload: () => void;
}) {
  const cards = overview ? [
    { label:"待审商家", value:overview.merchants.pending, note:`营业 ${overview.merchants.active} · 停用 ${overview.merchants.disabled}`, section:"merchants" as const, permission:"platform.merchant.read", Icon:Store },
    { label:"待审商品", value:overview.catalog.pendingReview, note:"审核版本已锁定", section:"products" as const, permission:"platform.catalog.review", Icon:Boxes },
    { label:"履约中订单", value:overview.orders.operating, note:`开放售后 ${overview.afterSales.open}`, section:"orders" as const, permission:"platform.orders.read", Icon:ClipboardList },
    { label:"财务异常", value:overview.finance.exceptions, note:"待复核差异与调账", section:"finance" as const, permission:"platform.finance.read", Icon:CircleDollarSign },
    { label:"内容举报", value:overview.content.pendingReports, note:"待处理与人工复核", section:"content" as const, permission:"platform.content.read", Icon:ShieldAlert },
    { label:"AI 失败任务", value:overview.ai.failedJobs, note:"队列、成本与安全事件", section:"ai" as const, permission:"platform.ai.read", Icon:Bot },
  ] : [];

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB] p-4 sm:p-6 scrollbar-hide">
      <div className="mx-auto max-w-4xl">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <button onClick={onBack} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200" aria-label="返回市场"><ArrowLeft size={18} /></button>
            <div><p className="text-[10px] font-extrabold text-indigo-600">IDO PLATFORM</p><h1 className="mt-1 text-[22px] font-extrabold text-slate-950">平台管理中心</h1><p className="mt-1 text-[11px] text-slate-500">跨商家审核、交易治理与运营风险统一入口</p></div>
          </div>
          <button onClick={onReload} disabled={loading} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white text-slate-600 ring-1 ring-slate-200" aria-label="刷新平台总览"><RefreshCw size={16} className={loading ? "animate-spin" : ""} /></button>
        </header>

        <section className="mt-5 rounded-[22px] bg-slate-950 p-4 text-white shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-[10px] font-extrabold text-cyan-300">权限会话</p><h2 className="mt-1 text-[15px] font-extrabold">双重验证已完成</h2></div>
            <ShieldCheck size={20} className="text-emerald-300" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {access.roles.map(role => <span key={role} className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-extrabold text-white/80 ring-1 ring-white/10">{ROLE_LABELS[role] || role}</span>)}
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[9px] font-extrabold text-emerald-700 ring-1 ring-emerald-100">AAL2</span>
          </div>
          <p className="mt-3 text-[9px] leading-4 text-white/50">页面只展示角色允许的模块；服务端会对每次读取与写入再次校验权限。</p>
        </section>

        {error ? <div role="alert" className="mt-4 rounded-[20px] bg-white p-5 text-center ring-1 ring-rose-100"><TriangleAlert size={20} className="mx-auto text-rose-500" /><p className="mt-2 text-[11px] font-bold text-rose-700">{error}</p><button onClick={onReload} className="mt-3 rounded-full bg-slate-950 px-4 py-2 text-[10px] font-extrabold text-white">重新加载</button></div> : loading && !overview ? <div className="flex items-center justify-center gap-2 py-16 text-[11px] font-bold text-slate-400"><Loader2 size={16} className="animate-spin" />正在汇总平台任务</div> : overview && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {cards.filter(card => hasPermission(access, card.permission)).map(({ label, value, note, section, Icon }) => (
                <button key={label} onClick={() => onOpen(section)} className="rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                  <div className="flex items-center justify-between"><Icon size={17} className="text-indigo-600" /><ChevronRight size={14} className="text-slate-300" /></div>
                  <p className="mt-4 text-[24px] font-extrabold text-slate-950">{value}</p><p className="mt-1 text-[11px] font-extrabold text-slate-800">{label}</p><p className="mt-1 text-[9px] text-slate-400">{note}</p>
                </button>
              ))}
            </div>
            <section className="mt-4 rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between"><div><p className="text-[11px] font-extrabold text-slate-900">治理提醒</p><p className="mt-1 text-[9px] text-slate-400">需要跨模块关注的风险</p></div><TriangleAlert size={17} className="text-amber-500" /></div>
              <div className="mt-3 space-y-2">
                <button onClick={() => onOpen("merchants")} disabled={!hasPermission(access, "platform.merchant.read")} className="flex w-full items-center justify-between rounded-[13px] bg-amber-50 px-3 py-2.5 text-left disabled:opacity-40"><span className="text-[10px] font-bold text-amber-800">30 天内资质到期商家</span><span className="text-[12px] font-extrabold text-amber-700">{overview.merchants.qualificationExpiring}</span></button>
                <button onClick={() => onOpen("ai")} disabled={!hasPermission(access, "platform.ai.read")} className="flex w-full items-center justify-between rounded-[13px] bg-rose-50 px-3 py-2.5 text-left disabled:opacity-40"><span className="text-[10px] font-bold text-rose-800">AI 生成失败任务</span><span className="text-[12px] font-extrabold text-rose-700">{overview.ai.failedJobs}</span></button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

export function PlatformAdminCenterPage({
  section,
  presentationDemo,
  onBack,
  onRefreshCatalog,
  onSectionChange,
}: {
  section: PlatformAdminSection;
  presentationDemo: boolean;
  onBack: () => void;
  onRefreshCatalog: () => Promise<void>;
  onSectionChange: (section: PlatformAdminSection) => void;
}) {
  const [access, setAccess] = useState<PlatformAdminAccess | null>(presentationDemo ? DEMO_ACCESS : null);
  const [overview, setOverview] = useState<PlatformAdminOverview | null>(presentationDemo ? DEMO_OVERVIEW : null);
  const [loading, setLoading] = useState(!presentationDemo);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (presentationDemo) {
      setAccess(DEMO_ACCESS);
      setOverview(DEMO_OVERVIEW);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [nextAccess, nextOverview] = await Promise.all([
        getPlatformAdminAccess(),
        getPlatformAdminOverview(),
      ]);
      setAccess(nextAccess);
      setOverview(nextOverview);
    } catch (loadError) {
      setError(formatApiErrorMessage(describeApiError(loadError, "平台管理中心暂时无法载入")));
    } finally {
      setLoading(false);
    }
  }, [presentationDemo]);

  useAsyncLoad(load);

  if (section === "overview" && access) {
    return <PlatformShell access={access} section={section} onSectionChange={onSectionChange}><PlatformOverview access={access} overview={overview} loading={loading} error={error} onBack={onBack} onOpen={onSectionChange} onReload={() => void load()} /></PlatformShell>;
  }
  if (error && !access) {
    return <div className="flex h-full items-center justify-center bg-[#F7F8FB] px-6" role="alert"><div className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center ring-1 ring-rose-100"><TriangleAlert size={24} className="mx-auto text-rose-500" /><p className="mt-3 text-[12px] font-bold leading-5 text-rose-700">{error}</p><button onClick={() => void load()} className="mt-5 rounded-full bg-slate-950 px-5 py-2.5 text-[11px] font-extrabold text-white">重新验证权限</button><button onClick={onBack} className="mt-2 block w-full py-2 text-[10px] font-bold text-slate-400">返回市场</button></div></div>;
  }
  if (!access || loading) return <AsyncPageFallback label="正在验证平台管理权限" />;

  const navItem = NAV_ITEMS.find(item => item.id === section);
  if (navItem && !hasPermission(access, navItem.permission)) {
    return <div className="flex h-full items-center justify-center bg-[#F7F8FB] px-6" role="alert"><div className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center ring-1 ring-slate-100"><ShieldCheck size={24} className="mx-auto text-slate-300" /><p className="mt-3 text-[15px] font-extrabold text-slate-900">当前角色无此模块权限</p><button onClick={() => onSectionChange("overview")} className="mt-5 rounded-full bg-slate-950 px-5 py-2.5 text-[11px] font-extrabold text-white">返回平台总览</button></div></div>;
  }

  const goOverview = () => onSectionChange("overview");
  return (
    <PlatformShell access={access} section={section} onSectionChange={onSectionChange}>
      <Suspense fallback={<AsyncPageFallback label={`正在载入${navItem?.label || "平台模块"}`} />}>
        {section === "merchants" && <PlatformStoreReviewPage onBack={goOverview} presentationDemo={presentationDemo} />}
        {section === "products" && <PlatformProductReviewPage onBack={goOverview} onChanged={onRefreshCatalog} canReview={hasPermission(access, "platform.catalog.review")} canGovern={hasPermission(access, "platform.catalog.manage")} presentationDemo={presentationDemo} />}
        {section === "market" && <PlatformMarketOperationsPage onBack={goOverview} presentationDemo={presentationDemo} canManage={hasPermission(access,"platform.market.manage")} canPublish={hasPermission(access,"platform.market.publish")} />}
        {section === "orders" && <PlatformOrderManagementPage onBack={goOverview} />}
        {section === "categories" && <PlatformCategoryManagementPage onBack={goOverview} />}
        {section === "policies" && <PlatformPolicyGovernancePage onBack={goOverview} presentationDemo={presentationDemo} canManage={hasPermission(access, "platform.policy.manage")} />}
        {section === "finance" && <PlatformFinancePage onBack={goOverview} />}
        {section === "content" && <PlatformContentSafetyPage onBack={goOverview} presentationDemo={presentationDemo} />}
        {section === "ai" && <PlatformAiOperationsPage onBack={goOverview} presentationDemo={presentationDemo} canManage={hasPermission(access, "platform.ai.manage")} canManageObservability={hasPermission(access, "platform.observability.manage")} />}
        {section === "audit" && <PlatformAuditCenterPage onBack={goOverview} onOpenSection={onSectionChange} presentationDemo={presentationDemo} />}
        {section === "roles" && <PlatformRoleManagementPage onBack={goOverview} presentationDemo={presentationDemo} />}
      </Suspense>
    </PlatformShell>
  );
}
