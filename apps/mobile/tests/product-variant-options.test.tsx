import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { createElement, useState, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PublicProduct, PublicProductVariant } from "../src/shared/catalog/publicCatalogTypes";
import { attributeAvailable, buildVariantOptions, chooseAttribute, exactVariant, orderedValues, singleValueChoices, variantPreviews } from "../src/features/market/productVariantOptions";
import { useProductVariantPresentation } from "../src/features/market/useProductVariantPresentation";
import { ProductVariantPicker } from "../src/features/market/ProductVariantPicker";
import { ProductVariantRail } from "../src/features/market/ProductVariantRail";
import { selectDirectPurchase } from "../src/shared/commerce/directPurchase";
vi.mock("react-native", async () => ({ ...await vi.importActual<object>("react-native"),
  FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }: { data: unknown[]; renderItem: (p: { item: unknown }) => ReactNode; ListHeaderComponent?: ReactNode; ListFooterComponent?: ReactNode }) => createElement("div", null, ListHeaderComponent, data.map((item, i) => createElement("div", { key: i }, renderItem({ item }))), ListFooterComponent),
}));
vi.mock("../src/shared/ui/RemoteImage", () => ({ RemoteImage: ({ uri, label }: { uri: string; label: string }) => <img src={uri} alt={label} /> }));
const sku = (id: string, color: string, size: string, stock = 2, imageUrl: string | null = `https://example.invalid/${color}.png`): PublicProductVariant => ({ id, productId: "product-A", name: `${color} ${size}`, attributes: { color, size }, stock, imageUrl, price: 199, priceVersion: id + "-v1" });
const rows = [sku("black-M", "极夜黑", "M"), sku("black-L", "极夜黑", "L"), sku("gray-L", "雾灰", "L"), sku("gray-M", "雾灰", "M", 0), sku("white-L", "月白", "L", 2, null)];
const product: PublicProduct = { id: "product-A", name: "测试上衣", basePrice: 199, currency: "CNY", coverUrl: "https://example.invalid/base.png", variants: rows, store: null, storeId: null, category: "上衣", resourceType: "product", description: null, gallery: [], priceVersion: "v1", priceUpdatedAt: "2026-10-08", deliveryDays: { minimum: 1, maximum: 3 }, afterSalesSummary: "", shipping: { method: "", fee: 0 }, customizable: true, metadata: {} };
afterEach(cleanup);
it("groups actual colors once across sizes and never substitutes a different color's missing image", () => {
  const model = buildVariantOptions(rows), previews = variantPreviews(model);
  expect(model.axes.map(a => a.label)).toEqual(["颜色", "尺码"]);
  expect(previews.map(p => p.label)).toEqual(["极夜黑", "雾灰", "月白"]);
  expect(previews.at(-1)?.imageUrl).toBeNull();
});
it("requires every attribute and never automatically chooses a size", () => {
  const model = buildVariantOptions(rows), choices = chooseAttribute(model, {}, "color", "雾灰");
  expect(choices).toEqual({ color: "雾灰" }); expect(exactVariant(model, choices)).toBeNull();
  expect(exactVariant(model, { ...choices, size: "L" })?.id).toBe("gray-L");
  expect(exactVariant(model, { ...choices, size: "M" })).toBeNull();
});
it("switching a color clears an incompatible size while preserving a compatible explicit choice", () => {
  const model = buildVariantOptions(rows);
  expect(chooseAttribute(model, { color: "极夜黑", size: "M" }, "color", "雾灰")).toEqual({ color: "雾灰" });
  expect(chooseAttribute(model, { color: "极夜黑", size: "L" }, "color", "雾灰")).toEqual({ color: "雾灰", size: "L" });
  expect(attributeAvailable(model, { color: "雾灰" }, "size", "M")).toBe(false);
  expect(attributeAvailable(model, { color: "极夜黑", size: "M" }, "color", "雾灰")).toBe(true);
});
it.each([
  [rows[0]!, { ...rows[1]!, attributes: { model: "款式二" } }],
  [rows[0]!, { ...rows[0]!, id: "duplicate" }],
  [{ ...rows[0]!, attributes: {} }],
].map(variants => ({ variants })))("keeps ambiguous or inconsistent attributes as exact SKU choices", ({ variants }) => {
  const model = buildVariantOptions(variants);
  expect(model.axes).toHaveLength(0); expect(variantPreviews(model).map(p => p.variant?.id)).toEqual(variants.map(v => v.id));
});
it("rejects unknown attribute values and absent combinations", () => {
  const model = buildVariantOptions(rows);
  expect(chooseAttribute(model, {}, "color", "不存在")).toEqual({});
  expect(exactVariant(model, { color: "月白", size: "M" })).toBeNull();
});
it("unconfirmed cart mutations lock both previews and selections", () => {
  const onSelect = vi.fn(), hook = renderHook(() => useProductVariantPresentation(rows, rows[0]!, onSelect, true));
  act(() => hook.result.current.preview(hook.result.current.previews[1]!));
  act(() => hook.result.current.chooseVariant(rows[2]!));
  expect(onSelect).not.toHaveBeenCalled(); expect(hook.result.current.choices).toEqual(rows[0]!.attributes);
});
it("retains SKU identity when pagination changes grouped attributes into a fallback list", () => {
  const hook = renderHook(({ variants }) => useProductVariantPresentation(variants, rows[0]!, vi.fn(), false), { initialProps: { variants: rows } });
  hook.rerender({ variants: [...rows, { ...rows[1]!, id: "same-attributes" }] });
  expect(hook.result.current.model.axes).toHaveLength(0); expect(hook.result.current.previewKey).toBe("black-M");
});
it("rail selection only previews; complete grouped choices reach the existing direct purchase contract", () => {
  const buy = vi.fn(), loadMore = vi.fn();
  function Harness() {
    const [selected, select] = useState<PublicProductVariant | null>(null);
    const presentation = useProductVariantPresentation(rows, selected, select, false);
    return <><ProductVariantRail items={presentation.previews} selectedKey={presentation.previewKey} disabled={false} hasMore onPreview={presentation.preview} onAll={vi.fn()} />
      <ProductVariantPicker product={product} presentation={presentation} selected={selected} disabled={false} footer={<button onClick={loadMore}>读取更多规格</button>} />
      <button disabled={!selected} onClick={() => buy(selectDirectPurchase(product, selected))}>确认</button></>;
  }
  const view = render(<Harness />);
  fireEvent.click(view.getByRole("button", { name: "预览雾灰" })); expect(buy).not.toHaveBeenCalled();
  expect(view.getByText("已选：雾灰 · 请选择尺码")).toBeDefined(); expect(view.getByRole("button", { name: "确认" }).hasAttribute("disabled")).toBe(true);
  expect(view.getByRole("button", { name: "选择尺码：M" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "选择尺码：L" })); fireEvent.click(view.getByRole("button", { name: "确认" }));
  expect(buy).toHaveBeenCalledWith(expect.objectContaining({ variantId: "gray-L", quantity: 1, expectedPriceVersion: "gray-L-v1" }));
  fireEvent.click(view.getByRole("button", { name: "读取更多规格" })); expect(loadMore).toHaveBeenCalledOnce();
  expect(view.queryByText(/收货地址|预计明天发货|立即支付/)).toBeNull();
});
it("switching to a missing-image color clears the old full selection and never displays its image", () => {
  const onSelect = vi.fn(), hook = renderHook(() => useProductVariantPresentation(rows, null, onSelect, false));
  act(() => hook.result.current.preview(hook.result.current.previews[2]!));
  expect(hook.result.current.imageUrl).toBeNull(); expect(hook.result.current.hasPreview).toBe(true); expect(onSelect).toHaveBeenLastCalledWith(null);
});

it("later attributes cannot trap a selection that requires changing two groups", () => {
  const model = buildVariantOptions([
    { ...rows[0]!, attributes: { color: "黑", size: "M", material: "棉" } },
    { ...rows[1]!, attributes: { color: "黑", size: "L", material: "麻" } },
  ]);
  const current = { color: "黑", size: "M", material: "棉" };
  expect(attributeAvailable(model, current, "size", "L")).toBe(true);
  expect(chooseAttribute(model, current, "size", "L")).toEqual({ color: "黑", size: "L" });
  expect(attributeAvailable(model, { color: "黑", size: "L" }, "material", "棉")).toBe(false);
  expect(exactVariant(model, { color: "黑", size: "L", material: "麻" })?.id).toBe("black-L");
});

it("choosing only a size does not imply a color or replace the base product photo", () => {
  const hook = renderHook(() => useProductVariantPresentation(rows, null, vi.fn(), false));
  act(() => hook.result.current.choose("size", "M"));
  expect(hook.result.current.hasPreview).toBe(false); expect(hook.result.current.previewKey).toBeNull();
});

it("orders sizes small to large and numbers ascending, and leaves any other order as the seller set it", () => {
  expect(orderedValues(["XL", "M", "S", "L"])).toEqual(["S", "M", "L", "XL"]);
  expect(orderedValues(["xxl", "XS", "m"])).toEqual(["XS", "m", "xxl"]);
  expect(orderedValues(["32", "28", "30.5"])).toEqual(["28", "30.5", "32"]);
  expect(orderedValues(["均码", "S"])).toEqual(["均码", "S"]);
  expect(buildVariantOptions([sku("a", "墨蓝", "XL"), sku("b", "墨蓝", "M"), sku("c", "墨蓝", "S")]).axes[1]?.values).toEqual(["S", "M", "XL"]);
});
it("chooses an attribute up front only when it has a single buyable value, never a real choice", () => {
  const one = buildVariantOptions([sku("a", "墨蓝", "M"), sku("b", "墨蓝", "L")]);
  expect(singleValueChoices(one)).toEqual({ color: "墨蓝" });
  expect(singleValueChoices(buildVariantOptions(rows))).toEqual({});
  expect(singleValueChoices(buildVariantOptions([sku("a", "墨蓝", "M", 0)]))).toEqual({});  // Sold out: nothing chosen.
  const only = [sku("only", "墨蓝", "M")], select = vi.fn();
  renderHook(() => useProductVariantPresentation(only, null, select, false));
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: "only" }));
});

it("promotes material as the visual photo axis when color/model is absent (e.g. silver vs gold ring)", () => {
  const ringSku = (id: string, material: string, size: string, imageUrl: string): PublicProductVariant => ({
    id, productId: "ring-A", name: `${material} ${size}`, attributes: { size, material }, stock: 5, imageUrl, price: material === "18K金" ? 599 : 199, priceVersion: `${id}-v1`,
  });
  const model = buildVariantOptions([
    ringSku("s-12", "925银", "12号", "https://example.invalid/silver.png"),
    ringSku("s-14", "925银", "14号", "https://example.invalid/silver.png"),
    ringSku("g-12", "18K金", "12号", "https://example.invalid/gold.png"),
    ringSku("g-14", "18K金", "14号", "https://example.invalid/gold.png"),
  ]);
  expect(model.primaryKey).toBe("material");
  expect(model.axes.map(axis => axis.label)).toEqual(["材质", "尺码"]);
  expect(variantPreviews(model)).toEqual([
    { id: "925银", label: "925银", imageUrl: "https://example.invalid/silver.png", available: true },
    { id: "18K金", label: "18K金", imageUrl: "https://example.invalid/gold.png", available: true },
  ]);
});
