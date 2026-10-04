import type { TestFetch } from "./fetch.ts";
import { createHash,randomUUID } from "node:crypto";
import { vi } from "vitest";
import { displayIntentOutputs,validateDisplaySubmission,type DisplaySubmission } from "../../server/context/display-agent-submission.ts";
import type { DisplayResultSnapshot } from "../../server/context/display-agent-result.ts";

export function displayResultWire(submission:DisplaySubmission){
 const kinds=displayIntentOutputs(validateDisplaySubmission(submission,submission.userId));
 const data=new Map<string,Buffer>();
 const assets=kinds.map(kind=>{
  const url=`https://assets.example/${kind}.png`;
  // Signature-valid distinct test payloads; the original ASGI bridge uses valid PNG files.
  const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from(kind)]);data.set(url,bytes);
  return {asset_id:randomUUID(),kind,url,mime_type:"image/png",content_sha256:createHash("sha256").update(bytes).digest("hex"),byte_length:bytes.length};
 });
 const reviews=assets.map(asset=>({asset_id:asset.asset_id,kind:asset.kind,review_id:randomUUID(),reference_sha256:createHash("sha256").update(asset.url).digest("hex"),content_sha256:asset.content_sha256,
  reviewed:true,passed:true,core_design_preserved:true,product_structure_valid:true,presentation_intent_satisfied:true,
  score:0.95,aesthetic_coherence:0.95,scene_compliance_score:0.95,product_fidelity_score:0.95,missing_requirements:[],violations:[]}));
 const result={completion_state:"complete",generated_assets:assets,reviews,failed_assets:[],decision:{primary_asset_id:assets[0]!.asset_id}};
 const snapshot:DisplayResultSnapshot={taskId:submission.taskId!,taskVersion:3,updatedAt:new Date().toISOString(),result};
 const fetcher=vi.fn<TestFetch>(async address=>new Response(new Uint8Array(data.get(String(address))!),{headers:{"Content-Type":"image/png"}}));
 return {snapshot,result,data,fetcher};
}
