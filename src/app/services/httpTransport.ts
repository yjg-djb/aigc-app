import { presentationDemoEnabled } from "../runtime/runtimeMode";
import { managementPathDomain } from "./identityConfiguration";

const configuredApiBaseUrl=String(import.meta.env.VITE_API_BASE_URL??"").trim().replace(/\/+$/u,"");
const localStaticPreviewApiBaseUrl=typeof window!=="undefined"&&["localhost","127.0.0.1"].includes(window.location.hostname)&&window.location.port==="5173"?"http://127.0.0.1:8787":"";
const apiBaseUrl=configuredApiBaseUrl||localStaticPreviewApiBaseUrl;

/** Public registration must not inherit a consumer/admin session, cookies or management scope. */
export function sendPublicRegistrationRequest(path: string, method: "GET" | "POST", body: unknown, signal: AbortSignal) {
  if (!/^\/api\/auth\/registration\/(consumer|store)\/(availability|sms|complete)$/u.test(path)) throw Error("注册入口不存在。");
  return fetch(`${apiBaseUrl}${path}`, { method, signal, credentials: "omit", redirect: "error", cache: "no-store",
    headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

export function sendApiRequest(path:string,init:RequestInit|undefined,accessToken:string|null):Promise<Response>{return fetch(`${apiBaseUrl}${path}`,{...init,headers:{"Content-Type":"application/json",...(accessToken?{Authorization:`Bearer ${accessToken}`}:{ }),...(presentationDemoEnabled?{"X-Zdy-Presentation-Demo":"1"}:{ }),...(init?.headers??{}),...(typeof window!=="undefined"&&managementPathDomain(window.location.pathname)?{"X-IDO-Identity-Scope":managementPathDomain(window.location.pathname)!}:{})}});}
