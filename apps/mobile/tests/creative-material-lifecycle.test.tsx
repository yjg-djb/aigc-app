import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { nativeEvents, AppState } from "./native-test-boundary";
const t=vi.hoisted(()=>({binding:"synthetic-account-A",request:vi.fn(),pick:vi.fn(),upload:vi.fn()}));
vi.mock("../src/platform/auth/MobileSessionProvider",()=>({useMobileSession:()=>({sessionBinding:t.binding})}));
vi.mock("../src/shared/api/mobileApi",()=>({mobileApi:{request:t.request,requestWithMetadata:vi.fn()}}));
vi.mock("../src/shared/config/mobileRuntime",()=>({mobileApiConfiguration:{status:"configured",baseUrl:"https://staging.fcztcx.com/mobile-candidate/app-api"}}));
vi.mock("../src/platform/media/materials/albumPicker",()=>({pickAlbumFile:t.pick}));
vi.mock("../src/platform/network/materialFileUpload",()=>({uploadMaterialFile:t.upload}));
import { useCreativeMaterials } from "../src/features/materials/useCreativeMaterials";
const base="https://staging.fcztcx.com/mobile-candidate/app-api",id="91000000-0000-4000-8000-000000000001";
const material=()=>({id,name:"相册图",contentType:"image/png",byteLength:100,previewUrl:base+"/api/ai/materials/preview?token="+"a".repeat(43),previewExpiresAt:new Date(Date.now()+300000).toISOString(),publicUrl:base+"/api/ai/materials/"+id+"/public"});
const file={uri:"file:///selected.png",name:"相册图",contentType:"image/png",byteLength:100,md5:"a".repeat(32)};
let focus=true;
const wrapper=({children}:{children:ReactNode})=><ScreenFocusContext.Provider value={focus}>{children}</ScreenFocusContext.Provider>;
beforeEach(()=>{focus=true;t.binding="synthetic-account-A";AppState.currentState="active";t.pick.mockReset().mockResolvedValue(file);t.upload.mockReset().mockResolvedValue(undefined);
 t.request.mockReset().mockImplementation(async(path:string)=>path.endsWith("/uploads")?{id,state:"reserved",upload:{url:"https://synthetic.invalid",method:"PUT",headers:{},expiresAt:new Date(Date.now()+300000).toISOString()}}:path.endsWith("/ip")?{items:[{id,title:"平台花纹"}]}:material());
});
afterEach(()=>{cleanup();nativeEvents.activity.clear();vi.useRealTimers();});
it("selects native URI, uploads once, waits for server completion and never sends URI in metadata",async()=>{
 const h=renderHook(()=>useCreativeMaterials(3),{wrapper});
 await act(()=>h.result.current.album(true));
 expect(t.pick).toHaveBeenCalledWith(true);expect(t.upload).toHaveBeenCalledTimes(1);
 expect(t.request.mock.calls[0]![1].body).not.toHaveProperty("uri");
 expect(t.request.mock.calls.map(v=>v[0])).toContain("/api/ai/materials/"+id+"/complete");
 expect(h.result.current.items[0]?.id).toBe(id);
});
it("cancelled selection neither creates an upload nor clears existing input",async()=>{
 t.pick.mockResolvedValueOnce(null);const h=renderHook(()=>useCreativeMaterials(),{wrapper});
 await act(()=>h.result.current.album());expect(t.request).not.toHaveBeenCalled();expect(h.result.current.busy).toBe(false);
});
it("retry uses the same reservation key and does not select the file again",async()=>{
 t.upload.mockRejectedValueOnce(Error("connection lost"));const h=renderHook(()=>useCreativeMaterials(),{wrapper});
 await act(()=>h.result.current.album());expect(h.result.current.items).toHaveLength(0);
 await act(()=>h.result.current.retry());
 const reserves=t.request.mock.calls.filter(v=>v[0].endsWith("/uploads"));
 expect(reserves).toHaveLength(2);expect(reserves[0]![1].idempotencyKey).toBe(reserves[1]![1].idempotencyKey);
 expect(t.pick).toHaveBeenCalledTimes(1);expect(h.result.current.items).toHaveLength(1);
});
it("ignores late native picker return after account change",async()=>{
 let resolve!:(v:typeof file)=>void;t.pick.mockReturnValue(new Promise(r=>{resolve=r;}));
 const h=renderHook(()=>useCreativeMaterials(),{wrapper});let pending!:Promise<void>;
 act(()=>{pending=h.result.current.album();});t.binding="synthetic-account-B";h.rerender();
 await act(async()=>{resolve(file);await pending;});
 expect(t.request).not.toHaveBeenCalled();expect(h.result.current.items).toHaveLength(0);expect(h.result.current.busy).toBe(false);
});
it("route blur releases the upload lock and retry remains usable on return",async()=>{
 t.upload.mockImplementationOnce((_f,_u,signal:AbortSignal)=>new Promise((_r,reject)=>signal.addEventListener("abort",()=>reject(Error("aborted")))));
 const h=renderHook(()=>useCreativeMaterials(),{wrapper});let pending!:Promise<void>;
 await act(async()=>{pending=h.result.current.album();await Promise.resolve();await Promise.resolve();});
 focus=false;h.rerender();await act(()=>pending);focus=true;h.rerender();
 expect(h.result.current.busy).toBe(false);
 await act(()=>h.result.current.retry());expect(h.result.current.items).toHaveLength(1);
});
it("platform IP selection resolves an authorized image, without album/upload calls",async()=>{
 const h=renderHook(()=>useCreativeMaterials(3),{wrapper});
 await act(()=>h.result.current.open("ip"));
 await act(()=>h.result.current.choose(h.result.current.choices[0]!));
 expect(h.result.current.items[0]?.id).toBe(id);expect(t.pick).not.toHaveBeenCalled();expect(t.upload).not.toHaveBeenCalled();
});
it("failed server confirmation leaves selection empty",async()=>{
 t.request.mockImplementation(async(path:string)=>{if(path.endsWith("/complete"))throw Error("bytes mismatch");return {id,state:"reserved",upload:{url:"https://synthetic.invalid",method:"PUT",headers:{},expiresAt:new Date(Date.now()+300000).toISOString()}};});
 const h=renderHook(()=>useCreativeMaterials(),{wrapper});await act(()=>h.result.current.album());
 expect(h.result.current.items).toHaveLength(0);expect(h.result.current.error).toBe("bytes mismatch");
});
