import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../../services/httpClient";
export interface ManagementPage<T> { items: T[]; next_cursor: string | null }
export function useManagementPage<T>(path: string) {
  const [page, setPage] = useState<ManagementPage<T> | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const refresh = useCallback(() => { setPage(null); setError(""); setRevision(value => value + 1); }, []);
  const read = useCallback(async (cursor?: string) => {
    const result = await apiRequest<ManagementPage<T>>(`${path}${path.includes("?") ? "&" : "?"}limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (!Array.isArray(result.items) || (result.next_cursor !== null && typeof result.next_cursor !== "string")) throw new Error("列表响应不完整，请刷新重试");
    return result;
  }, [path]);
  useEffect(() => { let active = true; void read().then(result => { if (active) setPage(result); }).catch(e => { if (active) setError(e instanceof Error ? e.message : "读取失败"); }); return () => { active = false; }; }, [read, revision]);
  const more = async () => { if (!page?.next_cursor || busy) return; setBusy(true); try { const next = await read(page.next_cursor); setPage({ ...next, items: [...page.items, ...next.items] }); } catch (e) { setError(e instanceof Error ? e.message : "加载失败"); } finally { setBusy(false); } };
  return { page, error, busy, refresh, more };
}
