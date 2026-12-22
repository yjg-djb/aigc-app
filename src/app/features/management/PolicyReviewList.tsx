import { Fragment, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiRequest } from "../../services/httpClient";
import { formatQualificationExpiryDisplay, isLongTermExpiryDisplay } from "./storeQualification";

export type PolicyCollection = "brands" | "licenses";
export interface PolicyRegistration {
  id: string;
  status: string;
  name?: string;
  ip_name?: string;
  owner_entity_name?: string;
  licensor_name?: string;
  owner_store_id?: string;
  licensee_store_id?: string;
  starts_at?: string;
  expires_at?: string;
  territories?: string[];
  channels?: string[];
  category_ids?: string[];
  license_reference?: string;
  evidence_object_path?: string;
  note?: string | null;
  reviewed_at?: string | null;
}
interface Page { items: PolicyRegistration[]; checked_at: string; has_more: boolean; next_cursor: string | null }

const statusLabels: Record<string, [string, string]> = {
  pending: ["待审核", "bg-amber-50 text-amber-800"], active: ["已启用", "bg-emerald-50 text-emerald-800"], rejected: ["已驳回", "bg-slate-100 text-slate-600"],
  suspended: ["已停用", "bg-slate-100 text-slate-600"], revoked: ["已撤销", "bg-slate-100 text-slate-600"],
};
type Filter = "all" | "pending" | "active" | "expiring" | "inactive";
const DAY = 86400000;
const expiringSoon = (item: PolicyRegistration) => item.status === "active" && Boolean(item.expires_at) && !isLongTermExpiryDisplay(item.expires_at) && Date.parse(item.expires_at!) - Date.now() < 30 * DAY;
const matches = (item: PolicyRegistration, filter: Filter) => filter === "all" || (filter === "expiring" ? expiringSoon(item) : filter === "inactive" ? ["rejected", "suspended", "revoked"].includes(item.status) : item.status === filter);
const day = (value?: string) => value ? formatQualificationExpiryDisplay(value, "") : "";

/** Registrations with status chips, expandable review evidence, and row actions; a reject / suspend asks its reason on that row. */
export function PolicyReviewList({
  collection,
  onCollectionChange,
  storeName,
  categoryName,
  canManage = true,
}: {
  collection: PolicyCollection;
  onCollectionChange: (value: PolicyCollection) => void;
  storeName: (id?: string) => string | undefined;
  categoryName?: (id: string) => string;
  canManage?: boolean;
}) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; status: string; label: string } | null>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    let active = true;
    void apiRequest<Page>(`/api/admin/policy-governance/${collection}?scope=all&limit=40`)
      .then(value => { if (active) setPage(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "登记读取失败"); });
    return () => { active = false; };
  }, [collection]);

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
  const seg = (active: boolean) => `h-8 rounded-md px-3 text-xs transition ${active ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`;

  return (
    <section aria-label="登记与审核" className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div role="group" aria-label="登记类型" className="inline-flex gap-1 rounded-lg bg-slate-100 p-1">
            {([["brands", "品牌"], ["licenses", "IP 授权"]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={collection === value} onClick={() => onCollectionChange(value)} className={seg(collection === value)}>
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="状态筛选" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {filters.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={seg(filter === value)}>
                {label}{count(value)}
              </button>
            ))}
          </div>
        </div>
        <button disabled={busy} type="button" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40" onClick={() => void load(false)}>
          <RefreshCw size={13} aria-hidden="true" />
          刷新列表
        </button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      {!page && !error ? (
        <p role="status" className="py-12 text-center text-sm text-slate-500">正在读取登记…</p>
      ) : shown.length === 0 ? (
        <p className="py-12 text-center text-sm text-slate-500">{items.length ? "当前筛选下没有登记。" : "还没有登记，点右上角“新增登记”。"}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-3 py-2.5">名称</th>
                <th className="px-3 py-2.5">{collection === "brands" ? "权利主体" : "授权主体"}</th>
                <th className="px-3 py-2.5">店铺</th>
                <th className="px-3 py-2.5">有效期</th>
                <th className="px-3 py-2.5">状态</th>
                <th className="px-3 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map(item => {
                const [label, tone] = statusLabels[item.status] ?? [item.status, "bg-slate-100 text-slate-600"];
                const store = collection === "brands" ? item.owner_store_id : item.licensee_store_id;
                const stop = collection === "brands" ? ["suspended", "停用"] : ["revoked", "撤销"];
                const expanded = expandedId === item.id;
                return (
                  <Fragment key={item.id}>
                    <tr className="hover:bg-slate-50/60">
                      <td className="px-3 py-3">
                        <p className="font-semibold text-slate-900">{item.name || item.ip_name || "未命名"}</p>
                        {item.license_reference && <p className="text-xs text-slate-500">证明 {item.license_reference}</p>}
                      </td>
                      <td className="px-3 py-3 text-slate-600">{item.owner_entity_name || item.licensor_name || "—"}</td>
                      <td className="px-3 py-3 text-slate-600">{storeName(store) || <span className="text-xs text-slate-400" title={store}>未知店铺</span>}</td>
                      <td className={`px-3 py-3 text-xs ${expiringSoon(item) ? "font-semibold text-amber-700" : "text-slate-600"}`}>
                        {!item.expires_at || isLongTermExpiryDisplay(item.expires_at) ? "长期有效" : `${day(item.starts_at)} 至 ${day(item.expires_at)}`}
                      </td>
                      <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{label}</span></td>
                      <td className="px-3 py-3 text-right">
                        {pending?.id === item.id ? (
                          <div className="ml-auto flex max-w-sm flex-col gap-2">
                            <input autoFocus value={reason} maxLength={500} onChange={event => setReason(event.target.value)} aria-label={`${pending.label}原因`} placeholder={`${pending.label}原因（至少 4 个字）`} className="h-9 rounded-lg border border-slate-300 px-3 text-xs" />
                            <div className="flex justify-end gap-2">
                              <button type="button" disabled={busy} onClick={() => { setPending(null); setReason(""); }} className="h-8 px-2 text-xs text-slate-600">取消</button>
                              <button type="button" disabled={busy || reason.trim().length < 4} onClick={() => void transition(item.id, pending.status, reason.trim())} className="h-8 rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 disabled:opacity-40">确认{pending.label}</button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex justify-end gap-1.5">
                            <button type="button" onClick={() => setExpandedId(expanded ? null : item.id)} className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
                              {expanded ? "收起详情" : "详情"}
                            </button>
                            {canManage && item.status === "pending" && (
                              <>
                                <button type="button" disabled={busy} onClick={() => void transition(item.id, "active", "审核通过，授权材料齐全")} className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40">通过</button>
                                <button type="button" disabled={busy} onClick={() => setPending({ id: item.id, status: "rejected", label: "驳回" })} className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">驳回</button>
                              </>
                            )}
                            {canManage && item.status === "active" && (
                              <button type="button" disabled={busy} onClick={() => setPending({ id: item.id, status: stop[0]!, label: stop[1]! })} className="h-8 rounded-lg border border-rose-300 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50">
                                {stop[1]}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={6} className="px-4 py-3 text-xs leading-5 text-slate-600">
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            <p><strong className="text-slate-800">登记 ID：</strong><span className="font-mono">{item.id}</span></p>
                            {item.territories?.length ? <p><strong className="text-slate-800">授权地区：</strong>{item.territories.join("、")}</p> : null}
                            {item.channels?.length ? <p><strong className="text-slate-800">销售渠道：</strong>{item.channels.map(c => (c === "marketplace" ? "APP 商城" : c)).join("、")}</p> : null}
                            {item.category_ids !== undefined && (
                              <p><strong className="text-slate-800">授权分类：</strong>{item.category_ids.length ? item.category_ids.map(cid => categoryName ? categoryName(cid) : cid).join("、") : "全部分类"}</p>
                            )}
                            {item.evidence_object_path && <p className="sm:col-span-2"><strong className="text-slate-800">证明文件路径：</strong><span className="break-all font-mono">{item.evidence_object_path}</span></p>}
                            {item.note && <p className="sm:col-span-2"><strong className="text-slate-800">审核备注：</strong>{item.note}</p>}
                            {item.reviewed_at && <p><strong className="text-slate-800">复核时间：</strong>{new Date(item.reviewed_at).toLocaleString("zh-CN")}</p>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {page?.has_more && (
        <div className="mt-4 text-center">
          <button type="button" disabled={busy} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50" onClick={() => void load(true)}>加载更多登记</button>
        </div>
      )}
    </section>
  );
}

