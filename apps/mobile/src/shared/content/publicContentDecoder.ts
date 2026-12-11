import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  PublicContent,
  PublicContentComment,
  PublicContentCommentPage,
  PublicContentCommentState,
  PublicContentFeedPage,
  PublicContentKind,
} from "./publicContentTypes.ts";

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
    ...(source.ai_generated === undefined ? {} : { aiGenerated: booleanValue(source.ai_generated, `${path}.ai_generated`) }),
    kind: enumValue<PublicContentKind>(source.kind, ["product", "scene", "video"], `${path}.kind`),
    title: nonEmptyText(source.title, `${path}.title`),
    body: text(source.body, `${path}.body`),
    coverUrl: nullableText(source.cover_url, `${path}.cover_url`),
    videoUrl: nullableText(source.video_url, `${path}.video_url`),
    author: {
      id: nonEmptyText(author.id, `${path}.author.id`),
      name: nonEmptyText(author.name, `${path}.author.name`),
      avatarUrl: nullableText(author.avatar_url, `${path}.author.avatar_url`),
      // Older servers omit it: the author then opens as a creator, as before.
      storeId: author.store_id === undefined ? null : nullableText(author.store_id, `${path}.author.store_id`),
    },
    relatedProductIds: array(source.related_product_ids, `${path}.related_product_ids`)
      .map((item, index) => nonEmptyText(item, `${path}.related_product_ids[${index}]`)),
    publicationVersion: integer(source.publication_version, `${path}.publication_version`),
    publishedAt: dateText(source.published_at, `${path}.published_at`),
    ...(source.recommendation === undefined ? {} : { recommendation: decodeRecommendation(source.recommendation,path) }),
    metrics: {
      likes: integer(source.like_count, `${path}.like_count`),
      // Older servers omit this aggregate; unknown must never masquerade as zero.
      saves: source.save_count === undefined ? null : integer(source.save_count, `${path}.save_count`),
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

export function decodePublicContentComment(value: unknown, path = "comment"): PublicContentComment {
  const source = record(value, path);
  const author = record(source.author, `${path}.author`);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    creationId: nonEmptyText(source.creation_id, `${path}.creation_id`),
    parentId: nullableText(source.parent_id, `${path}.parent_id`),
    author: {
      id: text(author.id, `${path}.author.id`),
      name: nonEmptyText(author.name, `${path}.author.name`),
      avatarUrl: nullableText(author.avatar_url, `${path}.author.avatar_url`),
    },
    body: nonEmptyText(source.body, `${path}.body`),
    moderationStatus: nonEmptyText(source.moderation_status, `${path}.moderation_status`),
    presentationState: enumValue<PublicContentCommentState>(
      source.presentation_state,
      ["active", "reviewing", "hidden", "deleted"],
      `${path}.presentation_state`,
    ),
    viewerCanDelete: booleanValue(source.viewer_can_delete, `${path}.viewer_can_delete`),
    createdAt: dateText(source.created_at, `${path}.created_at`),
  };
}

export function decodePublicContentComments(value: unknown): PublicContentCommentPage {
  const source = record(value, "comments");
  return {
    items: array(source.items, "comments.items")
      .map((item, index) => decodePublicContentComment(item, `comments.items[${index}]`)),
    nextCursor: source.next_cursor === undefined ? null : nullableText(source.next_cursor, "comments.next_cursor"),
  };
}

export function decodeContentActiveReceipt(value: unknown): boolean {
  return booleanValue(record(value, "interaction").active, "interaction.active");
}

export function decodeContentShareReceipt(value: unknown, expectedChannel: string): boolean {
  const receipt = record(value, "share");
  if (receipt.channel !== expectedChannel) invalid("share.channel");
  return booleanValue(receipt.recorded, "share.recorded");
}

export function decodeContentReactionReceipt(value: unknown, expectedKind: "like" | "save"): boolean {
  const source = record(value, "reaction");
  if (source.kind !== expectedKind) invalid("reaction.kind");
  return booleanValue(source.active, "reaction.active");
}

export function decodeDeletedContentComment(value: unknown, expectedCommentId: string): string {
  const source = record(value, "deletedComment");
  const id = nonEmptyText(source.id, "deletedComment.id");
  if (id !== expectedCommentId || source.status !== "deleted") invalid("deletedComment.status");
  return id;
}

function decodeRecommendation(value:unknown,path:string): NonNullable<PublicContent["recommendation"]> {
 const item=record(value,`${path}.recommendation`),id=nonEmptyText(item.session_id,`${path}.recommendation.session_id`);
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id))return invalid(`${path}.recommendation.session_id`);
 return {sessionId:id,tracking:booleanValue(item.tracking,`${path}.recommendation.tracking`)};
}
