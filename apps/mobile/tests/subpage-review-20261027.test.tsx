import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.hoisted(() => { Object.assign(globalThis, { require: () => 1, __DEV__: false }); });
import { maskPhone } from "../src/shared/commerce/commercePresentation.ts";
import { contentAuthorSummary } from "../src/features/content/contentAuthorSummary.ts";
import { ProductDetailInformation } from "../src/features/market/ProductDetailInformation.tsx";
import { draftTime } from "../src/features/create/draftTime.ts";
afterEach(cleanup);

it("D5 masks the middle of a phone number for display only", () => {
  expect(maskPhone("19926587929")).toBe("199****7929");
  expect(maskPhone(" 0755-2658 7929 ")).toBe("075****7929");
  expect(maskPhone("12345")).toBe("12345");
});

it("B3 opens a store presentation author as its store, any other author as a creator", () => {
  expect(contentAuthorSummary({ id: "profile-A", name: "雪线户外", avatarUrl: null, storeId: "store-A" })).toMatchObject({ type: "store", id: "store-A" });
  expect(contentAuthorSummary({ id: "profile-B", name: "创作者乙", avatarUrl: null, storeId: null })).toMatchObject({ type: "creator", id: "profile-B" });
  expect(contentAuthorSummary({ id: "profile-C", name: "旧服务端", avatarUrl: null })).toMatchObject({ type: "creator", id: "profile-C" });
});

it("D1 shows only the sections a store filled in, never merchant placeholders", () => {
  const detail = (deliveryMax: number, method: string, afterSales: string) => ({
    product: { category: "滑雪服", store: { name: "雪线户外" }, customizable: true, description: "" },
    commerce: { deliveryDays: { minimum: 0, maximum: deliveryMax }, shipping: { method, fee: 0 }, afterSalesSummary: afterSales },
  }) as never;
  const empty = render(<ProductDetailInformation detail={detail(0, "体验商品，不实际配送", "仅用于测试流程，无真实商品或发货。")} />);
  expect(empty.queryByText(/待店铺补充/u)).toBeNull(); expect(empty.queryByText("物流与交付")).toBeNull(); expect(empty.queryByText("服务政策")).toBeNull();
  expect(empty.getByText("雪线户外")).toBeDefined(); empty.unmount();
  const filled = render(<ProductDetailInformation detail={detail(7, "顺丰快递", "支持 7 天无理由退货。")} />);
  expect(filled.getByText("物流与交付")).toBeDefined(); expect(filled.getByText("服务政策")).toBeDefined();
});

it("D7 shows draft times to the minute", () => {
  expect(draftTime(new Date(2026, 9, 20, 15, 53, 32).toISOString())).toBe("10月20日 15:53");
  expect(draftTime("not a date")).toBe("");
});
