import { aiGenerationError } from "../context/ai-generation.ts";

const MAX_RESPONSE_BYTES=1_048_576;
const MAX_RESPONSE_CHUNKS=4096;

export function createCreativeAgentRequest(options:{readonly baseUrl:string;readonly token:string;readonly timeoutMs:number;readonly fetcher:typeof fetch}) {
  return async function request(path:string,init:RequestInit={},bodyMode:"json"|"binary"="json"):Promise<unknown> {
    const signal=init.signal;
    signal?.throwIfAborted();
    const controller=new AbortController();
    const deadlineAt=Date.now()+options.timeoutMs;
    const localErrors=new WeakSet<Error>();
    function failure(message:string,status:number,code:string):Error {
      const error=aiGenerationError(message,status,code);localErrors.add(error);return error;
    }
    const timeout=()=>failure("Creative Agent 请求超时",504,"AI_ENGINE_TIMEOUT");
    const invalid=()=>failure("Creative Agent 返回了无效 JSON",502,"AI_ENGINE_INVALID_RESPONSE");
    const tooLarge=()=>failure("Creative Agent 响应超出读取限制",502,"AI_ENGINE_RESPONSE_TOO_LARGE");
    let stopped=false,reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    let callerAbort:{readonly reason:unknown}|undefined;
    let timer:ReturnType<typeof setTimeout>|undefined;
    function cancelBody(body:ReadableStream<Uint8Array>|undefined|null):void {
      // Cancellation is best effort: an uncooperative transport must not delay or replace the primary failure.
      const cancellation=reader?reader.cancel():body?.cancel();
      if(cancellation) void cancellation.catch(()=>undefined);
    }
    function checkDeadline():void {if(callerAbort)throw callerAbort.reason;if(stopped||Date.now()>=deadlineAt)throw timeout();}
    let rejectCancellation!:(reason:unknown)=>void;
    const cancelled=new Promise<never>((_resolve,reject)=>{rejectCancellation=reject;});
    function onAbort():void {
      if(stopped)return;
      stopped=true;callerAbort={reason:signal?.reason};rejectCancellation(callerAbort.reason);controller.abort();cancelBody(null);
    }
    signal?.addEventListener("abort",onAbort,{once:true});
    const deadline=new Promise<never>((_resolve,reject)=>{
      timer=setTimeout(()=>{
        stopped=true;reject(timeout());controller.abort();cancelBody(null);
      },options.timeoutMs);
    });
    const reading=(async()=>{
      checkDeadline();
      const headers=new Headers(init.headers);headers.set("Accept","application/json");
      if(init.body&&bodyMode==="json")headers.set("Content-Type","application/json");
      if(options.token)headers.set("Authorization",`Bearer ${options.token}`);
      const response=await options.fetcher(`${options.baseUrl}${path}`,{...init,headers,signal:controller.signal,redirect:"error"});
      try {
        checkDeadline();
        if(response.redirected)throw failure("Creative Agent 不允许重定向",502,"AI_ENGINE_UPSTREAM_FAILED");
        if(!response.ok&&bodyMode==="json"){
          const status=response.status;
          if(status===404)throw failure("Creative Agent 任务不存在",404,"AI_ENGINE_TASK_NOT_FOUND");
          if(status===400||status===409||status===422)throw failure("Creative Agent 拒绝了请求",422,"AI_ENGINE_REQUEST_REJECTED");
          if(status===401||status===403)throw failure("Creative Agent 服务认证失败",502,"AI_ENGINE_AUTH_FAILED");
          if(status===429)throw failure("Creative Agent 暂时限流",503,"AI_ENGINE_RATE_LIMITED");
          throw failure("Creative Agent 服务暂时不可用",502,"AI_ENGINE_UPSTREAM_FAILED");
        }
        const declared=response.headers.get("content-length");
        if(declared&&/^\d+$/u.test(declared)&&Number(declared)>MAX_RESPONSE_BYTES)throw tooLarge();
        if(!response.body)throw invalid();
        reader=response.body.getReader();
        const chunks:Uint8Array[]=[];
        let bytes=0,count=0;
        while(true){
          checkDeadline();
          const item=await reader.read();
          checkDeadline();
          if(item.done)break;
          bytes+=item.value.byteLength;
          if(bytes>MAX_RESPONSE_BYTES||++count>MAX_RESPONSE_CHUNKS)throw tooLarge();
          chunks.push(item.value);
        }
        try {
          const value:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,bytes)));
          checkDeadline();
          // Binary callers own their explicit protocol, including bounded non-2xx bodies.
          // Existing JSON calls keep the prior response and status mapping unchanged.
          return bodyMode==="binary"?{status:response.status,body:value}:value;
        }catch(error){if(error instanceof Error&&localErrors.has(error))throw error;throw invalid();}
      }catch(error){cancelBody(response.body);throw error;}
      finally{reader?.releaseLock();reader=undefined;}
    })();
    try{return await Promise.race([reading,deadline,cancelled]);}
    catch(error){
      controller.abort();
      if(callerAbort)throw callerAbort.reason;
      if(error instanceof Error&&localErrors.has(error))throw error;
      throw failure("无法连接 Creative Agent",502,"AI_ENGINE_UNAVAILABLE");
    }finally{stopped=true;if(timer!==undefined)clearTimeout(timer);signal?.removeEventListener("abort",onAbort);}
  };
}
