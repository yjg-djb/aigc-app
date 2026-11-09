import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ detail: vi.fn() }));
vi.mock("../src/shared/catalog/publicCatalog.ts", () => ({ publicCatalog: { getProductDetail: h.detail } }));
vi.mock("../src/shared/api/runtimeReadiness.ts", () => ({ runtimeReadinessRepository: { getSnapshots: async () => ({}) } }));
vi.mock("../src/shared/api/runtimeReadinessRepository.ts", () => ({ assessRuntimeReadiness: () => ({ status: "ready", blockers: [] }) }));
import { clearRecentProductDetails, prefetchProductDetail, touchProduct, usePublicProductDetail } from "../src/features/market/usePublicProductDetail.ts";
import { clearProductPreviews, productPreview } from "../src/shared/catalog/productPreviews.ts";

const read = (price: number) => ({ value: { product: { id: "p-1", name: "雾灰长裤", basePrice: price },
  variants: { items: [], total: 0, nextCursor: null }, reviews: { items: [], total: 0, nextCursor: null } },
  auth: "none", scope: "public-product-detail", clientRequestId: "c", requestId: "r", traceId: null });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const price = (state: { status: string; data?: { detail: { product: { basePrice: number } } } }) => state.status === "content" ? state.data!.detail.product.basePrice : null;
afterEach(() => { clearRecentProductDetails(); clearProductPreviews(); h.detail.mockReset(); });

it("first open reads; a reopen within minutes shows the last read at once and stays verifying until the fresh one", async () => {
  h.detail.mockResolvedValueOnce(read(680));
  const first = renderHook(() => usePublicProductDetail("p-1"));
  expect(first.result.current.state.status).toBe("loading");
  await waitFor(() => expect(price(first.result.current.state)).toBe(680));
  first.unmount();
  const fresh = deferred<ReturnType<typeof read>>(); h.detail.mockReturnValueOnce(fresh.promise);
  const again = renderHook(() => usePublicProductDetail("p-1"));
  expect(price(again.result.current.state)).toBe(680);          // Complete at once.
  expect(again.result.current.verifying).toBe(true);             // Purchase waits.
  await act(async () => fresh.resolve(read(720)));
  await waitFor(() => expect(again.result.current.verifying).toBe(false));
  expect(price(again.result.current.state)).toBe(720);          // The confirmed current price replaces it.
});

it("touching a card keeps its public name and picture and reads the product ahead, at most two at a time", async () => {
  const pending = deferred<ReturnType<typeof read>>(); h.detail.mockReturnValue(pending.promise);
  touchProduct({ id: "p-1", name: "雾灰长裤", coverUrl: "https://synthetic.invalid/p-1.jpg" });
  expect(productPreview("p-1")).toEqual({ name: "雾灰长裤", coverUrl: "https://synthetic.invalid/p-1.jpg" });
  prefetchProductDetail("p-1"); prefetchProductDetail("p-2"); prefetchProductDetail("p-3");
  expect(h.detail.mock.calls.map(call => call[0])).toEqual(["p-1", "p-2"]);  // Duplicate and third skipped.
  await act(async () => pending.resolve(read(680)));
  const hook = renderHook(() => usePublicProductDetail("p-1"));
  expect(price(hook.result.current.state)).toBe(680);            // Opened after the read ahead: no wait.
  expect(hook.result.current.verifying).toBe(true);
});
