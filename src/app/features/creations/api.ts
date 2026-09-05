import { ApiRequestError,apiRequestWithMetadata } from "../../services/httpClient";
import type { PublicReadEvidence } from "../public-read/presentation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_PAGE_SIZE=50;

export type CreationSummary<T> = { readonly id: string; readonly payload: T; readonly updated_at: string };
export type CreationPage<T> = {
  readonly items: readonly CreationSummary<T>[];
  readonly nextCursor: string | null;
  readonly evidence:PublicReadEvidence<"required","owned-creation-page">;
};
export type CreationMutationAuthority<T>={
  readonly creation:CreationSummary<T>;
  readonly receipt:{readonly idempotencyKey:string;readonly replayed:boolean;readonly requestId:string};
  readonly authorityRequestId:string;
};

function record(value: unknown): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("作品服务返回了无效数据");
  return value as Readonly<Record<string, unknown>>;
}

function cursor(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const result = String(value);
  if (!result || result.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(result)) throw new Error("作品分页回执无效");
  return result;
}

function summary<T>(value: unknown): CreationSummary<T> {
  const source = record(value), id = String(source.id ?? "").toLowerCase(), updatedAt = String(source.updated_at ?? "");
  if (!UUID.test(id)) throw new Error("作品标识回执无效");
  if (!Number.isFinite(new Date(updatedAt).getTime())) throw new Error("作品更新时间回执无效");
  return { id, payload: record(source.payload) as T, updated_at: updatedAt };
}

function stableJson(value:unknown):string{
  if(Array.isArray(value))return`[${value.map(stableJson).join(",")}]`;
  if(value&&typeof value==="object"){
    const source=value as Readonly<Record<string,unknown>>;
    return`{${Object.keys(source).filter(key=>source[key]!==undefined).sort().map(key=>`${JSON.stringify(key)}:${stableJson(source[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function requireRequestId(response:{readonly status:number;readonly requestId:string|null},status:number,code:string,message:string):string{
  const requestId=response.requestId?.trim()||null;
  if(response.status!==status||!requestId)throw new ApiRequestError(message,response.status,code,requestId);
  return requestId;
}

async function getCreationAuthority<T>(id:string):Promise<{readonly creation:CreationSummary<T>;readonly requestId:string}>{
  const response=await apiRequestWithMetadata<unknown>(`/api/creations/${encodeURIComponent(id)}`);
  const requestId=requireRequestId(response,200,"CREATION_AUTHORITY_READ_EVIDENCE_INVALID","作品权威读取缺少可验证的 HTTP 200 / Request ID");
  const creation=summary<T>(response.data);
  if(creation.id!==id)throw new ApiRequestError("作品权威读取未绑定当前作品",response.status,"CREATION_AUTHORITY_TARGET_MISMATCH",requestId);
  return{creation,requestId};
}

export async function saveCreation<T>(payload: T, key: string): Promise<CreationMutationAuthority<T>> {
  const response = await apiRequestWithMetadata<unknown>("/api/creations", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ payload, idempotency_key: key }) });
  const requestId=requireRequestId(response,201,"CREATION_MUTATION_RECEIPT_INVALID","作品保存缺少可验证的 HTTP 201 / Request ID，请使用同一草稿重试");
  if (response.idempotencyKey !== key || response.idempotencyReplayed === null) throw new ApiRequestError("作品保存缺少可验证的幂等回执，请使用同一草稿重试",response.status,"CREATION_MUTATION_RECEIPT_INVALID",requestId);
  const receipt = summary<T>(response.data);
  if(stableJson(receipt.payload)!==stableJson(payload))throw new ApiRequestError("作品保存回执与当前草稿不一致，请使用同一草稿重试",response.status,"CREATION_MUTATION_TARGET_MISMATCH",requestId);
  const authority=await getCreationAuthority<T>(receipt.id);
  if(authority.creation.updated_at!==receipt.updated_at||stableJson(authority.creation.payload)!==stableJson(receipt.payload))throw new ApiRequestError("作品保存后的权威重读不一致，请使用同一草稿重试",200,"CREATION_MUTATION_AUTHORITY_MISMATCH",authority.requestId);
  return{creation:authority.creation,receipt:{idempotencyKey:key,replayed:response.idempotencyReplayed,requestId},authorityRequestId:authority.requestId};
}

export async function listCreationPage<T>(nextCursor: string | null = null, limit = 20): Promise<CreationPage<T>> {
  if(!Number.isInteger(limit)||limit<1||limit>MAX_PAGE_SIZE)throw new ApiRequestError("作品页大小必须为 1–50 的整数",0,"CREATION_PAGE_LIMIT_INVALID",null);
  const query = new URLSearchParams({ limit: String(limit) });
  if(nextCursor!==null)query.set("cursor",cursor(nextCursor) as string);
  const response=await apiRequestWithMetadata<unknown>(`/api/creations?${query.toString()}`);
  const requestId=requireRequestId(response,200,"CREATION_PAGE_READ_EVIDENCE_INVALID","作品列表读取缺少可验证的 HTTP 200 / Request ID");
  const source = record(response.data);
  if (!Array.isArray(source.items)||typeof source.has_more!=="boolean") throw new ApiRequestError("作品列表回执无效",response.status,"CREATION_PAGE_PROTOCOL_INVALID",requestId);
  const items=source.items.map(item => summary<T>(item)),next=cursor(source.next_cursor),ids=items.map(item=>item.id);
  if(items.length>limit||new Set(ids).size!==ids.length||source.has_more!==Boolean(next)||(next!==null&&items.length!==limit))throw new ApiRequestError("作品列表分页协议无效，请重新读取",response.status,"CREATION_PAGE_PROTOCOL_INVALID",requestId);
  return { items, nextCursor:next, evidence:{auth:"required",scope:"owned-creation-page",requestId} };
}
