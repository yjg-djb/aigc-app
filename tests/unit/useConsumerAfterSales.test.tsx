import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {actAfterSale,createAfterSale,listAfterSalesPage,readEligibility}=vi.hoisted(()=>({actAfterSale:vi.fn(),createAfterSale:vi.fn(),listAfterSalesPage:vi.fn(),readEligibility:vi.fn()}));
vi.mock("../../src/app/features/after-sales/consumerClient",()=>({createConsumerAfterSaleClient:(orderId:string)=>({
  listPage:(cursor:string|null=null)=>listAfterSalesPage("consumer",{orderId,cursor,limit:20}),
  create:createAfterSale,eligibility:readEligibility,get:vi.fn(),act:actAfterSale,
})}));

import { useConsumerAfterSales } from "../../src/app/features/after-sales/useConsumerAfterSales";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";

const accountA="a5300000-0000-4000-8000-000000000011",accountB="a5300000-0000-4000-8000-000000000012",orderA="a5300000-0000-4000-8000-000000000013",orderB="a5300000-0000-4000-8000-000000000014",fulfillmentId="a5300000-0000-4000-8000-000000000015";
const item=(id:string,orderId=orderA,status:AfterSaleRequest["status"]="pending_merchant"):AfterSaleRequest=>({id,request_no:`AS-${id.slice(-2)}`,order_id:orderId,fulfillment_id:fulfillmentId,request_type:"refund_only",status,reason:"需要权威复核",requested_amount:88,approved_amount:null,version:1,created_at:"2026-09-03T00:00:00.123456Z",updated_at:"2026-09-03T00:00:00.123456Z",response_due_at:null,store_name:"权威店铺",fulfillment_status:"paid"});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}

describe("consumer after-sales controller",()=>{
  beforeEach(()=>{actAfterSale.mockReset();createAfterSale.mockReset();listAfterSalesPage.mockReset();readEligibility.mockReset().mockResolvedValue({eligible:true,reason:null});});

  it.each(["withdraw","escalate"] as const)("passes structured %s input and retains its key on an uncertain retry",async action=>{
    const row=item("a5300000-0000-4000-8000-000000000034");
    listAfterSalesPage.mockResolvedValue({items:[row],next_cursor:null});
    actAfterSale.mockRejectedValueOnce(new Error("Synthetic uncertain action")).mockResolvedValueOnce({...row,version:2});
    const {result}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(result.current.loading).toBe(false));
    await act(async()=>{await result.current.act(row,action);});
    expect(result.current.mutationError).toContain("Synthetic uncertain action");
    await act(async()=>{await result.current.act(row,action);});
    expect(actAfterSale).toHaveBeenCalledTimes(2);
    expect(actAfterSale.mock.calls[0]).toEqual([row.id,{action,note:action==="escalate"?"申请平台复核":"用户撤回售后申请"},expect.any(String)]);
    expect(actAfterSale.mock.calls[1]).toEqual(actAfterSale.mock.calls[0]);
    expect(result.current.items[0]?.version).toBe(2);
  });

  it("de-duplicates continuation pages and retries the same failed cursor",async()=>{
    const first=item("a5300000-0000-4000-8000-000000000021"),second=item("a5300000-0000-4000-8000-000000000022");
    listAfterSalesPage.mockResolvedValueOnce({items:[first],next_cursor:"cursor-1"}).mockRejectedValueOnce(new Error("续页失败（Trace ID：after-1）")).mockResolvedValueOnce({items:[first,second],next_cursor:null});
    const {result}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(result.current.items).toHaveLength(1));
    await act(async()=>{await result.current.loadMore();});
    expect(result.current.pageError).toContain("Trace ID：after-1");
    await act(async()=>{await result.current.loadMore();});
    expect(result.current.items.map(entry=>entry.id)).toEqual([first.id,second.id]);
    expect(listAfterSalesPage.mock.calls.slice(1).map(call=>call[1]?.cursor)).toEqual(["cursor-1","cursor-1"]);
  });

  it("retains the same create intent after an ambiguous failure",async()=>{
    const authority=item("a5300000-0000-4000-8000-000000000023");
    listAfterSalesPage.mockResolvedValue({items:[],next_cursor:null});
    createAfterSale.mockRejectedValueOnce(new Error("网络结果不确定")).mockResolvedValueOnce(authority);
    const {result}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(result.current.loading).toBe(false));
    const input={fulfillmentId,requestType:"refund_only" as const,reason:"需要权威复核"};
    await act(async()=>{expect(await result.current.submit(input)).toBe(false);});
    await act(async()=>{expect(await result.current.submit(input)).toBe(true);});
    expect(createAfterSale).toHaveBeenCalledTimes(2);
    expect(createAfterSale.mock.calls[0]?.[1]).toBe(createAfterSale.mock.calls[1]?.[1]);
    expect(result.current.items[0]?.id).toBe(authority.id);
    expect(result.current.notice).toContain("服务端确认");
  });

  it("drops a late page after the account and order scope change",async()=>{
    const oldPage=deferred<{items:AfterSaleRequest[];next_cursor:null}>(),newItem=item("a5300000-0000-4000-8000-000000000024",orderB);
    listAfterSalesPage.mockReturnValueOnce(oldPage.promise).mockResolvedValueOnce({items:[newItem],next_cursor:null});
    const {result,rerender}=renderHook(({accountId,orderId}:{accountId:string;orderId:string})=>useConsumerAfterSales({accountId,orderId}),{initialProps:{accountId:accountA,orderId:orderA}});
    await waitFor(()=>expect(listAfterSalesPage).toHaveBeenCalledTimes(1));
    rerender({accountId:accountB,orderId:orderB});
    await waitFor(()=>expect(result.current.items[0]?.id).toBe(newItem.id));
    await act(async()=>{oldPage.resolve({items:[item("a5300000-0000-4000-8000-000000000025")],next_cursor:null});await oldPage.promise;});
    expect(result.current.items[0]?.id).toBe(newItem.id);
  });

  it("blocks before POST when eligibility is unavailable or already active",async()=>{
    listAfterSalesPage.mockResolvedValue({items:[],next_cursor:null});
    readEligibility.mockResolvedValue({eligible:false,reason:"AFTER_SALE_ALREADY_ACTIVE"});
    const {result}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(result.current.loading).toBe(false));
    await act(async()=>{expect(await result.current.submit({fulfillmentId,requestType:"refund_only",reason:"Synthetic reason"})).toBe(false);});
    expect(createAfterSale).not.toHaveBeenCalled();expect(result.current.mutationError).toContain("已有");
  });

  it("suppresses same-render double clicks and does not let a stale list erase the result",async()=>{
    const first=deferred<{items:AfterSaleRequest[];next_cursor:null}>(),created=item("a5300000-0000-4000-8000-000000000031");
    listAfterSalesPage.mockReturnValue(first.promise);createAfterSale.mockResolvedValue(created);
    const {result}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(listAfterSalesPage).toHaveBeenCalledOnce());
    const input={fulfillmentId,requestType:"refund_only" as const,reason:"Synthetic reason"};
    await act(async()=>{await Promise.all([result.current.submit(input),result.current.submit(input)]);});
    await act(async()=>{first.resolve({items:[],next_cursor:null});await first.promise;});
    expect(createAfterSale).toHaveBeenCalledOnce();expect(result.current.items).toEqual([created]);expect(result.current.loading).toBe(false);
  });

  it("hides old records immediately and rejects an old submit callback after A-B-A navigation",async()=>{
    listAfterSalesPage.mockResolvedValue({items:[item("a5300000-0000-4000-8000-000000000032")],next_cursor:null});
    const {result,rerender}=renderHook(({orderId}:{orderId:string})=>useConsumerAfterSales({accountId:accountA,orderId}),{initialProps:{orderId:orderA}});
    await waitFor(()=>expect(result.current.items).toHaveLength(1));const submit=result.current.submit;
    listAfterSalesPage.mockReturnValue(new Promise(()=>{}));rerender({orderId:orderB});expect(result.current.items).toEqual([]);expect(result.current.notice).toBe("");
    rerender({orderId:orderA});expect(result.current.items).toEqual([]);
    await act(async()=>{expect(await submit({fulfillmentId,requestType:"refund_only",reason:"Synthetic reason"})).toBe(false);});
    expect(createAfterSale).not.toHaveBeenCalled();
  });

  it("does not POST after switching accounts during eligibility",async()=>{
    const pending=deferred<{eligible:boolean;reason:null}>();readEligibility.mockReturnValue(pending.promise);
    listAfterSalesPage.mockResolvedValue({items:[],next_cursor:null});
    const {result,rerender}=renderHook(({accountId}:{accountId:string})=>useConsumerAfterSales({accountId,orderId:orderA}),{initialProps:{accountId:accountA}});
    await waitFor(()=>expect(result.current.loading).toBe(false));let operation!:Promise<boolean>;
    act(()=>{operation=result.current.submit({fulfillmentId,requestType:"refund_only",reason:"Synthetic reason"});});
    rerender({accountId:accountB});
    await act(async()=>{pending.resolve({eligible:true,reason:null});expect(await operation).toBe(false);});
    expect(createAfterSale).not.toHaveBeenCalled();expect(result.current.items).toEqual([]);
  });

  it("does not let a saved pagination callback supersede a pending refresh",async()=>{
    const row=item("a5300000-0000-4000-8000-000000000033"),refresh=deferred<{items:AfterSaleRequest[];next_cursor:null}>();
    listAfterSalesPage.mockResolvedValue({items:[row],next_cursor:null}).mockResolvedValueOnce({items:[row],next_cursor:"old-cursor"}).mockReturnValueOnce(refresh.promise);
    const {result}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(result.current.items).toHaveLength(1));const loadMore=result.current.loadMore;let reading!:Promise<void>;
    act(()=>{reading=result.current.refresh();});await act(async()=>{await loadMore();});
    expect(listAfterSalesPage).toHaveBeenCalledTimes(2);
    await act(async()=>{refresh.resolve({items:[],next_cursor:null});await reading;});
    expect(result.current.items).toEqual([]);expect(result.current.loading).toBe(false);
  });

  it("does not send from saved callbacks after unmount",async()=>{
    listAfterSalesPage.mockResolvedValue({items:[],next_cursor:null});
    const {result,unmount}=renderHook(()=>useConsumerAfterSales({accountId:accountA,orderId:orderA}));
    await waitFor(()=>expect(result.current.loading).toBe(false));const old=result.current;unmount();
    await old.refresh();expect(await old.submit({fulfillmentId,requestType:"refund_only",reason:"Synthetic reason"})).toBe(false);
    expect(listAfterSalesPage).toHaveBeenCalledOnce();expect(readEligibility).not.toHaveBeenCalled();expect(createAfterSale).not.toHaveBeenCalled();
  });
});
