import { aiGenerationError,requireAiUuid } from "./ai-generation.ts";

export interface CreativeAgentTask {
  readonly taskId:string;
  readonly taskVersion?:number;
  readonly status:"queued"|"processing"|"completed"|"failed";
  readonly providerStatus:string;
  // Provider artifacts remain opaque until the owned-result contract validates them.
  readonly result:unknown;
  readonly error:unknown;
  readonly createdAt:string|null;
  readonly updatedAt:string|null;
}

function invalidInput():Error{return aiGenerationError("Creative Agent 创建参数无效",400,"AI_ENGINE_REQUEST_INVALID");}
function invalidResponse():Error{return aiGenerationError("Creative Agent 返回了无效任务",502,"AI_ENGINE_INVALID_RESPONSE");}
function record(value:unknown):value is Record<string,unknown>{
  return value!==null && typeof value==="object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null);
}
function taskTimestamp(value:unknown):string|null {
  if(value===undefined || value===null) return null;
  if(typeof value!=="string" || !Number.isFinite(Date.parse(value))) throw invalidResponse();
  return value;
}
export function requireCreativeAgentId(value:unknown,label:string):string {
  if(typeof value!=="string") throw invalidInput();
  return requireAiUuid(value,label);
}

// Validate a bounded plain JSON tree without invoking accessors or toJSON hooks.
export function requireJsonTree(value:unknown):void {
  let nodes=0;
  const ancestors=new Set<object>();
  function visit(current:unknown,depth:number):void {
    if(++nodes>20_000 || depth>32) throw invalidInput();
    if(current===null || typeof current==="string" || typeof current==="boolean") return;
    if(typeof current==="number" && Number.isFinite(current)) return;
    if(typeof current!=="object" || current===null || ancestors.has(current)) throw invalidInput();
    if(!Array.isArray(current) && !record(current)) throw invalidInput();
    if(Object.getOwnPropertySymbols(current).length) throw invalidInput();
    ancestors.add(current);
    const descriptors=Object.getOwnPropertyDescriptors(current);
    if(Array.isArray(current) && Object.keys(descriptors).length!==current.length+1) throw invalidInput();
    for(const [key,descriptor] of Object.entries(descriptors)) {
      if(Array.isArray(current) && key==="length") continue;
      if(Array.isArray(current) && (!/^(0|[1-9]\d*)$/u.test(key) || Number(key)>=current.length)) throw invalidInput();
      if(!("value" in descriptor) || !descriptor.enumerable) throw invalidInput();
      visit(descriptor.value,depth+1);
    }
    ancestors.delete(current);
  }
  visit(value,0);
}

export function captureCreativeAgentCommand(userId:unknown,input:unknown):Readonly<{idempotencyKey:string;body:string}> {
  if(!record(input)) throw invalidInput();
  requireJsonTree(input);
  const upstreamUserId=requireCreativeAgentId(userId,"用户");
  const projectId=requireCreativeAgentId(input.project_id ?? input.projectId,"项目");
  if(input.project_id!==undefined && input.projectId!==undefined && requireCreativeAgentId(input.projectId,"项目")!==projectId) throw invalidInput();
  const idempotencyKey=requireCreativeAgentId(input.idempotency_key,"幂等键");
  if(!record(input.creative) || !Object.keys(input.creative).length) throw invalidInput();
  if(input.image!==undefined && !record(input.image) || input.presentation!==undefined && !record(input.presentation)
    || input.skip_presentation!==undefined && typeof input.skip_presentation!=="boolean") throw invalidInput();
  const body=JSON.stringify({user_id:upstreamUserId,project_id:projectId,creative:input.creative,
    ...(input.image===undefined?{}:{image:input.image}),...(input.presentation===undefined?{}:{presentation:input.presentation}),
    ...(input.skip_presentation===undefined?{}:{skip_presentation:input.skip_presentation})});
  if(Buffer.byteLength(body,"utf8")>256*1024) throw invalidInput();
  return Object.freeze({idempotencyKey,body});
}

export function normalizeCreativeAgentTask(value:unknown,expectedTaskId?:string):CreativeAgentTask {
  if(!record(value)) throw invalidResponse();
  const source=Object.hasOwn(value,"task")?value.task:Object.hasOwn(value,"data")?value.data:value;
  if(!record(source)) throw invalidResponse();
  const identifiers=[source.task_id,source.taskId,source.id].filter(id=>id!==undefined);
  let taskId:string;
  try {
    if(!identifiers.length) throw invalidResponse();
    const ids=identifiers.map(id=>requireCreativeAgentId(id,"Agent 任务"));
    taskId=ids[0]!;
    if(ids.some(id=>id!==taskId) || expectedTaskId!==undefined && taskId!==expectedTaskId) throw invalidResponse();
  } catch {throw invalidResponse();}
  if(typeof source.status!=="string") throw invalidResponse();
  const providerStatus=source.status.toLowerCase();
  const statuses=new Map<string,CreativeAgentTask["status"]>([["queued","queued"],["pending","queued"],["running","processing"],["processing","processing"],["completed","completed"],["succeeded","completed"],["failed","failed"],["error","failed"]]);
  const status=statuses.get(providerStatus);
  if(!status) throw invalidResponse();
  const taskVersion=source.task_version!==undefined?source.task_version:source.taskVersion;
  if(taskVersion!==undefined&&(!Number.isSafeInteger(taskVersion)||Number(taskVersion)<1
    ||source.task_version!==undefined&&source.taskVersion!==undefined&&source.task_version!==source.taskVersion))throw invalidResponse();
  return Object.freeze({taskId,...(taskVersion===undefined?{}:{taskVersion:taskVersion as number}),status,providerStatus,result:source.result??source.output??null,error:source.error??null,
    createdAt:taskTimestamp(source.created_at??source.createdAt),updatedAt:taskTimestamp(source.updated_at??source.updatedAt)});
}
