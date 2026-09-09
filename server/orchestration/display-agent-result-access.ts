import type { DisplayResultRepository } from "../context/display-agent-result.ts";
import { privateResultId,type PrivateResultReader } from "../context/ai-private-result.ts";
import { createPrivateResultReadService } from "./ai-private-result-service.ts";

/** Asset-scoped private content, including the final authorization check after IO. */
export function createDisplayResultAccessService(repository:Pick<DisplayResultRepository,"authorize">,reader:PrivateResultReader){
 return {read(userId:string,generationId:string,asset:string,signal?:AbortSignal){
  const assetId=privateResultId(asset);
  return createPrivateResultReadService({authorize:(user,generation)=>repository.authorize(user,generation,assetId)},reader).read(userId,generationId,signal);
 }};
}
