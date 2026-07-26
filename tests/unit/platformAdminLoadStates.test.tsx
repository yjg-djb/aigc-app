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
});
