import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { decodeOwnedContentPublication, decodeOwnedContentPublicationPage } from "./ownedContentDecoder.ts";
import type {
  CreateOwnedDraftInput,
  OwnedContentAuthorityRead,
  OwnedContentMutationReceipt,
  OwnedContentPublication,
  OwnedContentPublicationPage,
  PublishOwnedContentInput,
  UpdateOwnedDraftInput,
  WithdrawOwnedContentInput,
} from "./ownedContentTypes.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface OwnedContentRepository {
  listPublicationPage(input?: { readonly cursor?: string | null; readonly limit?: number }): Promise<OwnedContentAuthorityRead<OwnedContentPublicationPage>>;
  getPublication(creationId: string): Promise<OwnedContentAuthorityRead<OwnedContentPublication>>;
  createDraft(input: CreateOwnedDraftInput, idempotencyKey: string): Promise<OwnedContentMutationReceipt>;
  updateDraft(input: UpdateOwnedDraftInput, idempotencyKey: string): Promise<OwnedContentMutationReceipt>;
  publish(input: PublishOwnedContentInput, idempotencyKey: string): Promise<OwnedContentMutationReceipt>;
  withdraw(input: WithdrawOwnedContentInput, idempotencyKey: string): Promise<OwnedContentMutationReceipt>;
}

function configuration(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function contentId(value: string): string {
  const result = value.trim().toLowerCase();
  if (!UUID.test(result)) throw configuration("INVALID_OWNED_CONTENT_ID", "作品标识无效。");
  return result;
}

function pageLimit(value: number | undefined): number {
  if (value === undefined) return 20;
  if (!Number.isInteger(value) || value < 1 || value > 50) throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_PAGE_LIMIT_INVALID", message: "个人作品分页数量无效。" });
  return value;
}

function pageCursor(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cursor = value.trim();
  if (!cursor || cursor.length > 4096 || !/^[A-Za-z0-9_-]+$/u.test(cursor)) throw new MobileApiError({ kind: "protocol", code: "OWNED_CONTENT_CURSOR_INVALID", message: "个人作品分页游标无效。" });
  return cursor;
}

function idempotencyKey(value: string): string {
  const result = value.trim().toLowerCase();
  if (!UUID.test(result)) throw configuration("INVALID_OWNED_CONTENT_IDEMPOTENCY_KEY", "内容写入幂等键无效。");
  return result;
}

function title(value: string): string {
  const result = value.normalize("NFKC").trim();
  if (!result || result.length > 120) throw configuration("INVALID_OWNED_CONTENT_TITLE", "作品标题必须为 1 到 120 个字符。");
  return result;
}

function body(value: string): string {
  const result = value.normalize("NFKC").trim();
  if (!result || result.length > 2_000) throw configuration("INVALID_OWNED_CONTENT_BODY", "作品说明必须为 1 到 2000 个字符。");
  return result;
}

export const MAX_LINKED_PRODUCTS = 6;
function linkedProducts(value: readonly string[]): string[] {
  const ids = value.map(contentId);
  if (new Set(ids).size !== ids.length || ids.length > MAX_LINKED_PRODUCTS) throw configuration("INVALID_LINKED_PRODUCTS", `最多关联 ${MAX_LINKED_PRODUCTS} 件不同的商品。`);
  return ids;
}

function version(value: number): number {
  if (!Number.isInteger(value) || value < 0) throw configuration("INVALID_OWNED_CONTENT_VERSION", "作品发布版本无效。");
  return value;
}

async function verifiedMutation(
  client: MobileApiClient,
  path: string,
  options: MobileApiRequestOptions,
  keyInput: string,
  expectedStatus: 200 | 201,
): Promise<OwnedContentMutationReceipt> {
  const key = idempotencyKey(keyInput);
  const response = await client.requestWithMetadata<unknown>(path, { ...options, idempotencyKey: key });
  if (response.status !== expectedStatus || response.idempotencyKey !== key || response.idempotencyReplayed === null || response.requestId === null) {
    throw new MobileApiError({
      kind: "protocol",
      code: "OWNED_CONTENT_IDEMPOTENCY_RECEIPT_INVALID",
      message: "内容写入的状态与幂等回执不一致，当前结果尚未确认。",
      status: response.status,
      traceId: response.traceId,
      details: { expectedKey: key, receivedKey: response.idempotencyKey, replayed: response.idempotencyReplayed, expectedStatus, requestId: response.requestId },
    });
  }
  return {
    publication: decodeOwnedContentPublication(response.data),
    idempotencyKey: key,
    replayed: response.idempotencyReplayed,
    requestId: response.requestId,
    traceId: response.traceId,
  };
}

async function verifiedRead<T>(client:MobileApiClient,path:string,decode:(value:unknown)=>T):Promise<OwnedContentAuthorityRead<T>>{
  const response=await client.requestWithMetadata<unknown>(path,{auth:"required"});
  if(response.status!==200||response.requestId===null)throw new MobileApiError({kind:"protocol",code:"OWNED_CONTENT_AUTHORITY_METADATA_INVALID",message:"个人作品权威读取缺少可验证的服务端元数据。",status:response.status,traceId:response.traceId,details:{expectedStatus:200,requestId:response.requestId}});
  return{value:decode(response.data),clientRequestId:response.clientRequestId,requestId:response.requestId,traceId:response.traceId};
}

export function createOwnedContentRepository(client: MobileApiClient): OwnedContentRepository {
  return {
    async listPublicationPage(input = {}) {
      const limit = pageLimit(input.limit);
      const cursor = pageCursor(input.cursor);
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor) query.set("cursor", cursor);
      const read=await verifiedRead(client,`/api/content/publications/mine?${query.toString()}`,decodeOwnedContentPublicationPage);
      if(read.value.items.length>limit)throw new MobileApiError({kind:"protocol",code:"OWNED_CONTENT_PAGE_LIMIT_EXCEEDED",message:"个人作品服务返回数量超过请求上限。",details:{limit,received:read.value.items.length}});
      return read;
    },

    async getPublication(creationIdInput) {
      const id = contentId(creationIdInput);
      const read=await verifiedRead(client,`/api/creations/${encodeURIComponent(id)}`,decodeOwnedContentPublication);
      if(read.value.id!==id)throw new MobileApiError({kind:"protocol",code:"OWNED_CONTENT_AUTHORITY_TARGET_MISMATCH",message:"个人作品权威读取返回了错误目标。",traceId:read.traceId,details:{expectedId:id,receivedId:read.value.id}});
      return read;
    },

    async createDraft(input, keyInput) {
      const normalizedTitle = title(input.title);
      const normalizedBody = body(input.body);
      const key = idempotencyKey(keyInput);
      return verifiedMutation(client, "/api/creations", {
        method: "POST",
        auth: "required",
        body: { title: normalizedTitle, payload: { title: normalizedTitle, story: normalizedBody, ...(input.materialIds ? { materialIds: input.materialIds.map(contentId) } : {}) }, idempotency_key: key },
      }, key, 201);
    },

    async updateDraft(input, keyInput) {
      const id = contentId(input.creationId);
      const key = idempotencyKey(keyInput);
      return verifiedMutation(client, `/api/creations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        auth: "required",
        body: {
          expected_version: version(input.expectedVersion),
          title: title(input.title),
          body: body(input.body),
          ...(input.relatedProductIds ? { related_product_ids: linkedProducts(input.relatedProductIds) } : {}),
          idempotency_key: key,
        },
      }, key, 200);
    },

    async publish(input, keyInput) {
      const id = contentId(input.creationId);
      const key = idempotencyKey(keyInput);
      return verifiedMutation(client, `/api/content/publications/${encodeURIComponent(id)}`, {
        method: "PATCH",
        auth: "required",
        body: {
          expected_version: version(input.expectedVersion),
          content_kind: input.kind,
          title: title(input.title),
          body: body(input.body),
          ...(input.relatedProductIds ? { related_product_ids: linkedProducts(input.relatedProductIds) } : {}),
          idempotency_key: key,
        },
      }, key, 200);
    },

    async withdraw(input, keyInput) {
      const id = contentId(input.creationId);
      const reason = input.reason.normalize("NFKC").trim();
      if (reason.length < 4 || reason.length > 500) throw configuration("INVALID_OWNED_CONTENT_WITHDRAW_REASON", "撤回原因必须为 4 到 500 个字符。");
      const key = idempotencyKey(keyInput);
      return verifiedMutation(client, `/api/content/publications/${encodeURIComponent(id)}`, {
        method: "DELETE",
        auth: "required",
        body: { expected_version: version(input.expectedVersion), reason, idempotency_key: key },
      }, key, 200);
    },
  };
}
