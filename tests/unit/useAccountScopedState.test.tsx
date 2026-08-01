import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { CreatedProductPayload } from "../../src/app/domain/creation";
import { PRODUCTS } from "../../src/app/domain/catalog";
import { useAccountScopedState } from "../../src/app/hooks/useAccountScopedState";
import {
  readScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
} from "../../src/app/persistence/localStorage";
import type { DisplayOrder } from "../../src/app/utils/commerce";
import type { ApiAddress } from "../../src/app/services/api";

const demoOrder: DisplayOrder = {
  id: "#DEMO",
  title: "演示订单",
  status: "制作中",
  step: 3,
  date: "2026-07-27",
  delivery: "待确认",
  price: "¥100",
  material: "标准",
  size: "默认",
  tracking: "",
  itemIds: [PRODUCTS[0].id],
  img: PRODUCTS[0].img,
};
const accountCreation: CreatedProductPayload = {
  item: { ...PRODUCTS[1], id: 9101 },
  attrs: { prompt: "账号 A 的作品" },
};
const accountAddress: ApiAddress = {
  id:"address-a",
  recipient:"账号 A",
  phone:"13800138000",
  province:"广东省",
  city:"深圳市",
  district:"南山区",
  detail:"科苑路 15 号",
  is_default:true,
};

describe("useAccountScopedState", () => {
  beforeEach(() => window.localStorage.clear());

  it("preserves the existing demo seed behavior on initial load", () => {
    const { result } = renderHook(() => useAccountScopedState({
      demoOrders: [demoOrder],
      initialScope: "demo",
    }));

    expect(result.current.activeDataScope).toBe("demo");
    expect([...result.current.savedIds]).toEqual([1, 4, 6]);
    expect(result.current.orders).toEqual([demoOrder]);
  });

  it("restores each identity as one isolated snapshot", async () => {
    writeScopedStored(STORAGE_KEYS.savedProductIds, "user:user-a", [7]);
    writeScopedStored(STORAGE_KEYS.creations, "user:user-a", [accountCreation]);
    writeScopedStored(STORAGE_KEYS.addresses, "user:user-a", [accountAddress]);
    writeScopedStored(STORAGE_KEYS.savedProductIds, "user:user-b", [8]);

    const { result } = renderHook(() => useAccountScopedState({
      demoOrders: [],
      initialScope: null,
    }));

    act(() => result.current.changeIdentity("user-a"));
    expect(result.current.activeDataScope).toBe("user:user-a");
    expect([...result.current.savedIds]).toEqual([7]);
    expect(result.current.createdProducts).toEqual([accountCreation]);
    expect(result.current.addresses).toEqual([accountAddress]);

    act(() => {
      result.current.setSavedIds(new Set([70]));
      result.current.setCartLines([{
        key: "1:base",
        productId: 1,
        quantity: 2,
      }]);
      result.current.setAddresses([{ ...accountAddress, detail:"更新后的地址" }]);
    });
    await waitFor(() => expect(readScopedStored(
      STORAGE_KEYS.savedProductIds,
      "user:user-a",
      [],
    )).toEqual([70]));
    expect(readScopedStored<ApiAddress[]>(
      STORAGE_KEYS.addresses,
      "user:user-a",
      [],
    )[0]?.detail).toBe("更新后的地址");

    act(() => result.current.changeIdentity("user-b"));
    expect(result.current.activeDataScope).toBe("user:user-b");
    expect([...result.current.savedIds]).toEqual([8]);
    expect(result.current.cartLines).toEqual([]);
    expect(result.current.createdProducts).toEqual([]);
    expect(result.current.addresses).toEqual([]);

    act(() => result.current.changeIdentity("user-a"));
    expect([...result.current.savedIds]).toEqual([70]);
    expect(result.current.cartLines[0]?.quantity).toBe(2);
    expect(result.current.addresses[0]?.detail).toBe("更新后的地址");
  });

  it("clears memory on sign-out without overwriting the previous identity", () => {
    writeScopedStored(STORAGE_KEYS.savedProductIds, "user:user-a", [9]);
    const { result } = renderHook(() => useAccountScopedState({
      demoOrders: [],
      initialScope: null,
    }));

    act(() => result.current.changeIdentity("user-a"));
    act(() => result.current.changeIdentity(null));

    expect(result.current.activeDataScope).toBeNull();
    expect([...result.current.savedIds]).toEqual([]);
    expect(result.current.cartLines).toEqual([]);
    expect(readScopedStored(STORAGE_KEYS.savedProductIds, "user:user-a", [])).toEqual([9]);
  });
});
