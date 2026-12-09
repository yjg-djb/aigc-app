import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const fixture = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  messages: vi.fn(),
  evidence: vi.fn(),
  readEligibility: vi.fn(),
  submit: vi.fn(),
  session: { sessionBinding: "synthetic-after-sale-preshipment-session" },
  gate: { client: {}, isActive: () => true, revision: 0 },
  fulfillmentStatus: "paid" as "paid" | "processing" | "shipped",
}));

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => fixture.session }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => fixture.gate }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceOrder: () => ({
    state: {
      status: "content",
      data: {
        id: "80000000-0000-4000-8000-000000000001",
        number: "OD202612080001",
        currency: "CNY",
        total: 99,
        items: [{ id: "item-1", productName: "极简白 T", productImage: null }],
        fulfillments: [{
          id: "81000000-0000-4000-8000-000000000001",
          orderId: "80000000-0000-4000-8000-000000000001",
          storeId: "82000000-0000-4000-8000-000000000001",
          storeName: "测试工坊",
          status: fixture.fulfillmentStatus,
          subtotal: 99,
          trackingCarrier: null,
          trackingNumber: null,
          processingAt: null,
          shippedAt: null,
          completedAt: null,
          updatedAt: "2026-12-08T10:00:00Z",
        }],
      },
    },
  }),
  useCommerceOrders: () => ({ state: { status: "content", data: { items: [], nextCursor: null } }, loadMore: vi.fn(), loadingMore: false, loadMoreFailure: null, retry: vi.fn() }),
}));
vi.mock("../src/shared/afterSales/afterSalesRepository.ts", () => ({
  createMobileAfterSaleApplication: () => ({
    get: fixture.get,
    list: fixture.list,
    messages: fixture.messages,
    evidence: fixture.evidence,
    readEligibility: fixture.readEligibility,
    submit: fixture.submit,
  }),
  listAccountAfterSales: vi.fn(),
}));
vi.mock("../src/shared/ui/FigmaIcon.tsx", () => ({ FigmaIcon: () => null }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children }: { visible: boolean; children: unknown }) => visible ? <div role="dialog">{children as never}</div> : null }));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({ pickAlbumFile: vi.fn(), readAlbumImageBytes: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  fixture.fulfillmentStatus = "paid";
  fixture.list.mockResolvedValue({ items: [], next_cursor: null });
  fixture.readEligibility.mockResolvedValue({
    eligible: true,
    available_amount: 99,
    currency: "CNY",
    reason: null,
  });
  const submittedCase = {
    id: "85000000-0000-4000-8000-000000000001",
    request_no: "AS202612080001",
    order_id: "80000000-0000-4000-8000-000000000001",
    fulfillment_id: "81000000-0000-4000-8000-000000000001",
    request_type: "cancel_refund",
    status: "pending_merchant",
    reason: "不想要了",
    requested_amount: 99,
    approved_amount: null,
    version: 1,
    created_at: "2026-12-08T10:01:00Z",
    updated_at: "2026-12-08T10:01:00Z",
    response_due_at: null,
    store_name: "测试工坊",
    fulfillment_status: "paid",
    return_due_at: null,
    refund_due_at: null,
    refund_confirmed_at: null,
    resolved_at: null,
  };
  fixture.get.mockResolvedValue(submittedCase);
  fixture.messages.mockResolvedValue({ items: [], next_cursor: null });
  fixture.evidence.mockResolvedValue([]);
  fixture.submit.mockResolvedValue(submittedCase);
});

afterEach(cleanup);

describe("AfterSalesScreen pre-shipment cancel_refund default", () => {
  it("defaults unshipped paid fulfillments to cancel_refund, hides return/exchange/reship, and submits cancel_refund", async () => {
    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(await screen.findByRole("button", { name: "取消并退款" })).toBeDefined();
    expect(screen.getByRole("button", { name: "仅退款" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "退货退款" })).toBeNull();
    expect(screen.queryByRole("button", { name: "换货" })).toBeNull();
    expect(screen.queryByRole("button", { name: "补发" })).toBeNull();

    await waitFor(() => expect(fixture.readEligibility).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "不想要了" }));
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledOnce());
    expect(fixture.submit).toHaveBeenCalledWith({
      fulfillmentId: "81000000-0000-4000-8000-000000000001",
      requestType: "cancel_refund",
      reason: "不想要了",
      reasonCode: "no_longer_needed",
    });
  });

  it("shows post-shipment options and hides cancel_refund for shipped fulfillments", async () => {
    fixture.fulfillmentStatus = "shipped";
    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(screen.queryByRole("button", { name: "取消并退款" })).toBeNull();
    expect(screen.getByRole("button", { name: "仅退款" })).toBeDefined();
    expect(screen.getByRole("button", { name: "退货退款" })).toBeDefined();
    expect(screen.getByRole("button", { name: "换货" })).toBeDefined();
    expect(screen.getByRole("button", { name: "补发" })).toBeDefined();
  });
});
