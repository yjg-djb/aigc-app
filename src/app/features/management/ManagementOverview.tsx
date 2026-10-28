import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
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

/** Store dashboard: today, then what needs handling (each opens its page), then the rest of the numbers. */
function StoreOverview({ data, error, base, refresh }: { data: Dashboard | null; error: string; base: string; refresh: () => void }) {
  const todos = data?.metrics.filter(metric => metric.key in todoTargets) ?? [], others = data?.metrics.filter(metric => !(metric.key in todoTargets)) ?? [];
  return <section aria-labelledby="management-overview-title" className="space-y-5">
    <div className="flex items-center justify-between gap-4"><h2 id="management-overview-title" className="text-2xl font-bold">店铺运营看板</h2>
      <button className="min-h-11 rounded-lg border bg-white px-4" onClick={refresh}>刷新数据</button></div>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status">正在读取店铺数据…</p> : <>
      {data.today && <article className="flex flex-wrap items-center gap-6 rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-medium text-slate-500">今天</h3>
        <p><span className="text-sm text-slate-500">新订单 </span><strong className="text-2xl tabular-nums">{data.today.orders}</strong></p>
        <p><span className="text-sm text-slate-500">成交 </span><strong className="text-2xl tabular-nums">{money(data.today.sales)}</strong></p>
      </article>}
      <div className="grid gap-4 sm:grid-cols-2">{todos.map(metric => <Link key={metric.key} to={`${base}/${todoTargets[metric.key]}`}
        className="rounded-xl border border-slate-200 bg-white p-5 transition hover:bg-slate-50">
        <div className="flex items-center justify-between"><h3 className="font-medium text-slate-700">{metric.label}</h3><ChevronRight size={16} aria-hidden="true" className="text-slate-400" /></div>
        <p className={`my-2 text-3xl font-bold tabular-nums ${metric.value > 0 ? "text-amber-600" : "text-slate-900"}`}>{metric.value}</p>
        <p className="text-xs leading-5 text-slate-500">{metric.value > 0 ? "去处理" : metric.definition}</p></Link>)}</div>
      <div className="flex flex-wrap gap-4 rounded-xl bg-white px-5 py-4 text-sm text-slate-600 ring-1 ring-slate-200">{others.map(metric =>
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
