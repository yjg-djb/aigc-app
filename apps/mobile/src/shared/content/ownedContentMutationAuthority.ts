import { MobileApiError } from "../../platform/network/apiError.ts";
import { contentMutationFingerprint } from "./contentMutationState.ts";
import type {
  CreateOwnedDraftInput,
  OwnedContentPublication,
  PublishOwnedContentInput,
  UpdateOwnedDraftInput,
  WithdrawOwnedContentInput,
} from "./ownedContentTypes.ts";

export type OwnedContentAuthorityCommand =
  | { readonly operation: "content-draft-create"; readonly input: CreateOwnedDraftInput }
  | { readonly operation: "content-draft-update"; readonly input: UpdateOwnedDraftInput }
  | { readonly operation: "content-publication-publish"; readonly input: PublishOwnedContentInput }
  | { readonly operation: "content-publication-withdraw"; readonly input: WithdrawOwnedContentInput };

function protocol(code: string, message: string, publicationId: string): never {
  throw new MobileApiError({ kind: "protocol", code, message, details: { publicationId } });
}

function normalized(value: string): string {
  return value.normalize("NFKC").trim();
}

function assertValidTimestamps(publication: OwnedContentPublication): void {
  if (publication.updatedAt < publication.createdAt) {
    protocol("OWNED_CONTENT_RECEIPT_MISMATCH", "作品写入回执时间顺序无效，当前结果尚未确认。", publication.id);
  }
}

export function assertOwnedContentMutationReceipt(command: OwnedContentAuthorityCommand, receipt: OwnedContentPublication): void {
  assertValidTimestamps(receipt);
  if (command.operation === "content-draft-create") {
    if(command.input.materialIds?.length){
      const bound=[receipt.coverAssetRef,receipt.videoAssetRef].flatMap(url=>{
        const match=url?.match(/\/api\/ai\/materials\/([a-f0-9-]{36})\/public$/u);
        return match?[match[1]!]:[];
      });
      if(bound.length!==command.input.materialIds.length||command.input.materialIds.some(id=>!bound.includes(id)))
        protocol("OWNED_CONTENT_MATERIAL_BINDING_INVALID","素材尚未保存到作品，请重试。",receipt.id);
    }
    const exactDraft = receipt.title === normalized(command.input.title)
      && receipt.body === normalized(command.input.body)
      && receipt.kind === "design"
      && receipt.creationStatus === "draft"
      && receipt.publicationStatus === "draft"
      && receipt.moderationStatus === "active"
      && receipt.visibility === "private"
      && receipt.publicationVersion === 0
      && receipt.policyDecision === "allow"
      && receipt.publishedAt === null
      && receipt.createdAt === receipt.updatedAt;
    if (exactDraft) return;
    if (receipt.publicationVersion > 0 || receipt.publicationStatus !== "draft") {
      protocol("OWNED_CONTENT_RECEIPT_SUPERSEDED", "草稿写入回执已被后续作品状态取代，请读取当前作品列表。", receipt.id);
    }
    protocol("OWNED_CONTENT_RECEIPT_MISMATCH", "草稿写入回执与提交内容不一致，当前结果尚未确认。", receipt.id);
  }

  const expectedVersion = command.input.expectedVersion + 1;
  if (receipt.id !== command.input.creationId || receipt.publicationVersion !== expectedVersion) {
    if (receipt.id === command.input.creationId && receipt.publicationVersion > expectedVersion) {
      protocol("OWNED_CONTENT_RECEIPT_SUPERSEDED", "作品写入回执已被后续版本取代，请读取当前权威状态。", receipt.id);
    }
    protocol("OWNED_CONTENT_RECEIPT_MISMATCH", "作品写入回执的标识或版本与提交意图不一致。", receipt.id);
  }

  if (command.operation === "content-publication-withdraw") {
    if (receipt.publicationStatus === "deleted" && receipt.visibility === "private" && receipt.publishedAt === null) return;
    protocol("OWNED_CONTENT_RECEIPT_SUPERSEDED", "撤回回执已被后续作品状态取代，请读取当前权威状态。", receipt.id);
  }

  if (command.operation === "content-draft-update") {
    const exactPrivateDraft = receipt.title === normalized(command.input.title)
      && receipt.body === normalized(command.input.body)
      && receipt.publicationStatus === "draft"
      && receipt.visibility === "private"
      && receipt.publishedAt === null;
    if (exactPrivateDraft) return;
    if (receipt.publicationStatus !== "draft" || receipt.visibility !== "private") {
      protocol("OWNED_CONTENT_RECEIPT_SUPERSEDED", "私密草稿回执与私密状态不一致，请读取当前权威状态。", receipt.id);
    }
    protocol("OWNED_CONTENT_RECEIPT_MISMATCH", "私密草稿保存回执与提交内容不一致，当前结果尚未确认。", receipt.id);
  }

  const exactPayload = receipt.title === normalized(command.input.title)
    && receipt.body === normalized(command.input.body)
    && receipt.kind === command.input.kind;
  const exactState = ["published", "pending_review"].includes(receipt.publicationStatus)
    && receipt.moderationStatus === "active"
    && receipt.visibility === "public"
    && (receipt.publicationStatus === "published"
      ? receipt.creationStatus === "published" && receipt.policyDecision === "allow" && receipt.publishedAt === receipt.updatedAt
      : receipt.creationStatus === "completed" && receipt.policyDecision === "review" && receipt.publishedAt === null);
  if (!exactPayload) protocol("OWNED_CONTENT_RECEIPT_MISMATCH", "发布回执与规范化后的提交内容不一致，当前结果尚未确认。", receipt.id);
  if (!exactState) protocol("OWNED_CONTENT_RECEIPT_SUPERSEDED", "发布回执已被后续作品状态取代，请读取当前权威状态。", receipt.id);
}

export function assertOwnedContentMutationAuthority(receipt: OwnedContentPublication, authority: OwnedContentPublication): void {
  if (contentMutationFingerprint(authority) === contentMutationFingerprint(receipt)) return;
  if (authority.id !== receipt.id) {
    protocol("OWNED_CONTENT_AUTHORITY_ID_MISMATCH", "服务端作品标识不一致，已停止确认成功。", receipt.id);
  }
  if (authority.publicationVersion > receipt.publicationVersion
    || (authority.publicationVersion === receipt.publicationVersion && authority.updatedAt > receipt.updatedAt)) {
    protocol("OWNED_CONTENT_AUTHORITY_ADVANCED", "作品已在写入后继续推进，请采用最新服务端状态。", receipt.id);
  }
  if (authority.publicationVersion < receipt.publicationVersion
    || (authority.publicationVersion === receipt.publicationVersion && authority.updatedAt < receipt.updatedAt)) {
    protocol("OWNED_CONTENT_AUTHORITY_STALE", "服务端重读结果落后于写入回执，请使用同一请求重新核对。", receipt.id);
  }
  protocol("OWNED_CONTENT_AUTHORITY_INCONSISTENT", "作品回执与同版本权威重读内容矛盾，当前结果尚未确认。", receipt.id);
}
