import { act,renderHook,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";

const {createAfterSaleMessage,listAfterSaleMessagesPage,markAfterSaleMessagesRead}=vi.hoisted(()=>({createAfterSaleMessage:vi.fn(),listAfterSaleMessagesPage:vi.fn(),markAfterSaleMessagesRead:vi.fn()}));
vi.mock("../../src/app/features/after-sales/api",()=>({createAfterSaleMessage,listAfterSaleMessagesPage,markAfterSaleMessagesRead}));

import { useConsumerAfterSaleMessages } from "../../src/app/features/after-sales/useConsumerAfterSaleMessages";
import type { AfterSaleMessage } from "../../src/app/features/after-sales/types";

const accountA="a8300000-0000-4000-8000-000000000011",accountB="a8300000-0000-4000-8000-000000000012",requestA="a8300000-0000-4000-8000-000000000013",requestB="a8300000-0000-4000-8000-000000000014";
const item=(id:string,requestId=requestA,body="权威消息"):AfterSaleMessage=>({id,request_id:requestId,sender_role:"consumer",audience:"participants",body,attachments:[],created_at:"2026-09-03T00:00:00.123456Z"});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}

describe("consumer after-sale message controller",()=>{
  beforeEach(()=>{createAfterSaleMessage.mockReset();listAfterSaleMessagesPage.mockReset();markAfterSaleMessagesRead.mockReset();});

  it("de-duplicates continuation pages and retries the exact cursor",async()=>{
    const first=item("a8300000-0000-4000-8000-000000000021"),second=item("a8300000-0000-4000-8000-000000000022");
    listAfterSaleMessagesPage.mockResolvedValueOnce({items:[first],next_cursor:"cursor-1"}).mockRejectedValueOnce(new Error("续页失败（Trace ID：message-1）")).mockResolvedValueOnce({items:[first,second],next_cursor:null});
    const {result}=renderHook(()=>useConsumerAfterSaleMessages({accountId:accountA,requestId:requestA}));
    await waitFor(()=>expect(result.current.items).toHaveLength(1));
    await act(async()=>{await result.current.loadMore();});
    expect(result.current.pageError).toContain("message-1");
    await act(async()=>{await result.current.loadMore();});
    expect(result.current.items.map(entry=>entry.id)).toEqual([first.id,second.id]);
    expect(listAfterSaleMessagesPage.mock.calls.slice(1).map(call=>call[2]?.cursor)).toEqual(["cursor-1","cursor-1"]);
  });

  it("retains one send intent after an ambiguous failure",async()=>{
    const authority=item("a8300000-0000-4000-8000-000000000023",requestA,"同一纯文本消息");
    listAfterSaleMessagesPage.mockResolvedValue({items:[],next_cursor:null});
    createAfterSaleMessage.mockRejectedValueOnce(new Error("网络结果不确定")).mockResolvedValueOnce(authority);
    const {result}=renderHook(()=>useConsumerAfterSaleMessages({accountId:accountA,requestId:requestA}));
    await waitFor(()=>expect(result.current.loading).toBe(false));
    await act(async()=>{expect(await result.current.send("同一纯文本消息")).toBe(false);});
    await act(async()=>{expect(await result.current.send("同一纯文本消息")).toBe(true);});
    expect(createAfterSaleMessage.mock.calls[0]?.[2]).toBe(createAfterSaleMessage.mock.calls[1]?.[2]);
    expect(result.current.items[0]?.id).toBe(authority.id);
  });

  it("marks the latest visible message with one retained explicit intent",async()=>{
    const latest=item("a8300000-0000-4000-8000-000000000026"),authority={request_id:requestA,last_read_message_id:latest.id,last_read_message_created_at:latest.created_at};
    listAfterSaleMessagesPage.mockResolvedValue({items:[latest],next_cursor:null});
    markAfterSaleMessagesRead.mockRejectedValueOnce(new Error("结果不确定")).mockResolvedValueOnce(authority);
    const {result}=renderHook(()=>useConsumerAfterSaleMessages({accountId:accountA,requestId:requestA}));
    await waitFor(()=>expect(result.current.items[0]?.id).toBe(latest.id));
    await act(async()=>{expect(await result.current.markLatestRead()).toBe(false);});
    await act(async()=>{expect(await result.current.markLatestRead()).toBe(true);});
    expect(markAfterSaleMessagesRead.mock.calls[0]?.[2]).toBe(markAfterSaleMessagesRead.mock.calls[1]?.[2]);
    expect(result.current.readState).toEqual(authority);
  });

  it("drops a late page after account and request scope change",async()=>{
    const oldPage=deferred<{items:AfterSaleMessage[];next_cursor:null}>(),fresh=item("a8300000-0000-4000-8000-000000000024",requestB);
    listAfterSaleMessagesPage.mockReturnValueOnce(oldPage.promise).mockResolvedValueOnce({items:[fresh],next_cursor:null});
    const {result,rerender}=renderHook(({accountId,requestId}:{accountId:string;requestId:string})=>useConsumerAfterSaleMessages({accountId,requestId}),{initialProps:{accountId:accountA,requestId:requestA}});
    await waitFor(()=>expect(listAfterSaleMessagesPage).toHaveBeenCalledTimes(1));
    rerender({accountId:accountB,requestId:requestB});
    await waitFor(()=>expect(result.current.items[0]?.id).toBe(fresh.id));
    await act(async()=>{oldPage.resolve({items:[item("a8300000-0000-4000-8000-000000000025")],next_cursor:null});await oldPage.promise;});
    expect(result.current.items[0]?.id).toBe(fresh.id);
  });
});
