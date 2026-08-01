import { optionalRequestUser,requestUserId } from "../auth.mjs";
import { configured,TRUST_PROXY_HOPS } from "../config.mjs";
import { readJsonBody,send } from "../http.mjs";
import { readLocalDb,supabaseRequest,writeLocalDb } from "../repositories/data.mjs";
import { createRateLimiter,enforceRateLimit } from "../request-security.mjs";
import {
  decodeSearchCursor,
  encodeSearchCursor,
  latencyBucket,
  normalizeSearchQuery,
  normalizeSearchType,
  publicSearchResult,
  recordLocalSearch,
  searchFingerprint,
  searchLocalDiscovery,
} from "../services/discovery-search.mjs";

const SEARCH_HISTORY_LIMIT=20;
const searchRateLimiter=createRateLimiter({
  windowMs:60_000,
  maxRequests:40,
  maxWriteRequests:20,
  maxKeys:10_000,
});

function publicError(message,statusCode=400,code="DISCOVERY_SEARCH_INVALID") {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

async function discoveryRpc(name,body) {
  try {
    return await supabaseRequest(`rpc/${name}`,{ method:"POST",body });
  } catch (cause) {
    if (cause?.code === "PGRST202" || cause?.code === "PGRST205") {
      throw publicError("搜索服务正在升级，请稍后重试",503,"DISCOVERY_SEARCH_SCHEMA_UNAVAILABLE");
    }
    throw cause;
  }
}

function boundedInteger(value,{ min,max,fallback,label }) {
  if (value === undefined || value === null || value === "") return fallback;
  const number=Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw publicError(`${label}无效`,400,"DISCOVERY_SEARCH_METRICS_INVALID");
  }
  return number;
}

function normalizeOutcome(value,resultCount) {
  const outcome=String(value || (resultCount > 0 ? "results" : "empty")).trim().toLowerCase();
  if (!["results","empty","error"].includes(outcome)) {
    throw publicError("搜索结果状态无效",400,"DISCOVERY_SEARCH_METRICS_INVALID");
  }
  return outcome;
}

async function listDiscovery(req,url) {
  const startedAt=performance.now();
  const query=normalizeSearchQuery(url.searchParams.get("q"));
  const type=normalizeSearchType(url.searchParams.get("type"));
  const cursor=decodeSearchCursor(url.searchParams.get("cursor"));
  const limit=boundedInteger(url.searchParams.get("limit"),{ min:1,max:20,fallback:12,label:"分页数量" });
  const viewer=await optionalRequestUser(req);
  let rows;
  if (configured.database) {
    rows=await discoveryRpc("search_discovery",{
        p_query:query,
        p_resource_type:type,
        p_before_score:cursor?.score ?? null,
        p_before_at:cursor?.at ?? null,
        p_before_type:cursor?.type ?? null,
        p_before_id:cursor?.id ?? null,
        p_limit:limit + 1,
    });
  } else {
    rows=searchLocalDiscovery(await readLocalDb(),{ query,type,cursor,limit });
  }
  const hasMore=(rows || []).length > limit;
  const pageRows=(rows || []).slice(0,limit);
  const items=await Promise.all(pageRows.map(publicSearchResult));
  const suggestions=[...new Set(items.map(item=>item.title).filter(Boolean))].slice(0,5);
  return {
    items,
    next_cursor:hasMore ? encodeSearchCursor(pageRows.at(-1)) : null,
    suggestions,
    meta:{
      query,
      type,
      result_count:items.length,
      latency_bucket:latencyBucket(performance.now()-startedAt),
      authenticated:Boolean(viewer?.id),
    },
  };
}

async function listHistory(req) {
  const userId=await requestUserId(req);
  let rows;
  if (configured.database) {
    rows=await discoveryRpc("list_account_search_history",{ p_user_id:userId,p_limit:SEARCH_HISTORY_LIMIT });
  } else {
    const db=await readLocalDb();
    rows=(db.searchHistory || [])
      .filter(item=>item.user_id === userId)
      .sort((left,right)=>String(right.searched_at).localeCompare(String(left.searched_at)) || String(right.id).localeCompare(String(left.id)))
      .slice(0,SEARCH_HISTORY_LIMIT);
  }
  return {
    items:(rows || []).map(item=>({
      id:item.id,
      query_text:item.query_text,
      resource_type:item.resource_type,
      filters:item.filters && typeof item.filters === "object" && !Array.isArray(item.filters) ? item.filters : {},
      searched_at:item.searched_at,
    })),
  };
}

async function recordHistory(req) {
  const userId=await requestUserId(req);
  const body=await readJsonBody(req);
  const query=normalizeSearchQuery(body.query);
  const type=normalizeSearchType(body.type);
  const resultCount=boundedInteger(body.result_count,{ min:0,max:1000,fallback:0,label:"结果数量" });
  const latencyMs=boundedInteger(body.latency_ms,{ min:0,max:60_000,fallback:0,label:"搜索耗时" });
  const outcome=normalizeOutcome(body.outcome,resultCount);
  const fingerprint=searchFingerprint(query);
  if (configured.database) {
    await discoveryRpc("record_account_search",{
        p_user_id:userId,
        p_query:query,
        p_query_fingerprint:fingerprint,
        p_resource_type:type,
        p_filters:{},
        p_result_count:resultCount,
        p_latency_bucket:latencyBucket(latencyMs),
        p_outcome:outcome,
    });
  } else {
    const db=await readLocalDb();
    recordLocalSearch(db,{ userId,query,type,resultCount,latencyMs,outcome });
    await writeLocalDb(db);
  }
  return { recorded:true };
}

async function clearHistory(req) {
  const userId=await requestUserId(req);
  let clearedCount=0;
  if (configured.database) {
    clearedCount=Number(await discoveryRpc("clear_account_search_history",{ p_user_id:userId }) || 0);
  } else {
    const db=await readLocalDb();
    const before=(db.searchHistory || []).length;
    db.searchHistory=(db.searchHistory || []).filter(item=>item.user_id !== userId);
    clearedCount=before-db.searchHistory.length;
    await writeLocalDb(db);
  }
  return { cleared_count:clearedCount };
}

export async function handleDiscoverySearchRoutes(req,res,url) {
  if (!["/api/search","/api/search/history"].includes(url.pathname)) return false;
  enforceRateLimit(req,res,searchRateLimiter,TRUST_PROXY_HOPS);
  if (url.pathname === "/api/search" && req.method === "GET") return send(res,200,await listDiscovery(req,url));
  if (url.pathname === "/api/search/history" && req.method === "GET") return send(res,200,await listHistory(req));
  if (url.pathname === "/api/search/history" && req.method === "POST") return send(res,201,await recordHistory(req));
  if (url.pathname === "/api/search/history" && req.method === "DELETE") return send(res,200,await clearHistory(req));
  return false;
}
