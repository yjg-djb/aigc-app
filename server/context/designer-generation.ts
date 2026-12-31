import { conceptBrief, resolveDesignMerchantCraft, type CompositionCommand, type DesignZoneSpec } from "./design-zones.ts";
import { captureAgentAppCommand, type AgentAppCommand } from "./agent-app-task.ts";
import { captureDesignerGenerate, designerError, designerFingerprint, type DesignerSession } from "./designer-session.ts";
import { manufacturingConstraintLines, type ManufacturingConstraints } from "./manufacturing-constraints.ts";
import { physicalVariantConstraintLines, type ProductVariantSpecRow } from "./product-variant-matching.ts";

/** Only a persisted, validated dialogue result can enter this compiler. No shop identity comes from the model. */
export function compileDesignerGeneration(session: Pick<DesignerSession,"id"|"version"|"template"|"design">, input: ReturnType<typeof captureDesignerGenerate>, previous?:{
  readonly taskId:string;readonly brief:Readonly<Record<string,unknown>>;readonly instruction:string;
}, manufacturing?: ManufacturingConstraints, composition?: CompositionCommand, selectedVariant?: Pick<ProductVariantSpecRow, "name" | "attributes"> | null, compositionCraft?: string): AgentAppCommand {
  const design=session.design;
  if(!design||design.mode!=="live"||design.status!=="ready_to_generate")throw designerError("DESIGN_NOT_READY");
  const selected=input.conceptId?design.concepts.find(item=>item.id===input.conceptId):null;
  if(input.conceptId&&!selected)throw designerError("CONCEPT_NOT_FOUND");
  const prompt=String(selected?.generationPrompt??design.generationPrompt);
  if(!prompt.trim()||prompt.length>5000)throw designerError("RESPONSE_INVALID",502);
  const brief=conceptBrief(design,input.conceptId);
  const list=(key:string):string[]=>Array.isArray(brief[key])?(brief[key] as readonly string[]).map(String):[];
  // The cumulative brief reconciles text and attribute edits. Re-appending raw UI
  // attributes here would silently override a later textual change (red → blue).
  // Manufacturing lines and merchant-locked physical SKU specs are hard constraints compiled by code.
  const constraints=[...new Set([...list("constraints"),...physicalVariantConstraintLines(selectedVariant),...manufacturingConstraintLines(manufacturing)])];
  if(constraints.length>30||constraints.some(value=>value.length>1000))throw designerError("RESPONSE_INVALID",502);
  const command=captureAgentAppCommand("creative",{idempotencyKey:input.idempotencyKey,expectedPriceVersion:input.expectedPriceVersion,
    input:{projectId:session.id,requestText:prompt,productType:session.template.productType,constraints}});
  const upstream=command.input.creative_agent as Record<string,unknown>, creative=upstream.creative as Record<string,unknown>;
  // The zone decision already reconciled newer attribute edits with the previous conversation.
  const resolvedProcess = compositionCraft ?? resolveDesignMerchantCraft({
    brief,
    allowedProcesses: manufacturing?.allowedProcesses,
    compositionProcess: composition?.process,
    zoneKind: typeof composition?.zone?.kind === "string" ? composition.zone.kind as DesignZoneSpec["kind"] : undefined,
    promptText: prompt,
  });
  const elements = list("designElements").map(element =>
    resolvedProcess && /^\s*工艺\s*[:：]/u.test(element) ? "工艺：" + resolvedProcess : element);
  // Composition keeps the store photo and designs only the store-measured zone (see design-zones.ts).
  const enhanced=Object.freeze({creative_agent:{...upstream,...(composition?{image:{composition}}:{}),creative:{...creative,title:session.template.title,
    ...(previous?{source_task_id:previous.taskId,base_brief:previous.brief,revision_instruction:previous.instruction,revision_mode:"cumulative"}:{}),
    preferences:{styles:brief.style?[String(brief.style)]:[],colors:list("colors"),elements,
      scenes:brief.useCase?[String(brief.useCase)]:[]}}},
    designer_origin:{session_id:session.id,version:session.version,template_id:session.template.id,
      product_id:session.template.productId,store_id:session.template.storeId,brief,
      ...(resolvedProcess ? { resolved_process: resolvedProcess } : {})}});
  return Object.freeze({...command,input:enhanced,fingerprint:designerFingerprint([command.agent,command.projectId,command.expectedPriceVersion,enhanced])});
}
