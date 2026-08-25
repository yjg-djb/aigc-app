import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicContent, PublicContentFeedPage, PublicContentKind } from "./publicContentTypes.ts";

type UnknownRecord = Record<string, unknown>;

function invalid(path: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_PUBLIC_CONTENT_RESPONSE",
    message: "公开作品服务返回的数据格式无效。",
    details: { path },
  });
}

function record(value: unknown, path: string): UnknownRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid(path);
  return value as UnknownRecord;
}

function array(value: unknown, path: string): readonly unknown[] {
  return Array.isArray(value) ? value : invalid(path);
}

function text(value: unknown, path: string): string {
  return typeof value === "string" ? value : invalid(path);
}

function nonEmptyText(value: unknown, path: string): string {
  const parsed = text(value, path).trim();
  return parsed ? parsed : invalid(path);
}

function nullableText(value: unknown, path: string): string | null {
  return value === null ? null : text(value, path);
}

function integer(value: unknown, path: string, minimum = 0): number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum ? value : invalid(path);
}

function booleanValue(value: unknown, path: string): boolean {
  return typeof value === "boolean" ? value : invalid(path);
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : invalid(path);
}

function dateText(value: unknown, path: string): string {
  const parsed = nonEmptyText(value, path);
  return Number.isFinite(new Date(parsed).getTime()) ? parsed : invalid(path);
}

export function decodePublicContent(value: unknown, path = "content"): PublicContent {
  const source = record(value, path);
  const author = record(source.author, `${path}.author`);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    kind: enumValue<PublicContentKind>(source.kind, ["product", "scene", "video"], `${path}.kind`),
    title: nonEmptyText(source.title, `${path}.title`),
    body: text(source.body, `${path}.body`),
    coverUrl: nullableText(source.cover_url, `${path}.cover_url`),
    videoUrl: nullableText(source.video_url, `${path}.video_url`),
    author: {
      id: nonEmptyText(author.id, `${path}.author.id`),
      name: nonEmptyText(author.name, `${path}.author.name`),
      avatarUrl: nullableText(author.avatar_url, `${path}.author.avatar_url`),
    },
    relatedProductIds: array(source.related_product_ids, `${path}.related_product_ids`)
      .map((item, index) => nonEmptyText(item, `${path}.related_product_ids[${index}]`)),
    publicationVersion: integer(source.publication_version, `${path}.publication_version`),
    publishedAt: dateText(source.published_at, `${path}.published_at`),
    metrics: {
      likes: integer(source.like_count, `${path}.like_count`),
      comments: integer(source.comment_count, `${path}.comment_count`),
      shares: integer(source.share_count, `${path}.share_count`),
    },
    viewer: {
      liked: booleanValue(source.viewer_liked, `${path}.viewer_liked`),
      saved: booleanValue(source.viewer_saved, `${path}.viewer_saved`),
      followingAuthor: booleanValue(source.viewer_following, `${path}.viewer_following`),
    },
  };
}

export function decodePublicContentFeed(value: unknown): PublicContentFeedPage {
  const source = record(value, "contentFeed");
  return {
    items: array(source.items, "contentFeed.items")
      .map((item, index) => decodePublicContent(item, `contentFeed.items[${index}]`)),
    nextCursor: source.next_cursor === undefined ? null : nullableText(source.next_cursor, "contentFeed.next_cursor"),
  };
}
