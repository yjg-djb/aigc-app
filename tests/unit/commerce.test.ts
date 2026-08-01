import { describe, expect, it } from "vitest";

import type { ApiOrder, ApiOrderFulfillment, ApiOrderItem } from "../../src/app/features/orders/types";
import { apiOrderToDisplayOrder } from "../../src/app/utils/commerce";

const defaultImage = "/product-assets/fashion-accessories/fashion-accessories-1.jpg";

function makeItem(overrides: Partial<ApiOrderItem> = {}): ApiOrderItem {
  return {
    id: "line-1",
    product_id: "remote-1",
    variant_id: "variant-1",
    store_id: "store-1",
    product_name: "羊毛夹克",
    product_image: null,
    sku: "SKU-1",
    unit_price: 1200.5,
    quantity: 2,
    customization: {
      variant_name: "红色 / L",
      material: "羊毛",
      size: "L",
    },
    line_total: 2401,
    ...overrides,
  };
}

function makeFulfillment(overrides: Partial<ApiOrderFulfillment> = {}): ApiOrderFulfillment {
  return {
    id: "fulfillment-1",
    order_id: "order-1",
    store_id: "store-1",
    store_name: "测试店铺",
    status: "processing",
    subtotal: 2401,
    created_at: "2026-07-28T08:00:00.000Z",
    ...overrides,
  };
}

function makeOrder(overrides: Partial<ApiOrder> = {}): ApiOrder {
  return {
    id: "order-1",
    order_no: "20260728001",
    status: "paid",
    payment_status: "paid",
    subtotal: 2401,
    shipping_fee: 0,
    discount: 0,
    total: 2401,
    currency: "CNY",
    created_at: "2026-07-28T08:00:00.000Z",
    order_items: [makeItem()],
    ...overrides,
  };
}

const catalog = [
  { id: 101, remoteId: "remote-1", img: "/catalog/jacket.jpg" },
  { id: 102, remoteId: "remote-2", img: "/catalog/trousers.jpg" },
] as const;

describe("apiOrderToDisplayOrder", () => {
  it("maps a normal order, its catalog references, customization, and prices", () => {
    const result = apiOrderToDisplayOrder(makeOrder(), catalog);

    expect(result).toMatchObject({
      id: "#20260728001",
      remoteId: "order-1",
      title: "羊毛夹克 · 2 件",
      status: "设计确认中",
      step: 0,
      date: new Date("2026-07-28T08:00:00.000Z").toLocaleDateString("zh-CN"),
      delivery: "预计 7-14 个工作日内发货",
      price: `¥${(2401).toLocaleString("zh-CN")}`,
      material: "羊毛",
      size: "L",
      tracking: "待更新",
      itemIds: [101],
      img: "/catalog/jacket.jpg",
    });
    expect(result.lines).toEqual([{
      id: "line-1",
      productId: 101,
      variantId: "variant-1",
      name: "羊毛夹克",
      image: "/catalog/jacket.jpg",
      sku: "SKU-1",
      variant: "红色 / L",
      quantity: 2,
      unitPrice: `¥${(1200.5).toLocaleString("zh-CN")}`,
      lineTotal: `¥${(2401).toLocaleString("zh-CN")}`,
    }]);
    expect(result.fulfillments).toEqual([]);
  });

  it.each([
    ["pending_payment", "待支付", 0, "支付后开始处理订单"],
    ["paid", "设计确认中", 0, "预计 7-14 个工作日内发货"],
    ["processing", "制作中", 2, "正在制作，完成后安排配送"],
    ["shipped", "已发货", 5, "物流运输中"],
    ["completed", "已完成", 6, "订单已完成"],
    ["cancelled", "已取消", 0, "订单已取消"],
    ["refunded", "已退款", 0, "退款已处理"],
  ] as const)("maps the %s order status", (status, label, step, delivery) => {
    expect(apiOrderToDisplayOrder(makeOrder({ status }), catalog)).toMatchObject({
      status: label,
      step,
      delivery,
    });
  });

  it("falls back to pending-payment presentation for an invalid order status", () => {
    const result = apiOrderToDisplayOrder(
      makeOrder({ status: "unknown" as ApiOrder["status"] }),
      catalog,
    );

    expect(result).toMatchObject({
      status: "待支付",
      step: 0,
      delivery: "支付后开始处理订单",
    });
  });

  it("summarizes multiple order lines and keeps only mapped product IDs", () => {
    const result = apiOrderToDisplayOrder(makeOrder({
      order_items: [
        makeItem(),
        makeItem({ id: "line-2", product_id: "remote-2", product_name: "长裤", quantity: 1 }),
        makeItem({ id: "line-3", product_id: "missing", product_name: "围巾", quantity: 1 }),
      ],
    }), catalog);

    expect(result.title).toBe("羊毛夹克 等 4 件");
    expect(result.itemIds).toEqual([101, 102]);
    expect(result.lines).toHaveLength(3);
  });

  it("handles an empty order using display-safe defaults", () => {
    const result = apiOrderToDisplayOrder(makeOrder({ order_items: [] }), catalog);

    expect(result).toMatchObject({
      title: "定制商品",
      material: "定制商品",
      size: "1 件",
      itemIds: [],
      img: defaultImage,
      lines: [],
    });
  });

  it("normalizes invalid quantities and numeric values without emitting NaN", () => {
    const result = apiOrderToDisplayOrder(makeOrder({
      total: Number.NaN,
      order_items: [makeItem({
        product_id: null,
        variant_id: null,
        product_image: null,
        sku: null,
        quantity: Number.NaN,
        unit_price: Number.NaN,
        line_total: Number.NaN,
        customization: { variant_name: "  ", size: "" },
      })],
    }), []);

    expect(result).toMatchObject({
      price: "¥0",
      size: "1 件",
      img: defaultImage,
    });
    expect(result.lines).toEqual([{
      id: "line-1",
      productId: undefined,
      variantId: undefined,
      name: "羊毛夹克",
      image: defaultImage,
      sku: undefined,
      variant: "标准规格",
      quantity: 1,
      unitPrice: "¥0",
      lineTotal: "¥0",
    }]);
  });

  it("keeps an invalid creation date unchanged", () => {
    expect(apiOrderToDisplayOrder(
      makeOrder({ created_at: "not-a-date" }),
      catalog,
    ).date).toBe("not-a-date");
  });

  it("prefers order-level tracking information over fulfillment tracking", () => {
    const result = apiOrderToDisplayOrder(makeOrder({
      tracking_carrier: "顺丰",
      tracking_no: "ORDER-SF-1",
      order_fulfillments: [makeFulfillment({ tracking_no: "PACKAGE-SF-1" })],
    }), catalog);

    expect(result.tracking).toBe("顺丰 · ORDER-SF-1");
  });

  it("uses one tracked fulfillment and maps its display fields", () => {
    const result = apiOrderToDisplayOrder(makeOrder({
      order_fulfillments: [makeFulfillment({
        store_name: "",
        tracking_carrier: "圆通",
        tracking_no: "YT-1",
      })],
    }), catalog);

    expect(result.tracking).toBe("圆通 · YT-1");
    expect(result.fulfillments).toEqual([{
      id: "fulfillment-1",
      storeName: "店铺",
      status: "生产中",
      statusCode: "processing",
      trackingCarrier: "圆通",
      trackingNo: "YT-1",
    }]);
  });

  it("summarizes multiple tracked fulfillments", () => {
    const result = apiOrderToDisplayOrder(makeOrder({
      order_fulfillments: [
        makeFulfillment({ id: "fulfillment-1", tracking_no: "PKG-1" }),
        makeFulfillment({ id: "fulfillment-2", tracking_no: "PKG-2" }),
      ],
    }), catalog);

    expect(result.tracking).toBe("2 个包裹运输中");
  });

  it("passes through an unknown fulfillment status", () => {
    const result = apiOrderToDisplayOrder(makeOrder({
      order_fulfillments: [makeFulfillment({
        status: "on_hold" as ApiOrderFulfillment["status"],
      })],
    }), catalog);

    expect(result.fulfillments?.[0].status).toBe("on_hold");
  });
});
