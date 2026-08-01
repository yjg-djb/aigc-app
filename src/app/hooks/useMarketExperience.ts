import { useCallback,useState } from "react";

import { useAsyncLoad } from "./useAsyncLoad";
import { getPublicMarketExperience,type PublicMarketExperience } from "../services/api";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";

export function useMarketExperience() {
  const [experience,setExperience]=useState<PublicMarketExperience | null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [reloadKey,setReloadKey]=useState(0);

  const load=useCallback(async()=>{
    void reloadKey;
    setLoading(true);
    setError("");
    try {
      let page=await getPublicMarketExperience(null,50);
      const items=[...page.items];
      let cursor=page.next_cursor;
      let requests=0;
      while (cursor && requests < 2) {
        const next=await getPublicMarketExperience(cursor,50);
        items.push(...next.items);
        cursor=next.next_cursor;
        requests+=1;
      }
      page={ ...page,items:[...new Map(items.map(item=>[item.id,item])).values()],next_cursor:cursor };
      setExperience(page);
    } catch (loadError) {
      setError(formatApiErrorMessage(describeApiError(loadError,"市场运营数据暂时无法载入")));
    } finally {
      setLoading(false);
    }
  },[reloadKey]);

  useAsyncLoad(load);
  return { experience,loading,error,reload:()=>setReloadKey(value=>value+1) };
}
