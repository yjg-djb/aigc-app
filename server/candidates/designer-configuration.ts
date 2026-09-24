import { captureDesignerAllowance, designerError, designerText } from "../context/designer-session.ts";
import { createProviderAiEngine } from "../engines/provider-ai-engine.ts";
import type { DesignerRuntimeOptions } from "./designer-session-service.ts";
import { aiOperationsEnabled } from "./ai-operations-configuration.ts";

/** Credentials stay inside the already-owned server resource factory. No .env loading or default quota. */
export function loadDesignerRuntimeOptions(environment:Readonly<Record<string,string|undefined>>,transport:typeof fetch=fetch):DesignerRuntimeOptions|undefined {
  if(environment.AGENT_APP_DESIGNER_ENABLED===undefined||environment.AGENT_APP_DESIGNER_ENABLED==="false")return undefined;
  if(environment.AGENT_APP_DESIGNER_ENABLED!=="true")throw designerError("CONFIGURATION_INVALID",500);
  try{
    const flag=environment.AGENT_APP_DESIGNER_GENERATION_ENABLED;
    if(flag!=="true"&&flag!=="false")throw Error("generation gate missing");
    const flow=environment.AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED;
    if(flow!==undefined&&flow!=="true"&&flow!=="false")throw Error("generation flow gate invalid");
    const allowance=captureDesignerAllowance({id:designerText(environment.AGENT_APP_DESIGNER_ALLOWANCE_ID,100),
      maximumCalls:Number(environment.AGENT_APP_DESIGNER_MAX_CALLS),dailyUserLimit:Number(environment.AGENT_APP_DESIGNER_DAILY_USER_LIMIT),
      expiresAt:designerText(environment.AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT,100)});
    const engine=createProviderAiEngine({imageProvider:"doubao",imageModel:"unused-designer-text-only",allowDemo:false,
      textApiKey:designerText(environment.AGENT_APP_DESIGNER_API_KEY,4096),textModel:designerText(environment.AGENT_APP_DESIGNER_MODEL,200),timeoutMs:60000},
      {fetch:transport,resolveHostname:async()=>{throw designerError("TEXT_ONLY",500);}});
    return Object.freeze({engine,allowance,generationEnabled:flag==="true",operationsEnabled:aiOperationsEnabled(environment),generationFlowEnabled:flow==="true"});
  }catch{throw designerError("CONFIGURATION_INVALID",500);}
}
