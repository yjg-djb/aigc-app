import type { Database } from "../../core/database.ts";
import type { DisplayDesignAssetIssuer,DisplayPreparationRepository } from "../../context/display-agent-preparation.ts";
import { privateResultError,privateResultId } from "../../context/ai-private-result.ts";
import { createPostgresConfirmedDesignRepository } from "./confirmed-design-repository.ts";
import { createPostgresPrivateResultRepository } from "./ai-private-result-repository.ts";

const unavailable=()=>privateResultError("AI_DISPLAY_DESIGN_UNAVAILABLE",404);
/** Explicit candidate adapter: persisted confirmation -> DisplayAgent's record.
 * It issues no generation requests and installs no production media provider. */
export function createPostgresDisplayPreparationRepository(database:Database,issuer:DisplayDesignAssetIssuer):DisplayPreparationRepository {
  const confirmations=createPostgresConfirmedDesignRepository(database),results=createPostgresPrivateResultRepository(database);
  return {
    async resolve(user,confirmation){
      const userId=privateResultId(user),confirmationId=privateResultId(confirmation);
      const row=await confirmations.find(userId,confirmationId);if(!row)return null;
      const result=await results.authorize(userId,row.generation_id);
      if(result.sha256!==row.asset_sha256)throw unavailable();
      const reference=Object.freeze({...await issuer.issue(Object.freeze({...result}))});
      const expiresAt=typeof reference.expiresAt==="string"?Date.parse(reference.expiresAt):NaN;
      if(!Number.isFinite(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.parse(result.expiresAt))throw unavailable();
      let url:URL;try{url=new URL(reference.url);}catch{throw unavailable();}
      if(url.protocol!=="https:"||url.username||url.password||url.hash)throw unavailable();
      // Do not return a newly issued reference if access was revoked during issue.
      const current=await results.authorize(userId,row.generation_id);
      if(current.sha256!==result.sha256||current.objectKey!==result.objectKey||current.storageIdentity!==result.storageIdentity
        ||current.expiresAt!==result.expiresAt||current.contentType!==result.contentType||current.byteLength!==result.byteLength)throw unavailable();
      return Object.freeze({userId,projectId:row.project_id,generationId:row.generation_id,recordJson:JSON.stringify({
        handle:{confirmation_id:row.id,source_task_id:row.task_id,source_task_version:row.task_version,identity_fingerprint_sha256:row.identity_sha256},
        // Current private-result schema has one selected image per generation.
        // Its generation UUID is the platform asset ID, not an asserted upstream asset UUID.
        design_asset:{asset_id:row.generation_id,url:reference.url,mime_type:result.contentType,sha256:result.sha256,expires_at:reference.expiresAt},
        design_brief:JSON.parse(row.brief_json),identity_fingerprint:JSON.parse(row.identity_json),
        // Only the trusted reviewed-source ingestion path can create this immutable row.
        visual_review_passed:true,quality_gate_passed:true,confirmed_at:new Date(row.confirmed_at).toISOString(),
      })});
    },
  };
}
