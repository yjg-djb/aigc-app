import { managementLogo } from "./managementLogo";
import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAuthSession } from "../auth/useAuthSession";
import { reauthenticate, requestMfa, signOut } from "../../services/identity";
import { getMerchantStore } from "../merchant/api";
import { getPlatformAccess, getPlatformOverview } from "../admin/api";
import { hasAnyPlatformPermission, hasPlatformPermission } from "../admin/platformPermissions";
import type { MerchantStore } from "../merchant/types";
import type { PlatformAccess } from "../admin/types";
import { ManagementOverview } from "./ManagementOverview";
import { managementPathDomain } from "../../services/identityConfiguration";
import { getStoreOnboarding, type StoreOnboardingState } from "./storeOnboardingApi";
import { ManagementPageBoundary } from "./ManagementPageBoundary";
import { platformRoleLabel } from "./managementLabels";
import { reminderBadge, useStoreAfterSaleReminder, useStoreInboxReminder, useStoreOrderReminder } from "./useStoreOrderReminder";
import { openStoreOrderConversation } from "../inbox/api";
import { qualificationWarning, storeQualification } from "./storeQualification";

const ManagementAuthPage = lazy(() => import("./ManagementAuthPage").then(m => ({ default: m.ManagementAuthPage })));
const ManagementConsoleFrame = lazy(() => import("./ManagementConsoleFrame").then(m => ({ default: m.ManagementConsoleFrame })));
const StoreOnboarding = lazy(() => import("./StoreOnboarding").then(m => ({ default: m.StoreOnboarding })));

const Products = lazy(() => import("../../components/StoreProductManagerPage").then(m => ({ default: m.StoreProductManagerPage })));
const MerchantOrders = lazy(() => import("../../components/MerchantOrderManagementPage").then(m => ({ default: m.MerchantOrderManagementPage })));
const Settlements = lazy(() => import("../after-sales/MerchantSettlementPage").then(m => ({ default: m.MerchantSettlementPage })));
const StoreReview = lazy(() => import("../../components/PlatformStoreReviewPage").then(m => ({ default: m.PlatformStoreReviewPage })));
const ProductReview = lazy(() => import("../../components/PlatformProductReviewPage").then(m => ({ default: m.PlatformProductReviewPage })));
const PlatformOrders = lazy(() => import("../../components/PlatformOrderManagementPage").then(m => ({ default: m.PlatformOrderManagementPage })));
const Categories = lazy(() => import("./PlatformCategoryManager").then(m => ({ default: m.PlatformCategoryManager })));
const Governance = lazy(() => import("../admin/PlatformAdminCenterPage").then(m => ({ default: m.PlatformAdminCenterPage })));
const PolicyEditor = lazy(() => import("./PolicyEditor").then(m => ({ default: m.PolicyEditor })));
const AiTasks = lazy(() => import("./AiTaskList").then(m => ({ default: m.AiTaskList })));
const Users = lazy(() => import("./UserManagement").then(m => ({ default: m.UserManagement })));
const Accounts = lazy(() => import("./ManagementAccounts").then(m => ({ default: m.ManagementAccounts })));
const Publications = lazy(() => import("./PublicationReview").then(m => ({ default: m.PublicationReview })));
const ContentSafety = lazy(() => import("../content/ContentSafetyPanel").then(m => ({ default: m.ContentSafetyPanel })));
const StoreProfile = lazy(() => import("./StoreProfile").then(m => ({ default: m.StoreProfile })));
const Finance = lazy(() => import("./PlatformFinance").then(m => ({ default: m.PlatformFinance })));
const ManualTasks = lazy(() => import("./AiManualTasks").then(m => ({ default: m.AiManualTasks })));
const AiExperience = lazy(() => import("./AiExperienceSettings").then(m => ({ default: m.AiExperienceSettings })));
const AiOperations = lazy(() => import("./AiOperationsSettings").then(m => ({ default: m.AiOperationsSettings })));
const AfterSales = lazy(() => import("../after-sales/AfterSalesOperationsPage").then(m => ({ default: m.AfterSalesOperationsPage })));
const StoreInbox = lazy(() => import("../inbox/StoreInboxPage").then(m => ({ default: m.StoreInboxPage })));
const StoreCrowdfunding = lazy(() => import("../crowdfunding/StoreCrowdfundingPage").then(m => ({ default: m.StoreCrowdfundingPage })));
const StoreProductLinkGovernance = lazy(() => import("./StoreProductLinkGovernance").then(m => ({ default: m.StoreProductLinkGovernance })));
const CrowdfundingReview = lazy(() => import("../crowdfunding/PlatformCrowdfundingPages").then(m => ({ default: m.PlatformCrowdfundingReview })));
const CommunitySettings = lazy(() => import("../crowdfunding/PlatformCrowdfundingPages").then(m => ({ default: m.CommunitySettingsPage })));

export function ManagementEntry() {
  const { session, ready } = useAuthSession({ cloudModeEnabled: true, presentationDemo: false });
  const location = useLocation();
  const scope = managementPathDomain(location.pathname);
  if (!scope) return <main className="p-8"><h1>页面不存在</h1><a href="/manage/store">返回店铺登录</a></main>;
  if (location.pathname === "/manage/platform/register") return <main className="management-auth"><section className="management-auth__panel mx-auto my-auto w-full max-w-md"><h1>平台账号仅限内部授权</h1><p className="management-auth__subtitle">请联系内部管理员开通账号。</p><a href="/manage/platform">返回平台登录</a></section></main>;
  if (location.pathname === "/manage/store/register") return <Suspense fallback={<p role="status" className="p-8">正在加载注册页面…</p>}><ManagementAuthPage domain="store" registering /></Suspense>;
  if (!ready) return <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-slate-700"><img src="/brand/ido-mobile-app-icon.png" alt="具象 Logo" srcSet={managementLogo} className="h-12 w-12 rounded-xl border border-slate-200 object-cover" /><p className="text-sm font-medium" role="status">具象 · 正在验证登录状态…</p></main>;
  if (!session) return <Suspense fallback={<main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-slate-700"><img src="/brand/ido-mobile-app-icon.png" alt="具象 Logo" srcSet={managementLogo} className="h-12 w-12 rounded-xl border border-slate-200 object-cover" /><p className="text-sm font-medium" role="status">具象 · 正在安全验证登录…</p></main>}><ManagementAuthPage domain={scope} /></Suspense>;
  return <ManagementConsole key={`${session.user.id}:${session.assuranceLevel}:${scope}`} scope={scope} />;
}
function ManagementConsole({ scope }: { scope: "store" | "platform" }) {
  const [store, setStore] = useState<MerchantStore | null>(null);
  const [onboarding, setOnboarding] = useState<StoreOnboardingState | null>(null);
  const [access, setAccess] = useState<PlatformAccess | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const [badgeTick, setBadgeTick] = useState(0);
  const location = useLocation(), navigate = useNavigate();
  const section = location.pathname.split("/")[3] || "overview", base = `/manage/${scope}`;
  const reminder = useStoreOrderReminder(scope === "store" && ready && !onboarding, store?.id ?? null), orderBadge = reminderBadge(reminder);
  const afterSaleReminder = useStoreAfterSaleReminder(scope === "store" && ready && !onboarding, store?.id ?? null), afterSaleBadge = reminderBadge(afterSaleReminder);
  const inboxReminder = useStoreInboxReminder(scope === "store" && ready && !onboarding, store?.id ?? null), inboxBadge = reminderBadge(inboxReminder);
  const [platformBadges, setPlatformBadges] = useState<Record<string, string>>({});
  useEffect(() => {
    if (scope !== "platform" || !ready) return;
    let active = true;
    const fmt = (n: unknown) => { const v = Number(n ?? 0); return v > 99 ? "99+" : v > 0 ? String(v) : ""; };
    const poll = async () => {
      try {
        const res = await getPlatformOverview() as { queues?: Record<string, number> } | null;
        if (!active || !res?.queues) return;
        const q = res.queues;
        const next: Record<string, string> = {};
        const pairs: readonly [string, number][] = [
          ["stores", Number(q.stores ?? 0) + Number(q.store_renewals ?? 0)],
          ["products", Number(q.products ?? 0)],
          ["crowdfunding", Number(q.crowdfunding ?? 0)],
          ["publications", Number(q.publications ?? 0)],
          ["content", Number(q.content ?? 0) + Number(q.order_reviews ?? 0)],
          ["after-sales", Number(q.platform_after_sales ?? q.after_sales ?? 0)],
          ["finance", Number(q.finance ?? 0)],
          ["ai-tasks", Number(q.ai ?? 0)],
          ...(access?.permissions.includes("*") || access?.permissions.includes("platform.trust.read")
            ? [["users", Number(q.real_name_verifications ?? 0) + Number(q.creator_certifications ?? 0)] as [string, number]]
            : []),
        ];
        for (const [k, v] of pairs) { const text = fmt(v); if (text) next[k] = text; }
        setPlatformBadges(next);
      } catch { /* Silent background badge refresh */ }
    };
    void poll();
    const timer = setInterval(() => { if (typeof document === "undefined" || document.visibilityState === "visible") void poll(); }, 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [access?.permissions, scope, ready, revision, badgeTick]);
  useEffect(() => {
    const plain = document.title.replace(/^\(\d+\+?\) /u, "");
    document.title = orderBadge ? `(${orderBadge}) ${plain}` : plain;
  }, [orderBadge]);
  useEffect(() => {
    let active = true;
    const load = async () => { try {
      if (scope === "store") {
        const application = await getStoreOnboarding();
        if (!application.authorized) { if (active) setOnboarding(application); return; }
        const result = await getMerchantStore(); if (!result) throw new Error("当前账号没有可管理的营业店铺"); if (active) setStore(result);
      }
      else { const result = await getPlatformAccess(); if (active) setAccess(result); }
      if (active) setReady(true);
    } catch (e) { if (active) setError(e instanceof Error ? e.message : "权限验证失败"); } };
    void load(); return () => { active = false; };
  }, [scope, revision]);
  const permitted = (permission: string) => hasPlatformPermission(access?.permissions, permission);
  const entries = scope === "store" ? [["overview", "店铺看板"], ["profile", "店铺资料"], ["after-sales", "店铺售后"], ["inbox", "客服与评价"], ["products", "商品管理"], ["product-links", "商品关联授权"], ["crowdfunding", "众筹"], ["orders", "订单与履约"], ["settlements", "结算与对账"]] : [
    ["overview", "平台看板"],
    ...(permitted("platform.roles.read") || permitted("platform.roles.manage") ? [["store-accounts", "店铺管理账号"], ["platform-accounts", "平台管理账号"]] : []),
    ...(permitted("platform.users.read") ? [["users", "用户账号 · AI 次数额度"]] : []),
    ...(permitted("platform.content.read") ? [["publications", "作品发布审核"], ["content", "内容安全 · 买家评价"]] : []),
    ...(permitted("platform.after_sales.read") || permitted("platform.finance.read") ? [["after-sales", "售后处理与争议"]] : []),
    ...(permitted("platform.merchant.read") ? [["stores", "店铺审核与管理"]] : []),
    ...(permitted("platform.catalog.read") ? [["products", "商品审核"], ["categories", "商品分类"]] : []),
    ...(permitted("platform.orders.read") ? [["orders", "全平台订单"]] : []),
    ...(permitted("platform.market.read") ? [["crowdfunding", "众筹审核"], ["community-settings", "众筹与创作者设置"]] : []),
    ...(permitted("platform.policy.read") || permitted("platform.policy.manage") ? [["rights", "品牌与 IP 授权"]] : []),
    ...(permitted("platform.ai.read") ? [["ai", "创作与试穿任务"], ["ai-operations", "AI 运营设置"], ["ai-experience", "创作与展示规则"], ["ai-tasks", "AI 人工处理"]] : []),
    ...(permitted("platform.finance.read") ? [["finance", "结算与财务核对"]] : []),
    ...(hasAnyPlatformPermission(access?.permissions, [
      "platform.orders.read",
      "platform.finance.read",
      "platform.policy.read",
      "platform.policy.manage",
      "platform.roles.read",
      "platform.roles.manage",
      "platform.ai.read",
      "platform.observability.read",
      "platform.audit.read",
    ])
      ? [["governance", "规则 · 任务 · 审计"]]
      : []),
  ];
  const back = () => navigate(base);
  const reload = () => { setReady(false); setError(""); setStore(null); setOnboarding(null); setAccess(null); setRevision(value => value + 1); };
  const changed = async () => { setBadgeTick(value => value + 1); };
  // Store accounts sign in again with their password; the platform console also asks for the one-time code.
  const authenticateAgain = async () => { try { await (scope === "store" ? reauthenticate() : requestMfa()); } catch (e) { setError(e instanceof Error ? e.message : "验证失败"); } };
  const signOutNow = () => void signOut().catch(e => setError(e instanceof Error ? e.message : "退出失败"));
  const openInboxForOrder = async (orderId: string) => {
    try {
      const opened = await openStoreOrderConversation(orderId, crypto.randomUUID());
      navigate(`${base}/inbox?conversation=${encodeURIComponent(opened.id)}`);
    } catch {
      navigate(`${base}/inbox`);
    }
  };
  const qualification = scope === "store" && store && store.qualification_expires_at !== undefined ? storeQualification(store) : null, qualificationText = qualification ? qualificationWarning(qualification) : null;
  const storeBadges = orderBadge || afterSaleBadge || inboxBadge ? { ...(orderBadge ? { orders: orderBadge } : {}), ...(afterSaleBadge ? { "after-sales": afterSaleBadge } : {}), ...(inboxBadge ? { inbox: inboxBadge } : {}) } : undefined;
  const badges = scope === "store" ? storeBadges : (Object.keys(platformBadges).length > 0 ? platformBadges : undefined);
  if (!error && !onboarding && ready) return <Suspense fallback={<p role="status" className="p-8">正在加载管理控制台…</p>}><ManagementConsoleFrame scope={scope} heading={scope === "store" ? (store?.name || "店铺管理") : "平台管理"} entries={entries as [string, string][]} section={section} base={base}
    badges={badges}
    alert={qualificationText || reminder.arrived > 0 || afterSaleReminder.arrived > 0 ? <>
      {qualificationText && <div role={qualification?.state === "expiring" ? "status" : "alert"} className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[14px] ${qualification?.state === "expiring" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-rose-200 bg-rose-50 text-rose-900"}`}><span>{qualificationText}</span>{section !== "profile" && <button type="button" onClick={() => navigate(`${base}/profile`)} className="h-8 rounded-md bg-slate-900 px-3 text-[13px] font-semibold text-white">查看资质</button>}</div>}
      {reminder.arrived > 0 && <ArrivalNotice text={`有 ${reminder.arrived} 个新订单待处理`} onOpen={() => { reminder.dismiss(); navigate(`${base}/orders`); }} onDismiss={reminder.dismiss} />}
      {afterSaleReminder.arrived > 0 && <ArrivalNotice text={`有 ${afterSaleReminder.arrived} 个新售后申请待处理`} onOpen={() => { afterSaleReminder.dismiss(); navigate(`${base}/after-sales`); }} onDismiss={afterSaleReminder.dismiss} />}
    </> : null}
    note={scope === "store" ? null : <>平台角色：{access?.roles.map(platformRoleLabel).join("、")}</>} onSignOut={signOutNow}>
    <ManagementPageBoundary key={section}><Suspense fallback={<p role="status">正在加载管理功能…</p>}>
        {!entries.some(([id]) => id === section) ? <p role="alert">此管理功能不存在或当前角色无权访问。</p> : section === "overview" ? <ManagementOverview scope={scope} storeId={store?.id} base={base} permissions={access?.permissions} /> : scope === "store" && store ? <>
          {section === "profile" && <StoreProfile store={store} onChanged={updated => setStore(updated)} />}
          {section === "after-sales" && <AfterSales role="merchant" onBack={back} onSignIn={signOutNow} onOpenInbox={openInboxForOrder} storeReturnAddress={store.return_address} layout="console" />}
          {section === "inbox" && <StoreInbox />}
          {section === "products" && <Products store={store} onBack={back} onChanged={changed} layout="console" />}
          {section === "product-links" && <StoreProductLinkGovernance />}
          {section === "orders" && <MerchantOrders store={store} onBack={back} onSignIn={signOutNow} onOpenInbox={openInboxForOrder} layout="console" />}
          {section === "settlements" && <Settlements onBack={back} backLabel="返回看板" layout="console" />}
          {section === "crowdfunding" && <StoreCrowdfunding />}
        </> : scope === "platform" ? <>
          {section === "stores" && <StoreReview onBack={back} canReview={permitted("platform.merchant.review")} canGovern={permitted("platform.merchant.govern")} layout="console" />}
          {section === "products" && <ProductReview onBack={back} onChanged={changed} canReview={permitted("platform.catalog.review")} layout="console" />}
          {section === "orders" && <PlatformOrders onBack={back} canManage={permitted("platform.orders.manage")} layout="console" />}
          {section === "categories" && <Categories canManage={permitted("platform.catalog.manage")} />}
          {section === "rights" && <PolicyEditor canManage={permitted("platform.policy.manage")} />}
          {section === "ai" && <AiTasks />}
          {section === "ai-tasks" && <ManualTasks canManage={permitted("platform.ai.manage")} />}
          {section === "ai-experience" && <AiExperience canEdit={permitted("platform.ai.policy.edit")} canPublish={permitted("platform.ai.policy.publish")} />}
          {section === "ai-operations" && <AiOperations canManage={permitted("platform.ai.manage")} />}
          {section === "finance" && <Finance canManage={permitted("platform.finance.manage")} permissions={access?.permissions} />}
          {section === "users" && <Users canManage={permitted("platform.users.manage")} canQuota={permitted("platform.ai.manage")} canReadTrust={permitted("platform.trust.read")} canReviewTrust={permitted("platform.trust.review")} />}
          {section === "store-accounts" && <Accounts key="store" domain="store" canManage={permitted("platform.roles.manage")} />}
          {section === "platform-accounts" && <Accounts key="platform" domain="platform" canManage={permitted("platform.roles.manage")} />}
          {section === "publications" && <Publications canModerate={permitted("platform.content.moderate")} canConfigure={permitted("platform.content.configure")} />}
          {section === "content" && <ContentSafety canModerate={permitted("platform.content.moderate")} />}
          {section === "after-sales" && <AfterSales role="platform" onBack={back} onRequestMfa={authenticateAgain} canManage={permitted("platform.after_sales.manage") || permitted("platform.orders.manage")} canFinanceManage={permitted("platform.finance.manage")} canReadAfterSales={permitted("platform.after_sales.read")} canReadFinance={permitted("platform.finance.read")} canReadInventory={permitted("platform.after_sales.read")} permissions={access?.permissions} onOpenRefundChannel={permitted("platform.finance.read") ? channel => navigate(`${base}/finance?tab=${channel === "wechatpay" ? "wechatpay-refunds" : "alipay-refunds"}`) : undefined} onOpenAlipayRefunds={permitted("platform.finance.read") ? () => navigate(`${base}/finance?tab=alipay-refunds`) : undefined} layout="console" />}
          {section === "governance" && <Governance onBack={back} layout="console" />}
          {section === "crowdfunding" && <CrowdfundingReview canReview={permitted("platform.market.manage")} />}
          {section === "community-settings" && <CommunitySettings canManage={permitted("platform.market.manage")} />}
        </> : <p role="alert">当前账号没有可管理的营业店铺。</p>}
      </Suspense></ManagementPageBoundary>
  </ManagementConsoleFrame></Suspense>;
  return <div className="min-h-screen bg-slate-50 text-slate-900">
    <header className="z-30 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 py-4 backdrop-blur md:sticky md:top-0"><div><p className="flex items-center gap-2 text-sm font-semibold text-slate-600"><img src="/brand/ido-mobile-app-icon.png" alt="具象 Logo" srcSet={managementLogo} className="h-6 w-6 rounded-md object-cover" />具象运营管理</p><h1 className="mt-1 text-xl font-bold">{scope === "store" ? `店铺管理${store ? ` · ${store.name}` : ""}` : "平台管理"}</h1></div><button className="min-h-11 rounded-lg border px-4" onClick={() => void signOut().catch(e => setError(e instanceof Error ? e.message : "退出失败"))}>退出登录</button></header>
    {error ? <main className="p-8"><p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}</p><div className="mt-4 flex gap-4"><button className="min-h-11 rounded-lg border px-4" onClick={reload}>重新验证权限</button><button className="min-h-11 rounded-lg border px-4" onClick={() => void authenticateAgain()}>{scope === "store" ? "重新登录" : "重新登录并验证"}</button></div></main> : onboarding ? <main className="p-4 sm:p-8"><Suspense fallback={<p role="status">正在加载入驻申请…</p>}><StoreOnboarding key={revision} initial={onboarding} onRefresh={reload} /></Suspense></main> : !ready ? <p role="status" className="p-8">正在验证管理权限…</p> : null}
  </div>;
}

function ArrivalNotice({ text, onOpen, onDismiss }: { text: string; onOpen: () => void; onDismiss: () => void }) {
  return <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[14px] text-amber-950"><span>{text}</span><span className="flex gap-2"><button type="button" onClick={onOpen} className="h-8 rounded-md bg-slate-900 px-3 text-[13px] font-semibold text-white">去处理</button><button type="button" onClick={onDismiss} className="h-8 rounded-md px-3 text-[13px] text-amber-900 hover:bg-amber-50">知道了</button></span></div>;
}
