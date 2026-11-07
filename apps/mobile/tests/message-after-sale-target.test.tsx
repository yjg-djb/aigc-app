import { StrictMode } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const fixture = vi.hoisted(() => ({
  get: vi.fn(), list: vi.fn(), messages: vi.fn(),
  session: { sessionBinding: "synthetic-after-sale-message-session" },
  gate: { client: {}, isActive: () => true, revision: 0 },
  order: { state: { status: "content", data: { number: "OD-message", currency: "CNY", items: [], fulfillments: [] } } },
  orders: { state: { status: "content", data: { items: [] } } },
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => fixture.session }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => fixture.gate }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({ useCommerceOrder: () => fixture.order, useCommerceOrders: () => fixture.orders }));
vi.mock("../src/shared/afterSales/afterSalesRepository.ts", () => ({ createMobileAfterSaleApplication: () => fixture }));
vi.mock("../src/shared/ui/FigmaIcon.tsx", () => ({ FigmaIcon: () => null }));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({ pickAlbumFile: vi.fn(), readAlbumImageBytes: vi.fn() }));
const item = { id: "case-target", request_no: "AS-指定申请", order_id: "order-target", status: "awaiting_consumer", reason: "指定售后申请说明", requested_amount: 100, approved_amount: null };
beforeEach(() => {
  vi.clearAllMocks(); fixture.get.mockResolvedValue(item); fixture.list.mockResolvedValue({ items: [item], next_cursor: null });
  fixture.messages.mockResolvedValue({ items: [{ id: "reply-target", sender_role: "merchant", body: "这笔售后请补充照片", created_at: "2026-11-07T00:00:00Z" }], next_cursor: null });
});
afterEach(cleanup);

it("a notice opens its exact case and loads real communication even outside the first list page", async () => {
  render(<StrictMode><AfterSalesScreen orderId="order-target" requestId="case-target" onBack={() => {}} /></StrictMode>);
  await screen.findByText("这笔售后请补充照片");
  expect(fixture.get).toHaveBeenCalledWith("case-target"); expect(fixture.list).not.toHaveBeenCalled();
  expect(fixture.messages).toHaveBeenCalledWith("case-target", null);
  expect(screen.queryByText("暂无沟通记录")).toBeNull();
});
it("a forbidden or deleted target reports the error instead of replacing it with another case", async () => {
  fixture.get.mockRejectedValue(Error("指定售后不存在或无权查看"));
  render(<AfterSalesScreen orderId="order-target" requestId="case-target" onBack={() => {}} />);
  await screen.findByText("指定售后不存在或无权查看");
  expect(fixture.list).not.toHaveBeenCalled(); expect(fixture.messages).not.toHaveBeenCalled();
  expect(screen.queryByText("AS-指定申请")).toBeNull();
});
it("the normal order entry retains the existing list and collapsed communication controls", async () => {
  render(<AfterSalesScreen orderId="order-target" onBack={() => {}} />);
  await screen.findByText("AS-指定申请"); await waitFor(() => expect(fixture.list).toHaveBeenCalled());
  expect(fixture.get).not.toHaveBeenCalled(); expect(fixture.messages).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "沟通与处理" })).toBeTruthy();
});
