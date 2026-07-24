import { beforeEach, describe, expect, it } from "vitest";
import { PRODUCTS } from "../../src/app/domain/catalog";
import { isValidCreationPayload } from "../../src/app/domain/creation";
import {
  readInitialCartLines,
  readInitialCatalog,
  readInitialOrders,
  readValidCreations,
} from "../../src/app/persistence/appLocalState";
import {
  readStored,
  removeStored,
  STORAGE_KEYS,
  writeStored,
} from "../../src/app/persistence/localStorage";
import type { DisplayOrder } from "../../src/app/utils/commerce";

describe("local application state", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("falls back safely when persisted JSON is malformed", () => {
    window.localStorage.setItem(STORAGE_KEYS.savedProductIds, "{broken");

    expect(readStored(STORAGE_KEYS.savedProductIds, [1, 4])).toEqual([1, 4]);
    expect(writeStored(STORAGE_KEYS.savedProductIds, [7])).toBe(true);
    expect(readStored(STORAGE_KEYS.savedProductIds, [])).toEqual([7]);

    removeStored(STORAGE_KEYS.savedProductIds);
    expect(readStored(STORAGE_KEYS.savedProductIds, [9])).toEqual([9]);
  });

  it("sanitizes cart quantities and migrates the legacy cart shape", () => {
    writeStored(STORAGE_KEYS.cartLines, [
      { key: "stale", productId: 7, variantId: "v-1", quantity: 120 },
      { key: "invalid", productId: 8, quantity: 0 },
    ]);

    expect(readInitialCartLines()).toEqual([
      { key: "7:v-1", productId: 7, variantId: "v-1", quantity: 99 },
    ]);

    window.localStorage.clear();
    writeStored(STORAGE_KEYS.legacyCartProductIds, [2]);
    writeStored(STORAGE_KEYS.legacyCartVariants, { 2: "blue" });
    expect(readInitialCartLines()).toEqual([
      { key: "2:blue", productId: 2, variantId: "blue", quantity: 1 },
    ]);
  });

  it("keeps user orders while replacing stale demo orders", () => {
    const demoOrder: DisplayOrder = {
      id: "#2026-0342",
      title: "演示订单",
      status: "制作中",
      step: 3,
      date: "2026-07-05",
      delivery: "待定",
      price: "¥680",
      material: "925银",
      size: "12号",
      tracking: "",
      itemIds: [1],
      img: "/demo.png",
    };
    writeStored(STORAGE_KEYS.orders, [
      { ...demoOrder, title: "旧演示数据" },
      { ...demoOrder, id: "#USER-1", title: "用户订单" },
    ]);

    expect(readInitialOrders([demoOrder]).map(order => order.title)).toEqual([
      "用户订单",
      "演示订单",
    ]);
  });

  it("restores only valid creations and synchronized catalog products", () => {
    const validCreation = { item: PRODUCTS[0], attrs: {} };
    const invalidCreation = { item: { ...PRODUCTS[0], title: "????" }, attrs: {} };
    writeStored(STORAGE_KEYS.creations, [validCreation, invalidCreation]);
    writeStored(STORAGE_KEYS.marketCatalog, [
      PRODUCTS[0],
      { ...PRODUCTS[1], remoteId: "remote-product" },
    ]);

    expect(isValidCreationPayload(validCreation)).toBe(true);
    expect(readValidCreations()).toEqual([validCreation]);
    expect(readInitialCatalog(PRODUCTS)).toEqual([
      { ...PRODUCTS[1], remoteId: "remote-product" },
    ]);
  });
});
