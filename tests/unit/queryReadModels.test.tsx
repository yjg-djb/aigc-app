import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  getCreation: vi.fn(),
  getOrder: vi.fn(),
  getMerchantStore: vi.fn(),
  listProducts: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => apiMocks);

import { useCachedQuery } from "../../src/app/hooks/useCachedQuery";
import { useCatalogReadModel } from "../../src/app/hooks/useCatalogReadModel";
import { useCreationDetailReadModel } from "../../src/app/hooks/useCreationDetailReadModel";
import { useMerchantStoreReadModel } from "../../src/app/hooks/useMerchantStoreReadModel";
import { useOrderDetailReadModel } from "../../src/app/hooks/useOrderDetailReadModel";
import { scopedStorageKey, STORAGE_KEYS } from "../../src/app/persistence/localStorage";
import {
  clearQueryCache,
  fetchQuery,
  getQuerySnapshot,
  setQueryData,
} from "../../src/app/query/queryClient";
import { ApiRequestError } from "../../src/app/services/api/errors";
import type { ApiOrder, MarketApiProduct, MerchantStore } from "../../src/app/services/api/types";
import type { CreatedProductPayload } from "../../src/app/domain/creation";

const remoteProduct: MarketApiProduct = {
  id: "remote-product-1",
  store_id: "store-a",
  name: "云端测试外套",
  category: "服装",
  resource_type: "template",
  description: "测试商品",
  cover_url: "/test-product.png",
  base_price: 599,
  customizable: true,
  metadata: {
    legacy_id: 701,
    material: "防水面料",
    source: "测试店铺",
  },
};

const storeA: MerchantStore = {
  id: "store-a",
  name: "A 店铺",
  slug: "store-a",
  store_type: "merchant",
  status: "active",
};
const storeB: MerchantStore = {
  ...storeA,
  id: "store-b",
  name: "B 店铺",
  slug: "store-b",
};
const privateOrder: ApiOrder = {
  id: "11111111-1111-4111-8111-111111111111",
  order_no: "IDO-PRIVATE-001",
  user_id: "user-a",
  status: "paid",
  payment_status: "paid",
  subtotal: 599,
  shipping_fee: 0,
  discount: 0,
  total: 599,
  currency: "CNY",
  created_at: "2026-07-27T08:00:00.000Z",
  order_items: [{
    id: "order-item-1",
    product_id: remoteProduct.id,
    product_name: remoteProduct.name,
    product_image: remoteProduct.cover_url,
    unit_price: 599,
    quantity: 1,
    line_total: 599,
  }],
};
const privateCreation: CreatedProductPayload = {
  projectId: "33333333-3333-4333-8333-333333333333",
  item: {
    id: 702,
    title: "Private creation",
    type: "Accessory",
    creator: "Owner",
    lvl: "Lv.1",
    canProduce: true,
    custom: 90,
    price: "¥599",
    remixes: 0,
    rating: 5,
    reviews: 0,
    material: "Alloy",
    size: "Standard",
    tag: "",
    story: "Private design",
    img: "/private-creation.png",
  },
  attrs: { prompt: "private prompt" },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

afterEach(cleanup);

describe("query client and shared read models", () => {
  beforeEach(() => {
    clearQueryCache();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("deduplicates concurrent reads for the same key", async () => {
    const pending = deferred<string[]>();
    const queryFn = vi.fn(() => pending.promise);

    const first = fetchQuery({ key: "catalog", queryFn });
    const second = fetchQuery({ key: "catalog", queryFn });

    expect(first).toBe(second);

    pending.resolve(["ready"]);
    await expect(first).resolves.toEqual(["ready"]);
    expect(queryFn).toHaveBeenCalledOnce();
    expect(getQuerySnapshot<string[]>("catalog").status).toBe("success");
  });

  it("reuses fresh data, supports forced refresh, and retains trusted data on failure", async () => {
    setQueryData("catalog", ["cached"]);
    const queryFn = vi.fn().mockResolvedValueOnce(["fresh"]);

    await expect(fetchQuery({ key: "catalog", queryFn })).resolves.toEqual(["cached"]);
    expect(queryFn).not.toHaveBeenCalled();

    await expect(fetchQuery({ key: "catalog", queryFn, force: true })).resolves.toEqual(["fresh"]);
    expect(queryFn).toHaveBeenCalledOnce();

    await expect(fetchQuery({
      key: "catalog",
      queryFn: () => Promise.reject(new Error("offline")),
      force: true,
    })).rejects.toThrow("offline");
    expect(getQuerySnapshot<string[]>("catalog")).toMatchObject({
      data: ["fresh"],
      hasData: true,
      status: "error",
    });
  });

  it("never exposes the previous key's data while a new scoped query is loading", async () => {
    const userB = deferred<string>();
    const queryFn = vi.fn((key: string) => (
      key === "user:a" ? Promise.resolve("A private data") : userB.promise
    ));
    const { result, rerender } = renderHook(
      ({ queryKey }) => useCachedQuery({
        key: queryKey,
        queryFn: () => queryFn(queryKey),
      }),
      { initialProps: { queryKey: "user:a" } },
    );

    await waitFor(() => expect(result.current.data).toBe("A private data"));
    rerender({ queryKey: "user:b" });

    expect(result.current.data).toBeUndefined();
    expect(result.current.status).toBe("loading");

    userB.resolve("B private data");
    await waitFor(() => expect(result.current.data).toBe("B private data"));
  });

  it("shares one catalog request and persists the mapped server result", async () => {
    apiMocks.listProducts.mockResolvedValue([remoteProduct]);
    const showNotice = vi.fn();
    const options = {
      cloudModeEnabled: true,
      enabled: true,
      presentationDemo: true,
      showNotice,
      storageScope: "demo" as const,
    };
    const { result } = renderHook(() => {
      const first = useCatalogReadModel(options);
      const second = useCatalogReadModel(options);
      return { first, second };
    });

    await waitFor(() => expect(result.current.first.products[0]?.remoteId).toBe(remoteProduct.id));

    expect(result.current.second.products[0]?.remoteId).toBe(remoteProduct.id);
    expect(apiMocks.listProducts).toHaveBeenCalledOnce();
    expect(showNotice).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(
      scopedStorageKey(STORAGE_KEYS.marketCatalog, "demo"),
    ) ?? "[]")[0].remoteId).toBe(remoteProduct.id);
  });

  it("keeps dependent account sync blocked until the first catalog attempt settles", async () => {
    const pendingCatalog = deferred<MarketApiProduct[]>();
    apiMocks.listProducts.mockReturnValue(pendingCatalog.promise);
    const { result } = renderHook(() => useCatalogReadModel({
      cloudModeEnabled: true,
      enabled: true,
      presentationDemo: false,
      showNotice: vi.fn(),
      storageScope: "cloud",
    }));

    expect(result.current.loading).toBe(true);
    expect(result.current.products).toEqual([]);

    act(() => pendingCatalog.resolve([remoteProduct]));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.products[0]?.remoteId).toBe(remoteProduct.id);
  });

  it("isolates merchant identity reads and clears the previous account cache", async () => {
    const pendingB = deferred<MerchantStore | null>();
    const pendingAAgain = deferred<MerchantStore | null>();
    apiMocks.getMerchantStore
      .mockResolvedValueOnce(storeA)
      .mockReturnValueOnce(pendingB.promise)
      .mockReturnValueOnce(pendingAAgain.promise);
    const { result, rerender } = renderHook(
      ({ identityScope }) => useMerchantStoreReadModel({ enabled: true, identityScope }),
      { initialProps: { identityScope: "user:a" as string | null } },
    );

    await waitFor(() => expect(result.current.store?.id).toBe("store-a"));
    rerender({ identityScope: "user:b" });
    expect(result.current.store).toBeNull();
    expect(result.current.status).toBe("loading");

    act(() => pendingB.resolve(storeB));
    await waitFor(() => expect(result.current.store?.id).toBe("store-b"));

    rerender({ identityScope: "user:a" });
    expect(result.current.store).toBeNull();
    await waitFor(() => expect(apiMocks.getMerchantStore).toHaveBeenCalledTimes(3));

    act(() => pendingAAgain.resolve(storeA));
    await waitFor(() => expect(result.current.store?.id).toBe("store-a"));
  });

  it("does not render stale merchant privileges after a refresh failure", async () => {
    apiMocks.getMerchantStore
      .mockResolvedValueOnce(storeA)
      .mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useMerchantStoreReadModel({
      enabled: true,
      identityScope: "user:a",
    }));
    await waitFor(() => expect(result.current.store?.id).toBe("store-a"));

    await act(async () => result.current.refresh());

    expect(result.current.status).toBe("unavailable");
    expect(result.current.store).toBeNull();
    expect(getQuerySnapshot<MerchantStore | null>("merchant-store:user:a").data?.id).toBe("store-a");
  });

  it("reads a private order within the active identity scope", async () => {
    apiMocks.getOrder.mockResolvedValue(privateOrder);
    const catalogProduct = {
      id: 701,
      remoteId: remoteProduct.id,
      img: remoteProduct.cover_url ?? "/test-product.png",
    };
    const { result } = renderHook(() => useOrderDetailReadModel({
      catalogProducts: [catalogProduct],
      enabled: true,
      identityScope: "user:a",
      resourceId: privateOrder.id,
    }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(apiMocks.getOrder).toHaveBeenCalledWith(privateOrder.id);
    expect(result.current.order).toMatchObject({
      id: `#${privateOrder.order_no}`,
      remoteId: privateOrder.id,
      itemIds: [701],
    });
  });

  it("distinguishes a private 404 without retaining order data", async () => {
    apiMocks.getOrder.mockRejectedValue(new ApiRequestError(
      "订单不存在或无权访问",
      404,
      { code: "ORDER_NOT_FOUND" },
    ));
    const { result } = renderHook(() => useOrderDetailReadModel({
      catalogProducts: [],
      enabled: true,
      identityScope: "user:b",
      resourceId: privateOrder.id,
    }));

    await waitFor(() => expect(result.current.status).toBe("not_found"));
    expect(result.current.order).toBeNull();
  });

  it("reads a private creation within the active identity scope", async () => {
    apiMocks.getCreation.mockResolvedValue(privateCreation);
    const { result } = renderHook(() => useCreationDetailReadModel({
      enabled: true,
      identityScope: "user:a",
      resourceId: privateCreation.projectId ?? null,
    }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(apiMocks.getCreation).toHaveBeenCalledWith(privateCreation.projectId);
    expect(result.current.creation).toEqual(privateCreation);
  });

  it("does not expose a creation when the private endpoint returns 404", async () => {
    apiMocks.getCreation.mockRejectedValue(new ApiRequestError(
      "作品不存在或无权访问",
      404,
      { code: "CREATION_NOT_FOUND" },
    ));
    const { result } = renderHook(() => useCreationDetailReadModel({
      enabled: true,
      identityScope: "user:b",
      resourceId: privateCreation.projectId ?? null,
    }));

    await waitFor(() => expect(result.current.status).toBe("not_found"));
    expect(result.current.creation).toBeNull();
  });
});
