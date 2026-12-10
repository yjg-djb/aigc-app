import { presentationDemoEnabled } from "../runtime/runtimeMode";
import { managementPathDomain } from "./identityConfiguration";

const configuredApiBaseUrl=String(import.meta.env.VITE_API_BASE_URL??"").trim().replace(/\/+$/u,"");
const localStaticPreviewApiBaseUrl=typeof window!=="undefined"&&["localhost","127.0.0.1"].includes(window.location.hostname)&&window.location.port==="5173"?"http://127.0.0.1:8787":"";
const apiBaseUrl=configuredApiBaseUrl||localStaticPreviewApiBaseUrl;

function apiPathDomain(path:string,method:string|undefined): "store" | "platform" | null {
  const pathname=path.split("?",1)[0]||path;
  const verb=String(method||"GET").toUpperCase();
  if(pathname==="/api/admin"||pathname.startsWith("/api/admin/")) return "platform";
  if(pathname==="/api/merchant"||pathname.startsWith("/api/merchant/")) return "store";
  if(verb==="POST"&&(
    pathname==="/api/products"||
    pathname==="/api/products/assets"||
    pathname==="/api/products/import"||
    pathname==="/api/products/import/preflight"
  )) return "store";
  return null;
}

/** Public registration must not inherit a consumer/admin session, cookies or management scope. */
export function sendPublicRegistrationRequest(path: string, method: "GET" | "POST", body: unknown, signal: AbortSignal) {
  if (!/^\/api\/auth\/registration\/(consumer|store)\/(availability|sms|complete)$/u.test(path)) throw Error("注册入口不存在。");
  return fetch(`${apiBaseUrl}${path}`, { method, signal, credentials: "omit", redirect: "error", cache: "no-store",
    headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

export function sendApiRequest(path:string,init:RequestInit|undefined,accessToken:string|null):Promise<Response>{const scope=typeof window!=="undefined"?managementPathDomain(window.location.pathname):null;const requestDomain=apiPathDomain(path,init?.method);return fetch(`${apiBaseUrl}${path}`,{...init,headers:{"Content-Type":"application/json",...(accessToken?{Authorization:`Bearer ${accessToken}`}:{ }),...(presentationDemoEnabled?{"X-Zdy-Presentation-Demo":"1"}:{ }),...(init?.headers??{}),...(scope&&requestDomain===scope?{"X-IDO-Identity-Scope":scope}:{})}});}

export function sendApiBlobRequest(path: string, signal: AbortSignal | undefined, accessToken: string | null): Promise<Response> {
  const scope = typeof window !== "undefined" ? managementPathDomain(window.location.pathname) : null;
  const requestDomain = apiPathDomain(path, "GET");
  return fetch(`${apiBaseUrl}${path}`, {
    method: "GET",
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    headers: {
      Accept: "image/*",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(presentationDemoEnabled ? { "X-Zdy-Presentation-Demo": "1" } : {}),
      ...(scope && requestDomain === scope ? { "X-IDO-Identity-Scope": scope } : {}),
    },
  });
}
