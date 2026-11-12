vi.mock("../src/features/studio/useStudioWorkProduct.ts", () => ({ useStudioWorkProduct: () => ({}) }));
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TryOnSourceItem } from "../src/shared/ai/agentClient/index.ts";
import { createAgentAppClient } from "../src/shared/ai/agentClient/index.ts";
import { useTryOnCatalog } from "../src/features/studio/useTryOnCatalog.ts";
import { readCatalogProductPreview } from "../src/features/studio/useFavoriteProductPreview.ts";
import { CanvasDisplayControls } from "../src/features/studio/CanvasDisplayControls.tsx";

const h = vi.hoisted(() => ({ get: vi.fn(), transport: {}, isActive: () => true }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: (enabled: boolean) => ({ active: enabled, revision: 0, client: h.transport, isActive: h.isActive }) }));
vi.mock("../src/shared/catalog/publicCatalogRepository.ts", () => ({ PUBLIC_PRODUCT_VARIANT_PAGE_MAX: 20, createPublicCatalogRepository: () => ({ getProductDetail: h.get }) }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "unconfigured" } }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: ({ uri, label }: { uri: string; label: string }) => <img src={uri} alt={label} /> }));
vi.mock("../src/shared/ui/AppIcon", () => ({ AppIcon: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const id = "80000000-0000-4000-8000-000000000001";
const unsupported: TryOnSourceItem = { source: "favorite", id, productId: id, garmentKey: id, variantId: null,
  title: "暂不可用于试穿", slot: null, contentPath: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" };
let source = unsupported;
const requests = vi.fn();
const client = createAgentAppClient({ accountId: id, assertSessionBinding() {}, transport: { async requestWithMetadata<T>(path) {
  requests(path);
  return { data: { items: path.includes(`source=${source.source}`) ? [source] : [], nextAfter: null } as T,
    status: 200, requestId: null, traceId: null, idempotencyKey: null, idempotencyReplayed: null };
} } });
const onSelect = vi.fn(), onOpen = vi.fn();
function Harness() {
  const catalog = useTryOnCatalog(client, "test");
  return <CanvasDisplayControls client={client} catalog={catalog} onSelect={onSelect} onOpenItem={onOpen} disabled={false}
    onCreate={() => {}} onMarket={() => {}} onOpenAccount={() => {}} />;
}
it("shows the real favorite title and cover without pretending an unsupported product can be tried on", async () => {
  source = unsupported;
  h.get.mockResolvedValue({ value: { product: { name: "月弧戒指", basePrice: 199, currency: "CNY", store: { name: "月弧饰品" }, coverUrl: "https://assets.example/ring.png" } } });
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "我的收藏" }).click(); });
  await waitFor(() => expect(view.getByAltText("月弧戒指")).toBeDefined());
  expect(view.getByAltText("月弧戒指").getAttribute("src")).toBe("https://assets.example/ring.png");
  expect(view.getByText("月弧饰品")).toBeDefined(); expect(view.getByText("¥199")).toBeDefined();
  expect(view.queryByText("不支持服装试穿")).toBeNull();
  expect(view.getByRole("button", { name: "查看月弧戒指详情" }).hasAttribute("disabled")).toBe(false);
  await act(async () => { view.getByRole("button", { name: "查看月弧戒指详情" }).click(); });
  expect(onOpen).toHaveBeenCalledWith(source);
  await act(async () => { view.getByRole("button", { name: "选择展示：月弧戒指" }).click(); });
  expect(onSelect).toHaveBeenCalledWith(source);
  expect(requests.mock.calls.some(([path]) => path.endsWith("/content"))).toBe(false);
  view.rerender(<Harness />);
  expect(h.get).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it("uses a public thumbnail for an eligible favorite and preserves its authoritative selection", async () => {
  source = { ...unsupported, title: "长裤", slot: "bottom", unavailableReason: null,
    contentPath: `/api/ai/try-on/sources/favorite/${id}/content` };
  h.get.mockResolvedValue({ value: { product: { name: "墨蓝丹宁长裤", basePrice: 299, currency: "CNY", store: { name: "丹宁店" }, coverUrl: "https://assets.example/pants.png" } } });
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "我的收藏" }).click(); });
  await waitFor(() => expect(view.getByAltText("墨蓝丹宁长裤")).toBeDefined());
  await act(async () => { view.getByRole("button", { name: "查看墨蓝丹宁长裤详情" }).click(); });
  expect(onOpen).toHaveBeenCalledWith(source); expect(onSelect).not.toHaveBeenCalled();
  await act(async () => { view.getByRole("button", { name: "选择展示：墨蓝丹宁长裤" }).click(); });
  expect(onSelect).toHaveBeenCalledWith(source);
  expect(requests.mock.calls.some(([path]) => path.endsWith("/content"))).toBe(false);
});

it("cart product metadata and exact variant price remain available when its AI placement is unsupported", async () => {
  const variantId = "80000000-0000-4000-8000-000000000002";
  source = { ...unsupported, source: "cart", variantId, title: "月弧戒指" };
  h.get.mockResolvedValue({ value: { product: { name: "月弧戒指", basePrice: 199, currency: "CNY", store: { name: "月弧饰品" }, coverUrl: "https://assets.example/ring.png" },
    variants: { items: [{ id: variantId, price: 229, imageUrl: "https://assets.example/ring-selected.png" }], nextCursor: null } } });
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "购物车" }).click(); });
  await waitFor(() => expect(view.getByAltText("月弧戒指").getAttribute("src")).toBe("https://assets.example/ring-selected.png"));
  expect(view.getByText("¥229")).toBeDefined(); expect(view.queryByText("¥199")).toBeNull();
  expect(view.getByText("月弧饰品")).toBeDefined();
  await act(async () => { view.getByRole("button", { name: "查看月弧戒指详情" }).click(); });
  expect(onOpen).toHaveBeenCalledWith(source);
  await act(async () => { view.getByRole("button", { name: "选择展示：月弧戒指" }).click(); });
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" }));
  expect(requests.mock.calls.some(([path]) => path.endsWith("/content"))).toBe(false);
});

it("reads public cart presentation even for supported AI items, and uses the governed cover when the variant has no catalog photo", async () => {
  const variantId = "80000000-0000-4000-8000-000000000002";
  source = { ...unsupported, source: "cart", variantId, slot: "top", unavailableReason: null,
    contentPath: `/api/ai/try-on/sources/cart/${id}/content` };
  h.get.mockResolvedValue({ value: { product: { name: "雪服", basePrice: 199, currency: "CNY", store: { name: "雪线" }, coverUrl: "https://assets.example/jacket.png" },
    variants: { items: [{ id: variantId, price: 1199, imageUrl: null }], nextCursor: null } } });
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "购物车" }).click(); });
  await waitFor(() => expect(view.getByText("¥1,199")).toBeDefined());
  expect(view.getByAltText("雪服").getAttribute("src")).toBe("https://assets.example/jacket.png");
  expect(requests.mock.calls.some(([path]) => path.endsWith("/content"))).toBe(false);
});

it("does not resurrect an unavailable cart product from the source id", async () => {
  source = { ...unsupported, source: "cart", productId: null, title: "商品暂不可用", unavailableReason: "AI_TRY_ON_SOURCE_UNAVAILABLE" };
  const view = render(<Harness />);
  await act(async () => { view.getByRole("button", { name: "购物车" }).click(); });
  await waitFor(() => expect(view.getByText("商品暂不可用")).toBeDefined());
  expect(h.get).not.toHaveBeenCalled();
  expect(view.queryByRole("img")).toBeNull();
});

it("pages to the exact cart variant and refuses missing, changed or repeating variant pages", async () => {
  const product = { id, priceVersion: "v1", name: "雪服", basePrice: 199, currency: "CNY", coverUrl: "https://assets.example/base.png", store: { name: "雪线" } };
  const variantId = "80000000-0000-4000-8000-000000000002";
  const page = (items: unknown[], nextCursor: string | null, priceVersion = "v1") => ({ value: { product: { ...product, priceVersion }, variants: { items, nextCursor } } });
  const repository = { getProductDetail: h.get };
  h.get.mockReset().mockResolvedValueOnce(page([{ id: "other", price: 1 }], "p2"))
    .mockResolvedValueOnce(page([{ id: variantId, price: 1199, imageUrl: "https://assets.example/exact.png" }], null));
  await expect(readCatalogProductPreview(repository, id, variantId)).resolves.toMatchObject({ price: "¥1,199", cover: "https://assets.example/exact.png" });
  expect(h.get).toHaveBeenLastCalledWith(id, expect.objectContaining({ variantCursor: "p2", variantLimit: 20 }));
  h.get.mockReset().mockResolvedValue(page([], null));
  await expect(readCatalogProductPreview(repository, id, variantId)).rejects.toThrow("DISPLAY_CART_VARIANT_UNAVAILABLE");
  h.get.mockReset().mockResolvedValueOnce(page([], "p2")).mockResolvedValueOnce(page([{ id: variantId, price: 1199 }], null, "v2"));
  await expect(readCatalogProductPreview(repository, id, variantId)).rejects.toThrow("DISPLAY_PRODUCT_CHANGED");
  h.get.mockReset().mockResolvedValue(page([], "p2"));
  await expect(readCatalogProductPreview(repository, id, variantId)).rejects.toThrow("DISPLAY_VARIANT_CURSOR_REPEATED");
});
