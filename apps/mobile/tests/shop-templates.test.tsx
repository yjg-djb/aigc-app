import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PublicProductListItem } from "../src/shared/catalog/publicCatalogTypes";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { extractProductShortKind, shopTemplatesFromProducts, shuffleShopTemplates } from "../src/features/create/shopTemplates";
import { ShopTemplatePicker } from "../src/features/create/ShopTemplatePicker";
import { resetShopTemplatesCacheForTest, useShopTemplates } from "../src/features/create/useShopTemplates";
import { testShopCatalog } from "./shop-template-fixtures";
const requests = vi.hoisted(() => ({ list: vi.fn(), workspace: vi.fn() }));
vi.mock("../src/shared/catalog/publicCatalogRepository", () => ({ createPublicCatalogRepository: () => ({ listProductPage: requests.list }) }));
vi.mock("../src/shared/ai/designerWorkspaceClient", () => ({ createDesignerWorkspaceClient: () => ({ templates: requests.workspace }) }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
afterEach(() => { cleanup(); resetShopTemplatesCacheForTest(); vi.clearAllMocks(); });
const product: PublicProductListItem = {
  id: "80000000-0000-4000-8000-000000000801", storeId: "80000000-0000-4000-8000-000000000900", name: "店铺 T 恤", category: "T恤", resourceType: "product", description: null,
  coverUrl: "https://synthetic.invalid/tshirt.png", gallery: [], basePrice: 100, currency: "CNY", deliveryDays: { minimum: 1, maximum: 3 }, afterSalesSummary: "测试", shipping: { method: "快递", fee: 0 },
  priceVersion: "v1", priceUpdatedAt: "2026-09-16T00:00:00Z", customizable: true, metadata: {}, variantCount: 0, hasVariants: false,
  store: { id: "80000000-0000-4000-8000-000000000900", name: "真实店铺", type: "merchant", status: "active" },
};
it("retains actual product/store identity and excludes non-customizable, unowned or inactive stock", () => {
  const templates = shopTemplatesFromProducts([product, { ...product, customizable: false }, { ...product, store: null }, { ...product, store: { ...product.store!, status: "suspended" } }, { ...product, resourceType: "element" }]);
  expect(templates).toHaveLength(1);
  expect(templates[0]).toMatchObject({ productId: product.id, source: product.store!.name, image: { uri: product.coverUrl } });
  const before = [...testShopCatalog.items];
  expect(shuffleShopTemplates(before, () => 0).map(item => item.productId).sort()).toEqual(before.map(item => item.productId).sort());
  expect(before).toEqual(testShopCatalog.items);
});
it("choosing a shop item returns its product binding, with no style-reference or fake personal tabs", () => {
  const select = vi.fn(), view = render(<ShopTemplatePicker catalog={testShopCatalog} selectedId="lava" onSelect={select} onClose={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "极昼冰川滑雪服，测试店铺" }));
  expect(select).toHaveBeenCalledWith(testShopCatalog.items[1]);
  expect(view.queryByText("样式参考")).toBeNull(); expect(view.queryByText("我的作品")).toBeNull();
});
it("shows fetch failures, retries only on demand and does not fetch when hidden", async () => {
  requests.list.mockRejectedValueOnce(Error("offline")).mockResolvedValue({ value: { items: [product], nextCursor: null } });
  const hook = renderHook(() => useShopTemplates(true));
  await waitFor(() => expect(hook.result.current.error).not.toBeNull());
  expect(requests.list).toHaveBeenCalledTimes(1);
  act(() => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  expect(hook.result.current.error).toBeNull(); hook.unmount();
  renderHook(() => useShopTemplates(true), { wrapper: ({ children }) => <ScreenFocusContext.Provider value={false}>{children}</ScreenFocusContext.Provider> });
  expect(requests.list).toHaveBeenCalledTimes(2);
});
it("discarded focus cannot accept a late product-page response", async () => {
  let finish!: (value: unknown) => void;
  requests.list.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(({ enabled }) => useShopTemplates(enabled), { initialProps: { enabled: true } });
  hook.rerender({ enabled: false });
  await act(async () => finish({ value: { items: [product], nextCursor: null } }));
  expect(hook.result.current.items).toEqual([]);
});

it("switches personal filters against the actual server, resets pagination and rejects a late previous result", async () => {
  const item = { id: product.id, title: product.name, productType: product.category, storeName: product.store!.name, coverUrl: product.coverUrl! };
  requests.workspace.mockResolvedValue({ items: [item], nextCursor: "next-page" });
  const hook = renderHook(() => useShopTemplates(true, "synthetic-account-0001"));
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  let finish!: (value: unknown) => void;
  requests.workspace.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  act(() => hook.result.current.setMode("following"));
  expect(hook.result.current.nextCursor).toBeNull(); expect(hook.result.current.items).toEqual([]);
  requests.workspace.mockResolvedValueOnce({ items: [], nextCursor: null });
  act(() => hook.result.current.setMode("saved"));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await act(async () => finish({ items: [item], nextCursor: "stale" }));
  expect(hook.result.current.items).toEqual([]); expect(hook.result.current.nextCursor).toBeNull();
  expect(requests.workspace.mock.calls.map(call => call[0])).toEqual(["recommended", "following", "saved"]);
});
it("searches the full server catalogue after debounce and does not request personal data for visitors", async () => {
  requests.list.mockResolvedValue({ value: { items: [product], nextCursor: null } });
  requests.workspace.mockResolvedValue({ items: [], nextCursor: null });
  const hook = renderHook(() => useShopTemplates(true));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  act(() => hook.result.current.setMode("saved"));
  expect(hook.result.current.requiresLogin).toBe(true); expect(hook.result.current.items).toEqual([]); expect(requests.workspace).not.toHaveBeenCalled();
  act(() => { hook.result.current.setMode("recommended"); hook.result.current.setQuery("  水滴  "); });
  await waitFor(() => expect(requests.workspace).toHaveBeenCalledWith("recommended", "水滴", undefined));
  expect(hook.result.current.items).toEqual([]);
});

it.each([
  ["莫比乌斯光影扭结戒指", "可在内圈光滑处刻英文字母、数字或日期，保留外圈纹理。", "内圈刻字"],
  ["银白水波锤纹圆牌细链项链", "可在圆牌背面刻英文字母、数字或日期，保留正面锤纹。", "圆牌背面刻字"],
  ["戒指", "不支持刻字或改变造型，只提供定制包装。", "以商品详情为准"],
  ["项链", "吊坠刻字", "吊坠刻字"],
])("uses the declared customization scope for %s", (name, scope, expected) => {
  const [item] = shopTemplatesFromProducts([{ ...product, name, category: "珠宝饰品",
    customizationRules: { mode: "included", feeMinor: 0, scope } }]);
  expect(item?.customTag).toBe(expected);
});

it("does not promise reshaping or engraving when jewelry catalog enrichment is unavailable", async () => {
  const item = { id: "80000000-0000-4000-8000-000000000808", title: "项链", productType: "珠宝饰品",
    storeName: product.store!.name, coverUrl: product.coverUrl! };
  requests.workspace.mockResolvedValueOnce({ items: [item], nextCursor: null });
  requests.list.mockRejectedValueOnce(Error("offline"));
  const hook = renderHook(() => useShopTemplates(true, "synthetic-jewelry-offline"));
  await waitFor(() => expect(hook.result.current.items[0]?.customTag).toBe("以商品详情为准"));
});

it("extracts concise product nouns and enriches authenticated templates with price and customization cues", async () => {
  expect(extractProductShortKind("奶油燕麦色橘猫柴犬插画手机壳", "电子配件")).toBe("手机壳");
  expect(extractProductShortKind("奶油荔枝纹复古相机造型无线耳机保护壳", "电子配件")).toBe("耳机壳");
  expect(extractProductShortKind("莫比乌斯光影扭结戒指", "珠宝饰品")).toBe("戒指");
  expect(extractProductShortKind("冰白水墨雪山连帽滑雪服上衣", "户外运动")).toBe("滑雪服");
  expect(extractProductShortKind("奶油小熊印花翻领长袖睡衣套装", "服装鞋帽")).toBe("睡衣");

  const item = { id: product.id, title: product.name, productType: product.category, storeName: product.store!.name, coverUrl: product.coverUrl! };
  requests.workspace.mockResolvedValueOnce({ items: [item], nextCursor: null });
  requests.list.mockResolvedValueOnce({ value: { items: [product], nextCursor: null } });
  const hook = renderHook(() => useShopTemplates(true, "synthetic-account-price-enrich"));
  await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
  expect(hook.result.current.items[0]?.priceText).toBe("¥100");
  expect(hook.result.current.items[0]?.customTag).toBe("图案 · 配色");
});
