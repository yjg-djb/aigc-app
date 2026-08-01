import {
  canonicalAssetReference,
  signAssetReference,
} from "./asset-storage.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SAFE_STORAGE_REFERENCE = /^storage:\/\/ai-assets\/[0-9a-f-]{36}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,5}$/iu;
const SAFE_LOCAL_IMAGE_REFERENCE = /^\/generated\/[0-9a-f-]{36}\.(?:png|jpe?g|webp)$/iu;
const CONTENT_KINDS = new Set(["product","scene","video"]);

function publicError(message,statusCode=400,code) {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function requiredText(value,label,maxLength) {
  const text = String(value || "").normalize("NFKC").trim();
  if (!text || text.length > maxLength) {
    throw publicError(`${label}不能为空且不能超过 ${maxLength} 个字符`,400,"CONTENT_PUBLICATION_INPUT_INVALID");
  }
  return text;
}

export function requirePublicationId(value) {
  const id = String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) throw publicError("作品标识无效",400,"INVALID_CREATION_RESOURCE_ID");
  return id;
}

export function normalizePublicationInput(creation,body={}) {
  if (!creation) throw publicError("作品不存在或无权访问",404,"CONTENT_PUBLICATION_NOT_FOUND");
  const contentKind = String(body.content_kind || "product");
  const expectedVersion = Number(body.expected_version ?? creation.publication_version ?? 0);
  if (!CONTENT_KINDS.has(contentKind) || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw publicError("发布类型或版本号不正确",400,"CONTENT_PUBLICATION_INPUT_INVALID");
  }
  const payload = creation.payload && typeof creation.payload === "object" ? creation.payload : {};
  const item = payload.item && typeof payload.item === "object" ? payload.item : {};
  const coverAssetRef = canonicalAssetReference(item.img || payload.imageUrl || "");
  const videoAssetRef = canonicalAssetReference(item.videoUrl || payload.videoUrl || "");
  if (!SAFE_STORAGE_REFERENCE.test(coverAssetRef) && !SAFE_LOCAL_IMAGE_REFERENCE.test(coverAssetRef)) {
    throw publicError("作品缺少可安全发布的持久化封面",409,"CONTENT_PUBLICATION_ASSET_NOT_READY");
  }
  if (contentKind === "video" && !SAFE_STORAGE_REFERENCE.test(videoAssetRef)) {
    throw publicError("视频尚未完成私有存储，暂时不能发布",409,"CONTENT_PUBLICATION_VIDEO_NOT_READY");
  }
  const relatedProductIds = UUID_PATTERN.test(String(creation.product_id || ""))
    ? [String(creation.product_id).toLowerCase()]
    : [];
  return {
    expectedVersion,
    payload:{
      content_kind:contentKind,
      title:requiredText(body.title || creation.public_title || creation.title || item.title,"作品标题",120),
      body:requiredText(body.body || creation.public_body || item.story || item.desc,"作品说明",2000),
      cover_asset_ref:coverAssetRef,
      video_asset_ref:contentKind === "video" ? videoAssetRef : null,
      related_product_ids:relatedProductIds,
    },
  };
}

export function publicationPolicyText(input) {
  return [input?.payload?.title,input?.payload?.body].filter(Boolean).join("\n");
}

export function publicationStatusForDecision(decision) {
  if (decision === "block") {
    throw publicError("内容命中平台禁止规则，请修改后再提交",422,"SENSITIVE_POLICY_BLOCKED");
  }
  return decision === "review" ? "pending_review" : "published";
}

export function encodeContentCursor(item) {
  if (!item?.published_at || !item?.id) return null;
  return Buffer.from(JSON.stringify({ at:item.published_at,id:item.id }),"utf8").toString("base64url");
}

export function decodeContentCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value),"base64url").toString("utf8"));
    const timestamp = new Date(parsed?.at);
    const id = requirePublicationId(parsed?.id);
    if (!Number.isFinite(timestamp.getTime())) throw new Error("invalid timestamp");
    return { at:timestamp.toISOString(),id };
  } catch {
    throw publicError("内容分页游标无效",400,"CONTENT_FEED_CURSOR_INVALID");
  }
}

export function paginateLocalContent(items,cursor,limit) {
  const sorted = [...(items || [])]
    .filter(item => item.publication_status === "published" && item.moderation_status === "active" && item.visibility === "public" && item.published_at)
    .sort((left,right) => String(right.published_at).localeCompare(String(left.published_at)) || String(right.id).localeCompare(String(left.id)));
  const filtered = cursor
    ? sorted.filter(item => String(item.published_at) < cursor.at || (String(item.published_at) === cursor.at && String(item.id) < cursor.id))
    : sorted;
  return filtered.slice(0,limit + 1);
}

export async function publicContentRecord(record) {
  const cover = await signAssetReference(record.cover_asset_ref);
  const video = record.video_asset_ref
    ? await signAssetReference(record.video_asset_ref)
    : null;
  const profile = record.profiles || {};
  return {
    id:record.id,
    kind:record.content_kind,
    title:record.public_title ?? record.title,
    body:record.public_body ?? record.body,
    cover_url:cover.imageUrl,
    cover_expires_at:cover.imageExpiresAt,
    video_url:video?.imageUrl || null,
    video_expires_at:video?.imageExpiresAt || null,
    author:{
      id:record.user_id ?? record.author_id,
      name:profile.display_name || record.author_name || "IDO 创作者",
      avatar_url:profile.avatar_url || record.author_avatar_url || null,
    },
    product:record.product || null,
    related_product_ids:record.related_product_ids || [],
    publication_version:Number(record.publication_version || 0),
    published_at:record.published_at,
    like_count:Number(record.like_count || 0),
    comment_count:Number(record.comment_count || 0),
    share_count:Number(record.share_count || 0),
    viewer_liked:Boolean(record.viewer_liked),
    viewer_saved:Boolean(record.viewer_saved),
    viewer_following:Boolean(record.viewer_following),
  };
}

export function publicationAppealRecord(record) {
  if (!record) return null;
  return {
    id:record.id,
    creation_id:record.creation_id,
    publication_version:Number(record.publication_version || 0),
    reason:record.reason,
    status:record.status,
    resolution_note:record.resolution_note || null,
    reviewed_at:record.reviewed_at || null,
    created_at:record.created_at,
    updated_at:record.updated_at,
  };
}

export function privatePublicationRecord(record,appeal=null) {
  return {
    id:record.id,
    title:record.public_title || record.title || "未命名作品",
    body:record.public_body || "",
    kind:record.content_kind || "product",
    creation_status:record.status || "draft",
    publication_status:record.publication_status || "private",
    publication_version:Number(record.publication_version || 0),
    policy_decision:record.publication_policy_decision || "allow",
    moderation_status:record.moderation_status || "active",
    review_note:record.publication_review_note || record.moderation_reason || null,
    publication_appeal:publicationAppealRecord(appeal),
    published_at:record.published_at || null,
    updated_at:record.updated_at,
  };
}
