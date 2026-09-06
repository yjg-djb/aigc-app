import { createHash } from "node:crypto";
import { aiGenerationError,requireAiUuid } from "../context/ai-generation.ts";
import { captureCreativeAgentCommand,normalizeCreativeAgentTask,requireCreativeAgentId,type CreativeAgentTask } from "./creative-agent-task.ts";
import { createCreativeAgentRequest } from "./creative-agent-http.ts";

type FetchLike=typeof fetch;
type CreativeAgentAction="cancel"|"resume";
type AgentContract={
  readonly contractVersion:string;
  readonly schemaVersion:string;
  readonly releaseScope:string;
  readonly realUserTrafficAllowed:false;
  readonly capabilities:{readonly create:true;readonly query:true;readonly cancel:false;readonly resume:false};
};
export interface AiEngineStagingAdapter{
  readonly submissionScope:string|null;
  contract():Promise<AgentContract>;
  preflightSubmission():Promise<void>;
  createTask(userId:string,input:Record<string,unknown>):Promise<CreativeAgentTask>;
  task(taskId:string,signal?:AbortSignal):Promise<CreativeAgentTask>;
  control(taskId:string,action:CreativeAgentAction):Promise<never>;
}

const DEFAULT_CONTRACT_VERSION="1.0.0";
const DEFAULT_RELEASE_SCOPE="pre_integration_only";
function object(value:unknown):Record<string,unknown>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function enabled(value:unknown):boolean{return /^(1|true|yes)$/iu.test(String(value||"").trim());}
function stagingDisabled():Error{return aiGenerationError("Creative Agent staging 未启用",503,"AI_ENGINE_DISABLED");}

export function createAiEngineStagingAdapter(environment:NodeJS.ProcessEnv=process.env,fetchImpl:FetchLike=fetch):AiEngineStagingAdapter{
  const isEnabled=enabled(environment.AI_ENGINE_ENABLED);
  if(enabled(environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED))throw aiGenerationError("Creative Agent staging 禁止真实用户流量",500,"AI_ENGINE_TRAFFIC_GATE_INVALID");
  if(!isEnabled){return{submissionScope:null,async contract(){throw stagingDisabled();},async preflightSubmission(){throw stagingDisabled();},async createTask(){throw stagingDisabled();},async task(){throw stagingDisabled();},async control(){throw stagingDisabled();}};}

  const contractVersion=String(environment.AI_ENGINE_CONTRACT_VERSION||DEFAULT_CONTRACT_VERSION).trim();
  const releaseScope=String(environment.AI_ENGINE_RELEASE_SCOPE||DEFAULT_RELEASE_SCOPE).trim();
  const token=String(environment.AI_ENGINE_API_TOKEN||"").trim();
  const timeoutMs=Math.max(1000,Math.min(60_000,Number(environment.AI_ENGINE_TIMEOUT_MS||15_000)||15_000));
  let base:URL;
  try{base=new URL(String(environment.AI_ENGINE_BASE_URL||""));}catch{throw aiGenerationError("AI_ENGINE_BASE_URL 配置无效",500,"AI_ENGINE_CONFIGURATION_INVALID");}
  if(base.protocol!=="https:"||base.search||base.hash||base.username||base.password)throw aiGenerationError("AI_ENGINE_BASE_URL 必须是不含凭据、查询参数或片段的 HTTPS 地址",500,"AI_ENGINE_CONFIGURATION_INVALID");
  const baseUrl=base.toString().replace(/\/$/u,"");
  const submissionScope=createHash("sha256").update(JSON.stringify({baseUrl,contractVersion,releaseScope})).digest("hex");

  const request=createCreativeAgentRequest({baseUrl,token,timeoutMs,fetcher:fetchImpl});

  let verifiedContract:Promise<AgentContract>|undefined;
  async function contract():Promise<AgentContract>{
    if(verifiedContract)return verifiedContract;
    const pending=(async():Promise<AgentContract>=>{
      const manifest=object(await request("/mobile-contract/manifest"));
      if(manifest.contract_version!==contractVersion||manifest.release_scope!==releaseScope||manifest.real_user_traffic_allowed!==false){
        throw aiGenerationError("Creative Agent 合同与 staging 门禁不匹配",502,"AI_ENGINE_CONTRACT_MISMATCH");
      }
      return Object.freeze({contractVersion,schemaVersion:contractVersion,releaseScope,realUserTrafficAllowed:false,capabilities:Object.freeze({create:true,query:true,cancel:false,resume:false})});
    })();
    verifiedContract=pending;
    try{return await pending;}catch(error){if(verifiedContract===pending)verifiedContract=undefined;throw error;}
  }

  async function waitForReadContract(signal?:AbortSignal):Promise<void>{
    signal?.throwIfAborted();
    if(!signal){await contract();return;}
    let onAbort!:()=>void;
    const cancelled=new Promise<never>((_resolve,reject)=>{onAbort=()=>reject(signal.reason);});
    signal.addEventListener("abort",onAbort,{once:true});
    try{await Promise.race([contract(),cancelled]);signal.throwIfAborted();}
    finally{signal.removeEventListener("abort",onAbort);}
    // Only this caller stops waiting. Shared verification retains its own timeout and cache lifecycle.
  }

  return{
    submissionScope,
    contract,
    async preflightSubmission(){await contract();},
    async createTask(userId:string,input:Record<string,unknown>){
      const command=captureCreativeAgentCommand(userId,input);
      await contract();
      const response=await request("/production/tasks",{method:"POST",headers:{"Idempotency-Key":command.idempotencyKey},body:command.body});
      return normalizeCreativeAgentTask(response);
    },
    async task(taskId:string,signal?:AbortSignal){
      const expectedTaskId=requireCreativeAgentId(taskId,"Agent 任务");signal?.throwIfAborted();
      await waitForReadContract(signal);signal?.throwIfAborted();
      const response=await request(`/tasks/${encodeURIComponent(expectedTaskId)}`,{signal});signal?.throwIfAborted();
      return normalizeCreativeAgentTask(response,expectedTaskId);
    },
    async control(taskId:string,action:CreativeAgentAction):Promise<never>{requireAiUuid(taskId,"Agent 任务");throw aiGenerationError(`Creative Agent staging 不支持${action==="cancel"?"取消":"恢复"}任务`,501,"AI_ENGINE_CAPABILITY_UNAVAILABLE");},
  };
}
