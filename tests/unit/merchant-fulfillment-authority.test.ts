import { afterEach, describe, expect, it, vi } from "vitest";
import { assertMerchantAuthority, assertMerchantReceipt, decodeMerchantDetail, decodeMerchantQueue, normalizeMerchantCommand } from "../../src/app/features/orders/merchantOrderContract";
import { createMerchantOrderClient, type MerchantOrderClient } from "../../src/app/features/orders/merchantOrderClient";
import { createMerchantActionController } from "../../src/app/features/orders/merchantActionController";
import { ApiRequestError, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";
import { changed, command, deferred, detail, fulfillmentId, key, merchantId, queue, shipped, store, storeId } from "../fixtures/merchant-fulfillment";

function fixture() {
  let active = true;
  const api = { list: vi.fn<MerchantOrderClient["list"]>(async () => queue), read: vi.fn<MerchantOrderClient["read"]>(async () => shipped), write: vi.fn<MerchantOrderClient["write"]>(async () => shipped) } satisfies MerchantOrderClient;
  const createKey = vi.fn(() => key), actions = createMerchantActionController(api, () => active, createKey);
  return { api, actions, createKey, leave: () => { active = false; } };
}
afterEach(() => { vi.unstubAllGlobals(); setApiSessionRecoveryProvider(null); });
describe("merchant fulfillment contract", () => {
  it("decodes only the current store, including all owned items and minimal customer data", () => {
    const row = decodeMerchantDetail({ ...detail, status_updated_by: "private", orders: { ...detail.orders, user_id: "private" } }, storeId, fulfillmentId);
    expect(row).toEqual(detail); expect(row).not.toHaveProperty("status_updated_by"); expect(row.orders).not.toHaveProperty("user_id");
  });
  it("rejects foreign scope, missing items, mismatched totals and malformed values", () => {
    for (const row of [{ ...detail, id: merchantId(90) }, { ...detail, store_id: merchantId(90) }, { ...detail, order_items: [] }, { ...detail, subtotal: 30 }, { ...detail, subtotal: "20" }, { ...detail, updated_at: "yesterday" }, { ...detail, orders: { ...detail.orders, id: merchantId(90) } }, { ...detail, order_items: [{ ...detail.order_items[0], fulfillment_id: merchantId(90) }] }]) expect(() => decodeMerchantDetail(row, storeId, fulfillmentId)).toThrow();
  });
  it("rejects stale filters and duplicate/invalid pagination", () => {
    expect(decodeMerchantQueue(queue, "processing", 20)).toEqual(queue);
    for (const page of [{ ...queue, has_more: true }, { ...queue, next_cursor: "cursor" }, { ...queue, items: [...queue.items, ...queue.items] }]) expect(() => decodeMerchantQueue(page, "all", 20)).toThrow();
    expect(() => decodeMerchantQueue(queue, "shipped", 20)).toThrow();
  });
  it("normalizes shipping input and rejects state jumps or truncated commands", () => {
    expect(normalizeMerchantCommand(detail, { ...command, tracking_no: ` ${command.tracking_no} ` })).toEqual(command);
    for (const input of [{ ...command, action: "complete" as unknown as typeof command.action } /* stores can no longer complete */, { ...command, tracking_no: "1" }, { ...command, note: "x".repeat(501) }]) expect(() => normalizeMerchantCommand(detail, input)).toThrow();
  });
  it("requires the receipt to confirm the exact action, note and tracking", () => {
    expect(() => assertMerchantReceipt(detail, command, shipped)).not.toThrow();
    for (const row of [detail, { ...shipped, shipped_at: null }, { ...shipped, merchant_note: "different" }, { ...shipped, tracking_no: "WRONG" }, { ...shipped, order_id: merchantId(90) }]) expect(() => assertMerchantReceipt(detail, command, row)).toThrow();
  });
  it("never confirms stale GETs but accepts later progress with the original shipping evidence", () => {
    for (const row of [detail, { ...shipped, shipped_at: detail.created_at }, { ...shipped, tracking_no: "different" }, { ...shipped, updated_at: detail.created_at }]) expect(() => assertMerchantAuthority(shipped, command, row)).toThrow();
    expect(() => assertMerchantAuthority(shipped, command, { ...shipped, status: "completed", completed_at: changed })).not.toThrow();
    expect(() => assertMerchantAuthority(shipped, command, { ...shipped, status: "refunded", refunded_at: changed })).not.toThrow();
  });
});
describe("merchant operation recovery", () => {
  it("makes one write and verifies exact authority before returning a success", async () => {
    const s = fixture(); expect(s.api.write).not.toHaveBeenCalled(); await expect(s.actions.run(detail, command)).resolves.toEqual(shipped);
    expect(s.api.write).toHaveBeenCalledExactlyOnceWith(detail, command, key); expect(s.api.read).toHaveBeenCalledWith(fulfillmentId); expect(s.actions.getSnapshot()).toMatchObject({ busy: false, intent: null, notice: expect.stringContaining("权威状态确认") });
  });
  it("coalesces same-tick double clicks, locks edited inputs and retries the same key", async () => {
    const s = fixture(), lost = deferred<typeof shipped>(); s.api.write.mockImplementationOnce(() => lost.promise);
    const first = s.actions.run(detail, command); await s.actions.run(detail, command); lost.reject(new TypeError("lost receipt")); await first;
    await s.actions.run(detail, { ...command, tracking_no: "NEW-TRACKING" }); expect(s.api.write).toHaveBeenCalledTimes(1); expect(s.createKey).toHaveBeenCalledTimes(1);
    await s.actions.retry(); expect(s.api.write.mock.calls).toEqual([[detail, command, key], [detail, command, key]]);
  });
  it.each(["stale", "network", "foreign"])("only re-reads after accepted write with %s authority failure", async kind => {
    const s = fixture(); if (kind === "network") s.api.read.mockRejectedValueOnce(new Error("read failed")); else s.api.read.mockResolvedValueOnce(kind === "stale" ? detail : { ...shipped, id: merchantId(90) });
    expect(await s.actions.run(detail, command)).toBeNull(); expect(s.actions.getSnapshot().notice).not.toContain("权威状态确认"); expect(s.actions.getSnapshot().intent?.receipt).toEqual(shipped);
    await s.actions.retry(); expect(s.api.write).toHaveBeenCalledTimes(1); expect(s.api.read).toHaveBeenCalledTimes(2);
  });
  it("clears a definitive first rejection but preserves an earlier uncertain write", async () => {
    const s = fixture(), rejection = new ApiRequestError("state conflict", 409, "ORDER_ACTION_STATE_CONFLICT", null); s.api.write.mockRejectedValueOnce(rejection);
    await s.actions.run(detail, command); expect(s.actions.getSnapshot().intent).toBeNull();
    s.api.write.mockRejectedValueOnce(new TypeError("lost")).mockRejectedValueOnce(rejection); await s.actions.run(detail, command); await s.actions.retry(); expect(s.actions.getSnapshot().intent?.key).toBe(key);
  });
  it("does not write invalid commands or on an expired page", async () => {
    const s = fixture(); await s.actions.run(detail, { ...command, tracking_no: "" }); s.leave(); await s.actions.run(detail, command); expect(s.api.write).not.toHaveBeenCalled();
  });
  it("discards late writes after account/store/page departure", async () => {
    const s = fixture(), late = deferred<typeof shipped>(); s.api.write.mockImplementationOnce(() => late.promise); const task = s.actions.run(detail, command); s.leave(); late.resolve(shipped); await task;
    expect(s.api.read).not.toHaveBeenCalled(); expect(s.actions.getSnapshot().notice).not.toContain("权威状态确认"); await s.actions.retry(); expect(s.api.write).toHaveBeenCalledTimes(1);
  });
});
describe("merchant scoped HTTP client", () => {
  function transport() {
    let active = true;
    const calls: { path: string; init?: RequestInit }[] = [];
    const respond = vi.fn(async (path: string, init?: RequestInit) => new Response(JSON.stringify(path.endsWith("/store") ? { store } : path.endsWith("/orders") ? queue : init?.method === "PATCH" ? shipped : detail), { headers: { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } }));
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { const path = new URL(url, "https://example.test").pathname; calls.push({ path, init }); return respond(path, init); });
    return { api: createMerchantOrderClient({ accessToken: "synthetic-merchant-token", isCurrent: () => active }, storeId), respond, calls, leave: () => { active = false; } };
  }
  it("verifies store binding, typed detail and both idempotency locations", async () => {
    const s = transport(); await s.api.list("all", {}); await s.api.read(fulfillmentId); await s.api.write(detail, command, key);
    expect(s.calls.map(c => c.path)).toEqual(["/api/merchant/store", "/api/merchant/orders", `/api/merchant/orders/${fulfillmentId}`, `/api/merchant/orders/${fulfillmentId}`]);
    for (const c of s.calls) { expect(c.init?.cache).toBe("no-store"); expect(new Headers(c.init?.headers).get("Authorization")).toBe("Bearer synthetic-merchant-token"); }
    const write = s.calls.at(-1)!; expect(JSON.parse(String(write.init?.body))).toEqual({ ...command, idempotency_key: key }); expect(new Headers(write.init?.headers).get("Idempotency-Key")).toBe(key);
  });
  it("does not fetch a queue when the active store changed", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(new Response(JSON.stringify({ store: { ...store, id: merchantId(90) } }))); await expect(s.api.list("all", {})).rejects.toThrow("店铺归属"); expect(s.calls).toHaveLength(1);
  });
  it("fails incomplete or mismatched write receipts", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(new Response(JSON.stringify(shipped))); await expect(s.api.write(detail, command, key)).rejects.toThrow("回执无效");
    s.respond.mockResolvedValueOnce(new Response(JSON.stringify({ ...shipped, tracking_no: "WRONG" }), { headers: { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } })); await expect(s.api.write(detail, command, key)).rejects.toThrow("原操作不一致");
  });
  it("never auto-replays expired writes or sends from an old scope", async () => {
    const s = transport(), recovery = vi.fn(async () => "new-account-token"); setApiSessionRecoveryProvider(recovery); s.respond.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await expect(s.api.write(detail, command, key)).rejects.toBeInstanceOf(ApiRequestError); expect(recovery).not.toHaveBeenCalled(); s.leave(); await expect(s.api.write(detail, command, key)).rejects.toThrow("会话已结束"); expect(s.calls).toHaveLength(1);
  });
  it("fences scope changes between store validation and queue reads", async () => {
    const s = transport(), wait = deferred<Response>(); s.respond.mockImplementationOnce(() => wait.promise); const read = s.api.list("all", {}); s.leave(); wait.resolve(new Response(JSON.stringify({ store }))); await expect(read).rejects.toThrow("会话已结束"); expect(s.calls).toHaveLength(1);
  });
  it("bounds a hanging write without silently replaying it", async () => {
    vi.useFakeTimers(); try { const s = transport(); s.respond.mockImplementation(() => new Promise<Response>(() => {})); const pending = expect(s.api.write(detail, command, key)).rejects.toThrow("超时"); await vi.advanceTimersByTimeAsync(10000); await pending; expect(s.calls).toHaveLength(1); expect(s.calls[0]?.init?.signal?.aborted).toBe(true); } finally { vi.useRealTimers(); }
  });
});
