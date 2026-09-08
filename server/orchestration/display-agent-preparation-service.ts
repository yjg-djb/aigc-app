import { aiGenerationError } from "../context/ai-generation.ts";
import { captureDisplayAgentCommand,type DisplayAgentSelection } from "../context/display-agent-command.ts";
import { privateResultKey,type PrivateResultRepository } from "../context/ai-private-result.ts";
import { requireCreativeAgentId } from "../context/creative-agent-task.ts";

export interface ConfirmedDisplaySource {
  readonly userId:string;readonly projectId:string;readonly generationId:string;
  /** Immutable, server-authored Python ConfirmedDesignRecord, with a fresh asset reference. */
  readonly recordJson:string;
}
export interface DisplayPreparationRepository {
  /** Must enforce owner, active confirmation and source-version binding in storage. */
  resolve(userId:string,confirmationId:string):Promise<ConfirmedDisplaySource|null>;
}
export interface DisplayModelResolver {
  /** Resolves an approved system model or an owned authorized photo. Never a client URL. */
  resolve(userId:string,modelId:string):Promise<{readonly url:string}|null>;
}
function unavailable():Error{return aiGenerationError("该设计不可用于展示，请重新选择",404,"AI_DISPLAY_DESIGN_UNAVAILABLE");}

/** Explicit preparation component. It does not create an upstream task, charge
 * credits, or claim that confirmation persistence/dispatch has been installed. */
export function createDisplayAgentPreparationService(confirmations:DisplayPreparationRepository,results:Pick<PrivateResultRepository,"authorize">,models:DisplayModelResolver){
  return {
    async prepare(user:string,project:string,selection:DisplayAgentSelection,modelId?:string,signal?:AbortSignal){
      const userId=requireCreativeAgentId(user,"用户"),projectId=requireCreativeAgentId(project,"项目");
      const confirmationId=requireCreativeAgentId(selection.confirmationId,"设计确认");
      const chosen=Object.freeze({...selection,outputs:Object.freeze([...selection.outputs])});
      const chosenModel=modelId===undefined?undefined:requireCreativeAgentId(modelId,"模特素材");
      signal?.throwIfAborted();
      const source=await confirmations.resolve(userId,confirmationId);signal?.throwIfAborted();
      if(!source||source.userId!==userId||source.projectId!==projectId)throw unavailable();
      const original=Object.freeze({...source});
      const generationId=requireCreativeAgentId(original.generationId,"创作任务");
      const authorized=Object.freeze({...await results.authorize(userId,generationId)});signal?.throwIfAborted();
      if(authorized.userId!==userId||authorized.generationId!==generationId||authorized.objectKey!==privateResultKey(authorized))throw unavailable();
      // The confirmation must name the exact private image, not merely the same task.
      if(typeof original.recordJson!=="string"||Buffer.byteLength(original.recordJson)>512*1024)throw unavailable();
      let record:unknown;try{record=JSON.parse(original.recordJson);}catch{throw unavailable();}
      if(!record||typeof record!=="object"||!("design_asset" in record))throw unavailable();
      const asset=record.design_asset;
      if(!asset||typeof asset!=="object"||!("sha256" in asset)||asset.sha256!==authorized.sha256
        ||!("mime_type" in asset)||asset.mime_type!==authorized.contentType)throw unavailable();
      let model:Readonly<{url:string}>|null=null;
      if(chosenModel){model=await models.resolve(userId,chosenModel);signal?.throwIfAborted();if(!model)throw unavailable();}
      const command=captureDisplayAgentCommand({userId,projectId,selection:chosen,confirmedRecordJson:original.recordJson,modelReferenceUrl:model?.url});
      // Recheck after media resolution; preparation cannot revive a deleted source.
      const current=await results.authorize(userId,generationId);signal?.throwIfAborted();
      if(current.userId!==userId||current.generationId!==generationId||current.objectKey!==authorized.objectKey
        ||current.sha256!==authorized.sha256||current.storageIdentity!==authorized.storageIdentity
        ||current.expiresAt!==authorized.expiresAt||current.byteLength!==authorized.byteLength||current.contentType!==authorized.contentType)throw unavailable();
      const latest=await confirmations.resolve(userId,confirmationId);signal?.throwIfAborted();
      if(!latest||latest.userId!==userId||latest.projectId!==projectId||latest.generationId!==generationId||latest.recordJson!==original.recordJson)throw unavailable();
      return command;
    },
  };
}
