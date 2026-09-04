import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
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
  PublicContentFeedPage,
  PublicContentMutationReceipt,
} from "./publicContentTypes.ts";

const CONTENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type PublicContentFeedInput = {
  readonly cursor?: string | null;
  readonly limit?: number;
};

export type CreatePublicContentRepositoryOptions = {
  readonly publicAssetOrigin?: string;
};

export interface PublicContentRepository {
  listRecommended(input?: PublicContentFeedInput): Promise<PublicContentFeedPage>;
  listFollowing(input?: PublicContentFeedInput): Promise<PublicContentFeedPage>;
  getContent(contentId: string): Promise<PublicContent>;
  listComments(contentId: string, input?: PublicContentFeedInput): Promise<PublicContentCommentPage>;
  setFollow(creatorId: string, active: boolean, idempotencyKey: string): Promise<PublicContentMutationReceipt<boolean>>;
  setReaction(contentId: string, kind: "like" | "save", active: boolean, idempotencyKey: string): Promise<PublicContentMutationReceipt<boolean>>;
  createComment(contentId: string, body: string, parentId: string | null, idempotencyKey: string): Promise<PublicContentMutationReceipt<PublicContentComment>>;
  deleteComment(commentId: string, idempotencyKey: string): Promise<PublicContentMutationReceipt<string>>;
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
    value: decode(response.data),
    idempotencyKey,
    replayed: response.idempotencyReplayed,
    requestId: response.requestId,
    traceId: response.traceId,
  };
}

function normalizeContentAssets(content: PublicContent, origin: string | null): PublicContent {
  return {
    ...content,
    coverUrl: normalizePublicAssetUrl(content.coverUrl, origin),
    videoUrl: normalizePublicAssetUrl(content.videoUrl, origin),
    author: {
      ...content.author,
      avatarUrl: normalizePublicAssetUrl(content.author.avatarUrl, origin),
    },
  };
}

export function createPublicContentRepository(
  client: MobileApiClient,
  options: CreatePublicContentRepositoryOptions = {},
): PublicContentRepository {
  const publicAssetOrigin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  const listFeed = async (feed: "recommend" | "following", input: PublicContentFeedInput): Promise<PublicContentFeedPage> => {
    const parameters = new URLSearchParams({ feed, limit: String(normalizedLimit(input.limit)) });
    if (input.cursor) parameters.set("cursor", input.cursor);
    const payload = await client.request<unknown>(`/api/content/feed?${parameters.toString()}`, { auth: "optional" });
    const page = decodePublicContentFeed(payload);
    return { ...page, items: page.items.map((item) => normalizeContentAssets(item, publicAssetOrigin)) };
  };
  return {
    async listRecommended(input = {}) {
      return listFeed("recommend", input);
    },

    async listFollowing(input = {}) {
      return listFeed("following", input);
    },

    async getContent(contentIdInput) {
      const contentId = normalizedContentId(contentIdInput);
      const payload = await client.request<unknown>(`/api/content/creations/${encodeURIComponent(contentId)}`, { auth: "optional" });
      return normalizeContentAssets(decodePublicContent(payload), publicAssetOrigin);
    },

    async listComments(contentIdInput, input = {}) {
      const contentId = normalizedContentId(contentIdInput);
      const parameters = new URLSearchParams({ limit: String(normalizedLimit(input.limit)) });
      if (input.cursor) parameters.set("cursor", input.cursor);
      const page = decodePublicContentComments(await client.request<unknown>(
        `/api/content/creations/${encodeURIComponent(contentId)}/comments?${parameters.toString()}`,
        { auth: "optional" },
      ));
      return { ...page,items:page.items.map((comment) => normalizeCommentAssets(comment, publicAssetOrigin)) };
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
