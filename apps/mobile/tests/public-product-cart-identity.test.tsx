import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CommerceCartItem } from "../src/shared/commerce/commerceTypes.ts";
import type { PublicProduct, PublicProductVariant } from "../src/shared/catalog/publicCatalogTypes.ts";
import { usePublicProductCart } from "../src/features/market/usePublicProductCart.ts";
import { PublicProductCartPanel } from "../src/features/market/PublicProductCartPanel.tsx";
import { productDetailCopy as copy } from "../src/shared/messages/productDetail.zh-CN.ts";

const boundary = vi.hoisted(() => ({ items: [] as CommerceCartItem[], execute: vi.fn(), reset: vi.fn() }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({
  status: "authenticated", operation: null, sessionBinding: "synthetic-account-A", busy: false,
  accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } }, signIn: vi.fn(), verify: vi.fn(),
}) }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({ useCommerceCart: () => ({
  state: boundary.items.length ? { status: "content", data: { items: boundary.items, version: "1" } } : { status: "empty" },
  retry: vi.fn(), acceptAuthoritative: vi.fn(),
}) }));
vi.mock("../src/features/commerce/useCommerceMutationController.ts", () => ({ useCommerceMutationController: () => ({
  busy: false, canRetrySameKey: false, feedback: { status: "idle" }, execute: boundary.execute, reset: boundary.reset, retry: vi.fn(),
}) }));

const product: PublicProduct = {
  id: "original-A", storeId: "store-A", name: "基础上衣", category: "上衣", resourceType: "product",
  description: null, coverUrl: null, gallery: [], basePrice: 100, currency: "CNY", deliveryDays: { minimum: 3, maximum: 7 },
  afterSalesSummary: "售后", shipping: { method: "快递", fee: 0 }, priceVersion: "v1", priceUpdatedAt: "2026-09-19T00:00:00Z",
  customizable: true, metadata: {}, variants: [], store: null,
};
const variant: PublicProductVariant = { id: "size-M", productId: product.id, name: "M", imageUrl: null, attributes: {}, price: 100, priceVersion: "v1", stock: 3 };
const item = (id: string, customization: CommerceCartItem["customization"] = {}, variantId: string | null = null): CommerceCartItem => ({
  id, productId: product.id, variantId, customization, quantity: 1, product: null,
  createdAt: "2026-09-19T00:00:00Z", updatedAt: "2026-09-19T00:00:00Z",
});
beforeEach(() => { boundary.items = []; boundary.execute.mockReset().mockResolvedValue("success"); boundary.reset.mockReset(); });
afterEach(cleanup);

it.each([
  { design: { schema: "merchant-design-v1", creationId: "work-A" } },
  { design: { schema: "merchant-design-v2", deliveryId: "delivery-A" } },
  { design: null },
  { instructions: "保留已有制作说明" },
])("never treats existing customization %j as the original or overwrites it", async customization => {
  const saved = item("custom-A", customization); boundary.items = [saved];
  const hook = renderHook(() => usePublicProductCart(product));
  expect(hook.result.current.existingItem).toBeNull(); expect(hook.result.current.customizationConflict).toBe(true);
  await act(async () => { expect(await hook.result.current.add()).toBe("failure"); });
  expect(boundary.execute).not.toHaveBeenCalled(); expect(boundary.items).toEqual([saved]);
});

it("finds the exact original even if a custom line precedes it", () => {
  const original = item("original-line"); boundary.items = [item("custom-line", { design: { creationId: "work-A" } }), original];
  const hook = renderHook(() => usePublicProductCart(product));
  expect(hook.result.current.existingItem).toEqual(original); expect(hook.result.current.customizationConflict).toBe(false);
});

it("does not confuse another product or another SKU with this selection", async () => {
  boundary.items = [{ ...item("other-product", { design: {} }), productId: "other" }, item("other-SKU", { design: {} }, "size-S")];
  const hook = renderHook(() => usePublicProductCart({ ...product, variants: [variant] }));
  expect(hook.result.current.selectionReady).toBe(false);
  act(() => hook.result.current.selectVariant(variant));
  expect(hook.result.current.customizationConflict).toBe(false); expect(hook.result.current.existingItem).toBeNull();
  await act(async () => { expect(await hook.result.current.add()).toBe("success"); });
  expect(boundary.execute).toHaveBeenCalledOnce();
});

it("clears a design conflict when selecting a different available SKU", () => {
  boundary.items = [item("custom-M", { design: {} }, variant.id)];
  const another = { ...variant, id: "size-L" };
  const hook = renderHook(() => usePublicProductCart({ ...product, variants: [variant, another] }));
  act(() => hook.result.current.selectVariant(variant)); expect(hook.result.current.customizationConflict).toBe(true);
  act(() => hook.result.current.selectVariant(another)); expect(hook.result.current.customizationConflict).toBe(false);
});

it("allows an original add after an authoritative refresh removes the conflicting line", async () => {
  boundary.items = [item("custom", { design: {} })];
  const hook = renderHook(() => usePublicProductCart(product)); expect(hook.result.current.customizationConflict).toBe(true);
  boundary.items = []; hook.rerender();
  await act(async () => { expect(await hook.result.current.add()).toBe("success"); });
  const command = boundary.execute.mock.calls[0]![0];
  const saved = item("new-original"); const addCartItem = vi.fn().mockResolvedValue(saved);
  await command.mutate("synthetic-key", { addCartItem });
  expect(addCartItem).toHaveBeenCalledWith({ productId: product.id, variantId: null, quantity: 1, customization: {}, expectedUpdatedAt: null }, "synthetic-key");
  expect(() => command.verifyAuthority({ items: [saved], version: "2" })).not.toThrow();
  expect(() => command.verifyAuthority({ items: [{ ...saved, customization: { design: {} } }], version: "2" })).toThrow();
});

it("explains the conflicting design in the add-to-cart panel without advancing", () => {
  boundary.items = [item("custom", { design: {} })]; const onOpenCart = vi.fn();
  function Panel() {
    const controller = usePublicProductCart(product);
    return <PublicProductCartPanel controller={controller} product={product} onOpenAccount={vi.fn()} onBuyNow={onOpenCart} onRefreshProduct={vi.fn()} />;
  }
  const view = render(<Panel />);
  const action = view.getByRole("button", { name: copy.customizationConflict });
  expect(action.hasAttribute("disabled")).toBe(true); expect(view.getByText(copy.customizationConflictHint)).toBeDefined();
  fireEvent.click(action); expect(onOpenCart).not.toHaveBeenCalled(); expect(boundary.execute).not.toHaveBeenCalled();
});

it("clearing a partial specification removes the old SKU and cannot add it", async () => {
  const hook = renderHook(() => usePublicProductCart({ ...product, variants: [variant] }));
  act(() => hook.result.current.selectVariant(variant)); expect(hook.result.current.selectionReady).toBe(true);
  act(() => hook.result.current.selectVariant(null)); expect(hook.result.current.selectedVariantId).toBeNull();
  await act(async () => { expect(await hook.result.current.add()).toBe("failure"); });
  expect(boundary.execute).not.toHaveBeenCalled();
});
it("rejects an unloaded SKU and uses refreshed stock instead of a stale option", () => {
  const hook = renderHook(({ variants }) => usePublicProductCart({ ...product, variants }), { initialProps: { variants: [variant] } });
  act(() => hook.result.current.selectVariant({ ...variant, id: "unknown" })); expect(hook.result.current.selectedVariantId).toBeNull();
  hook.rerender({ variants: [{ ...variant, stock: 0 }] });
  act(() => hook.result.current.selectVariant(variant)); expect(hook.result.current.selectionReady).toBe(false);
});
