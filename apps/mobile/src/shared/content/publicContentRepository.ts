import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
import { rememberContentPreview } from "./contentPreviews.ts";
import {
  decodeContentActiveReceipt,
  decodeContentReactionReceipt,
  decodeDeletedContentComment,
  decodePublicContent,
  decodePublicContentComment,
  decodePublicContentComments,
  decodePublicContentFeed,
} from "./publicContentDecoder.ts";
import type {
  PublicContent,
  PublicContentComment,
  PublicContentCommentPage,
  PublicContentAuthorityRead,
  PublicContentAuthorityScope,
  PublicContentFeedPage,
  PublicContentMutationReceipt,
  PublicContentPresentationRead,
  PublicContentPresentationScope,
} from "./publicContentTypes.ts";

const CONTENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type PublicContentFeedInput = {
  readonly cursor?: string | null;
  readonly limit?: number;
};

export type CreatePublicContentRepositoryOptions = {
  readonly publicAssetOrigin?: string;
};

export type ContentReportCategory =
  | "illegal"
  | "abuse"
  | "infringement"
  | "spam"
  | "privacy"
  | "misleading"
  | "harassment"
  | "hate"
  | "violence"
  | "nudity"
  | "fraud"
  | "other";

export type SubmitContentReportInput = {
  readonly resourceType: "creation" | "comment";
  readonly resourceId: string;
  readonly category: ContentReportCategory;
  readonly details?: string;
  readonly idempotencyKey: string;
};

export type ContentShareChannel = "wechat" | "poster" | "link" | "download" | "copy_link" | "weibo" | "system_share";

export interface PublicContentRepository {
  listRecommended(input?: PublicContentFeedInput): Promise<PublicContentPresentationRead<PublicContentFeedPage>>;
  listFollowing(input?: PublicContentFeedInput): Promise<PublicContentPresentationRead<PublicContentFeedPage>>;
  listSaved(input?: PublicContentFeedInput): Promise<PublicContentAuthorityRead<PublicContentFeedPage>>;
  getContent(contentId: string): Promise<PublicContentPresentationRead<PublicContent>>;
  getContentAuthority(contentId: string): Promise<PublicContentAuthorityRead<PublicContent>>;
  listComments(contentId: string, input?: PublicContentFeedInput): Promise<PublicContentPresentationRead<PublicContentCommentPage>>;
  listCommentsAuthority(contentId: string, input?: PublicContentFeedInput): Promise<PublicContentAuthorityRead<PublicContentCommentPage>>;
  setFollow(creatorId: string, active: boolean, idempotencyKey: string): Promise<PublicContentMutationReceipt<boolean>>;
  setReaction(contentId: string, kind: "like" | "save", active: boolean, idempotencyKey: string): Promise<PublicContentMutationReceipt<boolean>>;
  createComment(contentId: string, body: string, parentId: string | null, idempotencyKey: string): Promise<PublicContentMutationReceipt<PublicContentComment>>;
  deleteComment(commentId: string, idempotencyKey: string): Promise<PublicContentMutationReceipt<string>>;
  recordShare(contentId: string, channel: ContentShareChannel, idempotencyKey: string): Promise<{ readonly recorded: boolean; readonly channel: ContentShareChannel }>;
  submitReport(input: SubmitContentReportInput): Promise<{ readonly accepted: boolean; readonly requestId: string | null }>;
}

function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function normalizedContentId(value: string): string {
  const id = value.trim().toLowerCase();
  if (!CONTENT_ID.test(id)) throw configurationError("INVALID_CONTENT_ID", "作品标识无效。");
  return id;
}

function normalizedLimit(value: number | undefined): number {
  const limit = value ?? 10;
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) {
    throw configurationError("INVALID_CONTENT_FEED_LIMIT", "内容流分页数量必须是 1 到 30 之间的整数。");
  }
  return limit;
}

function normalizedIdempotencyKey(value: string): string {
  return normalizedContentId(value);
}

function normalizedCommentBody(value: string): string {
  const body = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (!body || body.length > 1_000) throw configurationError("INVALID_CONTENT_COMMENT", "评论必须为 1 到 1000 个字符。");
  return body;
}

function decodedWithTrace<T>(decode: (value: unknown) => T, payload: unknown, traceId: string | null): T {
  try {
    return decode(payload);
  } catch (error) {
    if (isMobileApiError(error) && error.traceId === null && traceId !== null) {
      throw new MobileApiError({
        kind: error.kind,
        code: error.code,
        message: error.message,
        status: error.status,
        traceId,
        retryable: error.retryable,
        details: error.details,
        cause: error,
      });
    }
    throw error;
  }
}

async function verifiedMutation<T>(
  client: MobileApiClient,
  path: string,
  options: MobileApiRequestOptions,
  idempotencyKeyInput: string,
  expectedStatus: 200 | 201,
  decode: (value: unknown) => T,
): Promise<PublicContentMutationReceipt<T>> {
  const idempotencyKey = normalizedIdempotencyKey(idempotencyKeyInput);
  const response = await client.requestWithMetadata<unknown>(path, { ...options, idempotencyKey });
  if (
    response.status !== expectedStatus
    || response.idempotencyKey !== idempotencyKey
    || response.idempotencyReplayed === null
    || response.requestId === null
  ) {
    throw new MobileApiError({
      kind: "protocol",
      code: "CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      message: "互动写入的状态与幂等回执不一致，当前结果尚未确认。",
      status: response.status,
      traceId: response.traceId,
      details: {
        expectedKey: idempotencyKey,
        receivedKey: response.idempotencyKey,
        replayed: response.idempotencyReplayed,
        expectedStatus,
        requestId: response.requestId,
      },
    });
  }
  return {
    value: decodedWithTrace(decode, response.data, response.traceId),
    idempotencyKey,
    replayed: response.idempotencyReplayed,
    requestId: response.requestId,
    traceId: response.traceId,
  };
}

async function verifiedAuthorityRead<T>(
  client: MobileApiClient,
  path: string,
  scope: PublicContentAuthorityScope,
  decode: (value: unknown) => T,
): Promise<PublicContentAuthorityRead<T>> {
  const response = await client.requestWithMetadata<unknown>(path, { auth: "required" });
  if (response.status !== 200 || response.requestId === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_AUTHORITY_METADATA_INVALID",
      message: "社区权威读取缺少可验证的服务端元数据。",
      status: response.status,
      traceId: response.traceId,
      details: { expectedStatus: 200, requestId: response.requestId, scope },
    });
  }
  return {
    value: decodedWithTrace(decode, response.data, response.traceId),
    scope,
    clientRequestId: response.clientRequestId,
    requestId: response.requestId,
    traceId: response.traceId,
  };
}

async function verifiedPresentationRead<T>(
  client: MobileApiClient,
  path: string,
  scope: PublicContentPresentationScope,
  decode: (value: unknown) => T,
): Promise<PublicContentPresentationRead<T>> {
  const response = await client.requestWithMetadata<unknown>(path, { auth: "optional" });
  if (response.status !== 200 || response.requestId === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_PRESENTATION_METADATA_INVALID",
      message: "公开内容读取缺少可验证的服务端元数据。",
      status: response.status,
      traceId: response.traceId,
      details: { expectedStatus: 200, requestId: response.requestId, scope },
    });
  }
  return {
    value: decodedWithTrace(decode, response.data, response.traceId),
    auth: "optional",
    scope,
    clientRequestId: response.clientRequestId,
    requestId: response.requestId,
    traceId: response.traceId,
  };
}

type PublicContentTargetMismatchCode =
  | "PUBLIC_CONTENT_AUTHORITY_TARGET_MISMATCH"
  | "PUBLIC_CONTENT_PRESENTATION_TARGET_MISMATCH";

function validatedContentTarget(
  content: PublicContent,
  contentId: string,
  code: PublicContentTargetMismatchCode = "PUBLIC_CONTENT_AUTHORITY_TARGET_MISMATCH",
): PublicContent {
  if (content.id !== contentId) {
    throw new MobileApiError({
      kind: "protocol",
      code,
      message: "作品读取结果与请求目标不一致。",
      details: { expectedContentId: contentId, receivedContentId: content.id },
    });
  }
  return content;
}

function validatedCommentPage(
  page: PublicContentCommentPage,
  contentId: string,
  limit: number,
  requestedCursor: string | null,
  targetMismatchCode: PublicContentTargetMismatchCode = "PUBLIC_CONTENT_AUTHORITY_TARGET_MISMATCH",
): PublicContentCommentPage {
  const seen = new Set<string>();
  for (const comment of page.items) {
    if (comment.creationId !== contentId) {
      throw new MobileApiError({
        kind: "protocol",
        code: targetMismatchCode,
        message: "评论读取结果包含其他作品的数据。",
        details: { expectedContentId: contentId, receivedContentId: comment.creationId, commentId: comment.id },
      });
    }
    if (seen.has(comment.id)) {
      throw new MobileApiError({
        kind: "protocol",
        code: "PUBLIC_CONTENT_COMMENT_PAGE_INVALID",
        message: "评论读取结果包含重复记录。",
        details: { commentId: comment.id },
      });
    }
    seen.add(comment.id);
  }
  if (page.items.length > limit || (requestedCursor !== null && page.nextCursor === requestedCursor)) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_COMMENT_PAGE_INVALID",
      message: "评论分页结果超出请求边界或游标没有推进。",
      details: { requestedLimit: limit, receivedCount: page.items.length, requestedCursor, nextCursor: page.nextCursor },
    });
  }
  return page;
}

function validatedFeedPage(
  page: PublicContentFeedPage,
  limit: number,
  requestedCursor: string | null,
): PublicContentFeedPage {
  const ids = page.items.map((item) => item.id);
  const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (
    page.items.length > limit
    || duplicateIds.length > 0
    || (requestedCursor !== null && page.nextCursor === requestedCursor)
  ) {
    throw new MobileApiError({
      kind: "protocol",
      code: "PUBLIC_CONTENT_FEED_PAGE_INVALID",
      message: "内容流分页结果超出请求边界、包含重复作品或游标没有推进。",
      details: {
        requestedLimit: limit,
        receivedCount: page.items.length,
        duplicateIds,
        requestedCursor,
        nextCursor: page.nextCursor,
      },
    });
  }
  return page;
}

function normalizeContentAssets(content: PublicContent, origin: string | null): PublicContent {
  const normalized = {
    ...content,
    coverUrl: normalizePublicAssetUrl(content.coverUrl, origin),
    videoUrl: normalizePublicAssetUrl(content.videoUrl, origin),
    author: {
      ...content.author,
      avatarUrl: normalizePublicAssetUrl(content.author.avatarUrl, origin),
    },
  };
  rememberContentPreview(normalized);
  return normalized;
}

export function createPublicContentRepository(
  client: MobileApiClient,
  options: CreatePublicContentRepositoryOptions = {},
): PublicContentRepository {
  const publicAssetOrigin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  const listFeed = async (feed: "recommend" | "following", input: PublicContentFeedInput): Promise<PublicContentPresentationRead<PublicContentFeedPage>> => {
    const limit = normalizedLimit(input.limit);
    const cursor = input.cursor ?? null;
    const parameters = new URLSearchParams({ feed, limit: String(limit) });
    if (input.cursor) parameters.set("cursor", input.cursor);
    const read = await verifiedPresentationRead(
      client,
      `/api/content/feed?${parameters.toString()}`,
      feed === "recommend" ? "public-content-feed-recommend" : "public-content-feed-following",
      (payload) => validatedFeedPage(decodePublicContentFeed(payload), limit, cursor),
    );
    return { ...read, value: { ...read.value, items: read.value.items.map((item) => normalizeContentAssets(item, publicAssetOrigin)) } };
  };
  return {
    async listRecommended(input = {}) {
      return listFeed("recommend", input);
    },

    async listFollowing(input = {}) {
      return listFeed("following", input);
    },

    async listSaved(input = {}) {
      const limit = normalizedLimit(input.limit);
      const cursor = input.cursor ?? null;
      const parameters = new URLSearchParams({ limit: String(limit) });
      if (cursor) parameters.set("cursor", cursor);
      const read = await verifiedAuthorityRead(
        client,
        `/api/content/saves?${parameters.toString()}`,
        "content-saves",
        (payload) => validatedFeedPage(decodePublicContentFeed(payload), limit, cursor),
      );
      return { ...read, value: { ...read.value, items: read.value.items.map((item) => normalizeContentAssets(item, publicAssetOrigin)) } };
    },

    async getContent(contentIdInput) {
      const contentId = normalizedContentId(contentIdInput);
      const read = await verifiedPresentationRead(
        client,
        `/api/content/creations/${encodeURIComponent(contentId)}`,
        "public-content-detail",
        (payload) => validatedContentTarget(decodePublicContent(payload), contentId, "PUBLIC_CONTENT_PRESENTATION_TARGET_MISMATCH"),
      );
      return { ...read, value: normalizeContentAssets(read.value, publicAssetOrigin) };
    },

    async getContentAuthority(contentIdInput) {
      const contentId = normalizedContentId(contentIdInput);
      const read = await verifiedAuthorityRead(
        client,
        `/api/content/creations/${encodeURIComponent(contentId)}`,
        "content-detail",
        (payload) => validatedContentTarget(decodePublicContent(payload), contentId),
      );
      return { ...read, value: normalizeContentAssets(read.value, publicAssetOrigin) };
    },

    async listComments(contentIdInput, input = {}) {
      const contentId = normalizedContentId(contentIdInput);
      const limit = normalizedLimit(input.limit);
      const cursor = input.cursor ?? null;
      const parameters = new URLSearchParams({ limit: String(limit) });
      if (input.cursor) parameters.set("cursor", input.cursor);
      const read = await verifiedPresentationRead(
        client,
        `/api/content/creations/${encodeURIComponent(contentId)}/comments?${parameters.toString()}`,
        "public-content-comments",
        (payload) => validatedCommentPage(decodePublicContentComments(payload), contentId, limit, cursor, "PUBLIC_CONTENT_PRESENTATION_TARGET_MISMATCH"),
      );
      return { ...read, value: { ...read.value, items: read.value.items.map((comment) => normalizeCommentAssets(comment, publicAssetOrigin)) } };
    },

    async listCommentsAuthority(contentIdInput, input = {}) {
      const contentId = normalizedContentId(contentIdInput);
      const limit = normalizedLimit(input.limit);
      const cursor = input.cursor ?? null;
      const parameters = new URLSearchParams({ limit: String(limit) });
      if (cursor) parameters.set("cursor", cursor);
      const read = await verifiedAuthorityRead(
        client,
        `/api/content/creations/${encodeURIComponent(contentId)}/comments?${parameters.toString()}`,
        "content-comments",
        (payload) => validatedCommentPage(decodePublicContentComments(payload), contentId, limit, cursor),
      );
      return {
        ...read,
        value: {
          ...read.value,
          items: read.value.items.map((comment) => normalizeCommentAssets(comment, publicAssetOrigin)),
        },
      };
    },

    async setFollow(creatorIdInput, active, idempotencyKeyInput) {
      const creatorId = normalizedContentId(creatorIdInput);
      const idempotencyKey = normalizedIdempotencyKey(idempotencyKeyInput);
      return verifiedMutation(client, `/api/content/creators/${encodeURIComponent(creatorId)}/follow`, {
        method: "PUT", auth: "required", body: { active, idempotency_key: idempotencyKey },
      }, idempotencyKey, 200, decodeContentActiveReceipt);
    },

    async setReaction(contentIdInput, kind, active, idempotencyKeyInput) {
      const contentId = normalizedContentId(contentIdInput);
      const idempotencyKey = normalizedIdempotencyKey(idempotencyKeyInput);
      return verifiedMutation(client, `/api/content/creations/${encodeURIComponent(contentId)}/reactions/${kind}`, {
        method: "PUT", auth: "required", body: { active, idempotency_key: idempotencyKey },
      }, idempotencyKey, 200, (value) => decodeContentReactionReceipt(value, kind));
    },

    async createComment(contentIdInput, bodyInput, parentIdInput, idempotencyKeyInput) {
      const contentId = normalizedContentId(contentIdInput);
      const parentId = parentIdInput ? normalizedContentId(parentIdInput) : null;
      const idempotencyKey = normalizedIdempotencyKey(idempotencyKeyInput);
      const receipt = await verifiedMutation(client, `/api/content/creations/${encodeURIComponent(contentId)}/comments`, {
        method: "POST",
        auth: "required",
        body: { body: normalizedCommentBody(bodyInput), parent_id: parentId, idempotency_key: idempotencyKey },
      }, idempotencyKey, 201, decodePublicContentComment);
      return { ...receipt, value: normalizeCommentAssets(receipt.value, publicAssetOrigin) };
    },

    async deleteComment(commentIdInput, idempotencyKeyInput) {
      const commentId = normalizedContentId(commentIdInput);
      const idempotencyKey = normalizedIdempotencyKey(idempotencyKeyInput);
      return verifiedMutation(client, `/api/content/comments/${encodeURIComponent(commentId)}`, {
        method: "DELETE", auth: "required", body: { idempotency_key: idempotencyKey },
      }, idempotencyKey, 200, (value) => decodeDeletedContentComment(value, commentId));
    },

    async recordShare(contentIdInput, channel, idempotencyKeyInput) {
      const contentId = normalizedContentId(contentIdInput);
      const idempotencyKey = normalizedIdempotencyKey(idempotencyKeyInput);
      const response = await client.requestWithMetadata<unknown>(`/api/content/creations/${encodeURIComponent(contentId)}/shares`, {
        method: "POST",
        auth: "required",
        body: { channel, idempotency_key: idempotencyKey },
      });
      if (response.status !== 201 && response.status !== 200) {
        throw new MobileApiError({
          kind: "protocol",
          code: "CONTENT_SHARE_STATUS_INVALID",
          message: "分享记录未确认，请稍后重试。",
          status: response.status,
          traceId: response.traceId,
        });
      }
      return { recorded: true, channel };
    },

    async submitReport(input) {
      const resourceId = normalizedContentId(input.resourceId);
      const idempotencyKey = normalizedIdempotencyKey(input.idempotencyKey);
      const details = (input.details ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim().slice(0, 500);
      const response = await client.requestWithMetadata<unknown>("/api/content/reports", {
        method: "POST",
        auth: "required",
        body: {
          resource_type: input.resourceType,
          resource_id: resourceId,
          category: input.category,
          details,
          idempotency_key: idempotencyKey,
        },
      });
      if (response.status !== 201 && response.status !== 200) {
        throw new MobileApiError({
          kind: "protocol",
          code: "CONTENT_REPORT_STATUS_INVALID",
          message: "举报提交结果未确认，请稍后重试。",
          status: response.status,
          traceId: response.traceId,
        });
      }
      return { accepted: true, requestId: response.requestId };
    },
  };
}

function normalizeCommentAssets(comment: PublicContentComment, origin: string | null): PublicContentComment {
  return {
    ...comment,
    author: {
      ...comment.author,
      avatarUrl: normalizePublicAssetUrl(comment.author.avatarUrl, origin),
    },
  };
}
