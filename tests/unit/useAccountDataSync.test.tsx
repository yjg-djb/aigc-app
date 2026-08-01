import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAccountDataSync } from "../../src/app/hooks/useAccountDataSync";
import { PRODUCTS, type ProductItem } from "../../src/app/domain/catalog";
import type { CartLineState } from "../../src/app/domain/cart";
import type { CreatedProductPayload } from "../../src/app/domain/creation";
import type { ApiAddress } from "../../src/app/services/api";
import type { DisplayOrder } from "../../src/app/utils/commerce";

const serviceMocks = vi.hoisted(() => ({
  listAddresses: vi.fn(),
  listCart: vi.fn(),
  listCreations: vi.fn(),
  listFavorites: vi.fn(),
  listOrders: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => serviceMocks);

const remoteProduct: ProductItem = {
  ...PRODUCTS[0],
  remoteId: "remote-product-1",
};
const existingCreation: CreatedProductPayload = {
  item: { ...PRODUCTS[1], id: 9001 },
  attrs: { prompt: "本机保留作品" },
};
const existingAddress: ApiAddress = {
  id: "local-address",
  recipient: "本机用户",
  phone: "13800000000",
  detail: "本机地址",
};
const existingOrder: DisplayOrder = {
  id: "#LOCAL-ORDER",
  title: "本机订单",
  status: "待支付",
  step: 1,
  date: "2026-07-26",
  delivery: "待确认",
  price: "¥100",
  material: "标准",
  size: "默认",
  tracking: "",
  itemIds: [remoteProduct.id],
  img: remoteProduct.img,
};

type HarnessProps = {
  authReady?: boolean;
  catalogLoading?: boolean;
  cloudModeEnabled?: boolean;
  hasCloudIdentity?: boolean;
  identityKey?: string | null;
  presentationDemo?: boolean;
  showNotice: (message: string) => void;
};

function useSyncHarness({
  authReady = true,
  catalogLoading = false,
  cloudModeEnabled = true,
  hasCloudIdentity = true,
  identityKey = "user-a",
  presentationDemo = false,
  showNotice,
}: HarnessProps) {
  const [addresses, setAddresses] = useState<ApiAddress[]>([existingAddress]);
  const [cartLines, setCartLines] = useState<CartLineState[]>([{
    key: "local-cart",
    productId: remoteProduct.id,
    quantity: 2,
  }]);
  const [createdProducts, setCreatedProducts] = useState<CreatedProductPayload[]>([existingCreation]);
  const [orders, setOrders] = useState<DisplayOrder[]>([existingOrder]);
  const [savedIds, setSavedIds] = useState<Set<number>>(new Set([999]));

  useAccountDataSync({
    authReady,
    catalogLoading,
    catalogProducts: [remoteProduct],
    cloudModeEnabled,
    demoOrders: [],
    hasCloudIdentity,
    identityKey,
    presentationDemo,
    setAddresses,
    setCartLines,
    setCreatedProducts,
    setOrders,
    setSavedIds,
    showNotice,
  });

  return { addresses, cartLines, createdProducts, orders, savedIds };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(next => { resolve = next; });
  return { promise, resolve };
}

describe("useAccountDataSync", () => {
  beforeEach(() => {
    Object.values(serviceMocks).forEach(mock => mock.mockReset().mockResolvedValue([]));
  });

  it("does not read account data before the authenticated identity is ready", () => {
    renderHook(() => useSyncHarness({
      authReady: false,
      hasCloudIdentity: false,
      showNotice: vi.fn(),
    }));

    Object.values(serviceMocks).forEach(mock => expect(mock).not.toHaveBeenCalled());
  });

  it("keeps presentation demo data local without surfacing cloud failures", async () => {
    Object.values(serviceMocks).forEach(mock => mock.mockRejectedValue(new Error("offline")));
    const showNotice = vi.fn();
    const { result } = renderHook(() => useSyncHarness({
      presentationDemo: true,
      showNotice,
    }));

    await waitFor(() => {
      Object.values(serviceMocks).forEach(mock => expect(mock).toHaveBeenCalledOnce());
    });
    expect(result.current.createdProducts).toEqual([existingCreation]);
    expect(result.current.orders).toEqual([existingOrder]);
    expect(result.current.addresses).toEqual([existingAddress]);
    expect(result.current.cartLines[0]?.key).toBe("local-cart");
    expect([...result.current.savedIds]).toEqual([999]);
    expect(showNotice).not.toHaveBeenCalled();
  });

  it("drops a stale creations response after the identity changes", async () => {
    const firstRequest = deferred<CreatedProductPayload[]>();
    const secondRequest = deferred<CreatedProductPayload[]>();
    const firstCreation = { ...existingCreation, item: { ...PRODUCTS[2], id: 9101 } };
    const secondCreation = { ...existingCreation, item: { ...PRODUCTS[3], id: 9201 } };
    serviceMocks.listCreations
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);
    const showNotice = vi.fn();

    const { result, rerender } = renderHook(
      ({ identityKey }) => useSyncHarness({
        catalogLoading: true,
        identityKey,
        showNotice,
      }),
      { initialProps: { identityKey: "user-a" } },
    );
    rerender({ identityKey: "user-b" });

    await act(async () => {
      firstRequest.resolve([firstCreation]);
      await firstRequest.promise;
    });
    expect(result.current.createdProducts).toEqual([existingCreation]);

    await act(async () => {
      secondRequest.resolve([secondCreation]);
      await secondRequest.promise;
    });
    expect(result.current.createdProducts).toEqual([secondCreation]);
  });

  it("maps cloud favorites, cart, addresses, and orders after catalog readiness", async () => {
    serviceMocks.listFavorites.mockResolvedValue([{ product_id: remoteProduct.remoteId }]);
    serviceMocks.listCart.mockResolvedValue([{
      id: "remote-cart-1",
      product_id: remoteProduct.remoteId,
      quantity: 120,
    }]);
    serviceMocks.listAddresses.mockResolvedValue([{
      id: "remote-address",
      recipient: "云端用户",
      phone: "13900000000",
      detail: "云端地址",
    }]);
    serviceMocks.listOrders.mockResolvedValue([{
      id: "remote-order",
      order_no: "IDO-20260726",
      status: "paid",
      payment_status: "paid",
      subtotal: 100,
      shipping_fee: 0,
      discount: 0,
      total: 100,
      currency: "CNY",
      created_at: "2026-07-26T00:00:00.000Z",
      order_items: [{
        id: "remote-line",
        product_id: remoteProduct.remoteId,
        product_name: remoteProduct.title,
        product_image: remoteProduct.img,
        unit_price: 100,
        quantity: 1,
        line_total: 100,
      }],
    }]);

    const { result } = renderHook(() => useSyncHarness({ showNotice: vi.fn() }));

    await waitFor(() => expect(result.current.addresses[0]?.id).toBe("remote-address"));
    expect([...result.current.savedIds]).toEqual([remoteProduct.id]);
    expect(result.current.cartLines).toEqual([{
      key: `${remoteProduct.id}:base`,
      productId: remoteProduct.id,
      quantity: 99,
      remoteCartId: "remote-cart-1",
    }]);
    expect(result.current.orders[0]?.id).toBe("#IDO-20260726");
  });

  it("retains current account data and reports each failed sync group", async () => {
    Object.values(serviceMocks).forEach(mock => mock.mockRejectedValue(new Error("offline")));
    const showNotice = vi.fn();
    const { result } = renderHook(() => useSyncHarness({ showNotice }));

    await waitFor(() => expect(showNotice).toHaveBeenCalledTimes(3));
    expect(result.current.createdProducts).toEqual([existingCreation]);
    expect([...result.current.savedIds]).toEqual([999]);
    expect(result.current.cartLines[0]?.key).toBe("local-cart");
    expect(result.current.addresses).toEqual([existingAddress]);
    expect(result.current.orders).toEqual([existingOrder]);
    expect(showNotice).toHaveBeenCalledWith("云端作品暂时无法同步，已保留本账号最近数据");
    expect(showNotice).toHaveBeenCalledWith("云端收藏与购物车暂时无法同步，已保留本机数据");
    expect(showNotice).toHaveBeenCalledWith("云端地址与订单暂时无法同步，已保留本机订单");
  });
});
