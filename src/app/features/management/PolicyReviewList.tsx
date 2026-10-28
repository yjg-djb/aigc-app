import { useEffect, useState } from "react";
import { apiRequest } from "../../services/httpClient";

export type PolicyCollection = "brands" | "licenses";
export interface PolicyRegistration { id: string; status: string; name?: string; ip_name?: string; owner_entity_name?: string; licensor_name?: string; owner_store_id?: string; licensee_store_id?: string; starts_at?: string; expires_at?: string; channels?: string[]; category_ids?: string[]; license_reference?: string }
interface Page { items: PolicyRegistration[]; checked_at: string; has_more: boolean; next_cursor: string | null }

const statusLabels: Record<string, [string, string]> = {
  pending: ["待审核", "bg-amber-50 text-amber-800"], active: ["已启用", "bg-emerald-50 text-emerald-800"], rejected: ["已驳回", "bg-slate-100 text-slate-600"],
  suspended: ["已停用", "bg-slate-100 text-slate-600"], revoked: ["已撤销", "bg-slate-100 text-slate-600"],
};
type Filter = "all" | "pending" | "active" | "expiring" | "inactive";
const DAY = 86400000;
const expiringSoon = (item: PolicyRegistration) => item.status === "active" && Boolean(item.expires_at) && Date.parse(item.expires_at!) - Date.now() < 30 * DAY;
const matches = (item: PolicyRegistration, filter: Filter) => filter === "all" || (filter === "expiring" ? expiringSoon(item) : filter === "inactive" ? ["rejected", "suspended", "revoked"].includes(item.status) : item.status === filter);
const day = (value?: string) => value ? new Date(value).toLocaleDateString("zh-CN") : "";

/** Registrations with status chips and row actions; a reject / suspend asks its reason on that row. */
export function PolicyReviewList({ collection, onCollectionChange, storeName }: { collection: PolicyCollection; onCollectionChange: (value: PolicyCollection) => void; storeName: (id?: string) => string | undefined }) {
  const [page, setPage] = useState<Page | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [filter, setFilter] = useState<Filter>("all");
  const [pending, setPending] = useState<{ id: string; status: string; label: string } | null>(null), [reason, setReason] = useState("");
  useEffect(() => { let active = true; void apiRequest<Page>(`/api/admin/policy-governance/${collection}?scope=all&limit=40`).then(value => { if (active) setPage(value); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "登记读取失败"); }); return () => { active = false; }; }, [collection]);
  const load = async (more: boolean) => {
    setBusy(true); setError("");
    try {
      const query = new URLSearchParams({ scope: "all", limit: "40" });
      if (more && page?.next_cursor) { query.set("cursor", page.next_cursor); query.set("checked_at", page.checked_at); }
      const result = await apiRequest<Page>(`/api/admin/policy-governance/${collection}?${query}`);
      setPage(previous => ({ ...result, items: more ? [...(previous?.items || []), ...result.items] : result.items }));
    } catch (e) { setError(e instanceof Error ? e.message : "登记读取失败"); } finally { setBusy(false); }
  };
  const transition = async (id: string, status: string, why: string) => {
    setBusy(true); setError("");
    try {
      await apiRequest(`/api/admin/policy-governance/${collection}/${encodeURIComponent(id)}/status`, { method: "PATCH", body: JSON.stringify({ status, reason: why, idempotency_key: crypto.randomUUID() }) });
      setPending(null); setReason(""); await load(false);
    } catch (e) { setError(e instanceof Error ? e.message : "审核操作失败"); } finally { setBusy(false); }
  };
  const items = page?.items ?? [], complete = page ? !page.has_more : false;
  const count = (value: Filter) => complete ? ` ${items.filter(item => matches(item, value)).length}` : "";
  const filters: [Filter, string][] = [["all", "全部"], ["pending", "待审核"], ["active", "已启用"], ...(collection === "licenses" ? [["expiring", "30 天内到期"] as [Filter, string]] : []), ["inactive", "已停用 / 驳回"]];
  const shown = items.filter(item => matches(item, filter));
  const chip = (active: boolean) => `h-9 rounded-full px-4 text-sm ${active ? "bg-slate-900 font-semibold text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`;
  return <section aria-label="登记与审核" className="min-w-0 rounded-xl border bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="登记类型" className="flex gap-2">{([["brands", "品牌"], ["licenses", "IP 授权"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={collection === value} onClick={() => onCollectionChange(value)} className={chip(collection === value)}>{label}</button>)}</div>
      <button disabled={busy} className="min-h-9 rounded-lg border px-3 text-sm" onClick={() => void load(false)}>刷新列表</button></div>
    <div role="group" aria-label="状态筛选" className="mt-3 flex flex-wrap gap-2">{filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={chip(filter === value)}>{label}{count(value)}</button>)}</div>
    {error && <p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}
    {!page && !error ? <p role="status" className="mt-4">正在读取登记…</p> : shown.length === 0 ? <p className="mt-6 text-sm text-slate-500">{items.length ? "当前筛选下没有登记。" : "还没有登记，点右上角“新增登记”。"}</p> :
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="py-2 font-medium">名称</th><th className="py-2 font-medium">{collection === "brands" ? "权利主体" : "授权主体"}</th><th className="py-2 font-medium">店铺</th><th className="py-2 font-medium">有效期</th><th className="py-2 font-medium">状态</th><th className="py-2" /></tr></thead>
        <tbody className="divide-y divide-slate-100">{shown.map(item => { const [label, tone] = statusLabels[item.status] ?? [item.status, "bg-slate-100 text-slate-600"], store = collection === "brands" ? item.owner_store_id : item.licensee_store_id;
          const stop = collection === "brands" ? ["suspended", "停用"] : ["revoked", "撤销"];
          return <tr key={item.id} className="align-top">
            <td className="py-3 pr-3"><p className="font-semibold text-slate-900">{item.name || item.ip_name || "未命名"}</p>{item.license_reference && <p className="text-xs text-slate-500">证明 {item.license_reference}</p>}</td>
            <td className="py-3 pr-3 text-slate-600">{item.owner_entity_name || item.licensor_name || "—"}</td>
            <td className="py-3 pr-3 text-slate-600">{storeName(store) || <span className="text-xs text-slate-400" title={store}>未知店铺</span>}</td>
            <td className={`py-3 pr-3 ${expiringSoon(item) ? "text-amber-700" : "text-slate-600"}`}>{item.expires_at ? `${day(item.starts_at)} 至 ${day(item.expires_at)}` : "长期"}</td>
            <td className="py-3 pr-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{label}</span></td>
            <td className="py-3 text-right">{pending?.id === item.id ? <div className="ml-auto flex max-w-xs flex-col gap-2">
                <input autoFocus value={reason} maxLength={500} onChange={event => setReason(event.target.value)} aria-label={`${pending.label}原因`} placeholder={`${pending.label}原因（至少 4 个字）`} className="min-h-9 rounded-lg border px-3 text-sm" />
                <div className="flex justify-end gap-2"><button disabled={busy} onClick={() => { setPending(null); setReason(""); }} className="min-h-9 px-2 text-slate-600">取消</button><button disabled={busy || reason.trim().length < 4} onClick={() => void transition(item.id, pending.status, reason.trim())} className="min-h-9 rounded-lg border border-rose-300 px-3 text-rose-700 disabled:opacity-40">确认{pending.label}</button></div></div>
              : <div className="flex justify-end gap-2">
                {item.status === "pending" && <><button disabled={busy} onClick={() => void transition(item.id, "active", "审核通过，授权材料齐全")} className="min-h-9 rounded-lg bg-slate-900 px-3 text-white disabled:opacity-40">通过</button><button disabled={busy} onClick={() => setPending({ id: item.id, status: "rejected", label: "驳回" })} className="min-h-9 rounded-lg border px-3">驳回</button></>}
                {item.status === "active" && <button disabled={busy} onClick={() => setPending({ id: item.id, status: stop[0]!, label: stop[1]! })} className="min-h-9 rounded-lg border border-rose-300 px-3 text-rose-700">{stop[1]}</button>}
              </div>}</td>
          </tr>; })}</tbody></table></div>}
    {page?.has_more && <button disabled={busy} className="mt-4 min-h-9 rounded-lg border px-4 text-sm" onClick={() => void load(true)}>加载更多登记</button>}
  </section>;
}
