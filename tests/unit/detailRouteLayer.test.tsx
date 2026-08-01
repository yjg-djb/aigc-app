import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { DetailRouteLayer } from "../../src/app/components/DetailRouteLayer";
import { PRODUCTS } from "../../src/app/domain/catalog";
import type { DisplayOrder } from "../../src/app/utils/commerce";

vi.mock("../../src/app/components/ProductDetailPage", () => ({
  ProductDetailPage: ({ item }: { item: { title: string } }) => <div>商品详情：{item.title}</div>,
}));
vi.mock("../../src/app/components/OrderDetailPage", () => ({
  OrderDetailPage: ({ onBuyAgain }: { onBuyAgain: () => void }) => (
    <button onClick={onBuyAgain}>再次购买</button>
  ),
}));
vi.mock("../../src/app/components/CheckoutPage", () => ({
  CheckoutPage: () => <div>结算详情</div>,
}));

const unavailableOrder: DisplayOrder = {
  id: "#REMOVED",
  title: "已下架商品",
  status: "已完成",
  step: 6,
  date: "2026-07-27",
  delivery: "已签收",
  price: "¥100",
  material: "标准",
  size: "默认",
  tracking: "",
  itemIds: [9999],
  img: PRODUCTS[0].img,
};

function createProps(): Omit<ComponentProps<typeof DetailRouteLayer>, "route"> {
  return {
    addresses: [],
    cartIds: [],
    catalogProducts: PRODUCTS,
    onAddToCart: vi.fn(),
    onBack: vi.fn(),
    onCheckout: vi.fn(),
    onCompleteCheckout: vi.fn().mockResolvedValue(true),
    onCreateAddress: vi.fn(),
    onDeleteAddress: vi.fn(),
    onCustomize: vi.fn(),
    onNavigateTab: vi.fn(),
    onProfileOrders: vi.fn(),
    onPushRoute: vi.fn(),
    onShowNotice: vi.fn(),
    onToggleSave: vi.fn(),
    onUpdateAddress: vi.fn(),
    savedIds: new Set(),
  };
}

describe("DetailRouteLayer", () => {
  it("renders the matching detail route", async () => {
    const props = createProps();
    render(
      <DetailRouteLayer
        {...props}
        route={{ view: "productDetail", data: PRODUCTS[0] }}
      />,
    );
    expect(await screen.findByText(`商品详情：${PRODUCTS[0].title}`)).toBeInTheDocument();
  });

  it("sends an unavailable reorder back to the market instead of checkout", async () => {
    const props = createProps();
    render(
      <DetailRouteLayer
        {...props}
        catalogProducts={[]}
        route={{ view: "orderDetail", data: unavailableOrder }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "再次购买" }));

    expect(props.onShowNotice).toHaveBeenCalledWith("原订单商品已下架，请重新选择");
    expect(props.onNavigateTab).toHaveBeenCalledWith("market");
    expect(props.onCheckout).not.toHaveBeenCalled();
  });
});
