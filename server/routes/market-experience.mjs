import crypto from "node:crypto";

import { requirePlatformPermission } from "../auth.mjs";
import { configured,TRUST_PROXY_HOPS } from "../config.mjs";
import { readJsonBody,send } from "../http.mjs";
import { readLocalDb,supabaseRequest,supabaseRpc,writeLocalDb } from "../repositories/data.mjs";
import { createRateLimiter,enforceRateLimit } from "../request-security.mjs";
import {
  fallbackMarketExperience,
  isMarketExperienceSchemaError,
  marketExperienceError,
  normalizeMarketExperienceDraft,
  parseMarketExperienceCursor,
  projectPublicMarketExperience,
} from "../services/market-experience.mjs";

const publicMarketLimiter=createRateLimiter({ windowMs:60_000,maxRequests:60,maxWriteRequests:0,maxKeys:10_000 });
const adminMarketLimiter=createRateLimiter({ windowMs:60_000,maxRequests:60,maxWriteRequests:20,maxKeys:5_000 });
const VERSION_ID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function boundedLimit(value) {
  if (value === null || value === "") return 40;
  const limit=Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw marketExperienceError("市场分页数量必须为 1 至 50");
  return limit;
}

function rpcScalar(value) {
  return Array.isArray(value) ? value[0] : value;
}

function schemaUnavailable() {
  return marketExperienceError("市场运营数据服务正在升级，请稍后重试",503,"MARKET_EXPERIENCE_SCHEMA_UNAVAILABLE");
}

function sendPublicExperience(req,res,payload) {
  const etag=`"market-${payload.version.cache_version}-${payload.items.length}-${payload.next_cursor || "end"}"`;
  if (String(req.headers["if-none-match"] || "") === etag) {
    res.writeHead(304,{ ETag:etag,"Cache-Control":"public, max-age=60, stale-while-revalidate=300","Access-Control-Expose-Headers":"ETag, X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After" });
    return res.end();
  }
  res.writeHead(200,{
    "Content-Type":"application/json; charset=utf-8",ETag:etag,
    "Cache-Control":"public, max-age=60, stale-while-revalidate=300",
    "Access-Control-Expose-Headers":"ETag, X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
  });
  res.end(JSON.stringify(payload));
}

async function loadPublicExperience(url) {
  const cursor=parseMarketExperienceCursor(url.searchParams.get("cursor"));
  const limit=boundedLimit(url.searchParams.get("limit"));
  if (!configured.database) {
    const db=await readLocalDb();
    const now=Date.now();
    const version=(db.marketExperienceVersions || []).filter(item=>item.status === "published" && Date.parse(item.effective_from) <= now && (!item.effective_until || Date.parse(item.effective_until) > now)).sort((a,b)=>Number(b.version_no)-Number(a.version_no))[0];
    if (!version) return fallbackMarketExperience({ cursor,limit });
    return projectPublicMarketExperience(version,(db.marketExperienceItems || []).filter(item=>item.version_id === version.id),{ cursor,limit });
  }
  try {
    const versions=await supabaseRequest("market_experience_versions",{ query:"?select=*&status=eq.published&order=version_no.desc&limit=1" });
    const version=versions?.[0];
    const now=Date.now();
    if (!version || Date.parse(version.effective_from) > now || (version.effective_until && Date.parse(version.effective_until) <= now)) return fallbackMarketExperience({ cursor,limit });
    const rows=await supabaseRequest("market_experience_items",{
      query:`?select=*,stores(id,name,store_type,logo_url,description,status,qualification_expires_at)&version_id=eq.${encodeURIComponent(version.id)}&is_enabled=eq.true&order=sort_order.asc,id.asc&limit=100`,
    });
    return projectPublicMarketExperience(version,rows,{ cursor,limit });
  } catch (error) {
    if (isMarketExperienceSchemaError(error)) return fallbackMarketExperience({ cursor,limit });
    throw error;
  }
}

async function listAdminExperience() {
  if (configured.database) {
    try {
      const [versions,events]=await Promise.all([
        supabaseRequest("market_experience_versions",{ query:"?select=*,market_experience_items(*)&order=version_no.desc&limit=30" }),
        supabaseRequest("platform_admin_audit_events",{ query:"?select=id,actor_id,action,resource_id,reason,after_state,metadata,created_at&resource_type=eq.market_experience&order=created_at.desc,id.desc&limit=50" }),
      ]);
      return { items:(versions || []).map(item=>({ ...item,items:item.market_experience_items || [] })),events:events || [] };
    } catch (error) {
      if (isMarketExperienceSchemaError(error)) throw schemaUnavailable();
      throw error;
    }
  }
  const db=await readLocalDb();
  return {
    items:(db.marketExperienceVersions || []).sort((a,b)=>Number(b.version_no)-Number(a.version_no)).map(version=>({ ...version,items:(db.marketExperienceItems || []).filter(item=>item.version_id === version.id) })),
    events:(db.platformAdminAuditEvents || []).filter(item=>item.resource_type === "market_experience").slice(0,50),
  };
}

async function saveDraft(req) {
  const { user:actor }=await requirePlatformPermission(req,"platform.market.manage");
  const draft=normalizeMarketExperienceDraft(await readJsonBody(req,256*1024));
  if (draft.version_id && !VERSION_ID_PATTERN.test(draft.version_id)) throw marketExperienceError("市场版本编号不正确");
  if (configured.database) {
    try {
      const id=rpcScalar(await supabaseRpc("save_market_experience_draft",{
        p_actor_id:actor.id,p_version_id:draft.version_id,p_label:draft.label,p_layout:draft.layout,
        p_effective_from:draft.effective_from,p_effective_until:draft.effective_until,p_items:draft.items,
        p_reason:draft.reason,p_source_event_key:draft.idempotency_key,
      }));
      const rows=await supabaseRequest("market_experience_versions",{ query:`?select=*,market_experience_items(*)&id=eq.${encodeURIComponent(id)}&limit=1` });
      const version=rows?.[0];
      return { ...version,items:version?.market_experience_items || [] };
    } catch (error) {
      if (isMarketExperienceSchemaError(error)) throw schemaUnavailable();
      throw error;
    }
  }
  const db=await readLocalDb();
  db.marketExperienceVersions ||= [];
  db.marketExperienceItems ||= [];
  db.platformAdminAuditEvents ||= [];
  const replay=db.platformAdminAuditEvents.find(item=>item.source_event_key === draft.idempotency_key);
  if (replay) return { ...db.marketExperienceVersions.find(item=>item.id === replay.resource_id),items:db.marketExperienceItems.filter(item=>item.version_id === replay.resource_id) };
  const current=draft.version_id ? db.marketExperienceVersions.find(item=>item.id === draft.version_id) : null;
  if (draft.version_id && (!current || current.status !== "draft")) throw marketExperienceError("市场版本状态已经变化",409,"MARKET_EXPERIENCE_STATE_CONFLICT");
  const now=new Date().toISOString();
  const version=current ? { ...current,label:draft.label,layout:draft.layout,effective_from:draft.effective_from,effective_until:draft.effective_until,cache_version:crypto.randomUUID(),updated_at:now } : {
    id:crypto.randomUUID(),version_no:Math.max(0,...db.marketExperienceVersions.map(item=>Number(item.version_no)||0))+1,label:draft.label,status:"draft",cache_version:crypto.randomUUID(),layout:draft.layout,effective_from:draft.effective_from,effective_until:draft.effective_until,source_version_id:null,created_by:actor.id,published_by:null,published_at:null,withdrawn_at:null,created_at:now,updated_at:now,
  };
  db.marketExperienceVersions=current ? db.marketExperienceVersions.map(item=>item.id === version.id ? version : item) : [version,...db.marketExperienceVersions];
  db.marketExperienceItems=db.marketExperienceItems.filter(item=>item.version_id !== version.id);
  const items=draft.items.map(item=>({ id:crypto.randomUUID(),version_id:version.id,...item,created_at:now,updated_at:now }));
  db.marketExperienceItems.push(...items);
  db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission:"platform.market.manage",action:current ? "market_experience.update" : "market_experience.create",resource_type:"market_experience",resource_id:version.id,source_event_key:draft.idempotency_key,reason:draft.reason,before_state:current || {},after_state:{ status:"draft",label:version.label },metadata:{ item_count:items.length,version_no:version.version_no },created_at:now });
  await writeLocalDb(db);
  return { ...version,items };
}

async function transitionVersion(req,versionId) {
  if (!VERSION_ID_PATTERN.test(versionId)) throw marketExperienceError("市场版本编号不正确");
  const body=await readJsonBody(req,32*1024);
  const action=String(body.action || "");
  if (!["publish","withdraw","restore"].includes(action)) throw marketExperienceError("市场版本操作不正确");
  const permission=action === "restore" ? "platform.market.manage" : "platform.market.publish";
  const { user:actor }=await requirePlatformPermission(req,permission);
  const reason=String(body.reason || "").trim().slice(0,500);
  const idempotencyKey=String(body.idempotency_key || "").trim().slice(0,128);
  if (reason.length < 4 || idempotencyKey.length < 8) throw marketExperienceError("请填写明确原因并提供幂等键");
  if (configured.database) {
    const rpc=action === "publish" ? "publish_market_experience_version" : action === "withdraw" ? "withdraw_market_experience_version" : "restore_market_experience_version";
    const body=action === "restore"
      ? { p_actor_id:actor.id,p_source_version_id:versionId,p_reason:reason,p_source_event_key:idempotencyKey }
      : { p_actor_id:actor.id,p_version_id:versionId,p_reason:reason,p_source_event_key:idempotencyKey };
    try {
      return { id:rpcScalar(await supabaseRpc(rpc,body)),action };
    } catch (error) {
      if (isMarketExperienceSchemaError(error)) throw schemaUnavailable();
      throw error;
    }
  }
  const db=await readLocalDb();
  db.marketExperienceVersions ||= [];
  db.marketExperienceItems ||= [];
  db.platformAdminAuditEvents ||= [];
  const replay=db.platformAdminAuditEvents.find(item=>item.source_event_key === idempotencyKey);
  if (replay) return { id:replay.resource_id,action };
  const source=db.marketExperienceVersions.find(item=>item.id === versionId);
  if (!source) throw marketExperienceError("市场版本不存在",404,"MARKET_EXPERIENCE_NOT_FOUND");
  const now=new Date().toISOString();
  let target=source;
  if (action === "restore") {
    if (source.status === "draft") throw marketExperienceError("草稿不能作为恢复来源",409,"MARKET_EXPERIENCE_STATE_CONFLICT");
    const retainedEffectiveUntil=source.effective_until && Date.parse(source.effective_until) > Date.parse(now) ? source.effective_until : null;
    target={ ...source,id:crypto.randomUUID(),version_no:Math.max(...db.marketExperienceVersions.map(item=>Number(item.version_no)||0))+1,label:`${source.label} · 恢复`.slice(0,80),status:"draft",cache_version:crypto.randomUUID(),source_version_id:source.id,created_by:actor.id,published_by:null,published_at:null,withdrawn_at:null,effective_from:now,effective_until:retainedEffectiveUntil,created_at:now,updated_at:now };
    db.marketExperienceVersions.unshift(target);
    db.marketExperienceItems.push(...db.marketExperienceItems.filter(item=>item.version_id === source.id).map(item=>({ ...item,id:crypto.randomUUID(),version_id:target.id,created_at:now,updated_at:now })));
  } else if (action === "publish") {
    if (source.status !== "draft") throw marketExperienceError("只有草稿可以发布",409,"MARKET_EXPERIENCE_STATE_CONFLICT");
    db.marketExperienceVersions=db.marketExperienceVersions.map(item=>item.status === "published" ? { ...item,status:"archived",updated_at:now } : item.id === source.id ? { ...item,status:"published",published_by:actor.id,published_at:now,cache_version:crypto.randomUUID(),updated_at:now } : item);
    target=db.marketExperienceVersions.find(item=>item.id === source.id);
  } else {
    if (source.status !== "published") throw marketExperienceError("只有当前发布版本可以撤回",409,"MARKET_EXPERIENCE_STATE_CONFLICT");
    db.marketExperienceVersions=db.marketExperienceVersions.map(item=>item.id === source.id ? { ...item,status:"withdrawn",withdrawn_at:now,cache_version:crypto.randomUUID(),updated_at:now } : item);
    target=db.marketExperienceVersions.find(item=>item.id === source.id);
  }
  db.platformAdminAuditEvents.unshift({ id:crypto.randomUUID(),actor_id:actor.id,permission,action:`market_experience.${action}`,resource_type:"market_experience",resource_id:target.id,source_event_key:idempotencyKey,reason,before_state:{ status:source.status },after_state:{ status:target.status },metadata:{ source_version_id:action === "restore" ? source.id : null },created_at:now });
  await writeLocalDb(db);
  return { id:target.id,action };
}

export async function handleMarketExperienceRoutes(req,res,url) {
  if (url.pathname === "/api/market/experience") {
    enforceRateLimit(req,res,publicMarketLimiter,TRUST_PROXY_HOPS);
    if (req.method === "GET") return sendPublicExperience(req,res,await loadPublicExperience(url));
    return false;
  }
  if (!url.pathname.startsWith("/api/admin/market-experience")) return false;
  enforceRateLimit(req,res,adminMarketLimiter,TRUST_PROXY_HOPS);
  if (url.pathname === "/api/admin/market-experience" && req.method === "GET") {
    await requirePlatformPermission(req,"platform.market.read");
    return send(res,200,await listAdminExperience());
  }
  if (url.pathname === "/api/admin/market-experience" && req.method === "POST") return send(res,201,await saveDraft(req));
  const transition=url.pathname.match(/^\/api\/admin\/market-experience\/([0-9a-f-]{36})\/transition$/iu);
  if (transition && req.method === "POST") return send(res,200,await transitionVersion(req,transition[1].toLowerCase()));
  return false;
}
