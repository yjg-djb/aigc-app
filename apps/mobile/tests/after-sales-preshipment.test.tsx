import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const fixture = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  messages: vi.fn(),
  evidence: vi.fn(),
  readEligibility: vi.fn(),
  stageEvidence: vi.fn(),
  submit: vi.fn(),
  pickAlbumFile: vi.fn(),
  readAlbumImageBytes: vi.fn(),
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
    stageEvidence: fixture.stageEvidence,
    submit: fixture.submit,
  }),
  listAccountAfterSales: vi.fn(),
}));
vi.mock("../src/shared/ui/FigmaIcon.tsx", () => ({ FigmaIcon: () => null }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children }: { visible: boolean; children: unknown }) => visible ? <div role="dialog">{children as never}</div> : null }));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({
  pickAlbumFile: (...args: unknown[]) => fixture.pickAlbumFile(...args),
  readAlbumImageBytes: (...args: unknown[]) => fixture.readAlbumImageBytes(...args),
}));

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

  it("stages shipped photos before submit, aborts case creation on mid-upload failure, and resumes cleanly without re-uploading photo 1", async () => {
    fixture.fulfillmentStatus = "shipped";
    const stagedId1 = "86000000-0000-4000-8000-000000000001";
    const stagedId2 = "86000000-0000-4000-8000-000000000002";
    fixture.pickAlbumFile
      .mockResolvedValueOnce({ uri: "file:///photo-1.jpg", name: "photo-1.jpg", contentType: "image/jpeg" })
      .mockResolvedValueOnce({ uri: "file:///photo-2.jpg", name: "photo-2.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockImplementation(async () => new Uint8Array([255, 216, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 255, 217]));
    fixture.stageEvidence
      .mockResolvedValueOnce({ id: stagedId1, fulfillment_id: "81000000-0000-4000-8000-000000000001", file_name: "photo-1.jpg", content_type: "image/jpeg", byte_length: 17, sha256: "a".repeat(64), expires_at: "2026-12-09T10:00:00Z", created_at: "2026-12-08T10:00:00Z" })
      .mockRejectedValueOnce(new Error("网络连接中断"))
      .mockResolvedValueOnce({ id: stagedId2, fulfillment_id: "81000000-0000-4000-8000-000000000001", file_name: "photo-2.jpg", content_type: "image/jpeg", byte_length: 17, sha256: "b".repeat(64), expires_at: "2026-12-09T10:00:00Z", created_at: "2026-12-08T10:00:00Z" });

    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    await waitFor(() => expect(fixture.readEligibility).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await waitFor(() => expect(screen.getByText("photo-1.jpg")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await waitFor(() => expect(screen.getByText("photo-2.jpg")).toBeDefined());

    // First attempt: photo 1 succeeds, photo 2 fails -> formal submit MUST NOT be called!
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(screen.getByText(/网络连接中断/u)).toBeDefined());
    expect(fixture.stageEvidence).toHaveBeenCalledTimes(2);
    expect(fixture.submit).not.toHaveBeenCalled();

    // Retry: photo 1 is already staged (not re-uploaded), photo 2 succeeds -> submit sends both staged IDs atomically!
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledOnce());
    expect(fixture.stageEvidence).toHaveBeenCalledTimes(3);
    expect(fixture.submit).toHaveBeenCalledWith({
      fulfillmentId: "81000000-0000-4000-8000-000000000001",
      requestType: "refund_only",
      reason: "质量问题",
      reasonCode: "quality_issue",
      stagedEvidenceIds: [stagedId1, stagedId2],
    });
  });
});
