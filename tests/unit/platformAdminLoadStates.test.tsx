import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  listAdminOrders: vi.fn(),
  listProductReviews: vi.fn(),
  listStoreApplications: vi.fn(),
  reviewProduct: vi.fn(),
  reviewStoreApplication: vi.fn(),
  updateAdminOrder: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => apiMocks);

import { PlatformOrderManagementPage } from "../../src/app/components/PlatformOrderManagementPage";
import { PlatformProductReviewPage } from "../../src/app/components/PlatformProductReviewPage";
import { PlatformStoreReviewPage } from "../../src/app/components/PlatformStoreReviewPage";

afterEach(cleanup);

describe("platform admin list load states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a store review failure distinct from an empty queue and allows retry", async () => {
    apiMocks.listStoreApplications
      .mockRejectedValueOnce(new Error("店铺审核服务暂时不可用"))
      .mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("店铺审核服务暂时不可用");
    expect(screen.queryByText("当前没有待审核申请")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listStoreApplications).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有待审核申请")).toBeInTheDocument();
  });

  it("keeps a product review failure distinct from an empty queue and allows retry", async () => {
    apiMocks.listProductReviews
      .mockRejectedValueOnce(new Error("商品审核服务暂时不可用"))
      .mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("商品审核服务暂时不可用");
    expect(screen.queryByText("当前没有待审核商品")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listProductReviews).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有待审核商品")).toBeInTheDocument();
  });

  it("keeps an order failure distinct from an empty list and allows retry", async () => {
    apiMocks.listAdminOrders
      .mockRejectedValueOnce(new Error("订单服务暂时不可用"))
      .mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<PlatformOrderManagementPage onBack={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("订单服务暂时不可用");
    expect(screen.queryByText("当前没有匹配订单")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listAdminOrders).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有匹配订单")).toBeInTheDocument();
  });

  it("reuses the same action key after a lost platform response", async () => {
    const pendingOrder = {
      id: "order-action-retry",
      order_no: "OD-ACTION-RETRY",
      user_id: "buyer-1",
      address_id: null,
      status: "pending_payment",
      payment_status: "unpaid",
      currency: "CNY",
      subtotal: 399,
      shipping_fee: 0,
      discount: 0,
      total: 399,
      note: "",
      admin_note: "",
      tracking_carrier: null,
      tracking_no: null,
      created_at: "2026-07-26T00:00:00.000Z",
      updated_at: "2026-07-26T00:00:00.000Z",
      order_items: [],
      order_fulfillments: [],
      addresses: null,
    };
    apiMocks.listAdminOrders.mockResolvedValue([pendingOrder]);
    apiMocks.updateAdminOrder
      .mockRejectedValueOnce(new Error("服务暂时无法连接，请检查网络后重试"))
      .mockResolvedValueOnce({
        ...pendingOrder,
        status: "paid",
        payment_status: "paid",
      });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<PlatformOrderManagementPage onBack={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /OD-ACTION-RETRY/ }));
    const actionButton = screen.getByRole("button", { name: "确认线下收款" });
    await user.click(actionButton);
    await waitFor(() => expect(apiMocks.updateAdminOrder).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("服务暂时无法连接，请检查网络后重试")).toBeInTheDocument();

    await user.click(actionButton);
    await waitFor(() => expect(apiMocks.updateAdminOrder).toHaveBeenCalledTimes(2));
    const firstInput = apiMocks.updateAdminOrder.mock.calls[0][1];
    const retryInput = apiMocks.updateAdminOrder.mock.calls[1][1];
    expect(firstInput.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(retryInput.idempotencyKey).toBe(firstInput.idempotencyKey);
  });
});
