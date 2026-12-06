import { createDesignerWorkspaceRepository } from "../storage/postgres/designer-workspace-repository.ts";
import type { Database, QueryExecutor } from "../core/database.ts";
import type { AiProviderEngine } from "../context/ai-generation.ts";
import { normalizeAiGuideResult } from "../context/ai-guide.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureDesignerAllowance, captureDesignerCreate, captureDesignerGenerate, captureDesignerTurn, designerError, designerText, type DesignerAllowance } from "../context/designer-session.ts";
import type { AgentAppCommand, AgentAppPolicy } from "../context/agent-app-task.ts";
import { createPostgresDesignerRepository } from "../storage/postgres/designer-session-repository.ts";
import { createPostgresAgentAppTaskRepository } from "../storage/postgres/agent-app-task-repository.ts";
import { designerFailureDiagnostic } from "./designer-failure-diagnostic.ts";

export interface DesignerRuntimeOptions {
  readonly engine: Pick<AiProviderEngine,"guide"|"guideConfigured"|"guideProvider"|"guideModel">;
  readonly allowance: DesignerAllowance;
  readonly generationEnabled: boolean;
  readonly operationsEnabled?: boolean;
  readonly generationFlowEnabled?: boolean;
  readonly materialsEnabled?: boolean;
}
export function createDesignerSessionService(database:Database,creativePolicy:AgentAppPolicy,options:DesignerRuntimeOptions) {
  const repository=createPostgresDesignerRepository(database,options.operationsEnabled===true,options.generationFlowEnabled===true),allowance=captureDesignerAllowance(options.allowance),engine=options.engine;
  const provider=designerText(engine.guideProvider,100),model=designerText(engine.guideModel,200);
  const continuation={allowanceId:allowance.id,provider,model,scopeHash:creativePolicy.scopeHash,generationEnabled:options.generationEnabled===true};
  function configured(){if(engine.guideConfigured!==true)throw designerError("NOT_CONFIGURED",503);}
  async function admit(owner:string,tx:QueryExecutor,command:AgentAppCommand){
    if(options.generationEnabled!==true)throw designerError("GENERATION_DISABLED",503);
    const scoped:Database={query:(sql,p)=>tx.query(sql,p),run:work=>work(tx),health:()=>database.health(),close:async()=>{}};
    return createPostgresAgentAppTaskRepository(scoped,options.operationsEnabled===true).admit(owner,command,creativePolicy);
  }
  return {
    ...createDesignerWorkspaceRepository(database),
    async create(user:string,body:unknown){return repository.create(privateResultId(user),captureDesignerCreate(body));},
    get(user:string,id:string){return repository.get(privateResultId(user),privateResultId(id));},
    latest(user:string,templateId:unknown){return repository.latest(privateResultId(user),designerText(templateId,200));},
    async turn(user:string,id:string,body:unknown){configured();const input=captureDesignerTurn(body);
      if(input.referenceMaterialIds?.length&&!options.materialsEnabled)throw designerError("MATERIALS_UNAVAILABLE",503);
      return repository.enqueue(privateResultId(user),privateResultId(id),input,allowance,provider,model,creativePolicy.scopeHash);},
    async generate(user:string,id:string,body:unknown){
      const owner=privateResultId(user),input=captureDesignerGenerate(body);
      const receipt=await repository.generate(owner,privateResultId(id),input,(tx,command)=>admit(owner,tx,command),options.generationEnabled===true);
      // The repository has committed the conversation/version before this 409.
      // It is a business clarification, never a successful or uncertain image task.
      if("guidanceRequired" in receipt)throw Object.assign(designerError("GUIDANCE_REQUIRED",409),{message:"请查看 AI 对话中的说明，调整后再继续创作。"});
      const task=await createPostgresAgentAppTaskRepository(database).find(owner,receipt.id);
      if(!task)throw designerError("GENERATION_RECEIPT_UNKNOWN",503);
      return {item:task,replayed:receipt.replayed};
    },
    async runOnce(){
      configured();await repository.recover();
      if(await repository.continueGeneration(continuation,admit))return true;
      const claim=await repository.claim(allowance,provider,model);
      if(!claim)return false;
      const started=performance.now();
      let phase: "provider" | "validation" | "persistence" = "provider";
      try{
        const value=await engine.guide(claim.input);
        phase="validation";
        const result=normalizeAiGuideResult(value);
        if(result.mode!=="live")throw designerError("RESPONSE_INVALID",502);
        if(result.status==="ready_to_generate"&&(result.generationPrompt.length>1800
          ||result.concepts.some(concept=>String(concept.generationPrompt).length>1800)))throw designerError("RESPONSE_INVALID",502);
        phase="persistence";
        await repository.finish(claim,result);
      }catch(cause){
        // No provider body or error text is exposed. A transport/commit uncertainty never causes a second call.
        const invalid=(cause as {code?:unknown}|null)?.code==="AI_PROVIDER_INVALID_RESPONSE" || (cause as {code?:unknown}|null)?.code==="AI_DESIGNER_RESPONSE_INVALID";
        console.warn(JSON.stringify(designerFailureDiagnostic(claim.id,cause,phase,performance.now()-started)));
        await repository.fail(claim,!invalid);
      }
      await repository.continueGeneration(continuation,admit);
      return true;
    },
  };
}
