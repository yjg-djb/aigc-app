import { useCallback,useEffect,useState } from "react";

import { getPublicMarketExperience } from "./api";
import type { PublicMarketExperience } from "./types";

export function useMarketExperience(enabled = true) {
  const [experience,setExperience] = useState<PublicMarketExperience | null>(null);
  const [loading,setLoading] = useState(enabled);
  const [error,setError] = useState("");
  const [revision,setRevision] = useState(0);
  const load = useCallback(async () => {
    if (!enabled) return;
    void revision;
    setLoading(true);
    setError("");
    try {
      let page = await getPublicMarketExperience(null,50);
      const items = [...page.items];
      let cursor = page.next_cursor;
      let requestCount = 0;
      while (cursor && requestCount < 2) {
        const next = await getPublicMarketExperience(cursor,50);
        items.push(...next.items);
        cursor = next.next_cursor;
        requestCount += 1;
      }
      page = { ...page,items:[...new Map(items.map(item => [item.id,item])).values()],next_cursor:cursor };
      setExperience(page);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "市场运营数据暂时无法载入");
    } finally {
      setLoading(false);
    }
  },[enabled,revision]);
  useEffect(() => {
    queueMicrotask(() => { void load(); });
  },[load]);
  return { experience,loading,error,reload:() => setRevision(value => value+1) };
}
