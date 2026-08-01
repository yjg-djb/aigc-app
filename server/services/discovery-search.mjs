import crypto from "node:crypto";

import { signAssetReference } from "./asset-storage.mjs";
import { isStoreQualificationCurrent } from "./store-qualification.mjs";

const SEARCH_TYPES=new Set(["all","content","product","store","creator"]);
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function publicError(message,statusCode=400,code="DISCOVERY_SEARCH_INVALID") {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function normalizeSearchQuery(value) {
  const query=String(value || "").normalize("NFKC").replace(/\s+/gu," ").trim();
  const hasControlCharacters=[...query].some(character=>{
    const code=character.codePointAt(0) || 0;
    return code <= 31 || code === 127;
  });
  if (!query || query.length > 80 || hasControlCharacters) {
    throw publicError("搜索关键词需要填写 1 到 80 个字符",400,"DISCOVERY_SEARCH_QUERY_INVALID");
  }
  return query;
}

export function normalizeSearchType(value) {
  const type=String(value || "all").trim().toLowerCase();
  if (!SEARCH_TYPES.has(type)) throw publicError("搜索类型不正确",400,"DISCOVERY_SEARCH_TYPE_INVALID");
  return type;
}

export function searchFingerprint(query) {
  return crypto.createHash("sha256").update(query.normalize("NFKC").toLocaleLowerCase("zh-CN")).digest("hex");
}

export function encodeSearchCursor(item) {
  if (!item?.resource_id || !item?.resource_type || !Number.isFinite(Number(item.score)) || !item?.sort_at) return null;
  return Buffer.from(JSON.stringify({
    score:Number(item.score),at:item.sort_at,type:item.resource_type,id:item.resource_id,
  }),"utf8").toString("base64url");
}

export function decodeSearchCursor(value) {
  if (!value) return null;
  try {
    const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8"));
    const score=Number(parsed?.score),at=new Date(parsed?.at),type=normalizeSearchType(parsed?.type);
    const id=String(parsed?.id || "").trim();
    if (!Number.isFinite(score) || !Number.isFinite(at.getTime()) || type === "all" || !id || id.length > 160) throw new Error("invalid cursor");
    return { score,at:at.toISOString(),type,id };
  } catch {
    throw publicError("搜索分页游标无效",400,"DISCOVERY_SEARCH_CURSOR_INVALID");
  }
}

function searchable(...values) {
  return values.map(value=>String(value || "")).join(" ").normalize("NFKC").toLocaleLowerCase("zh-CN");
}

function localScore(title,document,query) {
  const normalizedTitle=searchable(title),normalizedQuery=searchable(query);
  let score=normalizedTitle === normalizedQuery ? 12 : normalizedTitle.startsWith(normalizedQuery) ? 7 : normalizedTitle.includes(normalizedQuery) ? 5 : 1;
  if (document.includes(normalizedQuery)) score+=2;
  return score;
}

function safePublicImage(value) {
  const image=String(value || "").trim();
  if (!image || image.length > 2048 || (!image.startsWith("/") && !/^https?:\/\//iu.test(image))) return null;
  return image;
}

function afterCursor(item,cursor) {
  if (!cursor) return true;
  const score=Number(item.score);
  if (score !== cursor.score) return score < cursor.score;
  const at=String(item.sort_at || "");
  if (at !== cursor.at) return at < cursor.at;
  if (item.resource_type !== cursor.type) return item.resource_type > cursor.type;
  return String(item.resource_id) > cursor.id;
}

export function searchLocalDiscovery(db,{ query,type="all",cursor=null,limit=12 }) {
  const normalized=normalizeSearchQuery(query),needle=normalized.toLocaleLowerCase("zh-CN");
  const stores=(db.stores || []).filter(store=>store.status === "active" && isStoreQualificationCurrent(store));
  const storeById=new Map(stores.map(store=>[store.id,store]));
  const profiles=db.profiles || [];
  const profileById=new Map(profiles.map(profile=>[profile.id,profile]));
  const publicCreations=(db.creations || []).filter(item=>item.publication_status === "published" && item.moderation_status === "active" && item.visibility === "public" && item.published_at);
  const candidates=[];

  if (["all","content"].includes(type)) for (const creation of publicCreations) {
    const profile=profileById.get(creation.user_id) || {};
    const document=searchable(creation.public_title,creation.public_body,profile.display_name);
    if (!document.includes(needle)) continue;
    candidates.push({ resource_type:"content",resource_id:String(creation.id),title:creation.public_title || creation.title || "未命名作品",subtitle:profile.display_name || "IDO 创作者",image_ref:creation.cover_asset_ref || null,badge:creation.content_kind === "video" ? "视频作品" : creation.content_kind === "scene" ? "场景作品" : "设计作品",score:localScore(creation.public_title,document,normalized),sort_at:creation.published_at,metadata:{ content_kind:creation.content_kind,author_id:creation.user_id,author_name:profile.display_name || "IDO 创作者",author_avatar_url:profile.avatar_url || null } });
  }

  if (["all","product"].includes(type)) for (const product of db.products || []) {
    const store=product.store_id ? storeById.get(product.store_id) : null;
    if (product.status !== "active" || (product.store_id && !store)) continue;
    const document=searchable(product.name,product.description,product.category,store?.name);
    if (!document.includes(needle)) continue;
    candidates.push({ resource_type:"product",resource_id:String(product.id),title:product.name,subtitle:store?.name || "IDO 市场",image_ref:product.cover_url || null,badge:product.category || "商品",score:localScore(product.name,document,normalized),sort_at:product.updated_at || product.created_at || new Date(0).toISOString(),metadata:{ store_id:store?.id || null,store_name:store?.name || null,category:product.category,base_price:Number(product.base_price || 0),currency:product.currency || "CNY",customizable:product.customizable !== false } });
  }

  if (["all","store"].includes(type)) for (const store of stores) {
    const document=searchable(store.name,store.description);
    if (!document.includes(needle)) continue;
    candidates.push({ resource_type:"store",resource_id:String(store.id),title:store.name,subtitle:store.description || "已认证 IDO 店铺",image_ref:store.logo_url || null,badge:store.store_type === "brand" ? "品牌店铺" : store.store_type === "creator" ? "创作者店铺" : "认证商家",score:localScore(store.name,document,normalized),sort_at:store.updated_at || store.created_at || new Date(0).toISOString(),metadata:{ slug:store.slug,store_type:store.store_type } });
  }

  if (["all","creator"].includes(type)) for (const profile of profiles) {
    const latest=publicCreations.filter(item=>item.user_id === profile.id).sort((left,right)=>String(right.published_at).localeCompare(String(left.published_at)))[0];
    if (!latest) continue;
    const document=searchable(profile.display_name,profile.bio);
    if (!document.includes(needle)) continue;
    candidates.push({ resource_type:"creator",resource_id:String(profile.id),title:profile.display_name || "IDO 创作者",subtitle:profile.bio || "在 IDO 发布公开作品",image_ref:profile.avatar_url || null,badge:"创作者",score:localScore(profile.display_name,document,normalized),sort_at:profile.updated_at || profile.created_at || new Date(0).toISOString(),metadata:{ content_id:latest.id } });
  }

  return candidates
    .sort((left,right)=>Number(right.score)-Number(left.score) || String(right.sort_at).localeCompare(String(left.sort_at)) || String(left.resource_type).localeCompare(String(right.resource_type)) || String(left.resource_id).localeCompare(String(right.resource_id)))
    .filter(item=>afterCursor(item,cursor))
    .slice(0,Math.min(30,Math.max(1,limit)) + 1);
}

export async function publicSearchResult(record) {
  let imageUrl=null;
  if (record.resource_type === "content" && record.image_ref) {
    imageUrl=(await signAssetReference(record.image_ref)).imageUrl;
  } else imageUrl=safePublicImage(record.image_ref);
  const metadata=record.metadata && typeof record.metadata === "object" && !Array.isArray(record.metadata) ? record.metadata : {};
  const result={
    type:record.resource_type,
    id:String(record.resource_id),
    title:String(record.title || "").slice(0,160),
    subtitle:String(record.subtitle || "").slice(0,240),
    image_url:imageUrl,
    badge:String(record.badge || "").slice(0,40),
    score:Number(record.score || 0),
    target:{ type:record.resource_type,resource_id:String(record.resource_id) },
  };
  if (record.resource_type === "product") result.product={ category:String(metadata.category || ""),base_price:Number(metadata.base_price || 0),currency:String(metadata.currency || "CNY"),customizable:Boolean(metadata.customizable) };
  if (record.resource_type === "creator") result.content_id=UUID_PATTERN.test(String(metadata.content_id || "")) ? String(metadata.content_id) : null;
  return result;
}

export function latencyBucket(milliseconds) {
  if (milliseconds < 100) return "lt_100ms";
  if (milliseconds < 300) return "lt_300ms";
  if (milliseconds < 1000) return "lt_1s";
  return "gte_1s";
}

export function recordLocalSearch(db,{ userId,query,type,resultCount,latencyMs,outcome="results" }) {
  const fingerprint=searchFingerprint(query),now=new Date().toISOString();
  db.searchHistory ||= [];db.searchEvents ||= [];
  if (userId) {
    db.searchHistory=db.searchHistory.filter(item=>!(item.user_id === userId && item.query_fingerprint === fingerprint && item.resource_type === type));
    db.searchHistory.unshift({ id:crypto.randomUUID(),user_id:userId,query_text:query,query_fingerprint:fingerprint,resource_type:type,filters:{},searched_at:now });
    const keepForUser=db.searchHistory.filter(item=>item.user_id === userId).slice(0,20).map(item=>item.id);
    db.searchHistory=db.searchHistory.filter(item=>item.user_id !== userId || keepForUser.includes(item.id));
  }
  db.searchEvents.unshift({ id:crypto.randomUUID(),query_fingerprint:fingerprint,query_length:query.length,resource_type:type,result_count:Math.max(0,Math.min(1000,Number(resultCount || 0))),outcome,latency_bucket:latencyBucket(latencyMs),created_at:now });
  db.searchEvents=db.searchEvents.slice(0,5000);
  return fingerprint;
}
