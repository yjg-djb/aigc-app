import { aiGenerationError } from "./ai-generation.ts";
import { requireCreativeAgentId } from "./creative-agent-task.ts";

// Text-first creation subset of the existing Python CreativeAgentInput contract.
// Asset ingestion and confirmed-design display have separate ownership boundaries.
export interface CreativeAgentDesignInput {
  readonly projectId:string;
  readonly idempotencyKey:string;
  readonly requestText:string;
  readonly productType?:string;
  readonly constraints?:readonly string[];
}

function invalid():Error{return aiGenerationError("创作输入无效",400,"AI_AGENT_DESIGN_INPUT_INVALID");}
function boundedText(value:unknown,max:number):string {
  if(typeof value!=="string")throw invalid();
  const text=value.trim();
  if(!text||Array.from(text).length>max)throw invalid();
  return text;
}

export function captureCreativeAgentDesignInput(value:unknown):Readonly<Record<string,unknown>> {
  if(!value||typeof value!=="object"||Array.isArray(value)
    || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw invalid();
  const fields=Object.getOwnPropertyDescriptors(value);
  const allowed=new Set(["projectId","idempotencyKey","requestText","productType","constraints"]);
  if(Object.getOwnPropertySymbols(value).length||Object.entries(fields).some(([key,item])=>!allowed.has(key)||!("value" in item)||!item.enumerable))throw invalid();
  const read=(key:string):unknown=>fields[key]?.value;
  const projectId=requireCreativeAgentId(read("projectId"),"项目");
  const idempotencyKey=requireCreativeAgentId(read("idempotencyKey"),"幂等键");
  const text=boundedText(read("requestText"),5_000);
  const productType=read("productType");
  const constraints=read("constraints");
  const copied:string[]=[];
  if(constraints!==undefined){
    if(!Array.isArray(constraints)||constraints.length>30||Object.getOwnPropertySymbols(constraints).length)throw invalid();
    const items=Object.getOwnPropertyDescriptors(constraints);
    if(Object.keys(items).length!==constraints.length+1)throw invalid();
    for(let index=0;index<constraints.length;index++){
      const item=items[String(index)];
      if(!item||!("value" in item)||!item.enumerable)throw invalid();
      // App boundary is narrower than the unbounded upstream constraint strings.
      copied.push(boundedText(item.value,1_000));
    }
  }
  return Object.freeze({project_id:projectId,idempotency_key:idempotencyKey,
    creative:Object.freeze({text,...(productType===undefined?{}:{product_type:boundedText(productType,120)}),constraints:Object.freeze(copied)}),
    // The legacy production endpoint otherwise defaults to generating display too.
    skip_presentation:true});
}
