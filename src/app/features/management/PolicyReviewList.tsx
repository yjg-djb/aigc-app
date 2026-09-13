import { useEffect, useState } from "react";
import { apiRequest } from "../../services/httpClient";
interface Registration { id: string; status: string; name?: string; ip_name?: string; owner_entity_name?: string; licensor_name?: string; owner_store_id?: string; licensee_store_id?: string; starts_at?: string; expires_at?: string; channels?: string[]; category_ids?: string[]; license_reference?: string }
interface Page { items: Registration[]; checked_at: string; has_more: boolean; next_cursor: string | null }
export function PolicyReviewList({ collection }: { collection: "brands" | "licenses" }) {
  const [page, setPage] = useState<Page | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [reason, setReason] = useState("");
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
  const transition = async (id: string, status: string) => {
    setBusy(true); setError("");
    try {
      await apiRequest(`/api/admin/policy-governance/${collection}/${encodeURIComponent(id)}/status`, { method: "PATCH", body: JSON.stringify({ status, reason, idempotency_key: crypto.randomUUID() }) });
      await load(false);
    } catch (e) { setError(e instanceof Error ? e.message : "审核操作失败"); } finally { setBusy(false); }
  };
  return <section className="mt-10 border-t border-slate-200 pt-6" aria-label="权利登记审核"><div className="flex items-center justify-between"><h3 className="text-xl font-bold">登记与审核</h3><button disabled={busy} className="min-h-11 rounded-lg border px-4" onClick={() => void load(false)}>刷新列表</button></div><label className="my-4 block text-sm">审核或停用原因（至少 4 个字符）<input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} className="mt-2 min-h-11 w-full rounded-lg border bg-white px-3" /></label>
    {error && <p role="alert" className="my-4 text-sm text-rose-700">{error}</p>}
    {!page && !error ? <p role="status">正在读取登记…</p> : page?.items.length === 0 ? <p>暂无登记。</p> : page?.items.map(item => <article key={item.id} className="my-3 rounded-xl border bg-white p-5"><div className="flex justify-between gap-4"><h4 className="font-bold">{item.name || item.ip_name || item.id}</h4><span className="text-sm">{item.status}</span></div><dl className="mt-3 space-y-2 break-words text-sm text-slate-600"><div><dt className="inline">登记 ID：</dt><dd className="inline">{item.id}</dd></div><div><dt className="inline">权利主体：</dt><dd className="inline">{item.owner_entity_name || item.licensor_name || "未登记"}</dd></div><div><dt className="inline">授权店铺：</dt><dd className="inline">{item.owner_store_id || item.licensee_store_id || "未登记"}</dd></div>{collection === "licenses" && <><div><dt className="inline">有效期：</dt><dd className="inline">{item.starts_at} 至 {item.expires_at}</dd></div><div><dt className="inline">渠道：</dt><dd className="inline">{item.channels?.join("、") || "全部渠道"}</dd></div><div><dt className="inline">证明编号：</dt><dd className="inline">{item.license_reference || "未登记"}</dd></div></>}</dl>
      <div className="mt-4 flex flex-wrap gap-3">{item.status === "pending" && <><button disabled={busy || reason.trim().length < 4} className="min-h-11 rounded-lg bg-slate-900 px-4 text-white disabled:opacity-40" onClick={() => void transition(item.id, "active")}>审核通过并启用</button><button disabled={busy || reason.trim().length < 4} className="min-h-11 rounded-lg border px-4 disabled:opacity-40" onClick={() => void transition(item.id, "rejected")}>驳回</button></>}{item.status === "active" && <button disabled={busy || reason.trim().length < 4} className="min-h-11 rounded-lg border border-rose-300 px-4 text-rose-700 disabled:opacity-40" onClick={() => void transition(item.id, collection === "brands" ? "suspended" : "revoked")}>{collection === "brands" ? "停用品牌" : "撤销授权"}</button>}</div>
    </article>)}{page?.has_more && <button disabled={busy} className="min-h-11 rounded-lg border px-4" onClick={() => void load(true)}>加载更多登记</button>}
  </section>;
}
