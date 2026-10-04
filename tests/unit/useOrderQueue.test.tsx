import { act,renderHook,waitFor } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";

import { useOrderQueue } from "../../src/app/features/orders/useOrderQueue.ts";

describe("useOrderQueue", () => {
  it("deduplicates continuation rows and opens only exact detail", async () => {
    const list = vi.fn()
      .mockResolvedValueOnce({ items:[{ id:"order-1",label:"first" }],next_cursor:"cursor-1",has_more:true })
      .mockResolvedValueOnce({ items:[{ id:"order-1",label:"newer" },{ id:"order-2",label:"second" }],next_cursor:null,has_more:false });
    const detail = vi.fn().mockResolvedValue({ id:"order-2",privateNote:"exact" });
    const { result } = renderHook(() => useOrderQueue("all",list,detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual([{ id:"order-1",label:"first" }]);
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.items).toEqual([{ id:"order-1",label:"newer" },{ id:"order-2",label:"second" }]);
    expect(result.current.hasMore).toBe(false);
    await act(async () => { await result.current.open("order-2"); });
    expect(detail).toHaveBeenCalledWith("order-2");
    expect(result.current.selected).toEqual({ id:"order-2",privateNote:"exact" });
  });

  it("fails closed on an inconsistent continuation receipt", async () => {
    const list = vi.fn().mockResolvedValue({ items:[],next_cursor:null,has_more:true });
    const detail = vi.fn();
    const { result } = renderHook(() => useOrderQueue("all",list,detail));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("订单队列续页协议无效");
    expect(result.current.items).toEqual([]);
  });
});
