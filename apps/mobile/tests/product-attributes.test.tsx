import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PublicProductDetail, PublicProductVariant, PublicCatalogPresentationRead } from "../src/shared/catalog/publicCatalogTypes";
import {
  customizationGroups,
  matchedProductVariant,
  optionHasInStockVariant,
  productAttributes,
  selectProductAttribute,
  visibleBasicAttributes,
} from "../src/features/create/productAttributes";
import { readProductAttributes, resetProductAttributesCacheForTest, useProductAttributes } from "../src/features/create/useProductAttributes";
import { ProductAttributePanel } from "../src/features/create/ProductAttributePanel";

const transport = vi.hoisted(() => ({ getProductDetail: vi.fn(), createOptions: [] as unknown[] }));
vi.mock("../src/shared/catalog/publicCatalogRepository", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/shared/catalog/publicCatalogRepository")>();
  return {
    ...actual,
    createPublicCatalogRepository: (_client: unknown, options?: unknown) => {
      transport.createOptions.push(options);
      return transport;
    },
  };
});
vi.mock("../src/shared/config/mobileRuntime", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/mobile-candidate/app-api" },
}));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: { requestWithMetadata: vi.fn() } }));
const variant = (id: string, productId: string, attributes: Record<string, string>): PublicProductVariant =>
  ({ id, productId, attributes, name: id, imageUrl: null, stock: 5, price: 100, priceVersion: "v1" });
const ring = [variant("r1", "ring", { 材质: "925银", 颜色: "银色", 戒围: "12号", 刻字: "不能出现在面板", 图案位置: "内侧" }),
  variant("r2", "ring", { 材质: "18K金", 颜色: "金色", 戒围: "14号" })];
function page(id: string, rows: PublicProductVariant[], cursor: string | null = null, version = "v1", customization: PublicProductDetail["customization"] = null): PublicCatalogPresentationRead<PublicProductDetail, "none"> {
  const shipping = { method: "快递", fee: 0 }, deliveryDays = { minimum: 2, maximum: 3 };
  return { auth: "none", scope: "public-product-detail", clientRequestId: "test", requestId: "test", traceId: null, value: {
    customization,
    product: { id, name: id, storeId: null, category: "product", resourceType: "product", description: null, coverUrl: null,
      gallery: [], basePrice: 100, currency: "CNY", deliveryDays, afterSalesSummary: "", shipping, priceVersion: version,
      priceUpdatedAt: "2026-10-03T00:00:00Z", customizable: true, metadata: {}, store: null },
    variants: { total: rows.length, items: rows, nextCursor: cursor },
    commerce: { checkedAt: "2026-10-03T00:00:00Z", deliveryDays, afterSalesSummary: "", shipping, priceVersion: version, priceUpdatedAt: "2026-10-03T00:00:00Z" },
    reviews: { average: 0, total: 0, items: [], nextCursor: null },
  } };
}
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
afterEach(() => { cleanup(); resetProductAttributesCacheForTest(); transport.getProductDetail.mockReset(); transport.createOptions.length = 0; });

it("uses only the selected merchant product's physical specs, without artwork controls or clothing defaults", () => {
  const model = productAttributes([...ring, variant("shirt", "shirt", { material: "防水尼龙", size: "M" })], "ring");
  expect(model.groups.map(g => g.key)).toEqual(["material", "tone", "size"]);
  expect(visibleBasicAttributes(model, { material: "防水尼龙", size: "M", engraving: "old", position: "胸前" })).toEqual({});
  expect(model.groups.flatMap(g => g.options)).not.toContain("防水尼龙");
  const selected = selectProductAttribute(model, { material: "925银", tone: "银色", size: "12号" }, "tone", "金色");
  expect(selected).toEqual({ material: "18K金", tone: "金色", size: "14号" });
  expect(model.variants).toContainEqual(selected);
  expect(selectProductAttribute(model, {}, "tone", "蓝色")).toEqual({});
});

it("reads all variant pages and refuses a mixed product, changing price snapshot or repeated cursor", async () => {
  const read = vi.fn().mockResolvedValueOnce(page("ring", ring.slice(0,1), "next")).mockResolvedValueOnce(page("ring", ring.slice(1)));
  expect((await readProductAttributes({ getProductDetail: read }, "ring")).groups.find(g => g.key === "size")?.options).toEqual(["12号", "14号"]);
  expect(read.mock.calls[1]?.[1]).toMatchObject({ variantCursor: "next" });
  // The real repository refuses a larger page before any request (every product failed with 50).
  const { PUBLIC_PRODUCT_VARIANT_PAGE_MAX } = await import("../src/shared/catalog/publicCatalogRepository");
  for (const call of read.mock.calls) expect(call[1].variantLimit).toBeLessThanOrEqual(PUBLIC_PRODUCT_VARIANT_PAGE_MAX);
  for (const bad of [page("shirt", []), page("ring", [variant("bad", "shirt", { size: "M" })])]) {
    await expect(readProductAttributes({ getProductDetail: vi.fn().mockResolvedValue(bad) }, "ring")).rejects.toThrow("PRODUCT_CHANGED");
  }
  await expect(readProductAttributes({ getProductDetail: vi.fn().mockResolvedValueOnce(page("ring", ring.slice(0,1), "next")).mockResolvedValueOnce(page("ring", ring.slice(1), null, "v2")) }, "ring")).rejects.toThrow("PRODUCT_CHANGED");
  await expect(readProductAttributes({ getProductDetail: vi.fn().mockResolvedValueOnce(page("ring", ring.slice(0,1), "next")).mockResolvedValueOnce(page("ring", [], "next")) }, "ring")).rejects.toThrow("VARIANT_CURSOR_REPEATED");
});

it("drops a late old-template response and only submits specs from the current template", async () => {
  let release!: (value: PublicCatalogPresentationRead<PublicProductDetail, "none">) => void;
  transport.getProductDetail.mockImplementation((id: string) => id === "old"
    ? new Promise(resolve => { release = resolve; }) : Promise.resolve(page("ring", ring)));
  const change = vi.fn(), close = vi.fn();
  const view = render(<ProductAttributePanel productId="old" title="旧模板" value={{}} onChange={change} onClose={close} />);
  view.rerender(<ProductAttributePanel productId="ring" title="戒指" value={{}} onChange={change} onClose={close} />); await flush();
  expect(view.queryByText("图案位置")).toBeNull(); expect(view.queryByLabelText("刻字内容")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "金色" }));
  expect(change).toHaveBeenCalledExactlyOnceWith({ material: "18K金", tone: "金色", size: "14号" });
  await act(async () => { release(page("old", [variant("old", "old", { material: "防水尼龙", size: "M" })])); });
  expect(view.queryByRole("button", { name: "M" })).toBeNull();
  expect(view.getByRole("button", { name: "925银" })).toBeDefined();
});

it("offers a retry after a catalog failure without inventing defaults or writing attributes", async () => {
  transport.getProductDetail.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(page("ring", []));
  const change = vi.fn(), view = render(<ProductAttributePanel productId="ring" title="戒指" value={{}} onChange={change} onClose={() => {}} />);
  await flush(); expect(view.getByText("规格未能加载")).toBeDefined();
  expect(view.queryByText("防水尼龙")).toBeNull(); expect(change).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "重试" })); await flush();
  expect(view.getByText("暂未配置基础规格")).toBeDefined();
  expect(view.queryByRole("button", { name: "定好了" })).toBeNull();
});

const engraving = { verifiedByStore: true, processes: ["激光刻字", "手工錾刻"], options: [{ label: "刻字字体", options: ["衬线", "手写"] }, { label: "无选项", options: [] }] };

it("offers store customization as its own groups that never change the selected variant", () => {
  const model = { ...productAttributes(ring, "ring"), customGroups: customizationGroups(engraving) };
  expect(model.customGroups.map(group => [group.key, group.label, group.options])).toEqual([
    ["定制·刻字字体", "刻字字体", ["衬线", "手写"]], ["定制·工艺", "工艺", ["激光刻字", "手工錾刻"]]]);
  const variantChoice = { material: "925银", tone: "银色", size: "12号" };
  const withFont = selectProductAttribute(model, variantChoice, "定制·刻字字体", "手写");
  expect(withFont).toEqual({ ...variantChoice, "定制·刻字字体": "手写" });
  // Switching the physical variant keeps the customization choice; it is not a variant dimension.
  expect(selectProductAttribute(model, withFont, "tone", "金色")).toEqual({ material: "18K金", tone: "金色", size: "14号", "定制·刻字字体": "手写" });
  expect(selectProductAttribute(model, withFont, "定制·刻字字体", "黑体")).toEqual(withFont);
  expect(visibleBasicAttributes(model, { ...withFont, "定制·旧选项": "x" })).toEqual(withFont);
  // A single declared process is a fact, not a choice.
  expect(customizationGroups({ ...engraving, processes: ["激光刻字"] }).map(group => group.label)).toEqual(["刻字字体"]);
  // Duplicate "工艺" across editable options and allowed processes merges into a single group.
  expect(customizationGroups({
    verifiedByStore: true,
    processes: ["UV 打印", "激光刻字"],
    options: [
      { label: "位置", options: ["背面插画下方"] },
      { label: "工艺", options: ["UV 打印", "激光刻字"] },
      { label: "刻字字体", options: ["无衬线"] },
    ],
  }).map(group => [group.key, group.label, group.options])).toEqual([
    ["定制·位置", "位置", ["背面插画下方"]],
    ["定制·工艺", "工艺", ["UV 打印", "激光刻字"]],
    ["定制·刻字字体", "刻字字体", ["无衬线"]],
  ]);
  expect(customizationGroups(null)).toEqual([]);
});

it("reads customization from the product detail and shows it in the same panel", async () => {
  const read = vi.fn().mockResolvedValue(page("ring", ring, null, "v1", engraving));
  expect((await readProductAttributes({ getProductDetail: read }, "ring")).customGroups?.map(group => group.label)).toEqual(["刻字字体", "工艺"]);
  transport.getProductDetail.mockResolvedValue(page("ring", ring, null, "v1", engraving));
  const change = vi.fn();
  const view = render(<ProductAttributePanel productId="ring" title="戒指" value={{ material: "925银", tone: "银色", size: "12号" }} onChange={change} onClose={vi.fn()} />); await flush();
  fireEvent.click(view.getByRole("button", { name: "手写" }));
  expect(change).toHaveBeenCalledExactlyOnceWith({ material: "925银", tone: "银色", size: "12号", "定制·刻字字体": "手写" });
});

it("passes publicAssetOrigin when reading product attributes so relative product images load cleanly", async () => {
  transport.getProductDetail.mockResolvedValue(page("ring", ring));
  render(<ProductAttributePanel productId="ring" title="戒指" value={{}} onChange={vi.fn()} onClose={vi.fn()} />);
  await flush();
  expect(transport.createOptions.at(-1)).toEqual({ publicAssetOrigin: "https://api.fcztcx.com" });
});

it("preserves custom merchant physical specs, resolves matched variant image/price/stock, and prefers in-stock SKUs", () => {
  const skiVariants: PublicProductVariant[] = [
    { id: "v-black-s", productId: "ski", name: "极夜黑 · 宽松 · S", imageUrl: "https://cdn.example/black.png", attributes: { 颜色: "极夜黑", 版型: "宽松", 尺码: "S" }, price: 1199, priceVersion: "v1", stock: 0 },
    { id: "v-black-m", productId: "ski", name: "极夜黑 · 宽松 · M", imageUrl: "https://cdn.example/black.png", attributes: { 颜色: "极夜黑", 版型: "宽松", 尺码: "M" }, price: 1199, priceVersion: "v1", stock: 12 },
    { id: "v-blue-m", productId: "ski", name: "冰川蓝 · 修身 · M", imageUrl: "https://cdn.example/blue.png", attributes: { 颜色: "冰川蓝", 版型: "修身", 尺码: "M" }, price: 1299, priceVersion: "v1", stock: 5 },
  ];
  const model = productAttributes(skiVariants, "ski");
  expect(model.groups.map(group => group.key)).toEqual(["tone", "size", "版型"]);
  const pickedBlack = selectProductAttribute(model, {}, "tone", "极夜黑");
  expect(pickedBlack).toEqual({ tone: "极夜黑", size: "M", 版型: "宽松" });
  expect(matchedProductVariant(model, pickedBlack)).toMatchObject({ id: "v-black-m", imageUrl: "https://cdn.example/black.png", price: 1199, stock: 12 });
  const pickedBlue = selectProductAttribute(model, pickedBlack, "tone", "冰川蓝");
  expect(matchedProductVariant(model, pickedBlue)).toMatchObject({ id: "v-blue-m", imageUrl: "https://cdn.example/blue.png", price: 1299 });
  expect(optionHasInStockVariant(model, "size", "S")).toBe(false);
  expect(optionHasInStockVariant(model, "size", "M")).toBe(true);
});

it("hydrates product attributes synchronously on Frame 0 from warm cache on remount while silently refreshing", async () => {
  let resolveRefresh!: (value: PublicCatalogPresentationRead<PublicProductDetail, "none">) => void;
  transport.getProductDetail
    .mockResolvedValueOnce(page("ring", ring))
    .mockImplementationOnce(() => new Promise(resolve => { resolveRefresh = resolve; }));

  const first = renderHook(() => useProductAttributes("ring", true));
  expect(first.result.current.model).toBeNull();
  expect(first.result.current.loading).toBe(true);
  await flush();
  expect(first.result.current.model?.groups.map(g => g.key)).toEqual(["material", "tone", "size"]);
  expect(first.result.current.loading).toBe(false);
  first.unmount();

  // Remount hits warm cache on Frame 0 while silently refreshing in the background.
  const revisit = renderHook(() => useProductAttributes("ring", true));
  expect(revisit.result.current.model?.groups.map(g => g.key)).toEqual(["material", "tone", "size"]);
  expect(revisit.result.current.loading).toBe(false);
  expect(revisit.result.current.error).toBeNull();
  expect(transport.getProductDetail).toHaveBeenCalledTimes(2);

  await act(async () => { resolveRefresh(page("ring", [variant("r3", "ring", { 材质: "铂金", 颜色: "银色", 戒围: "16号" })])); });
  await flush();
  expect(revisit.result.current.model?.groups.find(g => g.key === "material")?.options).toEqual(["铂金"]);
  revisit.unmount();

  // Background refresh error keeps cached attributes instead of flashing an error.
  transport.getProductDetail.mockRejectedValueOnce(Error("offline"));
  const offline = renderHook(() => useProductAttributes("ring", true));
  expect(offline.result.current.model?.groups.find(g => g.key === "material")?.options).toEqual(["铂金"]);
  await flush();
  expect(offline.result.current.model?.groups.find(g => g.key === "material")?.options).toEqual(["铂金"]);
  expect(offline.result.current.error).toBeNull();
});
