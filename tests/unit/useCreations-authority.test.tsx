import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {listCreationPage,saveCreation}=vi.hoisted(()=>({listCreationPage:vi.fn(),saveCreation:vi.fn()}));
vi.mock("../../src/app/features/creations/api",()=>({listCreationPage,saveCreation}));

import type { ProductItem } from "../../src/app/features/catalog/viewModel";
import type { CreatedProductPayload } from "../../src/app/features/creation/types";
import type { CreationPage,CreationSummary } from "../../src/app/features/creations/api";
import { useCreations } from "../../src/app/features/creations/useCreations";

const intentKey="93000000-0000-4000-8000-000000000001",timestamp="2026-09-05T01:00:00.123456Z";
function payload(id:number,title:string):CreatedProductPayload{
  const item={id,title,type:"首饰",creator:"测试创作者",lvl:"",canProduce:true,custom:0,price:"¥100",remixes:0,rating:5,reviews:0,material:"银",size:"标准",tag:"",story:"",img:"/creation.webp"} satisfies ProductItem;
  return{item,attrs:{style:"简约"}};
}
function summary(id:string,value:CreatedProductPayload):CreationSummary<CreatedProductPayload>{return{id,payload:value,updated_at:timestamp};}
function page(items:readonly CreationSummary<CreatedProductPayload>[],nextCursor:string|null,requestId="creation-page"):CreationPage<CreatedProductPayload>{return{items,nextCursor,evidence:{auth:"required",scope:"owned-creation-page",requestId}};}
function authority(item:CreationSummary<CreatedProductPayload>,key:string){return{creation:item,receipt:{idempotencyKey:key,replayed:false,requestId:"creation-write"},authorityRequestId:"creation-authority"};}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}
const first=summary("91000000-0000-4000-8000-000000000001",payload(1,"第一件作品")),second=summary("91000000-0000-4000-8000-000000000002",payload(2,"第二件作品"));
const onNotice=vi.fn();
function options(accountId="account-a",presentationDemo=false){return{accountId,cloudModeEnabled:true,enabled:true,hasCloudIdentity:true,onNotice,presentationDemo};}

describe("useCreations authority controller",()=>{
  beforeEach(()=>{window.localStorage.clear();listCreationPage.mockReset();saveCreation.mockReset();onNotice.mockReset();listCreationPage.mockResolvedValue(page([],null));});

  it("keeps presentation creations entirely local without a background request",async()=>{
    const {result}=renderHook(()=>useCreations(options("demo",true)));
    await act(async()=>{expect(await result.current.save(first.payload)).toBe(true);});
    expect(result.current.items).toEqual([first.payload]);expect(listCreationPage).not.toHaveBeenCalled();expect(saveCreation).not.toHaveBeenCalled();expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("未连接网络"));
  });

  it("does not expose a production save before receipt and exact authority complete",async()=>{
    const write=deferred<ReturnType<typeof authority>>();saveCreation.mockReturnValueOnce(write.promise);
    const {result}=renderHook(()=>useCreations(options()));await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(1));
    let task:Promise<boolean>|undefined;act(()=>{task=result.current.save(first.payload);});expect(result.current.items).toHaveLength(0);await waitFor(()=>expect(result.current.latestMutation?.status).toBe("busy"));
    write.resolve(authority(first,intentKey));await act(async()=>{await task;});expect(result.current.items).toEqual([first.payload]);expect(result.current.latestMutation).toMatchObject({status:"succeeded",authorityRequestId:"creation-authority"});
  });

  it("retries an unchanged failed draft with the same caller-owned key",async()=>{
    const randomUUID=vi.spyOn(crypto,"randomUUID").mockReturnValue(intentKey);saveCreation.mockRejectedValueOnce(Object.assign(new Error("作品结果未知"),{code:"CREATION_OUTCOME_UNKNOWN",traceId:"creation-trace"})).mockResolvedValueOnce(authority(first,intentKey));
    const {result}=renderHook(()=>useCreations(options()));await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(1));
    await act(async()=>{await result.current.save(first.payload);});expect(result.current.items).toHaveLength(0);expect(result.current.latestMutation).toMatchObject({status:"failed",key:intentKey});
    await act(async()=>{await result.current.retryLatest();});expect(saveCreation).toHaveBeenNthCalledWith(1,first.payload,intentKey);expect(saveCreation).toHaveBeenNthCalledWith(2,first.payload,intentKey);expect(randomUUID).toHaveBeenCalledTimes(1);expect(result.current.items).toEqual([first.payload]);randomUUID.mockRestore();
  });

  it("rejects a duplicate continuation without changing the accepted page and retries the same cursor",async()=>{
    listCreationPage.mockReset();listCreationPage.mockResolvedValueOnce(page([first],"cursor-one","page-one")).mockResolvedValueOnce(page([first],null,"duplicate-page")).mockResolvedValueOnce(page([second],null,"page-two"));
    const {result}=renderHook(()=>useCreations(options()));await waitFor(()=>expect(result.current.items).toEqual([first.payload]));
    await act(async()=>{expect(await result.current.loadMore()).toBe(false);});expect(result.current.items).toEqual([first.payload]);expect(result.current.pageFailure).toMatchObject({code:"CREATION_CONTINUATION_INVALID",traceId:"duplicate-page"});
    await act(async()=>{expect(await result.current.loadMore()).toBe(true);});expect(listCreationPage).toHaveBeenNthCalledWith(2,"cursor-one",20);expect(listCreationPage).toHaveBeenNthCalledWith(3,"cursor-one",20);expect(result.current.items).toEqual([first.payload,second.payload]);
  });

  it("discards a late save result after the account changes",async()=>{
    const write=deferred<ReturnType<typeof authority>>();saveCreation.mockReturnValueOnce(write.promise);
    const {result,rerender}=renderHook(({accountId}:{accountId:string})=>useCreations(options(accountId)),{initialProps:{accountId:"account-a"}});await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(1));
    let task:Promise<boolean>|undefined;act(()=>{task=result.current.save(first.payload);});await waitFor(()=>expect(saveCreation).toHaveBeenCalledTimes(1));rerender({accountId:"account-b"});await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(2));write.resolve(authority(first,intentKey));await act(async()=>{await task;});expect(result.current.items).toHaveLength(0);expect(result.current.latestMutation).toBeNull();
  });

  it("reloads the collection when the account changes",async()=>{
    const {rerender}=renderHook(({accountId}:{accountId:string})=>useCreations(options(accountId)),{initialProps:{accountId:"account-a"}});await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(1));rerender({accountId:"account-b"});await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(2));
  });

  it("does not let an older list read overwrite a confirmed save",async()=>{
    const oldRead=deferred<CreationPage<CreatedProductPayload>>();listCreationPage.mockReset();listCreationPage.mockReturnValueOnce(oldRead.promise);saveCreation.mockResolvedValueOnce(authority(first,intentKey));
    const {result}=renderHook(()=>useCreations(options()));await waitFor(()=>expect(listCreationPage).toHaveBeenCalledTimes(1));await act(async()=>{expect(await result.current.save(first.payload)).toBe(true);});expect(result.current.items).toEqual([first.payload]);
    oldRead.resolve(page([],null,"old-list"));await act(async()=>{await oldRead.promise;});expect(result.current.items).toEqual([first.payload]);
  });
});
