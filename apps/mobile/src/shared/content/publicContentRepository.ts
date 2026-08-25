import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";
import { decodePublicContent, decodePublicContentFeed } from "./publicContentDecoder.ts";
import type { PublicContent, PublicContentFeedPage } from "./publicContentTypes.ts";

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
  getContent(contentId: string): Promise<PublicContent>;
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
  return {
    async listRecommended(input = {}) {
      const parameters = new URLSearchParams({ feed: "recommend", limit: String(normalizedLimit(input.limit)) });
      if (input.cursor) parameters.set("cursor", input.cursor);
      const payload = await client.request<unknown>(`/api/content/feed?${parameters.toString()}`, { auth: "optional" });
      const page = decodePublicContentFeed(payload);
      return { ...page, items: page.items.map((item) => normalizeContentAssets(item, publicAssetOrigin)) };
    },

    async getContent(contentIdInput) {
      const contentId = normalizedContentId(contentIdInput);
      const payload = await client.request<unknown>(`/api/content/creations/${encodeURIComponent(contentId)}`, { auth: "optional" });
      return normalizeContentAssets(decodePublicContent(payload), publicAssetOrigin);
    },
  };
}
