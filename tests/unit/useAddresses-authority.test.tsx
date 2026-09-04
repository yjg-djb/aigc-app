import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {createAddress,listAddressSnapshot}=vi.hoisted(()=>({createAddress:vi.fn(),listAddressSnapshot:vi.fn()}));
vi.mock("../../src/app/features/addresses/api",()=>({createAddress,listAddressSnapshot}));

import { useAddresses } from "../../src/app/features/addresses/useAddresses";
import type { ApiAddress } from "../../src/app/features/addresses/types";

const addressId="91000000-0000-4000-8000-000000000001",key="96000000-0000-4000-8000-000000000001",timestamp="2026-09-05T02:00:00.123456Z";
const input={recipient:"张三",phone:"13800000000",province:"上海市",city:"上海市",district:"徐汇区",detail:"测试路 1 号",is_default:true};
const address={...input,id:addressId,created_at:timestamp,updated_at:timestamp};
const authority={address,receipt:{idempotencyKey:key,replayed:false,requestId:"address-write"},authorityRequestId:"address-authority"};
const onNotice=vi.fn();
function options(accountId:string|null="account-a",presentationDemo=false){return{accountId,catalogLoading:false,cloudModeEnabled:true,hasCloudIdentity:true,onNotice,presentationDemo};}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(ok=>{resolve=ok;});return{promise,resolve};}

describe("useAddresses authority ownership",()=>{
  beforeEach(()=>{createAddress.mockReset();listAddressSnapshot.mockReset();onNotice.mockReset();listAddressSnapshot.mockResolvedValue({items:[],requestId:"address-list"});});

  it("keeps the checkout address unchanged until create authority succeeds",async()=>{
    const write=deferred<typeof authority>();createAddress.mockReturnValueOnce(write.promise);
    const {result}=renderHook(()=>useAddresses(options()));
    await waitFor(()=>expect(result.current.readStatus.confirmed).toBe(true));
    let task:Promise<ApiAddress>|undefined;
    act(()=>{task=result.current.create(input);});
    expect(result.current.items).toHaveLength(0);
    await waitFor(()=>expect(result.current.latestMutation?.status).toBe("busy"));
    write.resolve(authority);
    await act(async()=>{await task;});
    expect(result.current.items).toEqual([address]);
    expect(result.current.latestMutation).toMatchObject({status:"succeeded",authorityRequestId:"address-authority"});
  });

  it("reuses one caller key when the unchanged form is submitted after an ambiguous failure",async()=>{
    const randomUUID=vi.spyOn(crypto,"randomUUID").mockReturnValue(key);
    createAddress.mockRejectedValueOnce(new Error("authority unavailable")).mockResolvedValueOnce(authority);
    const {result}=renderHook(()=>useAddresses(options()));
    await waitFor(()=>expect(result.current.readStatus.confirmed).toBe(true));
    await act(async()=>{await expect(result.current.create(input)).rejects.toThrow("authority unavailable");});
    expect(result.current.items).toHaveLength(0);
    expect(result.current.latestMutation).toMatchObject({status:"failed",key});
    await act(async()=>{await result.current.create(input);});
    expect(createAddress).toHaveBeenNthCalledWith(1,input,key);
    expect(createAddress).toHaveBeenNthCalledWith(2,input,key);
    expect(randomUUID).toHaveBeenCalledTimes(1);
    randomUUID.mockRestore();
  });

  it("retains a visible read failure instead of treating it as a confirmed empty collection",async()=>{
    listAddressSnapshot.mockRejectedValueOnce(new Error("read unavailable"));
    const {result}=renderHook(()=>useAddresses(options()));
    await waitFor(()=>expect(result.current.readStatus.failure).toMatchObject({code:"ADDRESS_AUTHORITY_READ_FAILED",message:"read unavailable"}));
    expect(result.current.items).toHaveLength(0);
  });

  it("drops a late write after account ownership changes",async()=>{
    const write=deferred<typeof authority>();createAddress.mockReturnValueOnce(write.promise);
    const shared=options();
    const {result,rerender}=renderHook(({accountId}:{accountId:string})=>useAddresses({...shared,accountId}),{initialProps:{accountId:"account-a"}});
    await waitFor(()=>expect(result.current.readStatus.confirmed).toBe(true));
    let task:Promise<ApiAddress>|undefined;
    act(()=>{task=result.current.create(input);});
    rerender({accountId:"account-b"});
    write.resolve(authority);
    await act(async()=>{await expect(task).rejects.toThrow("旧地址写入结果已丢弃");});
    expect(result.current.items).toHaveLength(0);
    expect(result.current.latestMutation).toBeNull();
  });

  it("keeps presentation-demo addresses local and explicitly labelled",async()=>{
    const {result}=renderHook(()=>useAddresses(options(null,true)));
    let created:ApiAddress|undefined;
    await act(async()=>{created=await result.current.create(input);});
    expect(created?.id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(createAddress).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith("已添加收货地址（仅演示本机状态）");
  });
});
