import { requestUserId } from "../auth.mjs";
import { configured } from "../config.mjs";
import { readJsonBody,send } from "../http.mjs";
import { readLocalDb,supabaseRequest,writeLocalDb } from "../repositories/data.mjs";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_CATEGORIES,
  decodeNotificationCursor,
  encodeNotificationCursor,
  paginateLocalNotifications,
  preferencesForUser,
  publicNotificationRecord,
} from "../services/notifications.mjs";

const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function publicError(message,statusCode=400,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function requireBoolean(value,label) {
  if (typeof value !== "boolean") throw publicError(`${label}设置无效`,400,"NOTIFICATION_PREFERENCES_INVALID");
  return value;
}

function requireIds(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 100) throw publicError("单次最多处理 100 条消息",400,"NOTIFICATION_READ_INPUT_INVALID");
  const ids=[...new Set(value.map(item => String(item || "").trim().toLowerCase()))];
  if (ids.some(id => !UUID_PATTERN.test(id))) throw publicError("消息标识无效",400,"NOTIFICATION_READ_INPUT_INVALID");
  return ids;
}

async function listNotifications(req,url) {
  const userId=await requestUserId(req);
  const categoryValue=String(url.searchParams.get("category") || "").trim();
  const category=categoryValue && categoryValue !== "all" ? categoryValue : null;
  if (category && !NOTIFICATION_CATEGORIES.has(category)) throw publicError("消息分类无效",400,"NOTIFICATION_CATEGORY_INVALID");
  const limit=Math.min(50,Math.max(1,Number(url.searchParams.get("limit") || 20)));
  const cursor=decodeNotificationCursor(url.searchParams.get("cursor"));
  let rows;
  let unreadCount;
  if (configured.database) {
    [rows,unreadCount]=await Promise.all([
      supabaseRequest("rpc/list_account_notifications",{ method:"POST",body:{ p_user_id:userId,p_category:category,p_before_at:cursor?.at || null,p_before_id:cursor?.id || null,p_limit:limit + 1 } }),
      supabaseRequest("rpc/count_unread_notifications",{ method:"POST",body:{ p_user_id:userId } }),
    ]);
  } else {
    const db=await readLocalDb();
    rows=paginateLocalNotifications(db.notifications,{ userId,category,cursor,limit });
    unreadCount=(db.notifications || []).filter(item => item.user_id === userId && !item.is_read).length;
  }
  const hasMore=(rows || []).length > limit;
  const pageRows=(rows || []).slice(0,limit);
  return {
    items:pageRows.map(publicNotificationRecord),
    unread_count:Number(unreadCount || 0),
    next_cursor:hasMore ? encodeNotificationCursor(pageRows.at(-1)) : null,
  };
}

async function markRead(req) {
  const userId=await requestUserId(req);
  const body=await readJsonBody(req);
  const ids=requireIds(body.ids);
  let updatedCount=0;
  if (configured.database) {
    updatedCount=Number(await supabaseRequest("rpc/mark_account_notifications_read",{ method:"POST",body:{ p_user_id:userId,p_ids:ids } }) || 0);
  } else {
    const db=await readLocalDb();
    const selected=new Set(ids);
    const now=new Date().toISOString();
    db.notifications=(db.notifications || []).map(item => {
      if (item.user_id !== userId || item.is_read || (selected.size && !selected.has(item.id))) return item;
      updatedCount += 1;
      return { ...item,is_read:true,read_at:item.read_at || now };
    });
    await writeLocalDb(db);
  }
  return { updated_count:updatedCount };
}

async function getPreferences(req) {
  const userId=await requestUserId(req);
  if (configured.database) {
    const result=await supabaseRequest("rpc/get_notification_preferences",{ method:"POST",body:{ p_user_id:userId } });
    return { ...DEFAULT_NOTIFICATION_PREFERENCES,...(Array.isArray(result) ? result[0] : result) };
  }
  return preferencesForUser(await readLocalDb(),userId);
}

async function setPreferences(req) {
  const userId=await requestUserId(req);
  const body=await readJsonBody(req);
  const preferences={
    follow_enabled:requireBoolean(body.follow_enabled,"关注通知"),
    interaction_enabled:requireBoolean(body.interaction_enabled,"互动通知"),
    include_message_preview:requireBoolean(body.include_message_preview,"消息预览"),
  };
  if (configured.database) {
    await supabaseRequest("rpc/set_notification_preferences",{ method:"POST",body:{ p_user_id:userId,p_follow_enabled:preferences.follow_enabled,p_interaction_enabled:preferences.interaction_enabled,p_include_message_preview:preferences.include_message_preview } });
  } else {
    const db=await readLocalDb();
    db.notificationPreferences ||= [];
    const current=db.notificationPreferences.findIndex(item => item.user_id === userId);
    const record={ user_id:userId,...preferences,updated_at:new Date().toISOString() };
    if (current >= 0) db.notificationPreferences[current]={ ...db.notificationPreferences[current],...record };
    else db.notificationPreferences.unshift({ ...record,created_at:record.updated_at });
    await writeLocalDb(db);
  }
  return preferences;
}

export async function handleNotificationRoutes(req,res,url) {
  if (url.pathname === "/api/notifications" && req.method === "GET") return send(res,200,await listNotifications(req,url));
  if (url.pathname === "/api/notifications/read" && req.method === "PATCH") return send(res,200,await markRead(req));
  if (url.pathname === "/api/notifications/preferences" && req.method === "GET") return send(res,200,await getPreferences(req));
  if (url.pathname === "/api/notifications/preferences" && req.method === "PATCH") return send(res,200,await setPreferences(req));
  return false;
}
