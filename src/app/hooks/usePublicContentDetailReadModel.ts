import { useCallback,useEffect,useRef } from "react";

import type { ProductItem } from "../domain/catalog";
import type { ShareItem } from "../domain/content";
import { clearQuery } from "../query/queryClient";
import { describeApiError } from "../services/api/errors";
import { loadMappedContentItem } from "../services/contentFeed";
import { useCachedQuery } from "./useCachedQuery";

export type PublicContentDetailReadStatus="idle" | "loading" | "ready" | "not_found" | "unavailable";

export function usePublicContentDetailReadModel({ commentId,enabled,products,resourceId }:{ commentId?:string | null;enabled:boolean;products:ProductItem[];resourceId:string | null }) {
  const queryKey=`public-content-detail:${resourceId || "none"}:${commentId || "latest"}`;
  const previousKey=useRef(queryKey);
  const query=useCachedQuery<ShareItem>({
    enabled:enabled && Boolean(resourceId),key:queryKey,staleTimeMs:15000,
    queryFn:async()=>{
      const item=await loadMappedContentItem(products,resourceId || "");
      if (!item) throw Object.assign(new Error("作品关联商品不可用"),{ statusCode:404,code:"PUBLIC_CONTENT_PRODUCT_NOT_FOUND" });
      return { ...item,focusCommentId:commentId || null };
    },
  });
  useEffect(()=>{ if (previousKey.current !== queryKey) { clearQuery(previousKey.current);previousKey.current=queryKey; } },[queryKey]);
  const failure=query.status === "error" ? describeApiError(query.error,"公开作品暂时无法读取") : null;
  const status:PublicContentDetailReadStatus=!resourceId ? "idle" : !enabled || query.status === "idle" || query.status === "loading" ? "loading" : failure?.kind === "not_found" ? "not_found" : failure ? "unavailable" : query.hasData ? "ready" : "loading";
  const refreshQuery=query.refresh;
  const refresh=useCallback(async()=>{ if (!enabled || !resourceId) return;try { await refreshQuery(); } catch { /* The route gate keeps stale public content hidden after a failed refresh. */ } },[enabled,refreshQuery,resourceId]);
  return { item:status === "ready" ? query.data || null : null,refresh,status };
}
