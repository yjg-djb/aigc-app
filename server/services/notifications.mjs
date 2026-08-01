const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PUBLIC_ID_PATTERN=/^[A-Za-z0-9_-]{1,128}$/u;

export const NOTIFICATION_CATEGORIES=new Set(["order","work","interaction","system","support"]);
export const DEFAULT_NOTIFICATION_PREFERENCES=Object.freeze({
  follow_enabled:true,
  interaction_enabled:true,
  include_message_preview:false,
});

function safeId(value,pattern=UUID_PATTERN) {
  const id=String(value || "").trim();
  return pattern.test(id) ? id : null;
}

export function notificationCategory(type,category) {
  if (NOTIFICATION_CATEGORIES.has(category)) return category;
  if (["order","order_status","after_sale"].includes(type)) return "order";
  if (["content_publication","content_moderation"].includes(type)) return "work";
  if (String(type || "").startsWith("content_")) return "interaction";
  if (type === "support") return "support";
  return "system";
}

export function notificationTarget(record) {
  if (record?.target_type && record?.target_resource_id) {
    const type=String(record.target_type);
    const resourceId=safeId(record.target_resource_id,type === "product" ? PUBLIC_ID_PATTERN : UUID_PATTERN);
    if (["order","creation","content","product"].includes(type) && resourceId) {
      return { type,resource_id:resourceId,comment_id:safeId(record.target_comment_id) };
    }
  }
  const data=record?.data && typeof record.data === "object" && !Array.isArray(record.data) ? record.data : {};
  const category=notificationCategory(record?.type,record?.category);
  const candidates=category === "interaction"
    ? [["content",data.creation_id],["product",data.product_id]]
    : [["order",data.order_id],["creation",data.creation_id],["product",data.product_id]];
  for (const [type,value] of candidates) {
    const resourceId=safeId(value,type === "product" ? PUBLIC_ID_PATTERN : UUID_PATTERN);
    if (resourceId) return { type,resource_id:resourceId,comment_id:safeId(data.comment_id) };
  }
  return null;
}

export function publicNotificationRecord(record) {
  return {
    id:String(record.id),
    type:String(record.type || "system"),
    category:notificationCategory(record.type,record.category),
    title:String(record.title || "通知").slice(0,120),
    body:String(record.body || "").slice(0,500),
    is_read:Boolean(record.is_read),
    created_at:String(record.created_at),
    target:notificationTarget(record),
  };
}

export function encodeNotificationCursor(record) {
  if (!record?.created_at || !record?.id) return null;
  return Buffer.from(JSON.stringify({ at:record.created_at,id:record.id }),"utf8").toString("base64url");
}

export function decodeNotificationCursor(value) {
  if (!value) return null;
  try {
    const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8"));
    const at=new Date(parsed?.at);
    const id=safeId(parsed?.id);
    if (!Number.isFinite(at.getTime()) || !id) throw new Error("invalid cursor");
    return { at:at.toISOString(),id };
  } catch {
    throw Object.assign(new Error("消息分页游标无效"),{ statusCode:400,code:"NOTIFICATION_CURSOR_INVALID",expose:true });
  }
}

export function paginateLocalNotifications(items,{ userId,category,cursor,limit }) {
  const filtered=(items || [])
    .filter(item => item.user_id === userId && (!category || notificationCategory(item.type,item.category) === category))
    .sort((left,right) => String(right.created_at).localeCompare(String(left.created_at)) || String(right.id).localeCompare(String(left.id)))
    .filter(item => !cursor || String(item.created_at) < cursor.at || (String(item.created_at) === cursor.at && String(item.id) < cursor.id));
  return filtered.slice(0,limit + 1);
}

export function preferencesForUser(db,userId) {
  return {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    ...((db.notificationPreferences || []).find(item => item.user_id === userId) || {}),
  };
}

export function enqueueLocalInteractionNotification(db,{ recipientId,actorId,kind,creationId=null,commentId=null,sourceEventKey }) {
  if (!recipientId || !actorId || recipientId === actorId) return null;
  db.notifications ||= [];
  if (db.notifications.some(item => item.source_event_key === sourceEventKey)) return null;
  const preferences=preferencesForUser(db,recipientId);
  if ((kind === "follow" && !preferences.follow_enabled) || (kind !== "follow" && !preferences.interaction_enabled)) return null;
  const copy={
    follow:["你有一位新关注者","打开消息中心查看最新互动。"],
    like:["有人喜欢了你的作品","打开作品查看详情；互动正文不会进入通知元数据。"],
    save:["有人收藏了你的作品","打开作品查看详情；互动正文不会进入通知元数据。"],
    comment:["你的作品收到一条新评论","打开作品查看详情；评论正文不会进入通知元数据。"],
    reply:["有人回复了你的评论","打开作品查看回复；评论正文不会进入通知元数据。"],
  }[kind];
  if (!copy) return null;
  const record={
    id:crypto.randomUUID(),user_id:recipientId,type:`content_${kind}`,category:"interaction",
    title:copy[0],body:copy[1],data:creationId ? { target_type:"content",creation_id:creationId,...(commentId ? { comment_id:commentId } : {}) } : {},
    is_read:false,source_event_key:sourceEventKey,created_at:new Date().toISOString(),read_at:null,
  };
  db.notifications.unshift(record);
  return record;
}
