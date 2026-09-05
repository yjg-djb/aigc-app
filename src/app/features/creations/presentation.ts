import type { CreatedProductPayload } from "../creation/types";
import { isValidCreationPayload } from "../creation/validation";
import { PublicReadProtocolError } from "../public-read/presentation";
import type { CreationPage,CreationSummary } from "./api";

export const CREATION_PAGE_LIMIT=20;
export const CREATION_RETAIN_LIMIT=100;

export function assertCreationPayloads(
  page:CreationPage<CreatedProductPayload>,
  requestId:string,
):void{
  if(page.items.some(item=>!isValidCreationPayload(item.payload))){
    throw new PublicReadProtocolError(
      "CREATION_PAGE_PAYLOAD_INVALID",
      "作品列表包含无法安全展示的内容，请重新读取",
      requestId,
    );
  }
}

export function mergeCreationPages(
  current:readonly CreationSummary<CreatedProductPayload>[],
  requestedCursor:string,
  page:CreationPage<CreatedProductPayload>,
):{readonly items:readonly CreationSummary<CreatedProductPayload>[];readonly nextCursor:string|null;readonly capped:boolean}{
  assertCreationPayloads(page,page.evidence.requestId);
  const creationIds=new Set(current.map(item=>item.id));
  const productIds=new Set(current.map(item=>item.payload.item.id));
  if(page.nextCursor===requestedCursor||page.items.some(item=>creationIds.has(item.id)||productIds.has(item.payload.item.id))){
    throw new PublicReadProtocolError(
      "CREATION_CONTINUATION_INVALID",
      "作品续页出现重复或游标未推进，本页未合并，请使用同一游标重试",
      page.evidence.requestId,
    );
  }
  const merged=[...current,...page.items].slice(0,CREATION_RETAIN_LIMIT);
  const capped=merged.length>=CREATION_RETAIN_LIMIT&&page.nextCursor!==null;
  return{items:merged,nextCursor:capped?null:page.nextCursor,capped};
}
