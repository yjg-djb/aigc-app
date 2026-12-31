import { useEffect, useState, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { AlertTriangle, Banknote, ChevronRight, Headset, Link2, MessageCircle, Package, RefreshCw, ShoppingBag, ShieldCheck, Sparkles, TrendingUp, Users } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { getPlatformOverview } from "../admin/api";
import { isLongTermExpiryDisplay, qualificationStateLabel, storeQualification } from "./storeQualification";

interface Metric { key: string; label: string; value: number; definition: string }
interface Dashboard { checked_at: string; metrics: Metric[]; today?: { orders: number; sales: number; currency: string }; qualification_expires_at?: string | null }
// Store to-dos open the page that handles them.
const todoTargets: Record<string, string> = { awaiting_shipment: "orders", open_after_sales: "after-sales", low_stock: "products", rejected_products: "products" };
// Platform to-dos: key, plain label, route target, permission gate, accent tone, and one-line meaning.
const platformTodos: readonly (readonly [string, string, string, string, string, string])[] = [
  ["stores", "待审店铺", "stores", "platform.merchant.read", "border-l-amber-500", "提交入驻、等待平台审核的店铺"],
  ["store_renewals", "待审资质续期", "stores?status=active&qualification=renewal_pending", "platform.merchant.read", "border-l-amber-500", "营业中店铺提交的资质续期申请"],
  ["products", "待审商品", "products", "platform.catalog.read", "border-l-amber-500", "新上架及在售变更复审商品"],
  ["crowdfunding", "待审众筹", "crowdfunding", "platform.market.read", "border-l-blue-500", "店铺提交、等待合规核验的众筹项目"],
  ["publications", "待审作品", "publications", "platform.content.read", "border-l-violet-500", "用户在 APP 提交发布及申诉复核的作品"],
  ["content", "待处理举报", "content", "platform.content.read", "border-l-rose-500", "用户举报与申诉待复核的内容案件"],
  ["order_reviews", "待审买家评价", "content?tab=reviews", "platform.content.read", "border-l-blue-500", "进入复核队列等待审核发布的商品评价"],
  ["real_name_verifications", "待审实名认证", "users?tab=real-name", "platform.trust.read", "border-l-indigo-500", "消费者提交的实名认证人工复核"],
  ["creator_certifications", "待审创作者认证", "users?tab=creator", "platform.trust.read", "border-l-indigo-500", "实名用户提交的创作者认证申请"],
  ["after_sales", "待平台介入售后", "after-sales?bucket=pending", "platform.after_sales.read", "border-l-rose-500", "需要平台介入或处理中的售后申请"],
  ["ai", "AI 人工处理", "ai-tasks", "platform.ai.read", "border-l-rose-500", "生成失败或需要复核、等待人工处理的任务"],
  ["finance", "结算与调账", "finance", "platform.finance.read", "border-l-amber-500", "待审结算批次与对账差异调账申请"],
];
const aiLabels: Record<string, string> = { dialogue: "对话", image: "出图", vision: "图片检查", review: "内容审核" };
interface PlatformSnapshot { checked_at: string; queues: Record<string, number>; today?: { orders: number; sales: number; new_users: number; ai_generations: number; ai_failures: number } }
interface AiStatus { available: boolean; settings?: Record<string, number | boolean>; usage?: { capability: string; reserved_calls: number }[] }

export function ManagementOverview({ scope, storeId, base, permissions }: { scope: "store" | "platform"; storeId?: string; base?: string; permissions?: readonly string[] }) {
  const [revision, setRevision] = useState(0);
  return <OverviewSnapshot key={`${scope}:${storeId}:${revision}`} scope={scope} storeId={storeId} base={base} permissions={permissions} refresh={() => setRevision(v => v + 1)} />;
}
function OverviewSnapshot({ scope, storeId, base, permissions, refresh }: { scope: "store" | "platform"; storeId?: string; base?: string; permissions?: readonly string[]; refresh: () => void }) {
  const [data, setData] = useState<Dashboard | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        if (scope === "platform") return;
        const result = await apiRequest<Dashboard>(`/api/merchant/overview${storeId ? `?store_id=${encodeURIComponent(storeId)}` : ""}`);
        if (active) setData(result);
      } catch (e) { if (active) setError(e instanceof Error ? e.message : "看板读取失败"); }
    }; void load(); return () => { active = false; };
  }, [scope, storeId]);
  if (scope === "store") return <StoreOverview data={data} error={error} base={base ?? "/manage/store"} refresh={refresh} />;
  return <PlatformOverview base={base ?? "/manage/platform"} permissions={permissions} refresh={refresh} />;
}

const money = (value: number) => `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

const todoAccent: Record<string, { border: string; badge: string; label: string }> = {
  awaiting_shipment: { border: "border-l-amber-500", badge: "bg-amber-50 text-amber-800", label: "优先履约" },
  open_after_sales: { border: "border-l-rose-500", badge: "bg-rose-50 text-rose-800", label: "时效敏感" },
  low_stock: { border: "border-l-orange-500", badge: "bg-orange-50 text-orange-800", label: "库存预警" },
  rejected_products: { border: "border-l-slate-500", badge: "bg-slate-100 text-slate-700", label: "需修改" },
};

function SafeNavLink({ to, className, children }: { to: string; className: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

/** Store dashboard: today KPIs, color-coded priority to-dos, quick actions, and store health strip. */
function StoreOverview({ data, error, base, refresh }: { data: Dashboard | null; error: string; base: string; refresh: () => void }) {
  const metrics = Array.isArray(data?.metrics) ? data.metrics : [];
  const todos = metrics.filter(metric => metric.key in todoTargets), others = metrics.filter(metric => !(metric.key in todoTargets));
  const activeProducts = metrics.find(m => m.key === "active_products");
  const totalTodos = todos.reduce((sum, item) => sum + item.value, 0);
  const permanent = isLongTermExpiryDisplay(data?.qualification_expires_at);
  const referenceNow = data?.checked_at ? Date.parse(data.checked_at) : Number.NaN;
  const qual = storeQualification(
    { qualification_expires_at: data?.qualification_expires_at ?? null },
    Number.isFinite(referenceNow) ? referenceNow : undefined,
  );
  const qualHeadline = permanent ? "长期有效" : qual.state === "current"
    ? `有效 · 剩 ${qual.daysLeft} 天`
    : qual.state === "expiring"
      ? `即将到期 · 剩 ${qual.daysLeft} 天`
      : qualificationStateLabel[qual.state];

  return <section aria-labelledby="management-overview-title" className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 id="management-overview-title" className="text-2xl font-bold tracking-tight text-slate-900">店铺运营看板</h2>
        <p className="mt-1 text-xs text-slate-500">
          {data ? (totalTodos > 0 ? `当前共有 ${totalTodos} 项待处理运营事项，建议按优先级处理` : "当前无积压待办，店铺经营状态平稳") : "实时读取服务端权威经营数据"}
        </p>
      </div>
      <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50" onClick={refresh}>
        <RefreshCw size={14} aria-hidden="true" />刷新数据
      </button>
    </div>
    {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">正在读取店铺数据…</p> : <>
      {data.today && <article className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>今天 · 新订单</span><ShoppingBag size={15} aria-hidden="true" className="text-slate-400" /></div>
          <p className="mt-2"><strong className="text-3xl font-bold tabular-nums text-slate-900">{data.today.orders}</strong><span className="ml-1.5 text-xs text-slate-400">单</span></p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>今天 · 成交</span><TrendingUp size={15} aria-hidden="true" className="text-emerald-500" /></div>
          <p className="mt-2"><strong className="text-3xl font-bold tabular-nums text-slate-900">{money(data.today.sales)}</strong></p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>当前待办合计</span><AlertTriangle size={15} aria-hidden="true" className={totalTodos > 0 ? "text-amber-500" : "text-slate-400"} /></div>
          <p className="mt-2"><strong className={`text-3xl font-bold tabular-nums ${totalTodos > 0 ? "text-amber-600" : "text-slate-900"}`}>{totalTodos} 项</strong></p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>经营资质</span><ShieldCheck size={15} aria-hidden="true" className={qual.state === "current" ? "text-emerald-500" : qual.state === "expiring" ? "text-amber-500" : "text-rose-500"} /></div>
          <p className={`mt-2 text-lg font-bold ${qual.state === "expired" || qual.state === "missing" ? "text-rose-700" : qual.state === "expiring" ? "text-amber-700" : "text-slate-900"}`}>{qualHeadline}</p>
          <p className="mt-1 text-xs text-slate-500">
            {permanent ? "无需定期续期" : qual.expiresOn ? `有效至 ${qual.expiresOn}` : activeProducts ? `当前在售 ${activeProducts.value} 件` : "请联系平台补充资质"}
          </p>
        </div>
      </article>}

      <div className="grid gap-4 sm:grid-cols-2">{todos.map(metric => {
        const accent = todoAccent[metric.key] ?? { border: "border-l-slate-400", badge: "bg-slate-100 text-slate-700", label: "待办" };
        return <SafeNavLink key={metric.key} to={`${base}/${todoTargets[metric.key]}`}
          className={`group rounded-xl border border-slate-200 border-l-4 ${metric.value > 0 ? accent.border : "border-l-slate-200"} bg-white p-5 transition hover:border-slate-300 hover:shadow-sm`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-slate-800">{metric.label}</h3>
              {metric.value > 0 && <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${accent.badge}`}>{accent.label}</span>}
            </div>
            <ChevronRight size={16} aria-hidden="true" className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-slate-700" />
          </div>
          <p className={`my-2 text-3xl font-bold tabular-nums ${metric.value > 0 ? "text-amber-600" : "text-slate-900"}`}>{metric.value}</p>
          <p className="text-xs leading-5 text-slate-500">{metric.value > 0 ? "点击立即处理 →" : metric.definition}</p>
        </SafeNavLink>;
      })}</div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">高频工作入口</h3>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <SafeNavLink to={`${base}/products`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Package size={15} className="text-slate-500" />商品与规格</SafeNavLink>
          <SafeNavLink to={`${base}/product-links`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Link2 size={15} className="text-slate-500" />商品关联授权</SafeNavLink>
          <SafeNavLink to={`${base}/orders`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><ShoppingBag size={15} className="text-slate-500" />订单履约</SafeNavLink>
          <SafeNavLink to={`${base}/after-sales`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Headset size={15} className="text-slate-500" />售后直退处理</SafeNavLink>
          <SafeNavLink to={`${base}/inbox`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><MessageCircle size={15} className="text-slate-500" />客服与评价</SafeNavLink>
          <SafeNavLink to={`${base}/settlements`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Banknote size={15} className="text-slate-500" />结算与对账</SafeNavLink>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-white px-5 py-4 text-sm text-slate-600 ring-1 ring-slate-200">{others.map(metric =>
        <span key={metric.key} title={metric.definition}>{metric.label} <strong className="tabular-nums text-slate-900">{metric.value}</strong></span>)}
        {permanent && !data.today && <span>经营资质 <strong className="text-slate-900">长期有效</strong></span>}
        {qual.expiresOn && <span>资质有效至 <strong className="text-slate-900">{qual.expiresOn}</strong></span>}</div>
      <p className="text-xs text-slate-400">更新于 {new Date(data.checked_at).toLocaleString("zh-CN")}</p>
    </>}
  </section>;
}

/** Platform dashboard: today 4-KPI strip, role-filtered priority queue cards, and AI monthly quota bars. */
function PlatformOverview({ base, permissions, refresh }: { base: string; permissions?: readonly string[]; refresh: () => void }) {
  const [data, setData] = useState<PlatformSnapshot | null>(null), [error, setError] = useState(""), [ai, setAi] = useState<AiStatus | null>(null);
  const can = (perm: string) => !permissions || permissions.includes("*") || permissions.includes(perm);
  useEffect(() => {
    let active = true;
    void getPlatformOverview().then(value => { if (active) setData(value as PlatformSnapshot); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "看板读取失败"); });
    if (can("platform.ai.read")) {
      void apiRequest<AiStatus>("/api/admin/ai-operations").then(value => { if (active) setAi(value); }).catch(() => undefined);
    }
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const queueCount = (key: string) => {
    const queues = data?.queues;
    if (!queues) return 0;
    if (key === "after_sales" && "platform_after_sales" in queues) {
      return Number(queues.platform_after_sales ?? 0);
    }
    return Number(queues[key] ?? 0);
  };
  const visibleTodos = data?.queues ? platformTodos.filter(([key, , , perm]) => (key in data.queues || (key === "after_sales" && "platform_after_sales" in data.queues)) && can(perm)) : [];
  const totalTodos = data ? visibleTodos.reduce((sum, [key]) => sum + queueCount(key), 0) : 0;
  const aiItems = ai?.available && ai.settings
    ? Object.keys(aiLabels).map(key => {
        const used = ai.usage?.find(row => row.capability === key)?.reserved_calls ?? 0;
        const cap = Number(ai.settings?.[`${key}_limit`] ?? 0);
        const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 1000) / 10) : 0;
        return { key, label: aiLabels[key]!, used, cap, pct };
      })
    : [];
  const alertPct = Number(ai?.settings?.alert_percent ?? 80);

  return <section aria-labelledby="management-overview-title" className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 id="management-overview-title" className="text-xl font-bold tracking-tight text-slate-900">平台运营概览</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          {data ? (totalTodos > 0 ? `当前共有 ${totalTodos} 项待平台处理事项，已按当前角色权限展示` : "当前无积压待审事项，平台各队列平稳运行") : "实时读取服务端全站经营与审核队列"}
        </p>
      </div>
      <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50" onClick={refresh}>
        <RefreshCw size={14} aria-hidden="true" />刷新数据
      </button>
    </div>
    {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">正在读取平台数据…</p> : <>
      {data.today && <article className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>今天 · 新订单</span><ShoppingBag size={15} aria-hidden="true" className="text-slate-400" /></div>
          <p className="mt-2"><strong className="text-3xl font-bold tabular-nums text-slate-900">{data.today.orders}</strong><span className="ml-1.5 text-xs text-slate-400">单</span></p>
          {data.queues && "orders" in data.queues && can("platform.orders.read") && <SafeNavLink to={`${base}/orders`} className="mt-1 inline-block text-xs text-slate-500 hover:text-slate-900">未完结订单 <strong className="tabular-nums text-slate-900">{data.queues.orders}</strong> →</SafeNavLink>}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>今天 · 成交</span><TrendingUp size={15} aria-hidden="true" className="text-emerald-500" /></div>
          <p className="mt-2"><strong className="text-3xl font-bold tabular-nums text-slate-900">{money(data.today.sales)}</strong></p>
          <p className="mt-1 text-xs text-slate-500">当日已确认支付实付汇总</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>今天 · 新用户</span><Users size={15} aria-hidden="true" className="text-blue-500" /></div>
          <p className="mt-2"><strong className="text-3xl font-bold tabular-nums text-slate-900">{data.today.new_users}</strong><span className="ml-1.5 text-xs text-slate-400">人</span></p>
          <p className="mt-1 text-xs text-slate-500">消费者端当日新增注册</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>今天 · AI 生成</span><Sparkles size={15} aria-hidden="true" className="text-violet-500" /></div>
          <p className="mt-2 flex items-baseline gap-2">
            <strong className="text-3xl font-bold tabular-nums text-slate-900">{data.today.ai_generations}</strong>
            {data.today.ai_failures > 0 && (
              can("platform.ai.read") ? (
                <SafeNavLink to={`${base}/ai-tasks`} className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 hover:bg-rose-100">
                  失败 {data.today.ai_failures}
                </SafeNavLink>
              ) : (
                <span className="rounded-md bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">失败 {data.today.ai_failures}</span>
              )
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">含创作、试穿与展示任务</p>
        </div>
      </article>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{visibleTodos.map(([key, label, target, , borderAccent, meaning]) => {
        const count = queueCount(key);
        return <SafeNavLink key={key} to={`${base}/${target}`}
          className={`group rounded-xl border border-slate-200 border-l-4 ${count > 0 ? borderAccent : "border-l-slate-200"} bg-white p-5 transition hover:border-slate-300 hover:shadow-sm`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-slate-800">{label}</h3>
            <ChevronRight size={16} aria-hidden="true" className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-slate-700" />
          </div>
          <p className={`my-2 text-3xl font-bold tabular-nums ${count > 0 ? "text-amber-600" : "text-slate-900"}`}>{count}</p>
          <p className="text-xs leading-5 text-slate-500">{count > 0 ? "点击立即处理 →" : meaning}</p>
        </SafeNavLink>;
      })}</div>

      {!data.today && data.queues && "orders" in data.queues && can("platform.orders.read") && <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-sm text-slate-600">
        <SafeNavLink to={`${base}/orders`} className="hover:text-slate-900">未完结订单 <strong className="tabular-nums text-slate-900">{data.queues.orders}</strong></SafeNavLink>
      </div>}

      {aiItems.length > 0 && <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">AI 本月用量</h3>
          <SafeNavLink to={`${base}/ai-operations`} className="text-xs font-semibold text-slate-600 hover:text-slate-900">调整月上限与告警线（{alertPct}%） →</SafeNavLink>
        </div>
        <div className="mt-3.5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {aiItems.map(item => {
            const warned = item.cap > 0 && item.pct >= alertPct;
            return <div key={item.key} className="rounded-lg border border-slate-100 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">{item.label}</span>
                <span className={`font-semibold tabular-nums ${warned ? "text-rose-700" : "text-slate-500"}`}>{item.used.toLocaleString("zh-CN")}/{item.cap.toLocaleString("zh-CN")}</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div className={`h-full rounded-full ${warned ? "bg-rose-500" : "bg-emerald-500"}`} style={{ width: `${Math.max(item.used > 0 ? 2 : 0, item.pct)}%` }} />
              </div>
            </div>;
          })}
        </div>
      </div>}
      <p className="text-xs text-slate-400">更新于 {new Date(data.checked_at).toLocaleString("zh-CN")}</p>
    </>}
  </section>;
}
