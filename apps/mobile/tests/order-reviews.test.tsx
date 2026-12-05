import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  binding: "synthetic-review-account-A" as string | null,
  request: vi.fn(),
  active: () => true,
}));

vi.mock("../src/platform/auth/MobileSessionProvider", () => ({
  useMobileSession: () => ({
    status: h.binding ? "authenticated" : "signed-out",
    operation: null,
    sessionBinding: h.binding,
    accountRead: { status: "ready" },
    account: { profile: { accountStatus: "active" } },
  }),
}));

vi.mock("../src/platform/navigation/ScreenFocus", () => {
  const client = { requestWithMetadata: h.request };
  return { useScreenRequestGate: (enabled: boolean) => ({ active: enabled, revision: 0, client, isActive: h.active }) };
});

vi.mock("../src/shared/config/mobileRuntime", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://example.test" },
}));

vi.mock("../src/shared/ui/RemoteImage", () => ({ RemoteImage: () => null }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children }: { visible: boolean; children: unknown }) => visible ? <div role="dialog">{children as never}</div> : null }));

import { OrderReviewsSection } from "../src/features/orders/OrderReviewsSection";

const orderId = "60000000-0000-4000-8000-000000000001";
const itemId = "60000000-0000-4000-8000-000000000002";
const productId = "60000000-0000-4000-8000-000000000003";
const reviewId = "60000000-0000-4000-8000-000000000004";

const pendingItem = {
  order_id: orderId,
  order_no: "OD20261205000001",
  order_item_id: itemId,
  product_id: productId,
  product_name: "砂岩直筒长裤",
  product_image: null,
  variant_name: "砂岩卡其",
  quantity: 1,
  line_total: 229,
  currency: "CNY",
  completed_at: "2026-12-05T08:00:00.000Z",
};

const submittedItem = {
  id: reviewId,
  order_id: orderId,
  order_no: "OD20261205000001",
  order_item_id: itemId,
  product_id: productId,
  product_name: "砂岩直筒长裤",
  product_image: null,
  variant_name: "砂岩卡其",
  reviewer_name: "匿名买家",
  rating: 4,
  body: "面料舒服，版型正",
  status: "active",
  published_at: "2026-12-05T09:00:00.000Z",
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  h.binding = "synthetic-review-account-A";
});

it("lists pending reviews, opens the review sheet, submits a review, and reloads", async () => {
  h.request
    .mockResolvedValueOnce({ status: 200, data: { tab: "pending", items: [pendingItem], counts: { pending: 1, submitted: 0 }, next_cursor: null } })
    .mockImplementationOnce(async (_path: string, options: { idempotencyKey: string }) => ({
      status: 201,
      idempotencyKey: options.idempotencyKey,
      idempotencyReplayed: false,
      data: submittedItem,
    }))
    .mockResolvedValueOnce({ status: 200, data: { tab: "pending", items: [], counts: { pending: 0, submitted: 1 }, next_cursor: null } })
    .mockResolvedValueOnce({ status: 200, data: { tab: "submitted", items: [submittedItem], counts: { pending: 0, submitted: 1 }, next_cursor: null } });

  const view = render(<OrderReviewsSection horizontalPadding={16} onAuthenticate={vi.fn()} onOpenOrder={vi.fn()} />);

  await waitFor(() => expect(view.getByText("砂岩直筒长裤")).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "评价砂岩直筒长裤" }));

  await waitFor(() => expect(view.getByRole("button", { name: "发布评价" })).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "4 星，比较满意" }));
  fireEvent.change(view.getByLabelText("评价内容"), { target: { value: "面料舒服，版型正" } });
  fireEvent.click(view.getByText("匿名评价"));
  fireEvent.click(view.getByRole("button", { name: "发布评价" }));

  await waitFor(() => expect(view.getByText("暂无待评价订单")).toBeDefined());
  const postCall = h.request.mock.calls.find(([path, opts]) => path === `/api/orders/${orderId}/reviews` && opts?.method === "POST");
  expect(postCall).toBeDefined();
  expect(postCall![1].body).toMatchObject({ order_item_id: itemId, rating: 4, body: "面料舒服，版型正", anonymous: true });

  fireEvent.click(view.getByText("已评价 (1)"));
  await waitFor(() => expect(view.getByText("面料舒服，版型正")).toBeDefined());
});

it("prompts sign-in without sending review queries when signed out", () => {
  h.binding = null;
  const auth = vi.fn();
  const view = render(<OrderReviewsSection horizontalPadding={16} onAuthenticate={auth} onOpenOrder={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "安全登录" }));
  expect(auth).toHaveBeenCalledOnce();
  expect(h.request).not.toHaveBeenCalled();
});
