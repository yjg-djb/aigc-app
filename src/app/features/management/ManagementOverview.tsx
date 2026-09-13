import { useEffect, useState } from "react";
import { apiRequest } from "../../services/httpClient";
import { getPlatformOverview } from "../admin/api";

interface Metric { key: string; label: string; value: number; definition: string }
interface Dashboard { checked_at: string; metrics: Metric[] }
const queues: Record<string, [string, string]> = {
  stores: ["待处理店铺", "pending 或 under_review 的店铺"], products: ["待审核商品", "pending_review 的商品"],
  orders: ["未完结订单", "非 completed、cancelled、refunded 的订单，包含未支付订单"],
  after_sales: ["进行中售后", "非 refund_confirmed、resolved、rejected、withdrawn 的售后请求"],
  content: ["待处理内容举报", "pending 或 under_review 的内容举报"],
  ai: ["人工 AI 任务", "open 或 in_progress 的人工任务；不代表生成任务总量"],
  finance: ["待处理结算差异", "pending 的结算调整记录"],
};
export function ManagementOverview({ scope, storeId }: { scope: "store" | "platform"; storeId?: string }) {
  const [revision, setRevision] = useState(0);
  return <OverviewSnapshot key={`${scope}:${storeId}:${revision}`} scope={scope} storeId={storeId} refresh={() => setRevision(v => v + 1)} />;
}
function OverviewSnapshot({ scope, storeId, refresh }: { scope: "store" | "platform"; storeId?: string; refresh: () => void }) {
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
  return <section aria-labelledby="management-overview-title"><div className="flex items-center justify-between gap-4"><h2 id="management-overview-title" className="text-2xl font-bold">{scope === "store" ? "店铺" : "平台"}运营看板</h2><button className="min-h-11 rounded-lg border bg-white px-4" onClick={refresh}>刷新数据</button></div><p className="my-4 text-sm leading-6 text-slate-600">当前状态快照 · 覆盖全部历史记录的当前状态，非今日新增或营收。{scope === "store" ? "范围：当前店铺。" : "范围：全平台。"}</p>
    {error ? <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}，请刷新重试。</p> : !data ? <p role="status">正在读取真实业务数据…</p> : <><p className="mb-5 text-sm text-slate-500">统计时间：{new Date(data.checked_at).toLocaleString("zh-CN")}（浏览器本地时区）</p><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.metrics.map(metric => <article key={metric.key} className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="font-medium text-slate-600">{metric.label}</h3><p className="my-3 text-3xl font-bold tabular-nums">{metric.value}</p><p className="text-xs leading-6 text-slate-500">{metric.definition}</p></article>)}</div>{!data.metrics.length && <p className="py-8">暂无可用统计指标。</p>}</>}
  </section>;
}
