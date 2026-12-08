import { useEffect, useState, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { AlertTriangle, Banknote, ChevronRight, Headset, MessageCircle, Package, RefreshCw, ShoppingBag, ShieldCheck, TrendingUp } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { getPlatformOverview } from "../admin/api";

interface Metric { key: string; label: string; value: number; definition: string }
interface Dashboard { checked_at: string; metrics: Metric[]; today?: { orders: number; sales: number; currency: string }; qualification_expires_at?: string | null }
// Store to-dos open the page that handles them.
const todoTargets: Record<string, string> = { awaiting_shipment: "orders", open_after_sales: "after-sales", low_stock: "products", rejected_products: "products" };
// Platform to-dos: plain label, the page that handles them, and a one-line meaning.
const platformTodos: readonly (readonly [string, string, string, string])[] = [
  ["stores", "待审店铺", "stores", "提交入驻、等待平台审核的店铺"], ["products", "待审商品", "products", "店铺提交、等待上架审核的商品"],
  ["publications", "待审作品", "publications", "用户在 APP 提交、等待发布审核的作品"], ["content", "待处理举报", "content", "用户举报、还没处理完的评论和作品"],
  ["after_sales", "进行中售后", "after-sales", "买家申请、还没处理完的售后"], ["ai", "AI 人工处理", "ai-tasks", "生成失败或需要复核、等待人工处理的任务"],
  ["finance", "结算差异", "finance", "对账发现、等待复核的结算差异"],
];
const aiLabels: Record<string, string> = { dialogue: "对话", image: "出图", vision: "图片检查", review: "内容审核" };
interface PlatformSnapshot { checked_at: string; queues: Record<string, number>; today?: { orders: number; sales: number; new_users: number; ai_generations: number; ai_failures: number } }
interface AiStatus { available: boolean; settings?: Record<string, number | boolean>; usage?: { capability: string; reserved_calls: number }[] }

export function ManagementOverview({ scope, storeId, base }: { scope: "store" | "platform"; storeId?: string; base?: string }) {
  const [revision, setRevision] = useState(0);
  return <OverviewSnapshot key={`${scope}:${storeId}:${revision}`} scope={scope} storeId={storeId} base={base} refresh={() => setRevision(v => v + 1)} />;
}
function OverviewSnapshot({ scope, storeId, base, refresh }: { scope: "store" | "platform"; storeId?: string; base?: string; refresh: () => void }) {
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
  return <PlatformOverview base={base ?? "/manage/platform"} refresh={refresh} />;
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
  const todos = data?.metrics.filter(metric => metric.key in todoTargets) ?? [], others = data?.metrics.filter(metric => !(metric.key in todoTargets)) ?? [];
  const activeProducts = data?.metrics.find(m => m.key === "active_products");
  const totalTodos = todos.reduce((sum, item) => sum + item.value, 0);
  const qualDate = data?.qualification_expires_at ? new Date(data.qualification_expires_at) : null;
  const referenceNow = data?.checked_at ? Date.parse(data.checked_at) : Number.NaN;
  const qualDaysLeft = qualDate && Number.isFinite(referenceNow) ? Math.ceil((qualDate.getTime() - referenceNow) / 86_400_000) : null;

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
          <div className="flex items-center justify-between text-xs font-medium text-slate-500"><span>经营资质</span><ShieldCheck size={15} aria-hidden="true" className={qualDaysLeft !== null && qualDaysLeft > 30 ? "text-emerald-500" : "text-amber-500"} /></div>
          <p className="mt-2 text-lg font-bold text-slate-900">{activeProducts ? `在售 ${activeProducts.value} 件` : (qualDaysLeft !== null && qualDaysLeft > 0 ? `剩余 ${qualDaysLeft} 天` : "正常营业")}</p>
          {qualDate && <p className="mt-1 text-xs text-slate-500">有效至 {qualDate.toLocaleDateString("zh-CN")}</p>}
        </div>
      </article>}

      <div className="grid gap-4 sm:grid-cols-2">{todos.map(metric => {
        const accent = todoAccent[metric.key] ?? { border: "border-l-slate-400", badge: "bg-slate-100 text-slate-700", label: "待办" };
        return <SafeNavLink key={metric.key} to={`${base}/${todoTargets[metric.key]}`}
          className={`group rounded-xl border border-slate-200 border-l-4 ${metric.value > 0 ? accent.border : "border-l-slate-200"} bg-white p-5 transition hover:border-slate-300 hover:shadow-sm`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-slate-800">{metric.label}</h3>
              {metric.value > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${accent.badge}`}>{accent.label}</span>}
            </div>
            <ChevronRight size={16} aria-hidden="true" className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-slate-700" />
          </div>
          <p className={`my-2 text-3xl font-bold tabular-nums ${metric.value > 0 ? "text-amber-600" : "text-slate-900"}`}>{metric.value}</p>
          <p className="text-xs leading-5 text-slate-500">{metric.value > 0 ? "点击立即处理 →" : metric.definition}</p>
        </SafeNavLink>;
      })}</div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">高频工作入口</h3>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <SafeNavLink to={`${base}/products`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Package size={15} className="text-slate-500" />商品与规格</SafeNavLink>
          <SafeNavLink to={`${base}/orders`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><ShoppingBag size={15} className="text-slate-500" />订单履约</SafeNavLink>
          <SafeNavLink to={`${base}/after-sales`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Headset size={15} className="text-slate-500" />售后直退处理</SafeNavLink>
          <SafeNavLink to={`${base}/inbox`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><MessageCircle size={15} className="text-slate-500" />客服与评价</SafeNavLink>
          <SafeNavLink to={`${base}/settlements`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Banknote size={15} className="text-slate-500" />结算与对账</SafeNavLink>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-white px-5 py-4 text-sm text-slate-600 ring-1 ring-slate-200">{others.map(metric =>
        <span key={metric.key} title={metric.definition}>{metric.label} <strong className="tabular-nums text-slate-900">{metric.value}</strong></span>)}
        {data.qualification_expires_at && <span>资质有效至 <strong className="text-slate-900">{new Date(data.qualification_expires_at).toLocaleDateString("zh-CN")}</strong></span>}</div>
      <p className="text-xs text-slate-400">更新于 {new Date(data.checked_at).toLocaleString("zh-CN")}</p>
    </>}
  </section>;
}

/** Platform dashboard: today, then the queues that need someone (each opens its page), then this month's AI usage. */
function PlatformOverview({ base, refresh }: { base: string; refresh: () => void }) {
  const [data, setData] = useState<PlatformSnapshot | null>(null), [error, setError] = useState(""), [ai, setAi] = useState<AiStatus | null>(null);
  useEffect(() => {
    let active = true;
    void getPlatformOverview().then(value => { if (active) setData(value as PlatformSnapshot); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "看板读取失败"); });
    // AI usage needs the AI permission; without it the row is simply not shown.
    void apiRequest<AiStatus>("/api/admin/ai-operations").then(value => { if (active) setAi(value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const usage = ai?.available && ai.settings ? Object.keys(aiLabels).map(key => `${aiLabels[key]} ${(ai.usage?.find(row => row.capability === key)?.reserved_calls ?? 0).toLocaleString("zh-CN")}/${Number(ai.settings?.[`${key}_limit`] ?? 0).toLocaleString("zh-CN")}`) : [];
  return <section aria-labelledby="management-overview-title" className="space-y-5">
    <div className="flex items-center justify-between gap-4"><h2 id="management-overview-title" className="text-2xl font-bold">平台运营看板</h2>
      <button className="min-h-11 rounded-lg border bg-white px-4" onClick={refresh}>刷新数据</button></div>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status">正在读取平台数据…</p> : <>
      {data.today && <article className="flex flex-wrap items-center gap-6 rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-medium text-slate-500">今天</h3>
        <p><span className="text-sm text-slate-500">新订单 </span><strong className="text-2xl tabular-nums">{data.today.orders}</strong></p>
        <p><span className="text-sm text-slate-500">成交 </span><strong className="text-2xl tabular-nums">{money(data.today.sales)}</strong></p>
        <p><span className="text-sm text-slate-500">新用户 </span><strong className="text-2xl tabular-nums">{data.today.new_users}</strong></p>
        <p><span className="text-sm text-slate-500">AI 生成 </span><strong className="text-2xl tabular-nums">{data.today.ai_generations}</strong>
          {data.today.ai_failures > 0 && <span className="ml-2 text-sm text-amber-600">失败 {data.today.ai_failures}</span>}</p>
      </article>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{platformTodos.filter(([key]) => key in data.queues).map(([key, label, target, meaning]) => <Link key={key} to={`${base}/${target}`}
        className="rounded-xl border border-slate-200 bg-white p-5 transition hover:bg-slate-50">
        <div className="flex items-center justify-between"><h3 className="font-medium text-slate-700">{label}</h3><ChevronRight size={16} aria-hidden="true" className="text-slate-400" /></div>
        <p className={`my-2 text-3xl font-bold tabular-nums ${data.queues[key]! > 0 ? "text-amber-600" : "text-slate-900"}`}>{data.queues[key]}</p>
        <p className="text-xs leading-5 text-slate-500">{data.queues[key]! > 0 ? "去处理" : meaning}</p></Link>)}</div>
      <div className="flex flex-wrap gap-4 rounded-xl bg-white px-5 py-4 text-sm text-slate-600 ring-1 ring-slate-200">
        {"orders" in data.queues && <Link to={`${base}/orders`} className="hover:text-slate-900">未完结订单 <strong className="tabular-nums text-slate-900">{data.queues.orders}</strong></Link>}
        {usage.length > 0 && <Link to={`${base}/ai-operations`} className="hover:text-slate-900">AI 本月用量：{usage.join(" · ")}</Link>}</div>
      <p className="text-xs text-slate-400">更新于 {new Date(data.checked_at).toLocaleString("zh-CN")}</p>
    </>}
  </section>;
}
