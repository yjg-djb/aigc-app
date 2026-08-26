import { aiGenerationError,requireAiUuid } from "../context/ai-generation.ts";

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
  contract():Promise<AgentContract>;
  createTask(userId:string,input:Record<string,unknown>):Promise<unknown>;
  task(taskId:string):Promise<unknown>;
  control(taskId:string,action:CreativeAgentAction):Promise<never>;
}

const DEFAULT_CONTRACT_VERSION="1.0.0";
const DEFAULT_RELEASE_SCOPE="pre_integration_only";
function object(value:unknown):Record<string,unknown>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function enabled(value:unknown):boolean{return /^(1|true|yes)$/iu.test(String(value||"").trim());}
function stagingDisabled():Error{return aiGenerationError("Creative Agent staging 未启用",503,"AI_ENGINE_DISABLED");}
function upstreamError(status:number):Error{
  if(status===404)return aiGenerationError("Creative Agent 任务不存在",404,"AI_ENGINE_TASK_NOT_FOUND");
  if(status===400||status===409||status===422)return aiGenerationError("Creative Agent 拒绝了请求",422,"AI_ENGINE_REQUEST_REJECTED");
  if(status===401||status===403)return aiGenerationError("Creative Agent 服务认证失败",502,"AI_ENGINE_AUTH_FAILED");
  if(status===429)return aiGenerationError("Creative Agent 暂时限流",503,"AI_ENGINE_RATE_LIMITED");
  return aiGenerationError("Creative Agent 服务暂时不可用",502,"AI_ENGINE_UPSTREAM_FAILED");
}
function normalizeTask(value:unknown):Record<string,unknown>{
  const envelope=object(value),source=object(envelope.task||envelope.data||envelope);
  const taskId=requireAiUuid(source.task_id||source.taskId||source.id,"Agent 任务");
  const providerStatus=String(source.status||"").toLowerCase();
  const statuses:Record<string,string>={queued:"queued",pending:"queued",running:"processing",processing:"processing",completed:"completed",succeeded:"completed",failed:"failed",error:"failed"};
  const status=statuses[providerStatus];
  if(!status)throw aiGenerationError("Creative Agent 返回了未知任务状态",502,"AI_ENGINE_INVALID_RESPONSE");
  return{taskId,status,providerStatus,result:source.result??source.output??null,error:source.error??null,createdAt:source.created_at??source.createdAt??null,updatedAt:source.updated_at??source.updatedAt??null};
}

export function createAiEngineStagingAdapter(environment:NodeJS.ProcessEnv=process.env,fetchImpl:FetchLike=fetch):AiEngineStagingAdapter{
  const isEnabled=enabled(environment.AI_ENGINE_ENABLED);
  if(enabled(environment.AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED))throw aiGenerationError("Creative Agent staging 禁止真实用户流量",500,"AI_ENGINE_TRAFFIC_GATE_INVALID");
  if(!isEnabled){return{async contract(){throw stagingDisabled();},async createTask(){throw stagingDisabled();},async task(){throw stagingDisabled();},async control(){throw stagingDisabled();}};}

  const contractVersion=String(environment.AI_ENGINE_CONTRACT_VERSION||DEFAULT_CONTRACT_VERSION).trim();
  const releaseScope=String(environment.AI_ENGINE_RELEASE_SCOPE||DEFAULT_RELEASE_SCOPE).trim();
  const token=String(environment.AI_ENGINE_API_TOKEN||"").trim();
  const timeoutMs=Math.max(1000,Math.min(60_000,Number(environment.AI_ENGINE_TIMEOUT_MS||15_000)||15_000));
  let base:URL;
  try{base=new URL(String(environment.AI_ENGINE_BASE_URL||""));}catch{throw aiGenerationError("AI_ENGINE_BASE_URL 配置无效",500,"AI_ENGINE_CONFIGURATION_INVALID");}
  if(base.protocol!=="https:"||base.search||base.hash)throw aiGenerationError("AI_ENGINE_BASE_URL 必须是无查询参数的 HTTPS 地址",500,"AI_ENGINE_CONFIGURATION_INVALID");
  const baseUrl=base.toString().replace(/\/$/u,"");

  async function request(path:string,init:RequestInit={}):Promise<unknown>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    const headers=new Headers(init.headers);headers.set("Accept","application/json");
    if(init.body)headers.set("Content-Type","application/json");
    if(token)headers.set("Authorization",`Bearer ${token}`);
    try{
      const response=await fetchImpl(`${baseUrl}${path}`,{...init,headers,signal:controller.signal});
      if(!response.ok)throw upstreamError(response.status);
      const text=await response.text();
      try{return text?JSON.parse(text):{};}catch{throw aiGenerationError("Creative Agent 返回了无效 JSON",502,"AI_ENGINE_INVALID_RESPONSE");}
    }catch(error){
      if(error instanceof Error&&"statusCode" in error)throw error;
      if(error instanceof Error&&error.name==="AbortError")throw aiGenerationError("Creative Agent 请求超时",504,"AI_ENGINE_TIMEOUT");
      throw aiGenerationError("无法连接 Creative Agent",502,"AI_ENGINE_UNAVAILABLE");
    }finally{clearTimeout(timer);}
  }

  let verifiedContract:Promise<AgentContract>|undefined;
  async function contract():Promise<AgentContract>{
    verifiedContract??=(async()=>{
      const manifest=object(await request("/mobile-contract/manifest"));
      if(String(manifest.contract_version)!==contractVersion||String(manifest.release_scope)!==releaseScope||manifest.real_user_traffic_allowed!==false){
        throw aiGenerationError("Creative Agent 合同与 staging 门禁不匹配",502,"AI_ENGINE_CONTRACT_MISMATCH");
      }
      return{contractVersion,schemaVersion:contractVersion,releaseScope,realUserTrafficAllowed:false,capabilities:{create:true,query:true,cancel:false,resume:false}};
    })();
    return verifiedContract;
  }

  return{
    contract,
    async createTask(userId:string,input:Record<string,unknown>){
      await contract();
      const upstreamUserId=requireAiUuid(userId,"用户"),projectId=requireAiUuid(input.project_id||input.projectId,"项目"),idempotencyKey=requireAiUuid(input.idempotency_key,"幂等键"),creative=object(input.creative);
      if(!Object.keys(creative).length)throw aiGenerationError("创意任务内容不能为空");
      const payload={user_id:upstreamUserId,project_id:projectId,creative,...(input.image===undefined?{}:{image:object(input.image)}),...(input.presentation===undefined?{}:{presentation:object(input.presentation)}),...(input.skip_presentation===undefined?{}:{skip_presentation:Boolean(input.skip_presentation)})};
      const response=await request("/production/tasks",{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify(payload)});
      return normalizeTask(response);
    },
    async task(taskId:string){await contract();return normalizeTask(await request(`/tasks/${encodeURIComponent(requireAiUuid(taskId,"Agent 任务"))}`));},
    async control(taskId:string,action:CreativeAgentAction):Promise<never>{requireAiUuid(taskId,"Agent 任务");throw aiGenerationError(`Creative Agent staging 不支持${action==="cancel"?"取消":"恢复"}任务`,501,"AI_ENGINE_CAPABILITY_UNAVAILABLE");},
  };
}
