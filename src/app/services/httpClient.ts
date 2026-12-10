import { recordApiMetric } from "./telemetry";
import { sendApiBlobRequest, sendApiRequest } from "./httpTransport";
import { presentationDemoEnabled } from "../runtime/runtimeMode";

let accessTokenProvider: (() => string | null | Promise<string | null>) | null = null;
let sessionRecoveryProvider: (() => string | null | Promise<string | null>) | null = null;
let sessionRecoveryPromise: Promise<string | null> | null = null;

export function setApiAccessTokenProvider(provider: (() => string | null | Promise<string | null>) | null) {
  accessTokenProvider = provider;
}

export function setApiSessionRecoveryProvider(provider: (() => string | null | Promise<string | null>) | null) {
  sessionRecoveryProvider = provider;
  sessionRecoveryPromise = null;
}

async function recoverSession(): Promise<string | null> {
  if (!sessionRecoveryProvider) return null;
  if (!sessionRecoveryPromise) {
    sessionRecoveryPromise = Promise.resolve(sessionRecoveryProvider()).finally(() => {
      sessionRecoveryPromise = null;
    });
  }
  return sessionRecoveryPromise;
}

export interface ApiResponseMetadata<T>{readonly data:T;readonly status:number;readonly requestId:string|null;readonly idempotencyKey:string|null;readonly idempotencyReplayed:boolean|null;}

export class ApiRequestError extends Error {
  readonly status:number;
  readonly code:string|null;
  readonly traceId:string|null;

  constructor(message:string,status:number,code:string|null,traceId:string|null){
    super(message);
    this.name="ApiRequestError";
    this.status=status;
    this.code=code;
    this.traceId=traceId;
  }
}

export interface ApiRequestScope { readonly accessToken: string; readonly isCurrent: () => boolean; }

/** Capture credentials only while the originating view is current; scoped calls never auto-replay writes. */
export async function captureApiRequestScope(isCurrent: () => boolean): Promise<ApiRequestScope> {
  if (!isCurrent()) throw new ApiRequestError("当前请求会话已结束", 401, "API_SESSION_CHANGED", null);
  const accessToken = await accessTokenProvider?.();
  if (!isCurrent()) throw new ApiRequestError("当前请求会话已结束", 401, "API_SESSION_CHANGED", null);
  if (!accessToken) throw new ApiRequestError("请先登录后操作售后", 401, "UNAUTHORIZED", null);
  return { accessToken, isCurrent };
}

export async function apiRequestWithMetadata<T>(path: string, init?: RequestInit, scope?: ApiRequestScope): Promise<ApiResponseMetadata<T>> {
  const checkScope = () => { if (scope && (!scope.isCurrent() || init?.signal?.aborted)) throw new ApiRequestError("当前请求会话已结束", 401, "API_SESSION_CHANGED", null); };
  checkScope();
  const started=performance.now();
  let response:Response;
  try { const token = scope ? scope.accessToken : await accessTokenProvider?.() ?? null; checkScope(); response=await sendApiRequest(path,init,token); checkScope(); }
  catch(error){ recordApiMetric(path,performance.now()-started,0);throw error; }
  if (response.status === 401 && !scope && !presentationDemoEnabled && sessionRecoveryProvider) {
    const recoveredToken = await recoverSession();
    if (recoveredToken) response = await sendApiRequest(path,init,recoveredToken);
  }
  recordApiMetric(path,performance.now()-started,response.status);
  const payload:unknown = await response.json().catch(() => ({}));
  checkScope();
  if (!response.ok) {
    const body=payload&&typeof payload==="object"&&!Array.isArray(payload)?payload as Record<string,unknown>:{};
    const traceId=response.headers.get("X-Request-Id")||response.headers.get("X-Trace-Id"),message=String(body.message||(response.status===413?"上传内容太大，请换一张较小的图片后重试":"服务暂时不可用，请稍后重试")),code=typeof body.code==="string"?body.code:response.status===413?"PAYLOAD_TOO_LARGE":null;
    throw new ApiRequestError(traceId?`${message}（Trace ID：${traceId}）`:message,response.status,code,traceId);
  }
  const replayed=response.headers.get("X-Idempotency-Replayed");
  return{data:payload as T,status:response.status,requestId:response.headers.get("X-Request-Id")||response.headers.get("X-Trace-Id"),idempotencyKey:response.headers.get("X-Idempotency-Key"),idempotencyReplayed:replayed==="true"?true:replayed==="false"?false:null};
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {return(await apiRequestWithMetadata<T>(path,init)).data;}

export async function apiBlobRequest(path: string, signal?: AbortSignal): Promise<Blob> {
  const token = await accessTokenProvider?.() ?? null;
  let response = await sendApiBlobRequest(path, signal, token);
  if (response.status === 401 && !presentationDemoEnabled && sessionRecoveryProvider) {
    const recoveredToken = await recoverSession();
    if (recoveredToken) response = await sendApiBlobRequest(path, signal, recoveredToken);
  }
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? "当前账号无权查看该私有证件原件"
      : response.status === 404
        ? "未找到该私有证件原件"
        : "私有证件图片暂时无法读取";
    throw new ApiRequestError(message, response.status, "PRIVATE_IMAGE_LOAD_FAILED", response.headers.get("X-Request-Id"));
  }
  const contentType = (response.headers.get("Content-Type") || "").toLowerCase();
  if (contentType && !contentType.startsWith("image/")) {
    throw new ApiRequestError("返回内容不是有效的图片格式", 502, "PRIVATE_IMAGE_INVALID_CONTENT_TYPE", response.headers.get("X-Request-Id"));
  }
  return response.blob();
}
