import { beforeEach, expect, it, vi } from "vitest";
import type { MobileApiClient } from "../src/platform/network/apiClient.ts";
import type { PublicProductListItem } from "../src/shared/catalog/publicCatalogTypes.ts";

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "signed-out", sessionBinding: null }) }));
const boundary = vi.hoisted(() => ({ pages: vi.fn(), snapshots: vi.fn(), assessment: vi.fn(), experience: vi.fn() }));
vi.mock("../src/shared/catalog/publicCatalogRepository.ts", () => ({ createPublicCatalogRepository: () => ({ listProductPage: boundary.pages, getMarketExperience: boundary.experience }) }));
vi.mock("../src/shared/api/runtimeReadinessRepository.ts", () => ({ createRuntimeReadinessRepository: () => ({ getSnapshots: boundary.snapshots }), assessRuntimeReadiness: boundary.assessment }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://example.test" } }));
import { readMarketCatalogue, loadMoreMarketCatalogue } from "../src/features/market/useMarketCatalog.ts";

const client = {} as MobileApiClient;
const product = (id: string): PublicProductListItem => ({ id, name: id, coverUrl: null, category: "戒指", resourceType: "product", basePrice: 199,
  currency: "CNY", gallery: [], deliveryDays: { minimum: 1, maximum: 2 }, afterSalesSummary: "", shipping: { method: "快递", fee: 0 },
  priceVersion: "price-v1", priceUpdatedAt: "2026-11-10", customizable: true, metadata: {}, store: null, storeId: null, variantCount: 0, hasVariants: false });
function page(ids: string[], cursor: string | null) {
  return { value: { items: ids.map(product), nextCursor: cursor }, auth: "none", scope: "public-product-page", clientRequestId: "client-A", requestId: "request-A", traceId: null };
}
beforeEach(() => {
  vi.resetAllMocks(); boundary.snapshots.mockResolvedValue({}); boundary.assessment.mockReturnValue({ status: "ready" });
});

it("shows the real product catalogue without waiting for an unused editorial request", async () => {
  boundary.pages.mockResolvedValueOnce(page(["p1"], "next-1"));
  const data = await readMarketCatalogue(client);
  expect(data.products.map(item => item.id)).toEqual(["p1"]);
  expect(data.loadedProductPages).toBe(1);
  expect(data.experience).toBeUndefined();
  expect(boundary.experience).not.toHaveBeenCalled();
  expect(boundary.snapshots).toHaveBeenCalledOnce();
});

it("revalidates all previously loaded pages with new server cursors rather than dropping back to page one", async () => {
  boundary.pages.mockResolvedValueOnce(page(["a"], "old-cursor"));
  const previous = { ...await readMarketCatalogue(client), products: [product("a"), product("removed"), product("c")], loadedProductPages: 3 };
  boundary.pages.mockClear();
  boundary.pages.mockResolvedValueOnce(page(["a"], "fresh-2"))
    .mockResolvedValueOnce(page(["b"], "fresh-3")).mockResolvedValueOnce(page(["c"], "fresh-4"));
  const next = await readMarketCatalogue(client, previous);
  expect(next.products.map(item => item.id)).toEqual(["a", "b", "c"]);
  expect(next.loadedProductPages).toBe(3);
  expect(next.nextProductCursor).toBe("fresh-4");
  expect(boundary.pages.mock.calls.map(call => call[0])).toEqual([{ limit: 20 }, { cursor: "fresh-2", limit: 20 }, { cursor: "fresh-3", limit: 20 }]);
  expect(previous.products.map(item => item.id)).toEqual(["a", "removed", "c"]);
});

it("rejects an inconsistent continuation instead of showing a partly refreshed window", async () => {
  boundary.pages.mockResolvedValueOnce(page(["a"], "old"));
  const previous = { ...await readMarketCatalogue(client), products: [product("a"), product("b")], loadedProductPages: 2 };
  boundary.pages.mockResolvedValueOnce(page(["a"], "new")).mockResolvedValueOnce(page(["a"], null));
  await expect(readMarketCatalogue(client, previous)).rejects.toMatchObject({ code: "MARKET_PRODUCT_CONTINUATION_INVALID" });
  expect(previous.products.map(item => item.id)).toEqual(["a", "b"]);
});

it("does not fetch a product when runtime compatibility is blocked", async () => {
  boundary.assessment.mockReturnValueOnce({ status: "blocked", blockers: [{ code: "SCHEMA_NOT_VERIFIED" }] });
  await expect(readMarketCatalogue(client)).rejects.toMatchObject({ code: "PUBLIC_READ_NOT_READY" });
  expect(boundary.pages).not.toHaveBeenCalled();
});

it("bounds a refresh to the existing five-page product window", async () => {
  boundary.pages.mockResolvedValueOnce(page(["a"], "old"));
  const previous = { ...await readMarketCatalogue(client), loadedProductPages: 50 };
  boundary.pages.mockClear();
  for (let index = 0; index < 5; index++) boundary.pages.mockResolvedValueOnce(page(Array.from({ length: 20 }, (_, j) => `p${index * 20 + j}`), `next-${index}`));
  const next = await readMarketCatalogue(client, previous);
  expect(boundary.pages).toHaveBeenCalledTimes(5);
  expect(next.products).toHaveLength(100); expect(next.productsCapped).toBe(true); expect(next.nextProductCursor).toBeNull();
});

it("bounds sparse pagination at five pages and retains that same window on refresh", async () => {
  boundary.pages.mockResolvedValueOnce(page(["p1"], "c1"));
  let data = await readMarketCatalogue(client);
  for (let index = 2; index <= 5; index++) {
    boundary.pages.mockResolvedValueOnce(page([`p${index}`], `c${index}`));
    data = await loadMoreMarketCatalogue(client, data);
  }
  expect(data.products).toHaveLength(5);
  expect(data.productsCapped).toBe(true);
  expect(data.nextProductCursor).toBeNull();
  const calls = boundary.pages.mock.calls.length;
  expect(await loadMoreMarketCatalogue(client, data)).toBe(data);
  expect(boundary.pages).toHaveBeenCalledTimes(calls);
  for (let index = 1; index <= 5; index++) boundary.pages.mockResolvedValueOnce(page([`new${index}`], `new-c${index}`));
  const fresh = await readMarketCatalogue(client, data);
  expect(fresh.products.map(item => item.id)).toEqual(["new1", "new2", "new3", "new4", "new5"]);
  expect(fresh.productsCapped).toBe(true);
});

it("rejects a cursor cycle across pages even when the returned product IDs differ", async () => {
  boundary.pages.mockResolvedValueOnce(page(["p1"], "c1"));
  const first = await readMarketCatalogue(client);
  boundary.pages.mockResolvedValueOnce(page(["p2"], "c2"));
  const second = await loadMoreMarketCatalogue(client, first);
  boundary.pages.mockResolvedValueOnce(page(["p3"], "c1"));
  await expect(loadMoreMarketCatalogue(client, second)).rejects.toMatchObject({ code: "MARKET_PRODUCT_CONTINUATION_INVALID" });
  expect(second.products.map(item => item.id)).toEqual(["p1", "p2"]);
});
