const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const COMMENT_PLACEHOLDERS = {
  deleted:"该评论已删除",
  hidden:"该评论因违反社区规则已隐藏",
};

function publicError(message,statusCode=400,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

export function requireSocialResourceId(value,label="内容") {
  const id=String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) throw publicError(`${label}标识无效`,400,"CONTENT_INTERACTION_RESOURCE_INVALID");
  return id;
}

export function normalizeCommentBody(value) {
  const body=String(value || "").normalize("NFKC").trim();
  if (!body || body.length > 1000) {
    throw publicError("评论需为 1 至 1000 个字符",400,"CONTENT_COMMENT_INVALID");
  }
  return body;
}

export function encodeCommentCursor(item) {
  if (!item?.created_at || !item?.id) return null;
  return Buffer.from(JSON.stringify({ at:item.created_at,id:item.id }),"utf8").toString("base64url");
}

export function decodeCommentCursor(value) {
  if (!value) return null;
  try {
    const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8"));
    const timestamp=new Date(parsed?.at);
    const id=requireSocialResourceId(parsed?.id,"评论");
    if (!Number.isFinite(timestamp.getTime())) throw new Error("invalid timestamp");
    return { at:timestamp.toISOString(),id };
  } catch {
    throw publicError("评论分页游标无效",400,"CONTENT_COMMENT_CURSOR_INVALID");
  }
}

export function commentPresentationState(record) {
  if (record?.presentation_state) return record.presentation_state;
  if (record?.status && record.status !== "published") return "deleted";
  if (record?.moderation_status === "hidden") return "hidden";
  if (record?.moderation_status === "reviewing") return "reviewing";
  return "active";
}

export function publicCommentRecord(record,{ viewerId=null }={}) {
  const profile=record?.profiles || {};
  const parentProfile=record?.parent_profiles || {};
  const presentationState=commentPresentationState(record);
  const placeholder=presentationState === "deleted" || presentationState === "hidden";
  const authorId=placeholder ? "" : (record.user_id ?? record.author_id ?? "");
  const parentAuthorId=record.parent_author_id ?? record.parent_user_id ?? null;
  return {
    id:record.id,
    creation_id:record.creation_id,
    parent_id:record.parent_id || null,
    author:{
      id:authorId,
      name:placeholder ? "评论作者" : (profile.display_name || record.author_name || "IDO 用户"),
      avatar_url:placeholder ? null : (profile.avatar_url || record.author_avatar_url || null),
    },
    parent_author:record.parent_id ? {
      id:parentAuthorId || "",
      name:parentProfile.display_name || record.parent_author_name || "已隐藏评论",
    } : null,
    body:COMMENT_PLACEHOLDERS[presentationState] || record.body,
    moderation_status:record.moderation_status || "active",
    presentation_state:presentationState,
    viewer_can_delete:Boolean(record.viewer_can_delete ?? (viewerId && record.user_id === viewerId && record.status === "published")),
    created_at:record.created_at,
  };
}

export function paginateLocalComments(items,creationId,cursor,limit,viewerId=null) {
  const comments=[...(items || [])];
  const hasPublicReply=commentId => comments.some(item => item.parent_id === commentId && item.status === "published" && item.moderation_status === "active");
  const sorted=comments
    .filter(item => item.creation_id === creationId && (
      (item.status === "published" && item.moderation_status === "active")
      || (item.status === "published" && item.moderation_status === "reviewing" && item.user_id === viewerId)
      || ((item.status !== "published" || item.moderation_status === "hidden") && hasPublicReply(item.id))
    ))
    .sort((left,right) => String(right.created_at).localeCompare(String(left.created_at)) || String(right.id).localeCompare(String(left.id)));
  const filtered=cursor
    ? sorted.filter(item => String(item.created_at) < cursor.at || (String(item.created_at) === cursor.at && String(item.id) < cursor.id))
    : sorted;
  return filtered.slice(0,limit + 1);
}

export function assertLocalActionRate(events,{ userId,action,max,windowMs,now=Date.now(),code="CONTENT_INTERACTION_RATE_LIMITED",message="操作过于频繁，请稍后重试" }) {
  const since=now-windowMs;
  const actions=action == null ? null : new Set(Array.isArray(action) ? action : [action]);
  const count=(events || []).filter(item => item.user_id === userId && (!actions || actions.has(item.action)) && new Date(item.created_at).getTime() >= since).length;
  if (count < max) return;
  throw Object.assign(new Error(message),{
    statusCode:429,
    code,
    expose:true,
    retryable:true,
    retryAfterSeconds:Math.max(1,Math.ceil(windowMs/1000)),
  });
}
