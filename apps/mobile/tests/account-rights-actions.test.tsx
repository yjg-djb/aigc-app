import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { createAccountWriteScope } from "../src/shared/account/accountWriteScope.ts";
import { decodeAccountRights } from "../src/shared/account/accountRights.ts";
import { useAccountRightsController, type AccountRightsControllerInput } from "../src/features/account/useAccountRightsController.ts";
import { AccountDeletionPanel, AccountExportPanel } from "../src/features/account/AccountRightsActions.tsx";
import { alertCalls, nativeEvents } from "./native-test-boundary.tsx";
import type { MobileAccountCenter } from "../src/shared/account/accountSessionRepository.ts";

const binding="synthetic-account-rights-owner-A", otherBinding="synthetic-account-rights-owner-B";
const key="c1000000-0000-4000-8000-000000000001", id="c2000000-0000-4000-8000-000000000002";
const when="2026-10-30T00:00:00.000Z";
const exported={id,status:"ready",format:"json",requested_at:when,completed_at:when,expires_at:"2026-10-31T00:00:00.000Z",size_bytes:100,error_code:null};
const deletion={id,status:"scheduled",version:1,requested_at:when,scheduled_for:"2026-11-06T00:00:00.000Z",cancelled_at:null};
const profile={display_name:"Synthetic owner",bio:null,avatar_url:null,version:1,account_status:"active",updated_at:when};
const preferences={auto_save_creations:true,publish_public_by_default:false,personalized_recommendations:true,analytics_consent:false,discoverable_profile:false,version:1,updated_at:when};
function harness() {
  let currentBinding=binding, failRead=false;
  let data:unknown=exported, status=202, requestId:string|null="synthetic-rights-receipt";
  const raw={profile:{...profile},preferences,exports:[exported],deletion:null as typeof deletion|null};
  const fetcher=vi.fn(async (_url:RequestInfo|URL, init?:RequestInit)=>{
    if (init?.method==="GET" && failRead) throw new TypeError("Synthetic offline");
    return new Response(JSON.stringify(init?.method==="GET" ? raw : data),{status:init?.method==="GET"?200:status,headers:{"Content-Type":"application/json",...(requestId?{"X-Request-Id":requestId}:{})}});
  });
  const client=createMobileApiClient({configuration:{status:"configured",baseUrl:"https://synthetic.invalid",timeoutMs:1000},metadata:{platform:"ios",version:"synthetic-rights"},sessionProvider:{
    readAccessSession:async()=>({accessToken:currentBinding===binding?"synthetic-A":"synthetic-B",sessionBinding:currentBinding}), recoverAccessSession:async()=>null,
  },fetchImplementation:fetcher});
  const scope=createAccountWriteScope({client,sessionBinding:binding,readSummary:async()=>({present:true,sessionBinding:currentBinding})});
  return {scope,fetcher,raw,setBinding:(value:string)=>{currentBinding=value;},failRead:(value:boolean)=>{failRead=value;},response:(value:unknown,nextStatus=202,nextId:string|null="synthetic-rights-receipt")=>{data=value;status=nextStatus;requestId=nextId;},writes:()=>fetcher.mock.calls.filter(([,init])=>init?.method!=="GET")};
}
function deferred<T>() { let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return {promise,resolve}; }
afterEach(()=>{cleanup();vi.restoreAllMocks();alertCalls.length=0;});

describe("bound account rights API",()=>{
  it("binds the export request key and verifies the authoritative account record",async()=>{
    const h=harness(),result=await h.scope.rights.requestExport({idempotencyKey:key});
    expect(result.account.exports[0]?.id).toBe(id);
    expect(result.mutationRequestId).toBe("synthetic-rights-receipt");
    expect(h.writes()).toHaveLength(1);
    const init=h.writes()[0]![1]!;
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe(key);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer synthetic-A");
    expect(JSON.parse(String(init.body))).toEqual({idempotency_key:key});
    h.scope.dispose();
  });
  it("rechecks only GET after a successful export response and failed authority read",async()=>{
    const h=harness();h.failRead(true);
    await expect(h.scope.rights.requestExport({idempotencyKey:key})).rejects.toMatchObject({code:"ACCOUNT_RIGHTS_AUTHORITY_UNCONFIRMED"});
    h.failRead(false);await h.scope.rights.requestExport({idempotencyKey:key});
    expect(h.writes()).toHaveLength(1);h.scope.dispose();
  });
  it("does not replace an acknowledged request with a different key",async()=>{
    const h=harness();h.failRead(true);
    await expect(h.scope.rights.requestExport({idempotencyKey:key})).rejects.toMatchObject({code:"ACCOUNT_RIGHTS_AUTHORITY_UNCONFIRMED"});
    await expect(h.scope.rights.requestExport({idempotencyKey:id})).rejects.toMatchObject({code:"ACCOUNT_RIGHTS_PENDING_RECHECK"});
    expect(h.writes()).toHaveLength(1);h.scope.dispose();
  });
  it.each([[200,"synthetic-rights-receipt"],[202,null]] as const)("rejects an unbound export response (%s, %s)",async(status,requestId)=>{
    const h=harness();h.response(exported,status,requestId);
    await expect(h.scope.rights.requestExport({idempotencyKey:key})).rejects.toMatchObject({code:"ACCOUNT_RIGHTS_RECEIPT_INVALID"});h.scope.dispose();
  });
  it("does not report success when the new export is absent from the authoritative record",async()=>{
    const h=harness();h.raw.exports=[];
    await expect(h.scope.rights.requestExport({idempotencyKey:key})).rejects.toMatchObject({code:"ACCOUNT_RIGHTS_AUTHORITY_UNCONFIRMED"});h.scope.dispose();
  });
  it("drops an acknowledgement when credentials switch during the response",async()=>{
    const h=harness(),waiting=deferred<Response>();h.fetcher.mockImplementationOnce(()=>waiting.promise);
    const attempt=h.scope.rights.requestExport({idempotencyKey:key});
    await vi.waitFor(()=>expect(h.fetcher).toHaveBeenCalledTimes(1));h.setBinding(otherBinding);
    waiting.resolve(new Response(JSON.stringify(exported),{status:202,headers:{"X-Request-Id":"synthetic-late-receipt"}}));
    await expect(attempt).rejects.toMatchObject({code:"REQUEST_SESSION_CHANGED"});expect(h.fetcher).toHaveBeenCalledTimes(1);h.scope.dispose();
  });
  it("cancels exactly the selected deletion version and reads back active account state",async()=>{
    const h=harness(),cancelled={...deletion,status:"cancelled",version:2,cancelled_at:when};
    h.raw.deletion=cancelled;h.response(cancelled,200);
    const result=await h.scope.rights.cancelDeletion({requestId:id,expectedVersion:1,idempotencyKey:key});
    expect(result.account.deletion).toMatchObject({id,status:"cancelled",version:2});
    expect(JSON.parse(String(h.writes()[0]?.[1]?.body))).toEqual({expected_version:1,idempotency_key:key});h.scope.dispose();
  });
  it("rejects a cancellation for a different record",async()=>{
    const h=harness();h.response({...deletion,id:key,status:"cancelled",version:2,cancelled_at:when},200);
    await expect(h.scope.rights.cancelDeletion({requestId:id,expectedVersion:1,idempotencyKey:key})).rejects.toMatchObject({code:"ACCOUNT_RIGHTS_RECEIPT_INVALID"});h.scope.dispose();
  });
  it("requires an owned, ready, correctly named export for private preview",async()=>{
    const h=harness();h.response({filename:`ido-account-${id}.json`,inline_data:{schema:"ido-account-export/v1",profile:{display_name:"Synthetic private"}}},200);
    const result=await h.scope.rights.previewExport(id);expect(result.text).toContain("Synthetic private");
    h.response({filename:`ido-account-${key}.json`,inline_data:{schema:"ido-account-export/v1"}},200);
    await expect(h.scope.rights.previewExport(id)).rejects.toMatchObject({code:"ACCOUNT_EXPORT_RESPONSE_INVALID"});h.scope.dispose();
  });
  it("refuses oversized previews without silently truncating the data",async()=>{
    const h=harness();h.response({filename:`ido-account-${id}.json`,inline_data:{schema:"ido-account-export/v1",large:"x".repeat(65536)}},200);
    await expect(h.scope.rights.previewExport(id)).rejects.toMatchObject({code:"ACCOUNT_EXPORT_PREVIEW_TOO_LARGE"});h.scope.dispose();
  });
});

const account:MobileAccountCenter={profile:{displayName:"Synthetic owner",bio:null,avatarUrl:null,version:1,accountStatus:"active",updatedAt:when},preferences:{autoSaveCreations:true,publishPublicByDefault:false,personalizedRecommendations:true,analyticsConsent:false,discoverableProfile:false,version:1,updatedAt:when},exports:[],deletion:null,exportCount:0,hasDeletionRequest:false};
function controllerInput(overrides:Partial<AccountRightsControllerInput>={}):AccountRightsControllerInput {
  const verified={account,requestId:"synthetic-authority",traceId:null,mutationRequestId:"synthetic-write",mutationTraceId:null,idempotencyKey:key};
  return {account,sessionBinding:binding,disabled:false,requestExport:vi.fn(async()=>verified),requestDeletion:vi.fn(async()=>verified),cancelDeletion:vi.fn(async()=>verified),previewExport:vi.fn(async()=>({...verified,filename:`ido-account-${id}.json`,text:"Synthetic private preview"})),...overrides};
}
describe("account rights controls",()=>{
  it("waits for confirmation before making the export request",async()=>{
    const input=controllerInput();render(<AccountExportPanel {...input}/>);
    fireEvent.click(screen.getByRole("button",{name:"申请副本"}));expect(input.requestExport).not.toHaveBeenCalled();
    expect(alertCalls.at(-1)?.some(button=>button.style==="cancel")).toBe(true);
    await act(async()=>alertCalls.at(-1)?.find(button=>button.text==="确认申请")?.onPress?.());
    expect(input.requestExport).toHaveBeenCalledTimes(1);
  });
  it("keeps deletion closed until the server offers it",async()=>{
    const input=controllerInput();render(<AccountDeletionPanel {...input}/>);
    fireEvent.click(screen.getByRole("button",{name:/我已阅读/}));
    const button=screen.getByRole("button",{name:"申请注销"});
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);expect(alertCalls).toHaveLength(0);
    expect(screen.getByText(/注销服务暂不可用/)).toBeTruthy();expect(input.requestDeletion).not.toHaveBeenCalled();
  });
  it("requires reading the notice and a second confirmation before requesting deletion",async()=>{
    const input=controllerInput({account:{...account,deletionRequestAvailable:true}});render(<AccountDeletionPanel {...input}/>);
    fireEvent.click(screen.getByRole("button",{name:"申请注销"}));expect(alertCalls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button",{name:/我已阅读/}));fireEvent.click(screen.getByRole("button",{name:"申请注销"}));
    expect(input.requestDeletion).not.toHaveBeenCalled();
    await act(async()=>alertCalls.at(-1)?.find(button=>button.text==="再想想")?.onPress?.());expect(input.requestDeletion).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"申请注销"}));
    await act(async()=>alertCalls.at(-1)?.find(button=>button.text==="确认注销")?.onPress?.());
    expect(input.requestDeletion).toHaveBeenCalledTimes(1);
  });
  it("suppresses a double press synchronously and retries an uncertain request using the original key",async()=>{
    const waiting=deferred<never>(),request=vi.fn(()=>waiting.promise),input=controllerInput({requestExport:request});
    const {result}=renderHook(()=>useAccountRightsController(input));
    let first!:Promise<void>;act(()=>{first=result.current.requestExport();void result.current.requestExport();});
    expect(request).toHaveBeenCalledTimes(1);
    await act(async()=>{waiting.resolve(Promise.reject(new MobileApiError({kind:"network",code:"NETWORK_ERROR",message:"Synthetic offline"})) as never);await first;});
    const original=request.mock.calls[0];
    request.mockImplementationOnce(async()=>controllerInput().requestExport({idempotencyKey:key}) as never);
    await act(async()=>result.current.requestExport());expect(request.mock.calls[1]).toEqual(original);
  });
  it("does not let a retained confirmation callback act after its account unmounts",async()=>{
    const input=controllerInput(),view=render(<AccountExportPanel {...input}/>);
    fireEvent.click(screen.getByRole("button",{name:"申请副本"}));const callback=alertCalls.at(-1)?.find(button=>button.text==="确认申请")?.onPress;
    view.unmount();await act(async()=>callback?.());expect(input.requestExport).not.toHaveBeenCalled();
  });
  it("offers cancellation only for a scheduled request and confirms it",async()=>{
    const input=controllerInput({account:{...account,profile:{...account.profile,accountStatus:"deletion_scheduled"},deletion:decodeAccountRights([],deletion).deletion}});
    render(<AccountDeletionPanel {...input}/>);expect(screen.getByText(/将于 .* 执行/)).toBeTruthy();
    expect(screen.queryByRole("button",{name:"申请注销"})).toBeNull();fireEvent.click(screen.getByRole("button",{name:"撤销注销申请"}));
    expect(input.cancelDeletion).not.toHaveBeenCalled();await act(async()=>alertCalls.at(-1)?.find(button=>button.text==="确认撤销")?.onPress?.());
    expect(input.cancelDeletion).toHaveBeenCalledWith(expect.objectContaining({requestId:id,expectedVersion:1}));
  });
  it("clears private preview on background and ignores its late response",async()=>{
    const input=controllerInput(),view=renderHook(()=>useAccountRightsController(input));
    await act(async()=>view.result.current.readPreview(id));expect(view.result.current.preview).toBe("Synthetic private preview");
    act(()=>nativeEvents.activity.forEach(callback=>callback("background")));expect(view.result.current.preview).toBeNull();
    const waiting=deferred<Awaited<ReturnType<AccountRightsControllerInput["previewExport"]>>>();
    view.rerender();const input2=controllerInput({previewExport:()=>waiting.promise});view.unmount();
    const second=renderHook(()=>useAccountRightsController(input2));let pending!:Promise<void>;
    act(()=>{pending=second.result.current.readPreview(id);});act(()=>nativeEvents.activity.forEach(callback=>callback("background")));
    await act(async()=>{waiting.resolve(await input.previewExport(id));await pending;});expect(second.result.current.preview).toBeNull();
  });
  it("does not carry a prior account's feedback or pending request into a new account",async()=>{
    const waiting=deferred<Awaited<ReturnType<AccountRightsControllerInput["requestExport"]>>>(),input=controllerInput({requestExport:()=>waiting.promise});
    const hook=renderHook((value:AccountRightsControllerInput)=>useAccountRightsController(value),{initialProps:input});
    let pending!:Promise<void>;act(()=>{pending=hook.result.current.requestExport();});
    hook.rerender({...input,sessionBinding:otherBinding});await act(async()=>{waiting.resolve(await controllerInput().requestExport({idempotencyKey:key}));await pending;});
    expect(hook.result.current.feedback).toBeNull();expect(hook.result.current.pendingKind).toBeNull();
  });
});
