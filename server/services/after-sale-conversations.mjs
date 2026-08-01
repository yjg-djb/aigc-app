import crypto from "node:crypto";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_AUDIENCES = new Set(["participants", "merchant_platform", "platform_internal"]);
const ATTACHMENT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

function publicError(message, statusCode = 400, code = "AFTER_SALE_MESSAGE_INVALID") {
  return Object.assign(new Error(message), { code, expose:true, statusCode });
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

function fingerprint(value) {
  return crypto.createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
}

export function normalizeAfterSaleMessageInput(input = {}, { requestId, role } = {}) {
  const body = String(input.body || "").trim();
  const audience = String(input.audience || "participants").trim();
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];
  if (!MESSAGE_AUDIENCES.has(audience)) {
    throw publicError("售后消息可见范围无效", 400, "AFTER_SALE_MESSAGE_AUDIENCE_INVALID");
  }
  if (role === "consumer" && audience !== "participants") {
    throw publicError("买家消息只能发送给售后参与方", 403, "AFTER_SALE_MESSAGE_AUDIENCE_INVALID");
  }
  if (role === "merchant" && audience === "platform_internal") {
    throw publicError("商家不能写入平台内部备注", 403, "AFTER_SALE_MESSAGE_AUDIENCE_INVALID");
  }
  if (body.length < 1 || body.length > 1000) {
    throw publicError("售后消息需为 1 至 1000 字", 400, "AFTER_SALE_MESSAGE_BODY_INVALID");
  }
  if (attachments.length > 3) {
    throw publicError("单条售后消息最多附带 3 张图片", 400, "AFTER_SALE_MESSAGE_ATTACHMENTS_INVALID");
  }
  const normalizedAttachments = attachments.map((item) => {
    const fileName = String(item?.file_name || "").trim();
    const mimeType = String(item?.mime_type || "").trim().toLowerCase();
    const storageKey = String(item?.storage_key || "").trim();
    const sizeBytes = Number(item?.size_bytes);
    if (
      fileName.length < 1
      || fileName.length > 120
      || !ATTACHMENT_MIME_TYPES.has(mimeType)
      || !Number.isInteger(sizeBytes)
      || sizeBytes < 1
      || sizeBytes > MAX_ATTACHMENT_BYTES
      || !storageKey.startsWith(`after-sales/${requestId}/`)
      || storageKey.length > 500
    ) {
      throw publicError(
        "售后附件仅支持单张不超过 5MB 的 JPG、PNG 或 WebP 图片",
        400,
        "AFTER_SALE_MESSAGE_ATTACHMENTS_INVALID",
      );
    }
    return {
      file_name:fileName,
      mime_type:mimeType,
      size_bytes:sizeBytes,
      storage_key:storageKey,
    };
  });
  return { audience, attachments:normalizedAttachments, body };
}

export function afterSaleMessageFingerprint(input) {
  return fingerprint({
    attachments:input.attachments || [],
    audience:String(input.audience || "participants"),
    body:String(input.body || "").trim(),
    requestId:String(input.requestId || ""),
    role:String(input.role || ""),
  });
}

export function encodeAfterSaleMessageCursor(record) {
  if (!record?.created_at || !record?.id) return null;
  return Buffer.from(
    JSON.stringify({ at:String(record.created_at), id:String(record.id) }),
    "utf8",
  ).toString("base64url");
}

export function decodeAfterSaleMessageCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), "base64url").toString("utf8"));
    const at = new Date(parsed?.at);
    const id = String(parsed?.id || "").trim().toLowerCase();
    if (!Number.isFinite(at.getTime()) || !UUID_PATTERN.test(id)) throw new Error("invalid cursor");
    return { at:at.toISOString(), id };
  } catch {
    throw publicError("售后消息分页游标无效", 400, "AFTER_SALE_MESSAGE_CURSOR_INVALID");
  }
}

export function visibleAfterSaleMessage(message, role) {
  if (role === "platform") return true;
  if (role === "merchant") return ["participants", "merchant_platform"].includes(message.audience);
  return message.audience === "participants";
}

export function assertLocalAfterSaleConversationAccess(db, requestId, {
  actorId,
  role,
  storeId = null,
}) {
  const request = (db.afterSaleRequests || []).find(item => item.id === requestId);
  if (!request) throw publicError("售后申请不存在或无权访问", 404, "AFTER_SALE_MESSAGE_NOT_FOUND");
  if (role === "consumer" && request.user_id !== actorId) {
    throw publicError("售后申请不存在或无权访问", 404, "AFTER_SALE_MESSAGE_NOT_FOUND");
  }
  if (role === "merchant" && request.store_id !== storeId) {
    throw publicError("售后申请不存在或无权访问", 404, "AFTER_SALE_MESSAGE_NOT_FOUND");
  }
  if (!["consumer", "merchant", "platform"].includes(role)) {
    throw publicError("售后消息角色无效", 403, "AFTER_SALE_MESSAGE_ROLE_INVALID");
  }
  return request;
}

export function findLocalAfterSaleMessageReplay(entries, actorId, idempotencyKey, requestId, requestFingerprint) {
  const existing = (entries || []).find(
    item => item.actor_id === actorId && item.idempotency_key === idempotencyKey,
  );
  if (!existing) return null;
  if (
    existing.request_id !== requestId
    || existing.request_fingerprint !== requestFingerprint
  ) {
    throw publicError(
      "同一售后消息幂等键不能用于不同内容",
      409,
      "AFTER_SALE_MESSAGE_IDEMPOTENCY_CONFLICT",
    );
  }
  return existing;
}

export function assertLocalAfterSaleMessageRate(messages, actorId, now = new Date().toISOString()) {
  const since = new Date(now).getTime() - 60_000;
  const recentCount = (messages || []).filter(item => (
    item.sender_id === actorId && new Date(item.created_at).getTime() > since
  )).length;
  if (recentCount >= 8) {
    throw publicError(
      "发送过于频繁，请稍后再试",
      429,
      "AFTER_SALE_MESSAGE_RATE_LIMITED",
    );
  }
}

export function paginateLocalAfterSaleMessages(messages, {
  actorId,
  cursor,
  limit,
  reads,
  requestId,
  role,
}) {
  const visible = (messages || [])
    .filter(item => item.request_id === requestId && visibleAfterSaleMessage(item, role))
    .sort((left, right) => (
      String(right.created_at).localeCompare(String(left.created_at))
      || String(right.id).localeCompare(String(left.id))
    ));
  const read = (reads || []).find(item => item.request_id === requestId && item.user_id === actorId);
  const unreadCount = visible.filter(item => {
    if (item.sender_id === actorId) return false;
    if (!read) return true;
    return (
      String(item.created_at) > String(read.last_read_at)
      || (
        String(item.created_at) === String(read.last_read_at)
        && String(item.id) > String(read.last_message_id)
      )
    );
  }).length;
  const page = visible
    .filter(item => !cursor || (
      String(item.created_at) < cursor.at
      || (String(item.created_at) === cursor.at && String(item.id) < cursor.id)
    ))
    .slice(0, limit + 1);
  return { items:page, unreadCount };
}

export function publicAfterSaleMessage(message) {
  const attachments = Array.isArray(message?.attachment_refs)
    ? message.attachment_refs
    : Array.isArray(message?.attachments) ? message.attachments : [];
  return {
    id:String(message.id),
    request_id:String(message.request_id),
    sender_role:String(message.sender_role),
    audience:String(message.audience),
    body:String(message.body || "").slice(0, 1000),
    attachments:attachments.map(item => ({
      file_name:String(item?.file_name || "售后图片").slice(0, 120),
      mime_type:String(item?.mime_type || ""),
      size_bytes:Number(item?.size_bytes || 0),
      available:false,
    })),
    created_at:String(message.created_at),
  };
}

export function markLocalAfterSaleConversationRead(db, {
  actorId,
  messageId,
  requestId,
  role,
}) {
  const message = (db.afterSaleMessages || []).find(item => (
    item.id === messageId
    && item.request_id === requestId
    && visibleAfterSaleMessage(item, role)
  ));
  if (!message) {
    throw publicError("售后消息不存在或无权访问", 404, "AFTER_SALE_MESSAGE_NOT_FOUND");
  }
  db.afterSaleMessageReads ||= [];
  const index = db.afterSaleMessageReads.findIndex(
    item => item.request_id === requestId && item.user_id === actorId,
  );
  const previous = index >= 0 ? db.afterSaleMessageReads[index] : null;
  const shouldAdvance = !previous
    || String(message.created_at) > String(previous.last_read_at)
    || (
      String(message.created_at) === String(previous.last_read_at)
      && String(message.id) > String(previous.last_message_id)
    );
  if (shouldAdvance) {
    const record = {
      request_id:requestId,
      user_id:actorId,
      last_read_at:message.created_at,
      last_message_id:message.id,
      updated_at:new Date().toISOString(),
    };
    if (index >= 0) db.afterSaleMessageReads[index] = record;
    else db.afterSaleMessageReads.push(record);
  }
  return paginateLocalAfterSaleMessages(db.afterSaleMessages, {
    actorId,
    cursor:null,
    limit:1,
    reads:db.afterSaleMessageReads,
    requestId,
    role,
  }).unreadCount;
}

export function normalizeAfterSaleConversationDatabaseError(error) {
  const message = String(error?.message || "");
  const mappings = [
    ["AFTER_SALE_MESSAGE_IDEMPOTENCY_CONFLICT", "同一售后消息幂等键不能用于不同内容", 409],
    ["AFTER_SALE_MESSAGE_NOT_FOUND", "售后申请不存在或无权访问", 404],
    ["AFTER_SALE_MESSAGE_AUDIENCE_INVALID", "售后消息可见范围无效", 403],
    ["AFTER_SALE_MESSAGE_BODY_INVALID", "售后消息需为 1 至 1000 字", 400],
    ["AFTER_SALE_MESSAGE_ATTACHMENTS_INVALID", "售后附件格式或大小不符合要求", 400],
    ["AFTER_SALE_MESSAGE_RATE_LIMITED", "发送过于频繁，请稍后再试", 429],
  ];
  const match = mappings.find(([code]) => message.includes(code));
  if (match) return publicError(match[1], match[2], match[0]);
  if (
    /append_after_sale_message_idempotent|list_after_sale_conversation|mark_after_sale_conversation_read|after_sale_messages/i.test(message)
    && /does not exist|schema cache|PGRST202|PGRST205/i.test(message)
  ) {
    return publicError(
      "售后沟通服务正在升级，请稍后再试",
      503,
      "AFTER_SALE_CONVERSATION_SCHEMA_UNAVAILABLE",
    );
  }
  return error;
}
