import { ApiRequestError, type ApiResponseMetadata } from "../../services/httpClient";

export type PublicReadAuth = "none" | "optional" | "required";

export type PublicReadEvidence<
  Auth extends PublicReadAuth = PublicReadAuth,
  Scope extends string = string,
> = {
  readonly auth:Auth;
  readonly scope:Scope;
  readonly requestId:string;
};

export type PublicReadFailure = {
  readonly code:string;
  readonly message:string;
  readonly traceId:string | null;
};

export class PublicReadProtocolError extends Error {
  readonly code:string;
  readonly traceId:string | null;

  constructor(code:string,message:string,traceId:string | null=null){
    super(message);
    this.name="PublicReadProtocolError";
    this.code=code;
    this.traceId=traceId;
  }
}

function withoutTraceSuffix(message:string,traceId:string | null):string{
  if(!traceId)return message;
  const suffix=`（Trace ID：${traceId}）`;
  return message.endsWith(suffix)?message.slice(0,-suffix.length):message;
}

export function publicReadFailure(
  cause:unknown,
  fallbackCode:string,
  fallbackMessage:string,
):PublicReadFailure{
  if(cause instanceof PublicReadProtocolError){
    return{code:cause.code,message:cause.message,traceId:cause.traceId};
  }
  if(cause instanceof ApiRequestError){
    return{
      code:cause.code?.trim()||fallbackCode,
      message:withoutTraceSuffix(cause.message.trim()||fallbackMessage,cause.traceId),
      traceId:cause.traceId,
    };
  }
  return{
    code:fallbackCode,
    message:cause instanceof Error&&cause.message.trim()?cause.message:fallbackMessage,
    traceId:null,
  };
}

export function requirePublicRead<T,Auth extends PublicReadAuth,Scope extends string>(
  response:ApiResponseMetadata<T>,
  contract:{
    readonly auth:Auth;
    readonly scope:Scope;
    readonly invalidCode:string;
    readonly invalidMessage:string;
  },
):{readonly value:T;readonly evidence:PublicReadEvidence<Auth,Scope>}{
  const requestId=response.requestId?.trim()||null;
  if(response.status!==200||!requestId){
    throw new ApiRequestError(
      contract.invalidMessage,
      response.status,
      contract.invalidCode,
      requestId,
    );
  }
  return{
    value:response.data,
    evidence:{auth:contract.auth,scope:contract.scope,requestId},
  };
}

export function requirePublicPageLimit(value:number,maximum:number,code:string,label:string):number{
  if(!Number.isInteger(value)||value<1||value>maximum){
    throw new ApiRequestError(`${label}页大小必须为 1–${maximum} 的整数`,0,code,null);
  }
  return value;
}

export function withProtocolTrace<T>(requestId:string,validate:()=>T):T{
  try{return validate();}
  catch(cause){
    if(cause instanceof PublicReadProtocolError&&!cause.traceId){
      throw new PublicReadProtocolError(cause.code,cause.message,requestId);
    }
    throw cause;
  }
}
