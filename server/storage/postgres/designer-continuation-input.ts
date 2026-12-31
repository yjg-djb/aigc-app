import type {QueryExecutor} from "../../core/database.ts";
import {normalizeAiGuideResult,type AiGuideResult} from "../../context/ai-guide.ts";
import {captureDesignerGenerate,designerError,designerFingerprint,type DesignerSession,type DesignerTemplate} from "../../context/designer-session.ts";
import {chooseComposition,conceptBrief,canonicalJson} from "../../context/design-zones.ts";
import {manufacturingGuideView,restoreManufacturingConstraints,type ManufacturingConstraints} from "../../context/manufacturing-constraints.ts";
import {clarificationGuide,generationGuidanceFits,generationGuidanceRecords,guidanceForComposition,MAX_GENERATION_GUIDANCE_RECORDS,withGenerationGuidance,type GenerationGuidance} from "../../context/designer-generation-preflight.ts";
import {compileDesignerGeneration} from "../../context/designer-generation.ts";
import {captureCreativeAgentCommand} from "../../context/creative-agent-task.ts";
import {materialIds,materialError} from "../../context/creative-material.ts";
import {designerGenerationProductType} from "../../context/designer-product-type.ts";
import {resolveProductVariantSelection,type ProductVariantSpecRow} from "../../context/product-variant-matching.ts";
import {manufacturingConstraintsFromRow,type ManufacturingSourceRow} from "./manufacturing-constraints-repository.ts";

type Current=Pick<DesignerSession,"id"|"version"|"template"|"attributes"|"design">;
type GenerateInput=ReturnType<typeof captureDesignerGenerate>;
type LastTurn=Partial<Record<"referenceMaterialIds"|"manufacturing"|"attributes",unknown>>;
type Previous={taskId:string;brief:Readonly<Record<string,unknown>>;instruction:string};
type ReferenceCatalog={productId:string;storeId:string;address:string|null;variantId?:string|null;variantSwitched?:boolean};
export type DesignerContinuationIntent={id:string;userId:string;sessionId:string;version:number;priceVersion:string;scopeHash:string};

function guidanceDesign(original:AiGuideResult|null,currentVersion:number,input:GenerateInput,fingerprint:string,guidance:GenerationGuidance){
    const records=generationGuidanceRecords(original);
    if(records.length>=MAX_GENERATION_GUIDANCE_RECORDS)throw Object.assign(designerError("GUIDANCE_HISTORY_FULL",409),{message:"这段创作对话的调整记录已满，仍可继续文字讨论；请新建创作对话后生成。"});
    if(!original)throw designerError("DESIGN_NOT_READY");
    const version=currentVersion+1,createdAt=new Date().toISOString();
    const content=`${guidance.reply}\n${guidance.nextQuestion}`+(records.length===MAX_GENERATION_GUIDANCE_RECORDS-1?"\n这段对话的调整记录已达到上限；后续调整请新建一段创作对话。":"");
    const nextRecords=[...records,{requestId:input.idempotencyKey,fingerprint,version,reason:guidance.reason,content,createdAt}];
    if(!generationGuidanceFits(nextRecords))throw Object.assign(designerError("GUIDANCE_HISTORY_FULL",409),{message:"这段创作对话的调整记录已满，仍可继续文字讨论；请新建创作对话后生成。"});
    return {...withGenerationGuidance(clarificationGuide(normalizeAiGuideResult(original),guidance),nextRecords)};
}

/** Both the existing interactive path and the independent continuation compile this same decision. */
export function prepareDesignerDecision(user:string,current:Current,originalDesign:AiGuideResult|null,input:GenerateInput,
    fingerprint:string,generationProductType:string,previous:Previous|undefined,turnInput:LastTurn|undefined,
    live:ManufacturingConstraints|null,referenceCatalog:ReferenceCatalog|null,referenceMaterialIds:readonly string[],
    selectedVariant?:Pick<ProductVariantSpecRow,"name"|"attributes">|null){
  if(!current.design||current.design.status!=="ready_to_generate"||current.design.mode!=="live")throw designerError("DESIGN_NOT_READY");
  const manufacturing=restoreManufacturingConstraints(turnInput?.manufacturing);
  // Store zones are read live, and used only while the store's boundary is still exactly the one
  // the designer saw for this turn; otherwise the whole-image path keeps the snapshot.

  // jsonb reorders object keys, so compare in a key-order-independent form.
  const sameBoundary=live!==null&&canonicalJson(manufacturingGuideView(live))===canonicalJson(turnInput?.manufacturing??null);
  const selected=input.conceptId?current.design.concepts.find(item=>item.id===input.conceptId):undefined;
  const decision=!live?{fallback:"NO_PRODUCT_BOUNDARY"}:!sameBoundary?{fallback:"MANUFACTURING_BOUNDARY_CHANGED"}
    :!live.designZones?.length?{fallback:"NO_DESIGN_ZONES"}:chooseComposition({zones:live.designZones,
    allowedProcesses:live.allowedProcesses,editableAttributes:live.editableAttributes,attributes:current.attributes,
    brief:conceptBrief(current.design,input.conceptId),generationPrompt:String(selected?.generationPrompt??current.design.generationPrompt),productType:generationProductType,
    requireExplicitLetteringFont:Boolean(input.conceptId),
    briefSawAttributes:canonicalJson(turnInput?.attributes??null)===canonicalJson(current.attributes)});
  // This happens before image admission/credit reservation. Free creation
  // and ordinary whole-image design remain available; only known limits stop.
  if(input.conceptId&&!selected)throw designerError("CONCEPT_NOT_FOUND");
  const guidance=guidanceForComposition(decision,live,conceptBrief(current.design,input.conceptId),current.attributes);
  if(guidance)return {kind:"guidance" as const,design:guidanceDesign(originalDesign,current.version,input,fingerprint,guidance)};
  const composition="command" in decision?decision.command:undefined;
  // Preserve the actual admission decision; historical records without this field stay valid.
  // Diagnostics use bounded codes, never model prose, private image URLs or font guesses.
  const compositionRouting={version:1,mode:composition?"composition":"whole_image",
    reason:"command" in decision?"STORE_MEASURED_ZONE":decision.fallback};
  const command=compileDesignerGeneration({...current,template:{...current.template,productType:generationProductType}},input,previous,manufacturing,composition,selectedVariant,
    "command" in decision ? decision.resolvedProcess : undefined);
  captureCreativeAgentCommand(user,command.input.creative_agent);
  return {kind:"generate" as const,command,snapshot:{template:current.template,attributes:current.attributes,design:originalDesign,command,referenceCatalog,referenceMaterialIds,compositionRouting}};
}

export interface DesignerInputSource {
  id:string;owner:string;version:number;template:DesignerTemplate;attributes:Record<string,string>;design:AiGuideResult|null;
  turn:LastTurn;catalog:(ReferenceCatalog & {productType:string;attributes:unknown;metadata:unknown;variants?:readonly ProductVariantSpecRow[]})|null;
  previous:{taskId:string;brief:Record<string,unknown>;productType:string|null;variantId?:string|null}|null;
  manufacturing:ManufacturingSourceRow|null;materials:readonly {id:string;contentType:string}[];
}
export async function prepareDesignerContinuation(tx:QueryExecutor,intent:DesignerContinuationIntent){
  const source=(await tx.query<{source:DesignerInputSource|null}>("select ido_agent_runtime.designer_input($1,$2,$3,$4,$5,$6) source",
    [intent.id,intent.userId,intent.sessionId,intent.version,intent.priceVersion,intent.scopeHash])).rows[0]?.source;
  if(!source||source.id!==intent.sessionId||source.owner!==intent.userId||source.version!==intent.version)throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
  const input=captureDesignerGenerate({idempotencyKey:intent.id,expectedVersion:intent.version,expectedPriceVersion:intent.priceVersion});
  return compileDesignerInput(source,intent.userId,input);
}
export function compileDesignerInput(source:DesignerInputSource,user:string,input:GenerateInput){
  const fingerprint=designerFingerprint({sessionId:source.id,...input});
  const current={id:source.id,version:source.version,template:source.template,attributes:source.attributes,design:source.design?normalizeAiGuideResult(source.design):null};
  if(!current.design||current.design.status!=="ready_to_generate"||current.design.mode!=="live")throw designerError("DESIGN_NOT_READY");
  let type=current.template.productType,reference:ReferenceCatalog|null=null;
  let selectedVariant:ProductVariantSpecRow|null=null;
  if(current.template.productId){
    const catalog=source.catalog;
    if(!catalog)throw designerError("PRODUCT_UNAVAILABLE",404);
    if(catalog.storeId!==current.template.storeId||catalog.productId!==current.template.productId||catalog.productType!==type)throw designerError("PRODUCT_CHANGED");
    type=designerGenerationProductType(type,catalog.attributes,catalog.metadata);
    const resolution=resolveProductVariantSelection(catalog.variants,current.attributes);
    if(resolution.status==="unavailable"){
      throw Object.assign(designerError("VARIANT_UNAVAILABLE",409),{message:"所选规格已停售、缺货或不存在，请在属性设置中重新选择在售规格"});
    }
    selectedVariant=resolution.variant;
    const prevVariantId=source.previous?.variantId ?? null;
    if(prevVariantId && !selectedVariant && (!catalog.variants?.length || !catalog.variants.some(item=>item.id===prevVariantId && item.sale_paused!==true && item.stock>0))){
      throw Object.assign(designerError("VARIANT_UNAVAILABLE",409),{message:"原锁定规格已停售或无货，请在属性设置中重新选择在售规格"});
    }
    const variantAddress=selectedVariant?.image_url?.trim()||null;
    const variantSwitched=Boolean(source.previous && selectedVariant && selectedVariant.id !== prevVariantId && (variantAddress || catalog.address));
    reference={
      productId:catalog.productId,
      storeId:catalog.storeId,
      address:variantAddress??catalog.address,
      ...(selectedVariant?{variantId:selectedVariant.id}:{}),
      ...(variantSwitched?{variantSwitched:true}:{}),
    };
  }
  let previous:Previous|undefined;
  if(source.previous){
    type=source.previous.productType??current.template.productType;
    const selected=input.conceptId?current.design.concepts.find(item=>item.id===input.conceptId):null;
    const instruction=`本次累计设计要求（属性修改已合并，以此为准）：${selected?.generationPrompt??current.design.generationPrompt}`;
    if(instruction.length>2000)throw designerError("REVISION_TOO_LARGE",400);
    previous={taskId:source.previous.taskId,brief:source.previous.brief,instruction};
  }
  const ids=materialIds(source.turn.referenceMaterialIds??[]);
  for(const id of ids){
    const material=source.materials.find(item=>item.id===id);
    if(!material)throw materialError("NOT_AVAILABLE",404);
    if(!material.contentType.startsWith("image/"))throw designerError("REFERENCE_TYPE_INVALID",400);
  }
  const live=current.template.productId?manufacturingConstraintsFromRow(source.manufacturing):null;
  return prepareDesignerDecision(user,current,source.design,input,fingerprint,type,previous,source.turn,live,reference,ids,selectedVariant);
}
