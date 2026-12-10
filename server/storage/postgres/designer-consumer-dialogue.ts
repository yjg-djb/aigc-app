import type {QueryExecutor} from "../../core/database.ts";
import {captureDesignerTurn,designerError,type DesignerAllowance,type DesignerTemplate} from "../../context/designer-session.ts";
import {materialError} from "../../context/creative-material.ts";
import {normalizeAiGuideResult,type AiGuideInput,type AiGuideResult} from "../../context/ai-guide.ts";
import {generationCapabilities} from "../../context/designer-generation-preflight.ts";
import {manufacturingGuideView,compositionLimitsView,type ManufacturingConstraints} from "../../context/manufacturing-constraints.ts";
import {designStyleOptions} from "../../context/design-styles.ts";
import {manufacturingConstraintsFromRow,type ManufacturingSourceRow} from "./manufacturing-constraints-repository.ts";
import {verifyAiOperationsSchema} from "./ai-operations-schema.ts";

type Input=ReturnType<typeof captureDesignerTurn>;
interface History {message:string;reply:string}
interface SessionInput {template:DesignerTemplate;attributes:Readonly<Record<string,string>>;design:AiGuideResult|null}
export function composeDesignerDialogue(session:SessionInput,input:Input,history:readonly History[],constraints:ManufacturingConstraints):AiGuideInput{
  const manufacturing=manufacturingGuideView(constraints),compositionLimits=compositionLimitsView(constraints),styles=designStyleOptions(constraints);
  return {templateId:session.template.id,title:session.template.title,productType:session.template.productType,
    ...(manufacturing?{manufacturing,generationCapabilities:generationCapabilities(constraints)}:{}),...(compositionLimits.length?{compositionLimits}:{}),...(styles.length?{styleOptions:styles}:{}),
    source:session.template.productId?"verified_product":"local_template",prompt:input.message,
    ...(input.referenceMaterialIds?{referenceMaterialIds:input.referenceMaterialIds}:{}),...(input.generation?.directions?{directionChoice:true}:{}),
    attributes:input.attributes,previousAttributes:session.attributes,
    history:history.flatMap(turn=>[{role:"user" as const,content:turn.message.slice(0,2000)},{role:"assistant" as const,content:turn.reply.slice(0,2000)}]),
    ...(session.design?{previousDesign:normalizeAiGuideResult(session.design)}:{})};
}
function refused(cause:unknown):never{
  const e=cause as {message?:string;code?:string};
  if(e.code!=="P0001"||!e.message)throw cause;
  const statuses:Record<string,number>={AI_DESIGNER_INPUT_INVALID:400,AI_DESIGNER_NOT_FOUND:404,AI_DESIGNER_IDEMPOTENCY_CONFLICT:409,
    AI_DESIGNER_VERSION_CONFLICT:409,AI_DESIGNER_GENERATION_PENDING:409,AI_DESIGNER_TURN_PENDING:409,AI_DESIGNER_PRODUCT_UNAVAILABLE:404,
    AI_DESIGNER_REFERENCE_TYPE_INVALID:400,AI_DESIGNER_ALLOWANCE_INVALID:503,AI_AGENT_APP_PRICE_CHANGED:409,AI_OPERATIONS_PAUSED:503,
    AI_OPERATIONS_MONTHLY_LIMIT:429,AI_OPERATIONS_RECEIPT_REQUIRED:409,AI_OPERATIONS_BINDING_CONFLICT:503,AI_OPERATIONS_NOT_CONFIGURED:503,
    AI_DIALOGUE_RATE_LIMITED:429};
  if(e.message==="MATERIAL_NOT_AVAILABLE")throw materialError("NOT_AVAILABLE",404);
  const status=statuses[e.message];if(!status)throw cause;
  if(e.message==="AI_DIALOGUE_RATE_LIMITED")throw Object.assign(Error("对话过于频繁，请稍后再试"),{code:"AI_DIALOGUE_RATE_LIMITED",statusCode:429,expose:true});
  if(e.message.startsWith("AI_DESIGNER_"))throw designerError(e.message.slice(12),status);
  throw Object.assign(Error("当前额度、价格或服务状态需要重新核对"),{code:e.message,statusCode:status});
}
export async function enqueueConsumerDialogue(tx:QueryExecutor,sessionId:string,input:Input,fingerprint:string,policy:DesignerAllowance,
    provider:string,model:string,scope:string):Promise<boolean>{
  const args=[sessionId,input.idempotencyKey,input.expectedVersion,fingerprint,input.referenceMaterialIds??[]];
  try{
    const row=(await tx.query<{data:({replayed:true}|({replayed:false;history:History[];manufacturing:ManufacturingSourceRow|null}&SessionInput))}>(
      "select ido_designer_web.prepare_turn($1,$2,$3,$4,$5) data",args)).rows[0]?.data;
    if(!row)throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
    if(row.replayed)return true;
    await verifyAiOperationsSchema(tx);
    const guide=composeDesignerDialogue(row,input,row.history,manufacturingConstraintsFromRow(row.manufacturing));
    const queued=(await tx.query<{replayed:boolean}>("select ido_designer_web.queue_turn($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14::jsonb) replayed",
      [sessionId,input.idempotencyKey,input.expectedVersion,fingerprint,input.message,JSON.stringify(input.attributes),input.referenceMaterialIds??[],
       input.generation?.directions===true,input.generation?.expectedPriceVersion??null,scope,policy.id,provider,model,JSON.stringify(guide)])).rows[0];
    if(typeof queued?.replayed!=="boolean")throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
    return queued.replayed;
  }catch(cause){return refused(cause);}
}
