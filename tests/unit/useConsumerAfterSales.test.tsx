import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {actAfterSale,createAfterSale,listAfterSalesPage}=vi.hoisted(()=>({actAfterSale:vi.fn(),createAfterSale:vi.fn(),listAfterSalesPage:vi.fn()}));
vi.mock("../../src/app/features/after-sales/api",()=>({actAfterSale,createAfterSale,listAfterSalesPage}));

import { useConsumerAfterSales } from "../../src/app/features/after-sales/useConsumerAfterSales";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";

const accountA="a5300000-0000-4000-8000-000000000011",accountB="a5300000-0000-4000-8000-000000000012",orderA="a5300000-0000-4000-8000-000000000013",orderB="a5300000-0000-4000-8000-000000000014",fulfillmentId="a5300000-0000-4000-8000-000000000015";
const item=(id:string,orderId=orderA,status:AfterSaleRequest["status"]="pending_merchant"):AfterSaleRequest=>({id,request_no:`AS-${id.slice(-2)}`,order_id:orderId,fulfillment_id:fulfillmentId,request_type:"refund_only",status,reason:"需要权威复核",requested_amount:88,approved_amount:null,version:1,created_at:"2026-09-03T00:00:00.123456Z",updated_at:"2026-09-03T00:00:00.123456Z",response_due_at:null,store_name:"权威店铺",fulfillment_status:"paid"});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}

describe("consumer after-sales controller",()=>{
  beforeEach(()=>{actAfterSale.mockReset();createAfterSale.mockReset();listAfterSalesPage.mockReset();});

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
});
