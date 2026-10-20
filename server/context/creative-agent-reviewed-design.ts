import { createHash } from "node:crypto";
import { aiGenerationError } from "./ai-generation.ts";
import { requireJsonTree,type CreativeAgentTask } from "./creative-agent-task.ts";
import { assertAgentPrivateBinding,captureAgentPrivateBinding,captureAgentPrivateReceipt,type AgentPrivateReceipt } from "./creative-agent-private-result.ts";
import type { AgentSubmission } from "./creative-agent-submission.ts";
import { privateResultId } from "./ai-private-result.ts";
import { displayIdentityDigest } from "./display-agent-command.ts";
import type { ReviewedDesignSource } from "./confirmed-design.ts";
import { agentReviewDeliverable } from "./agent-review-delivery.ts";

const invalid=()=>aiGenerationError("创作结果缺少可验证的设计审核数据",409,"AI_AGENT_REVIEWED_DESIGN_UNAVAILABLE");
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();return value as Record<string,unknown>;}
/** Decode the actual original Agent output. Only a byte-bound, individually
 * reviewed asset already imported into our private result can become a source. */
export function captureReviewedDesignSource(submission:AgentSubmission,task:CreativeAgentTask,input:AgentPrivateReceipt):ReviewedDesignSource {
  const binding=captureAgentPrivateBinding(submission),receipt=captureAgentPrivateReceipt(input);
  assertAgentPrivateBinding(receipt,binding);
  if(task.taskId!==binding.taskId||task.status!=="completed"||!Number.isSafeInteger(task.taskVersion)||!task.taskVersion||task.taskVersion<1)throw invalid();
  requireJsonTree(task.result);
  const serialized=JSON.stringify(task.result);if(Buffer.byteLength(serialized)>1_048_576)throw invalid();
  const result=object(JSON.parse(serialized)),creative=object(result.creative_agent),image=object(result.image_agent);
  const brief=object(creative.design_brief),identityJson=JSON.stringify(brief.identity_fingerprint);
  displayIdentityDigest(identityJson);
  const images=image.images,reviews=image.asset_reviews;
  if(!Array.isArray(images)||images.length<1||images.length>4||!Array.isArray(reviews)||reviews.length!==images.length)throw invalid();
  const assets=images.map(object),records=reviews.map(object);
  if(new Set(assets.map(asset=>privateResultId(asset.asset_id))).size!==assets.length
    ||new Set(records.map(record=>privateResultId(record.asset_id))).size!==records.length
    ||new Set(records.map(record=>privateResultId(record.review_id))).size!==records.length)throw invalid();
  const asset=assets.find(candidate=>candidate.asset_id===receipt.artifactId),review=records.find(candidate=>candidate.asset_id===receipt.artifactId);
  if(!asset||!review||typeof asset.url!=="string"||!asset.url||asset.mime_type!==receipt.contentType
    ||asset.content_sha256!==receipt.sha256||asset.byte_length!==receipt.byteLength||review.content_sha256!==receipt.sha256
    ||review.reference_sha256!==createHash("sha256").update(asset.url).digest("hex"))throw invalid();
  // A passed review, or a placed design accepted with its deviations (re-checked here); the user confirms it.
  if(!agentReviewDeliverable(review,image))throw invalid();
  return Object.freeze({generationId:binding.generationId,userId:binding.userId,projectId:binding.projectId,taskId:binding.taskId,taskVersion:task.taskVersion,
    briefJson:JSON.stringify(brief),identityJson,assetSha256:receipt.sha256,qualityReviewId:privateResultId(review.review_id)});
}
