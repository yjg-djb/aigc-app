import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { getPlatformOverview } from "../admin/api";

interface Metric { key: string; label: string; value: number; definition: string }
interface Dashboard { checked_at: string; metrics: Metric[]; today?: { orders: number; sales: number; currency: string }; qualification_expires_at?: string | null }
// Store to-dos open the page that handles them.
const todoTargets: Record<string, string> = { awaiting_shipment: "orders", open_after_sales: "after-sales", low_stock: "products", rejected_products: "products" };
const queues: Record<string, [string, string]> = {
  stores: ["待处理店铺", "pending 或 under_review 的店铺"], products: ["待审核商品", "pending_review 的商品"],
  orders: ["未完结订单", "非 completed、cancelled、refunded 的订单，包含未支付订单"],
  after_sales: ["进行中售后", "非 refund_confirmed、resolved、rejected、withdrawn 的售后请求"],
  content: ["待处理内容举报", "pending 或 under_review 的内容举报"],
  ai: ["人工 AI 任务", "open 或 in_progress 的人工任务；不代表生成任务总量"],
  finance: ["待处理结算差异", "pending 的结算调整记录"],
};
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
        const result = scope === "store" ? await apiRequest<Dashboard>(`/api/merchant/overview${storeId ? `?store_id=${encodeURIComponent(storeId)}` : ""}`) : await getPlatformOverview().then(value => ({ checked_at: value.checked_at, metrics: Object.entries(value.queues).map(([key, count]) => ({ key, label: queues[key]?.[0] || key, definition: queues[key]?.[1] || "服务端当前队列计数", value: count })) }));
        if (active) setData(result);
      } catch (e) { if (active) setError(e instanceof Error ? e.message : "看板读取失败"); }
    }; void load(); return () => { active = false; };
  }, [scope, storeId]);
  if (scope === "store") return <StoreOverview data={data} error={error} base={base ?? "/manage/store"} refresh={refresh} />;
  return <section aria-labelledby="management-overview-title"><div className="flex items-center justify-between gap-4"><h2 id="management-overview-title" className="text-2xl font-bold">平台运营看板</h2><button className="min-h-11 rounded-lg border bg-white px-4" onClick={refresh}>刷新数据</button></div><p className="my-4 text-sm leading-6 text-slate-600">当前状态快照 · 覆盖全部历史记录的当前状态，非今日新增或营收。范围：全平台。</p>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status">正在读取真实业务数据…</p> : <><p className="mb-5 text-sm text-slate-500">统计时间：{new Date(data.checked_at).toLocaleString("zh-CN")}（浏览器本地时区）</p><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.metrics.map(metric => <article key={metric.key} className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="font-medium text-slate-600">{metric.label}</h3><p className="my-3 text-3xl font-bold tabular-nums">{metric.value}</p><p className="text-xs leading-6 text-slate-500">{metric.definition}</p></article>)}</div>{!data.metrics.length && <p className="py-8">暂无可用统计指标。</p>}</>}
  </section>;
}

const money = (value: number) => `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Store dashboard: today, then what needs handling (each opens its page), then the rest of the numbers. */
function StoreOverview({ data, error, base, refresh }: { data: Dashboard | null; error: string; base: string; refresh: () => void }) {
  const todos = data?.metrics.filter(metric => metric.key in todoTargets) ?? [], others = data?.metrics.filter(metric => !(metric.key in todoTargets)) ?? [];
  return <section aria-labelledby="management-overview-title" className="space-y-5">
    <div className="flex items-center justify-between gap-4"><h2 id="management-overview-title" className="text-2xl font-bold">店铺运营看板</h2>
      <button className="min-h-11 rounded-lg border bg-white px-4" onClick={refresh}>刷新数据</button></div>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status">正在读取店铺数据…</p> : <>
      {data.today && <article className="flex flex-wrap items-center gap-x-10 gap-y-2 rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-medium text-slate-500">今天</h3>
        <p><span className="text-sm text-slate-500">新订单 </span><strong className="text-2xl tabular-nums">{data.today.orders}</strong></p>
        <p><span className="text-sm text-slate-500">成交 </span><strong className="text-2xl tabular-nums">{money(data.today.sales)}</strong></p>
      </article>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{todos.map(metric => <Link key={metric.key} to={`${base}/${todoTargets[metric.key]}`}
        className="group rounded-xl border border-slate-200 bg-white p-5 transition hover:border-slate-300 hover:shadow-sm">
        <div className="flex items-center justify-between"><h3 className="font-medium text-slate-700">{metric.label}</h3><ChevronRight size={16} aria-hidden="true" className="text-slate-400 group-hover:text-slate-700" /></div>
        <p className={`my-2 text-3xl font-bold tabular-nums ${metric.value > 0 ? "text-amber-600" : "text-slate-900"}`}>{metric.value}</p>
        <p className="text-xs leading-5 text-slate-500">{metric.value > 0 ? "去处理" : metric.definition}</p></Link>)}</div>
      <div className="flex flex-wrap gap-x-8 gap-y-2 rounded-xl bg-white px-5 py-4 text-sm text-slate-600 ring-1 ring-slate-200">{others.map(metric =>
        <span key={metric.key} title={metric.definition}>{metric.label} <strong className="tabular-nums text-slate-900">{metric.value}</strong></span>)}
        {data.qualification_expires_at && <span>资质有效至 <strong className="text-slate-900">{new Date(data.qualification_expires_at).toLocaleDateString("zh-CN")}</strong></span>}</div>
      <p className="text-xs text-slate-400">更新于 {new Date(data.checked_at).toLocaleString("zh-CN")}</p>
    </>}
  </section>;
}
