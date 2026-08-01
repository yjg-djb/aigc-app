import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CartLineState } from "../../src/app/domain/cart";
import { PRODUCTS, type ProductItem } from "../../src/app/domain/catalog";
import { useFavoriteCartActions } from "../../src/app/hooks/useFavoriteCartActions";
import type { ProductVariant } from "../../src/app/services/api";
import { ApiRequestError } from "../../src/app/services/api/errors";

const serviceMocks = vi.hoisted(() => ({
  addCartItem: vi.fn(),
  addFavorite: vi.fn(),
  removeCartItem: vi.fn(),
  removeFavorite: vi.fn(),
  updateCartItem: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => serviceMocks);

const variant: ProductVariant = {
  id: "variant-1",
  product_id: "remote-product-1",
  name: "银色 · M",
  attributes: { color: "银色", size: "M" },
  price: 680,
  stock: 5,
};
const remoteProduct: ProductItem = {
  ...PRODUCTS[0],
  remoteId: "remote-product-1",
  variants: [variant],
  selectedVariant: variant,
};

type HarnessOptions = {
  initialCartLines?: CartLineState[];
  initialSavedIds?: number[];
  product?: ProductItem;
  cloudModeEnabled?: boolean;
  hasCloudIdentity?: boolean;
  onProductDetail?: (item: ProductItem) => void;
  showNotice?: (message: string) => void;
};

function useActionsHarness({
  initialCartLines = [],
  initialSavedIds = [],
  product = remoteProduct,
  cloudModeEnabled = true,
  hasCloudIdentity = true,
  onProductDetail = vi.fn(),
  showNotice = vi.fn(),
}: HarnessOptions) {
  const [cartLines, setCartLines] = useState<CartLineState[]>(initialCartLines);
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set(initialSavedIds));
  const actions = useFavoriteCartActions({
    cartLines,
    catalogProducts: [product],
    cloudModeEnabled,
    hasCloudIdentity,
    onProductDetail,
    savedIds,
    setCartLines,
    setSavedIds,
    showNotice,
  });
  return { ...actions, cartLines, savedIds };
}

describe("useFavoriteCartActions", () => {
  beforeEach(() => {
    Object.values(serviceMocks).forEach(mock => mock.mockReset());
    serviceMocks.addCartItem.mockResolvedValue({ id: "remote-cart-1" });
    serviceMocks.addFavorite.mockResolvedValue({ product_id: remoteProduct.remoteId });
    serviceMocks.removeCartItem.mockResolvedValue(undefined);
    serviceMocks.removeFavorite.mockResolvedValue(undefined);
    serviceMocks.updateCartItem.mockResolvedValue({ id: "remote-cart-1" });
  });

  it("blocks missing, unavailable, and duplicate variants before writing", async () => {
    const showNotice = vi.fn();
    const onProductDetail = vi.fn();
    const missingVariantProduct = { ...remoteProduct, selectedVariant: undefined };
    const missing = renderHook(() => useActionsHarness({
      product: missingVariantProduct,
      onProductDetail,
      showNotice,
    }));

    await act(async () => missing.result.current.addToCart(missingVariantProduct));
    expect(onProductDetail).toHaveBeenCalledWith(missingVariantProduct);
    expect(showNotice).toHaveBeenCalledWith("请先选择颜色、尺码等商品规格");
    expect(missing.result.current.cartLines).toEqual([]);

    const soldOutVariant = { ...variant, id: "sold-out", stock: 0 };
    const soldOutProduct = {
      ...remoteProduct,
      variants: [soldOutVariant],
      selectedVariant: soldOutVariant,
    };
    const soldOut = renderHook(() => useActionsHarness({
      product: soldOutProduct,
      showNotice,
    }));
    await act(async () => soldOut.result.current.addToCart(soldOutProduct));
    expect(showNotice).toHaveBeenCalledWith("当前规格暂时缺货");

    const existingLine = {
      key: `${remoteProduct.id}:${variant.id}`,
      productId: remoteProduct.id,
      variantId: variant.id,
      quantity: 1,
    };
    const duplicate = renderHook(() => useActionsHarness({
      initialCartLines: [existingLine],
      showNotice,
    }));
    await act(async () => duplicate.result.current.addToCart(remoteProduct));
    expect(showNotice).toHaveBeenCalledWith("该规格已在购物车中，可在购物车调整数量");
    expect(serviceMocks.addCartItem).not.toHaveBeenCalled();
  });

  it("rolls back an optimistic favorite when cloud synchronization fails", async () => {
    serviceMocks.addFavorite.mockRejectedValue(new Error("offline"));
    const showNotice = vi.fn();
    const { result } = renderHook(() => useActionsHarness({ showNotice }));

    await act(async () => result.current.toggleSave(remoteProduct.id));

    expect([...result.current.savedIds]).toEqual([]);
    expect(serviceMocks.addFavorite).toHaveBeenCalledWith(remoteProduct.remoteId);
    expect(showNotice).toHaveBeenLastCalledWith("收藏同步失败，操作已撤销，请稍后重试");
  });

  it("adds a cloud cart line and records its remote identity", async () => {
    const showNotice = vi.fn();
    const { result } = renderHook(() => useActionsHarness({ showNotice }));

    await act(async () => result.current.addToCart(remoteProduct));

    expect(serviceMocks.addCartItem).toHaveBeenCalledWith({
      productId: remoteProduct.remoteId,
      variantId: variant.id,
      quantity: 1,
      customization: variant.attributes,
    });
    expect(result.current.cartLines).toEqual([{
      key: `${remoteProduct.id}:${variant.id}`,
      productId: remoteProduct.id,
      variantId: variant.id,
      quantity: 1,
      remoteCartId: "remote-cart-1",
    }]);
    expect(showNotice).toHaveBeenLastCalledWith("已加入购物车并同步");
  });

  it("removes an optimistic cart line when cloud creation fails", async () => {
    serviceMocks.addCartItem.mockRejectedValue(new Error("offline"));
    const showNotice = vi.fn();
    const { result } = renderHook(() => useActionsHarness({ showNotice }));

    await act(async () => result.current.addToCart(remoteProduct));

    expect(result.current.cartLines).toEqual([]);
    expect(showNotice).toHaveBeenLastCalledWith("购物车同步失败，操作已撤销，请稍后重试");
  });

  it("surfaces a classified API message while preserving optimistic rollback", async () => {
    serviceMocks.addCartItem.mockRejectedValue(new ApiRequestError(
      "操作过于频繁，请稍后再试",
      429,
      { code: "RATE_LIMITED", retryable: true, retryAfterSeconds: 10 },
    ));
    const showNotice = vi.fn();
    const { result } = renderHook(() => useActionsHarness({ showNotice }));

    await act(async () => result.current.addToCart(remoteProduct));

    expect(result.current.cartLines).toEqual([]);
    expect(showNotice).toHaveBeenLastCalledWith("操作过于频繁，请稍后再试");
  });

  it("restores a removed cart line when cloud deletion fails", async () => {
    serviceMocks.removeCartItem.mockRejectedValue(new Error("offline"));
    const previous: CartLineState = {
      key: `${remoteProduct.id}:${variant.id}`,
      productId: remoteProduct.id,
      variantId: variant.id,
      quantity: 2,
      remoteCartId: "remote-cart-1",
    };
    const cartProduct = { ...remoteProduct, cartLineId: previous.key };
    const showNotice = vi.fn();
    const { result } = renderHook(() => useActionsHarness({
      initialCartLines: [previous],
      showNotice,
    }));

    await act(async () => result.current.removeFromCart(cartProduct));

    expect(serviceMocks.removeCartItem).toHaveBeenCalledWith("remote-cart-1");
    expect(result.current.cartLines).toEqual([previous]);
    expect(showNotice).toHaveBeenLastCalledWith("购物车同步失败，操作已撤销，请稍后重试");
  });

  it("clamps quantity to stock and restores the previous value after cloud failure", async () => {
    serviceMocks.updateCartItem.mockRejectedValue(new Error("数量服务暂时不可用"));
    const previous: CartLineState = {
      key: `${remoteProduct.id}:${variant.id}`,
      productId: remoteProduct.id,
      variantId: variant.id,
      quantity: 2,
      remoteCartId: "remote-cart-1",
    };
    const cartProduct = { ...remoteProduct, cartLineId: previous.key };
    const showNotice = vi.fn();
    const { result } = renderHook(() => useActionsHarness({
      initialCartLines: [previous],
      showNotice,
    }));

    await act(async () => result.current.updateCartQuantity(cartProduct, 20));

    expect(serviceMocks.updateCartItem).toHaveBeenCalledWith("remote-cart-1", {
      quantity: variant.stock,
      customization: variant.attributes,
    });
    expect(result.current.cartLines).toEqual([previous]);
    expect(showNotice).toHaveBeenLastCalledWith("数量更新失败，已恢复原数量");
  });
});
