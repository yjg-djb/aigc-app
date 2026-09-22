import { expect, it, vi } from "vitest";
import { createProductFavorites } from "../src/shared/commerce/productFavorites.ts";
import { createProductFavoriteController } from "../src/features/market/productFavoriteController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import type { MobileApiClient, MobileApiResponse } from "../src/platform/network/apiClient.ts";

const product = "40000000-0000-4000-8000-000000000001", key = "40000000-0000-4000-8000-000000000002", binding = "synthetic-account-session-A";
const value = (active: boolean) => ({ product_id: product, active, created_at: active ? "2026-09-22T12:00:00Z" : null });
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
function harness() {
  let saved = false, lose = false;
  const receipts = new Map<string, unknown>();
  const transport = vi.fn(async (path: string, options: Parameters<MobileApiClient["requestWithMetadata"]>[1]): Promise<MobileApiResponse<unknown>> => {
    let data: unknown, replayed: boolean | null = null;
    if (options?.method) {
      replayed = receipts.has(options.idempotencyKey!);
      if (!replayed) { saved = options.method === "POST"; receipts.set(options.idempotencyKey!, value(saved)); }
      data = receipts.get(options.idempotencyKey!);
      if (lose) { lose = false; throw new MobileApiError({ kind: "timeout", code: "TIMEOUT", message: "lost receipt" }); }
    } else data = path.includes("?") ? { items: saved ? [value(true)] : [], next_cursor: null, has_more: false } : value(saved);
    return { data, status: options?.method === "POST" ? 201 : 200, clientRequestId: "test-read", requestId: "test-read", traceId: null, idempotencyKey: options?.idempotencyKey ?? null, idempotencyReplayed: replayed };
  });
  const fence = vi.fn();
  const client = createProductFavorites({ requestWithMetadata: transport as MobileApiClient["requestWithMetadata"] }, binding, fence);
  return { client, transport, fence, receipts, saved: () => saved, externallySave: () => { saved = true; }, loseReceipt: () => { lose = true; } };
}
it("adds, reads, lists and removes a favorite with correct replay receipts and session binding", async () => {
  const h = harness(); expect((await h.client.get(product)).active).toBe(false);
  await h.client.set(product, true, key); await h.client.set(product, true, key);
  expect(h.receipts.size).toBe(1); expect((await h.client.list()).items.map(item => item.productId)).toEqual([product]);
  await h.client.set(product, false, "40000000-0000-4000-8000-000000000003");
  expect((await h.client.get(product)).active).toBe(false); expect((await h.client.list()).items).toEqual([]);
  for (const [, options] of h.transport.mock.calls) expect(options).toMatchObject({ auth: "required", expectedSessionBinding: binding, assertSessionBinding: h.fence });
});
it("lost write receipt stays uncertain, and an explicit retry reuses its original key before authoritative read", async () => {
  const h = harness(), controller = createProductFavoriteController(binding, product);
  controller.activate(h.client); await flush(); h.loseReceipt(); await controller.toggle();
  expect(h.saved()).toBe(true); expect(controller.snapshot()).toMatchObject({ saved: false, pending: true });
  await controller.toggle();
  expect(controller.snapshot()).toMatchObject({ saved: true, pending: false, error: null });
  const writes = h.transport.mock.calls.filter(([, options]) => options?.method);
  expect(writes).toHaveLength(2); expect(writes[0][1]!.idempotencyKey).toBe(writes[1][1]!.idempotencyKey);
  expect(h.receipts.size).toBe(1);
  await controller.toggle(); expect(h.saved()).toBe(false); controller.suspend();
});
it("duplicate taps cannot create two writes and a departed account cannot receive a late response", async () => {
  const h = harness(), controller = createProductFavoriteController(binding, product);
  controller.activate(h.client); await flush();
  let release!: () => void;
  const set = vi.spyOn(h.client, "set").mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ productId: product, active: true, createdAt: "2026-09-22T12:00:00Z" }); }));
  const run = controller.toggle(); await controller.toggle(); expect(set).toHaveBeenCalledTimes(1);
  controller.suspend(); release(); await run;
  expect(h.receipts.size).toBe(0);
  expect(controller.snapshot().saved).toBe(false);
});
it("a save on another device cannot turn a tap on the visible save button into removal", async () => {
  const h = harness(), controller = createProductFavoriteController(binding, product);
  controller.activate(h.client); await flush(); h.externallySave();
  await controller.toggle(); expect(h.saved()).toBe(true); expect(controller.snapshot().saved).toBe(true);
  expect(h.transport.mock.calls.find(([, options]) => options?.method)?.[1]?.method).toBe("POST");
  controller.suspend();
});
it("rejects a mismatched product, missing receipt and inactive item in the private collection", async () => {
  const h = harness();
  h.transport.mockResolvedValue({ data: { ...value(true), product_id: key }, status: 200, clientRequestId: "test", requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null });
  await expect(h.client.get(product)).rejects.toMatchObject({ code: "FAVORITE_RESPONSE_INVALID" });
  await expect(h.client.set(product, true, key)).rejects.toMatchObject({ code: "FAVORITE_RESPONSE_INVALID" });
  h.transport.mockResolvedValue({ data: { items: [value(false)], next_cursor: null, has_more: false }, status: 200, clientRequestId: "test", requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null });
  await expect(h.client.list()).rejects.toMatchObject({ code: "FAVORITE_RESPONSE_INVALID" });
});
