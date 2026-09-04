import { MobileApiError } from "../../platform/network/apiError.ts";
import type { OwnedContentKind, OwnedContentPublication, OwnedContentPublicationPage, OwnedPublicationStatus } from "./ownedContentTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const KINDS = new Set<OwnedContentKind>(["design", "product", "scene", "video"]);
const STATUSES = new Set<OwnedPublicationStatus>(["draft", "pending_review", "published", "rejected", "deleted"]);

function protocol(message: string, details?: unknown): MobileApiError {
  return new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_RESPONSE_INVALID", message, details });
}

function record(value: unknown, path: string): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw protocol(`${path} 格式无效。`);
  return value as Readonly<Record<string, unknown>>;
}

function uuid(value: unknown, path: string): string {
  const result = String(value ?? "").trim().toLowerCase();
  if (!UUID.test(result)) throw protocol(`${path} 标识无效。`);
  return result;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string") throw protocol(`${path} 文本无效。`);
  return value;
}

function nullableText(value: unknown, path: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  return text(value, path);
}

function timestamp(value: unknown, path: string): string {
  const raw = text(value, path);
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) throw protocol(`${path} 时间无效。`);
  return parsed.toISOString();
}

function optionalTimestamp(value: unknown, path: string): string | null {
  return value === null || value === undefined ? null : timestamp(value, path);
}

function integer(value: unknown, path: string): number {
  const result = Number(value);
  if (!Number.isInteger(result) || result < 0) throw protocol(`${path} 版本无效。`);
  return result;
}

export function decodeOwnedContentPublication(value: unknown, path = "publication"): OwnedContentPublication {
  const source = record(value, path);
  const kind = text(source.kind ?? source.content_kind, `${path}.kind`) as OwnedContentKind;
  const publicationStatus = text(source.publication_status, `${path}.publication_status`) as OwnedPublicationStatus;
  const moderationStatus = text(source.moderation_status, `${path}.moderation_status`);
  const visibility = text(source.visibility, `${path}.visibility`);
  const policyDecision = text(source.policy_decision ?? source.publication_policy_decision, `${path}.policy_decision`);
  if (!KINDS.has(kind)) throw protocol(`${path}.kind 不受支持。`, { kind });
  if (!STATUSES.has(publicationStatus)) throw protocol(`${path}.publication_status 不受支持。`, { publicationStatus });
  if (!["active", "reviewing", "hidden"].includes(moderationStatus)) throw protocol(`${path}.moderation_status 不受支持。`, { moderationStatus });
  if (!["private", "public"].includes(visibility)) throw protocol(`${path}.visibility 不受支持。`, { visibility });
  if (!["allow", "review", "block"].includes(policyDecision)) throw protocol(`${path}.policy_decision 不受支持。`, { policyDecision });
  const related = source.related_product_ids;
  if (!Array.isArray(related)) throw protocol(`${path}.related_product_ids 格式无效。`);
  return {
    id: uuid(source.id, `${path}.id`),
    title: text(source.title, `${path}.title`),
    body: text(source.body, `${path}.body`),
    kind,
    creationStatus: text(source.creation_status, `${path}.creation_status`),
    publicationStatus,
    moderationStatus: moderationStatus as OwnedContentPublication["moderationStatus"],
    visibility: visibility as OwnedContentPublication["visibility"],
    publicationVersion: integer(source.publication_version, `${path}.publication_version`),
    policyDecision: policyDecision as OwnedContentPublication["policyDecision"],
    reviewNote: nullableText(source.review_note, `${path}.review_note`),
    coverAssetRef: nullableText(source.cover_asset_ref, `${path}.cover_asset_ref`),
    videoAssetRef: nullableText(source.video_asset_ref, `${path}.video_asset_ref`),
    relatedProductIds: related.map((item, index) => uuid(item, `${path}.related_product_ids[${index}]`)),
    publishedAt: optionalTimestamp(source.published_at, `${path}.published_at`),
    createdAt: timestamp(source.created_at, `${path}.created_at`),
    updatedAt: timestamp(source.updated_at, `${path}.updated_at`),
  };
}

export function decodeOwnedContentPublicationPage(value: unknown): OwnedContentPublicationPage {
  const source = record(value, "publicationPage");
  if (!Array.isArray(source.items)) throw protocol("publicationPage.items 格式无效。");
  const nextCursor = nullableText(source.next_cursor, "publicationPage.next_cursor");
  if (nextCursor !== null && (nextCursor.length > 4096 || !/^[A-Za-z0-9_-]+$/u.test(nextCursor))) {
    throw protocol("publicationPage.next_cursor 格式无效。");
  }
  const items=source.items.map((item, index) => decodeOwnedContentPublication(item, `publicationPage.items[${index}]`));
  if(new Set(items.map(item=>item.id)).size!==items.length)throw protocol("个人作品分页不能包含重复项目。");
  return {items,nextCursor};
}
