import {
  MARKET_EXPERIENCE_FALLBACK_ITEMS,
  MARKET_EXPERIENCE_FALLBACK_VERSION,
} from "../data/market-experience.seed.mjs";
import { isStoreQualificationCurrent } from "./store-qualification.mjs";

const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ITEM_KEY_PATTERN=/^[a-z0-9][a-z0-9_-]{0,79}$/u;
const ITEM_TYPES=new Set(["brand_intro","store","topic","section"]);
const ALLOWED_REMOTE_ASSET_HOSTS=new Set(["images.unsplash.com"]);
const ALLOWED_RELATIVE_ASSET_PREFIXES=["/assets/","/brand/","/generated/","/product-assets/","/try-on/"];

export function marketExperienceError(message,statusCode=400,code="MARKET_EXPERIENCE_INVALID") {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function isAllowedMarketAsset(value) {
  if (!value) return true;
  const asset=String(value).trim();
  if (asset.startsWith("/") && !asset.startsWith("//")) {
    return ALLOWED_RELATIVE_ASSET_PREFIXES.some(prefix=>asset.startsWith(prefix));
  }
  try {
    const url=new URL(asset);
    return url.protocol === "https:" && ALLOWED_REMOTE_ASSET_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function safeObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function boundedText(value,max,label,{ required=false }={}) {
  const text=String(value ?? "").trim();
  if ((required && !text) || text.length > max) throw marketExperienceError(`${label}不正确`);
  return text;
}

export function normalizeMarketExperienceItems(value) {
  if (!Array.isArray(value) || value.length > 80) throw marketExperienceError("市场编排条目必须为不超过 80 项的数组");
  const keys=new Set();
  return value.map((input,index)=>{
    const item=safeObject(input);
    const itemKey=boundedText(item.item_key,80,"条目标识",{ required:true }).toLowerCase();
    const itemType=String(item.item_type || "");
    const storeId=item.store_id ? boundedText(item.store_id,80,"店铺编号") : null;
    const assetUrl=item.asset_url ? boundedText(item.asset_url,500,"素材地址") : null;
    if (!ITEM_KEY_PATTERN.test(itemKey) || keys.has(itemKey)) throw marketExperienceError("市场条目标识重复或格式不正确");
    if (!ITEM_TYPES.has(itemType)) throw marketExperienceError("市场条目类型不正确");
    if (itemType === "store" && !storeId) throw marketExperienceError("店铺条目必须绑定店铺");
    if (storeId && !UUID_PATTERN.test(storeId)) throw marketExperienceError("店铺编号不正确");
    if (!isAllowedMarketAsset(assetUrl)) throw marketExperienceError("市场素材来源不在允许清单中");
    const sortOrder=Number(item.sort_order ?? index * 10);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) throw marketExperienceError("市场条目排序不正确");
    const payload=safeObject(item.payload);
    keys.add(itemKey);
    return {
      item_key:itemKey,item_type:itemType,sort_order:sortOrder,store_id:storeId,
      title:boundedText(item.title,120,"条目标题",{ required:true }),
      subtitle:boundedText(item.subtitle,300,"条目说明"),asset_url:assetUrl,payload,
      is_enabled:item.is_enabled !== false,
    };
  });
}

function normalizeIso(value,label,{ required=false }={}) {
  if (!value && !required) return null;
  const time=Date.parse(String(value));
  if (!Number.isFinite(time)) throw marketExperienceError(`${label}不正确`);
  return new Date(time).toISOString();
}

export function normalizeMarketExperienceDraft(input) {
  const body=safeObject(input);
  const effectiveFrom=normalizeIso(body.effective_from,"生效时间") || new Date().toISOString();
  const effectiveUntil=normalizeIso(body.effective_until,"结束时间");
  if (effectiveUntil && Date.parse(effectiveUntil) <= Date.parse(effectiveFrom)) throw marketExperienceError("结束时间必须晚于生效时间");
  const layout=safeObject(body.layout);
  return {
    version_id:body.version_id ? boundedText(body.version_id,36,"版本编号") : null,
    label:boundedText(body.label,80,"版本名称",{ required:true }),layout,
    effective_from:effectiveFrom,effective_until:effectiveUntil,
    items:normalizeMarketExperienceItems(body.items),
    reason:boundedText(body.reason,500,"操作原因",{ required:true }),
    idempotency_key:boundedText(body.idempotency_key,128,"幂等键",{ required:true }),
  };
}

export function parseMarketExperienceCursor(value) {
  if (!value) return null;
  try {
    const cursor=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8"));
    if (!Number.isInteger(cursor?.sortOrder) || cursor.sortOrder < 0 || !UUID_PATTERN.test(String(cursor?.id || ""))) throw new Error("invalid");
    return { sortOrder:cursor.sortOrder,id:String(cursor.id).toLowerCase() };
  } catch {
    throw marketExperienceError("市场分页游标不正确",400,"MARKET_EXPERIENCE_CURSOR_INVALID");
  }
}

export function encodeMarketExperienceCursor(item) {
  return Buffer.from(JSON.stringify({ sortOrder:Number(item.sort_order),id:item.id }),"utf8").toString("base64url");
}

function afterCursor(item,cursor) {
  if (!cursor) return true;
  return Number(item.sort_order) > cursor.sortOrder
    || (Number(item.sort_order) === cursor.sortOrder && String(item.id) > cursor.id);
}

function publicStoreItem(item) {
  const store=item.stores || null;
  if (store && !isStoreQualificationCurrent(store)) return null;
  const payload=safeObject(item.payload);
  if (!store && item.item_type === "store" && !payload.qualification_current) return null;
  const asset=store?.logo_url || item.asset_url || null;
  return {
    id:item.id,item_key:item.item_key,item_type:item.item_type,sort_order:Number(item.sort_order),
    store_id:store?.id || item.store_id || null,title:store?.name || item.title,
    subtitle:store?.description || item.subtitle || "",asset_url:isAllowedMarketAsset(asset) ? asset : null,
    payload:{
      ...payload,
      ...(store ? { type:store.store_type === "brand" ? "品牌" : store.store_type === "creator" ? "创作者" : "商家",qualification_current:true } : {}),
    },
  };
}

export function projectPublicMarketExperience(version,rows,{ cursor=null,limit=40,fallback=false }={}) {
  const sorted=(rows || []).filter(item=>item.is_enabled !== false).sort((a,b)=>Number(a.sort_order)-Number(b.sort_order) || String(a.id).localeCompare(String(b.id)));
  const stores=sorted.map(publicStoreItem).filter(item=>item?.item_type === "store");
  const visibleStoreIds=new Set(stores.flatMap(item=>[item.item_key,item.store_id].filter(Boolean)));
  const projected=sorted.map(item=>publicStoreItem(item)).filter(Boolean).map(item=>{
    if (item.item_type !== "topic") return item;
    const payload=safeObject(item.payload);
    return { ...item,payload:{ ...payload,store_ids:Array.isArray(payload.store_ids) ? payload.store_ids.map(String).filter(id=>visibleStoreIds.has(id)) : [] } };
  }).filter(item=>item.item_type !== "topic" || item.payload.store_ids.length > 0);
  const page=projected.filter(item=>afterCursor(item,cursor)).slice(0,limit+1);
  const hasMore=page.length > limit;
  const items=page.slice(0,limit);
  return {
    version:{
      id:version.id,version_no:Number(version.version_no),label:version.label,
      cache_version:version.cache_version,status:version.status,layout:safeObject(version.layout),
      effective_from:version.effective_from,effective_until:version.effective_until || null,
      published_at:version.published_at || null,source:fallback ? "release_fallback" : "database",
    },
    items,next_cursor:hasMore ? encodeMarketExperienceCursor(items.at(-1)) : null,
    fallback,
  };
}

export function fallbackMarketExperience(options={}) {
  return projectPublicMarketExperience(
    MARKET_EXPERIENCE_FALLBACK_VERSION,
    MARKET_EXPERIENCE_FALLBACK_ITEMS,
    { ...options,fallback:true },
  );
}

export function isMarketExperienceSchemaError(error) {
  return ["PGRST202","PGRST205","42P01","42703"].includes(String(error?.code || ""));
}
