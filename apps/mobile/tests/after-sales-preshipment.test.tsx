import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAfterSaleClient } from "../../../clients/after-sales/client.ts";
import { AfterSaleClientError } from "../../../clients/after-sales/contract.ts";
import { createAfterSaleApplicationController } from "../../../clients/after-sales/controller.ts";
import { setLocalPreferenceStoreForTests } from "../src/platform/auth/localPreferenceStore.ts";
import {
  clearAllAfterSaleDrafts,
  flushAfterSaleDraftWrites,
  loadAfterSaleDraft,
  resetInMemoryAfterSaleDraftCacheForTests,
  writeAfterSaleDraft,
} from "../src/features/afterSales/afterSaleDraftStore.ts";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const persistedDisk = new Map<string, string>();

const fixture = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  messages: vi.fn(),
  evidence: vi.fn(),
  listStagedEvidence: vi.fn(),
  readEligibility: vi.fn(),
  stageEvidence: vi.fn(),
  submit: vi.fn(),
  pickAlbumFile: vi.fn(),
  readAlbumImageBytes: vi.fn(),
  session: {
    sessionBinding: "synthetic-after-sale-preshipment-session",
    account: { accountId: "89000000-0000-4000-8000-000000000001" },
  },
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
    listStagedEvidence: fixture.listStagedEvidence,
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

beforeEach(async () => {
  vi.clearAllMocks();
  persistedDisk.clear();
  setLocalPreferenceStoreForTests({
    getItemAsync: async (key) => persistedDisk.get(key) ?? null,
    setItemAsync: async (key, value) => { persistedDisk.set(key, value); },
    deleteItemAsync: async (key) => { persistedDisk.delete(key); },
  });
  await clearAllAfterSaleDrafts(true);
  fixture.session = {
    sessionBinding: "synthetic-after-sale-preshipment-session",
    account: { accountId: "89000000-0000-4000-8000-000000000001" },
  };
  fixture.fulfillmentStatus = "paid";
  fixture.list.mockResolvedValue({ items: [], next_cursor: null });
  fixture.listStagedEvidence.mockResolvedValue([]);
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

afterEach(() => {
  cleanup();
  setLocalPreferenceStoreForTests(null);
});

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
    }, { idempotencyKey: expect.stringMatching(UUID_PATTERN) });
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
    }, { idempotencyKey: expect.stringMatching(UUID_PATTERN) });
  });

  it("recovers already-staged photo after exiting and re-entering the screen, finishes photo 2, and creates only one ticket across retry", async () => {
    fixture.fulfillmentStatus = "shipped";
    const fulfillmentId = "81000000-0000-4000-8000-000000000001";
    const stagedId1 = "86000000-0000-4000-8000-000000000011";
    const stagedId2 = "86000000-0000-4000-8000-000000000012";
    const stagedPhoto1 = {
      id: stagedId1,
      fulfillment_id: fulfillmentId,
      file_name: "photo-1.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 17,
      sha256: "a".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:00:00Z",
    };
    const stagedPhoto2 = {
      id: stagedId2,
      fulfillment_id: fulfillmentId,
      file_name: "photo-2.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 17,
      sha256: "b".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:01:00Z",
    };
    let serverStaged: typeof stagedPhoto1[] = [];
    fixture.listStagedEvidence.mockImplementation(async () => [...serverStaged]);
    fixture.pickAlbumFile
      .mockResolvedValueOnce({ uri: "file:///photo-1.jpg", name: "photo-1.jpg", contentType: "image/jpeg" })
      .mockResolvedValueOnce({ uri: "file:///photo-2.jpg", name: "photo-2.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockImplementation(async () => new Uint8Array([255, 216, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 255, 217]));
    fixture.stageEvidence
      .mockImplementationOnce(async () => { serverStaged = [stagedPhoto1]; return stagedPhoto1; })
      .mockRejectedValueOnce(new Error("第二张上传超时"))
      .mockImplementationOnce(async () => { serverStaged = [stagedPhoto1, stagedPhoto2]; return stagedPhoto2; });

    // 1. User enters screen, picks 2 photos, submits -> photo 1 stages, photo 2 fails
    const firstRender = render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    await waitFor(() => expect(fixture.readEligibility).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await waitFor(() => expect(screen.getByText("photo-1.jpg")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await waitFor(() => expect(screen.getByText("photo-2.jpg")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(screen.getByText(/第二张上传超时/u)).toBeDefined());
    expect(fixture.submit).not.toHaveBeenCalled();

    // 2. User exits screen completely (unmount) and re-enters -> recovers draft + staged photo 1 from server
    firstRender.unmount();
    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    await waitFor(() => expect(fixture.listStagedEvidence).toHaveBeenCalledWith(fulfillmentId));
    expect(await screen.findByText("photo-1.jpg")).toBeDefined();
    expect(screen.getByText("photo-2.jpg")).toBeDefined();
    expect(screen.getByText("质量问题")).toBeDefined();

    // 3. Re-submit: photo 1 is NOT re-uploaded, photo 2 uploads, first submit loses response (pending), retry succeeds -> single ticket!
    const createdTicket = {
      id: "85000000-0000-4000-8000-000000000099",
      request_no: "AS202612080099",
      order_id: "80000000-0000-4000-8000-000000000001",
      fulfillment_id: fulfillmentId,
      request_type: "refund_only" as const,
      status: "pending_merchant" as const,
      reason: "质量问题",
      requested_amount: 99,
      approved_amount: null,
      version: 1,
      created_at: "2026-12-08T10:02:00Z",
      updated_at: "2026-12-08T10:02:00Z",
      response_due_at: null,
      store_name: "测试工坊",
      fulfillment_status: "shipped",
      return_due_at: null,
      refund_due_at: null,
      refund_confirmed_at: null,
      resolved_at: null,
    };
    fixture.submit
      .mockRejectedValueOnce(new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "售后申请结果尚未确认，请使用同一请求重试。", true))
      .mockResolvedValueOnce(createdTicket);
    fixture.get.mockResolvedValue(createdTicket);

    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(1));
    // Only 3 stageEvidence calls total: photo 1 (first try), photo 2 (failed), photo 2 (recovered retry) — photo 1 was never re-uploaded
    expect(fixture.stageEvidence).toHaveBeenCalledTimes(3);
    expect(fixture.submit).toHaveBeenLastCalledWith({
      fulfillmentId,
      requestType: "refund_only",
      reason: "质量问题",
      reasonCode: "quality_issue",
      stagedEvidenceIds: [stagedId1, stagedId2],
    }, { idempotencyKey: expect.stringMatching(UUID_PATTERN) });
    const firstKey = (fixture.submit.mock.calls[0]?.[1] as { idempotencyKey?: string } | undefined)?.idempotencyKey;

    // Retry submit after lost response -> same persisted idempotencyKey, same staged IDs, zero extra photo uploads, resolves to the single ticket
    fireEvent.click(screen.getByRole("button", { name: "核对并继续原申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(2));
    expect(fixture.submit.mock.calls[1]?.[1]).toEqual({ idempotencyKey: firstKey, replayPending: true });
    expect(fixture.stageEvidence).toHaveBeenCalledTimes(3);
    expect(await screen.findByText(/申请已提交/u)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /售后明细/u }));
    expect(await screen.findByText(/AS202612080099/u)).toBeDefined();
  });

  it("recovers server-staged photo even after cold restart when local draft store is empty", async () => {
    fixture.fulfillmentStatus = "shipped";
    const fulfillmentId = "81000000-0000-4000-8000-000000000001";
    const stagedId1 = "86000000-0000-4000-8000-000000000021";
    const stagedId2 = "86000000-0000-4000-8000-000000000022";
    fixture.listStagedEvidence.mockResolvedValue([{
      id: stagedId1,
      fulfillment_id: fulfillmentId,
      file_name: "server-restored-1.jpg",
      content_type: "image/jpeg",
      byte_length: 17,
      sha256: "c".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:00:00Z",
    }]);
    fixture.pickAlbumFile.mockResolvedValueOnce({ uri: "file:///fresh-2.jpg", name: "fresh-2.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockResolvedValue(new Uint8Array([255, 216, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 255, 217]));
    fixture.stageEvidence.mockResolvedValueOnce({
      id: stagedId2,
      fulfillment_id: fulfillmentId,
      file_name: "fresh-2.jpg",
      content_type: "image/jpeg",
      byte_length: 17,
      sha256: "d".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:01:00Z",
    });

    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(await screen.findByText("server-restored-1.jpg")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await waitFor(() => expect(screen.getByText("fresh-2.jpg")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledOnce());
    expect(fixture.stageEvidence).toHaveBeenCalledTimes(1);
    expect(fixture.submit).toHaveBeenCalledWith({
      fulfillmentId,
      requestType: "refund_only",
      reason: "质量问题",
      reasonCode: "quality_issue",
      stagedEvidenceIds: [stagedId1, stagedId2],
    }, { idempotencyKey: expect.stringMatching(UUID_PATTERN) });
  });

  it("persists non-default type, reason, description, and dismissed staged photo across cold process kill without resurrecting removed photo", async () => {
    fixture.fulfillmentStatus = "shipped";
    const fulfillmentId = "81000000-0000-4000-8000-000000000001";
    const stagedId1 = "86000000-0000-4000-8000-000000000031";
    const stagedId2 = "86000000-0000-4000-8000-000000000032";
    const stagedPhoto1 = {
      id: stagedId1,
      fulfillment_id: fulfillmentId,
      file_name: "keep-removed-1.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 17,
      sha256: "e".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:00:00Z",
    };
    const stagedPhoto2 = {
      id: stagedId2,
      fulfillment_id: fulfillmentId,
      file_name: "keep-selected-2.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 17,
      sha256: "f".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:01:00Z",
    };
    // Both photos exist on server as staged evidence
    fixture.listStagedEvidence.mockResolvedValue([stagedPhoto1, stagedPhoto2]);

    // 1. User opens screen, chooses non-default type (退货退款), reason (质量问题), description, and removes photo 1
    const firstProcess = render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(await screen.findByText("keep-removed-1.jpg")).toBeDefined();
    expect(screen.getByText("keep-selected-2.jpg")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "退货退款" }));
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.change(screen.getByLabelText("问题描述"), { target: { value: "拉链开线无法拉合，已拍细节" } });
    fireEvent.click(screen.getByRole("button", { name: "移除图片 keep-removed-1.jpg" }));
    await waitFor(() => expect(screen.queryByText("keep-removed-1.jpg")).toBeNull());
    await flushAfterSaleDraftWrites();
    expect(persistedDisk.size).toBeGreaterThan(0);

    // 2. Simulate full cold process death (unmount + wipe ALL in-memory caches while keeping device persisted storage)
    firstProcess.unmount();
    resetInMemoryAfterSaleDraftCacheForTests();

    // 3. New process starts: recovers type=return_refund, reason=质量问题, description, ONLY photo 2 (photo 1 stays dismissed!)
    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(await screen.findByText("keep-selected-2.jpg")).toBeDefined();
    await waitFor(() => expect(screen.getByText("质量问题")).toBeDefined());
    expect(screen.queryByText("keep-removed-1.jpg")).toBeNull();
    expect((screen.getByLabelText("问题描述") as HTMLInputElement).value).toBe("拉链开线无法拉合，已拍细节");

    // 4. Submit directly WITHOUT re-selecting anything -> sends exact restored fields & only stagedId2!
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledOnce());
    expect(fixture.submit).toHaveBeenCalledWith({
      fulfillmentId,
      requestType: "return_refund",
      reason: "质量问题：拉链开线无法拉合，已拍细节",
      reasonCode: "quality_issue",
      stagedEvidenceIds: [stagedId2],
    }, { idempotencyKey: expect.stringMatching(UUID_PATTERN) });
    await flushAfterSaleDraftWrites();
    expect(await loadAfterSaleDraft("account:89000000-0000-4000-8000-000000000001", fulfillmentId)).toBeNull();
  });

  it("replays the exact persisted input & idempotency key after server consumed staged photo, lost ack, and restart list/eligibility temporarily failed (A-1)", async () => {
    fixture.fulfillmentStatus = "shipped";
    const fulfillmentId = "81000000-0000-4000-8000-000000000001";
    const stagedId1 = "86000000-0000-4000-8000-000000000041";
    let serverStaged = [{
      id: stagedId1,
      fulfillment_id: fulfillmentId,
      file_name: "lost-ack-1.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 17,
      sha256: "9".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:00:00Z",
    }];
    fixture.listStagedEvidence.mockImplementation(async () => [...serverStaged]);

    // Server creates ticket AND consumes staged evidence (mirroring real Postgres & restricted SQL), then drops response!
    const uniqueTicket = {
      id: "85000000-0000-4000-8000-000000000777",
      request_no: "AS202612110777",
      order_id: "80000000-0000-4000-8000-000000000001",
      fulfillment_id: fulfillmentId,
      request_type: "return_refund" as const,
      status: "pending_merchant" as const,
      reason: "尺码不合适：需退回重拍",
      requested_amount: 99,
      approved_amount: null,
      version: 1,
      created_at: "2026-12-11T00:10:00Z",
      updated_at: "2026-12-11T00:10:00Z",
      response_due_at: null,
      store_name: "测试工坊",
      fulfillment_status: "shipped",
      return_due_at: null,
      refund_due_at: null,
      refund_confirmed_at: null,
      resolved_at: null,
    };
    const seenKeys = new Map<string, typeof uniqueTicket>();
    let serverCreates = 0;
    fixture.submit.mockImplementation(async (_input: unknown, opts?: { idempotencyKey?: string; replayPending?: boolean }) => {
      const k = opts?.idempotencyKey ?? "";
      if (!seenKeys.has(k)) {
        serverCreates += 1;
        seenKeys.set(k, uniqueTicket);
        // Real server behavior: consuming staged evidence removes it from listStagedEvidence immediately!
        serverStaged = [];
        throw new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "网络中断，结果尚未确认", true);
      }
      return seenKeys.get(k)!;
    });
    fixture.get.mockResolvedValue(uniqueTicket);

    // 1. First process fills non-default return_refund form & submits -> ticket created, photo consumed, response lost
    const proc1 = render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(await screen.findByText("lost-ack-1.jpg")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "退货退款" }));
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "尺码不合适" }));
    fireEvent.change(screen.getByLabelText("问题描述"), { target: { value: "需退回重拍" } });
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(1));
    await flushAfterSaleDraftWrites();
    const firstSubmitKey = (fixture.submit.mock.calls[0]?.[1] as { idempotencyKey?: string })?.idempotencyKey;
    expect(firstSubmitKey).toMatch(UUID_PATTERN);
    expect(serverStaged).toHaveLength(0);

    // 2. Kill process completely & restart with:
    //    - listStagedEvidence returning [] (already consumed!)
    //    - list() temporarily failing on restart!
    //    - readEligibility returning AFTER_SALE_ALREADY_ACTIVE (ineligible for new submit!)
    proc1.unmount();
    resetInMemoryAfterSaleDraftCacheForTests();
    fixture.list.mockRejectedValue(new Error("售后列表短时超时"));
    fixture.readEligibility.mockResolvedValue({
      eligible: false,
      available_amount: 0,
      currency: "CNY",
      reason: "AFTER_SALE_ALREADY_ACTIVE",
    });

    const proc2 = render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText("尺码不合适")).toBeDefined());
    expect((screen.getByLabelText("问题描述") as HTMLInputElement).value).toBe("需退回重拍");
    // Staged photo is gone from server list (already consumed), yet reconcile button MUST be enabled!
    await waitFor(() => expect(screen.queryByText("lost-ack-1.jpg")).toBeNull());
    const reconcileBtn = screen.getByRole("button", { name: "核对并继续原申请" }) as HTMLButtonElement;
    expect(reconcileBtn.disabled).toBe(false);

    // 3. Tap reconcile -> replays exact persisted input + idempotencyKey with replayPending=true, 0 re-uploads, 1 formal ticket!
    fireEvent.click(reconcileBtn);
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(2));
    expect(fixture.submit.mock.calls[1]?.[0]).toEqual({
      fulfillmentId,
      requestType: "return_refund",
      reason: "尺码不合适：需退回重拍",
      reasonCode: "size_mismatch",
      stagedEvidenceIds: [stagedId1],
    });
    expect(fixture.submit.mock.calls[1]?.[1]).toEqual({
      idempotencyKey: firstSubmitKey,
      replayPending: true,
    });
    expect(fixture.stageEvidence).not.toHaveBeenCalled();
    expect(serverCreates).toBe(1);
    expect(await screen.findByText(/申请已提交/u)).toBeDefined();
    await flushAfterSaleDraftWrites();
    expect(await loadAfterSaleDraft("account:89000000-0000-4000-8000-000000000001", fulfillmentId)).toBeNull();
    proc2.unmount();

    // 4. Verify expiry and account switch clean up persisted drafts
    const now = Date.now();
    await writeAfterSaleDraft("account:acct-a", fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "待清理草稿",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: null,
      expiresAt: now + 1000,
    }, now);
    resetInMemoryAfterSaleDraftCacheForTests();
    expect(await loadAfterSaleDraft("account:acct-a", fulfillmentId, now + 2000)).toBeNull();

    await writeAfterSaleDraft("account:acct-a", fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "账号A草稿",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: null,
    }, now);
    resetInMemoryAfterSaleDraftCacheForTests();
    // Switching to account B must not see account A's draft and must wipe old account's persisted draft
    expect(await loadAfterSaleDraft("account:acct-b", fulfillmentId, now)).toBeNull();
    resetInMemoryAfterSaleDraftCacheForTests();
    expect(await loadAfterSaleDraft("account:acct-a", fulfillmentId, now)).toBeNull();
  });

  it("aborts submission when device storage rejects or silently drops idempotency key persistence, then succeeds and recovers across restart once storage recovers (A-2)", async () => {
    fixture.fulfillmentStatus = "shipped";
    const fulfillmentId = "81000000-0000-4000-8000-000000000001";
    const stagedId1 = "86000000-0000-4000-8000-000000000051";
    fixture.listStagedEvidence.mockResolvedValue([{
      id: stagedId1,
      fulfillment_id: fulfillmentId,
      file_name: "strict-persist-1.jpg",
      content_type: "image/jpeg",
      byte_length: 17,
      sha256: "7".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:00:00Z",
    }]);

    // 1. Inject storage write rejection -> submit MUST NOT be called (0 times)!
    let storageMode: "reject" | "silent-drop" | "healthy" = "reject";
    setLocalPreferenceStoreForTests({
      getItemAsync: async (key) => persistedDisk.get(key) ?? null,
      setItemAsync: async (key, value) => {
        if (storageMode === "reject") throw new Error("DISK_FULL");
        if (storageMode === "silent-drop") return; // silently drops without persisting!
        persistedDisk.set(key, value);
      },
      deleteItemAsync: async (key) => { persistedDisk.delete(key); },
    });

    const proc1 = render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000001" onBack={() => {}} />);
    expect(await screen.findByText("strict-persist-1.jpg")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(screen.getByText(/本次未提交/u)).toBeDefined());
    expect(fixture.submit).toHaveBeenCalledTimes(0);

    // 2. Inject silent-drop storage (setItemAsync resolves without storing -> readback mismatch) -> still 0 submits!
    storageMode = "silent-drop";
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(screen.getByText(/未能持久化待确认申请记录/u)).toBeDefined());
    expect(fixture.submit).toHaveBeenCalledTimes(0);

    // 3. Recover storage -> submit persists key, fires once, loses ack -> cold restart recovers exact same key!
    storageMode = "healthy";
    fixture.submit.mockRejectedValueOnce(new AfterSaleClientError("AFTER_SALE_CONFIRMATION_PENDING", "结果未确认", true));
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(1));
    await flushAfterSaleDraftWrites();
    const persistedKey = (fixture.submit.mock.calls[0]?.[1] as { idempotencyKey?: string })?.idempotencyKey;
    expect(persistedKey).toMatch(UUID_PATTERN);

    proc1.unmount();
    resetInMemoryAfterSaleDraftCacheForTests();
    const recovered = await loadAfterSaleDraft("account:89000000-0000-4000-8000-000000000001", fulfillmentId);
    expect(recovered?.pendingSubmit?.idempotencyKey).toBe(persistedKey);
    expect(recovered?.pendingSubmit?.input.stagedEvidenceIds).toEqual([stagedId1]);
  });

  it("end-to-end with real createAfterSaleApplicationController: recovers single ticket after consumed staged photo, lost response, and restart list failure (A-1 real controller)", async () => {
    fixture.fulfillmentStatus = "shipped";
    const orderId = "80000000-0000-4000-8000-000000000001";
    const fulfillmentId = "81000000-0000-4000-8000-000000000001";
    const stagedId1 = "86000000-0000-4000-8000-000000000061";
    const ticketId = "85000000-0000-4000-8000-000000000888";
    let serverStaged = [{
      id: stagedId1,
      fulfillment_id: fulfillmentId,
      file_name: "real-controller-1.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 17,
      sha256: "8".repeat(64),
      expires_at: "2026-12-09T10:00:00Z",
      created_at: "2026-12-08T10:00:00Z",
    }];
    let serverCreates = 0;
    let listShouldFail = false;
    let eligibilityCalls = 0;
    const idempotencyTable = new Map<string, Record<string, unknown>>();
    const makeTicket = () => ({
      id: ticketId,
      request_no: "AS202612110888",
      order_id: orderId,
      fulfillment_id: fulfillmentId,
      request_type: "return_refund",
      status: "pending_merchant",
      reason: "质量问题：真实控制器端到端验证",
      requested_amount: 99,
      approved_amount: null,
      version: 1,
      created_at: "2026-12-11T00:15:00Z",
      updated_at: "2026-12-11T00:15:00Z",
      response_due_at: null,
      store_name: "测试工坊",
      fulfillment_status: "shipped",
      return_due_at: null,
      refund_due_at: null,
      refund_confirmed_at: null,
      resolved_at: null,
    });
    const buildController = () => {
      const client = createAfterSaleClient({
        read: async (path) => {
          if (path.endsWith("/refund-eligibility")) {
            eligibilityCalls += 1;
            const active = serverCreates > 0;
            return {
              order_id: orderId,
              fulfillment_id: fulfillmentId,
              currency: "CNY",
              eligible: !active,
              reason: active ? "AFTER_SALE_ALREADY_ACTIVE" : null,
              available_amount: active ? 0 : 99,
              refunded_amount: 0,
              pending_refund_amount: active ? 99 : 0,
              active_request_id: active ? ticketId : null,
              as_of: "2026-12-11T00:15:00Z",
            };
          }
          if (path.endsWith("/staged-evidence")) return [...serverStaged];
          if (path.startsWith("/api/after-sales?orderId=")) {
            if (listShouldFail) throw new Error("临时列表接口超时");
            return { items: serverCreates > 0 ? [makeTicket()] : [], next_cursor: null };
          }
          if (path === `/api/after-sales/${ticketId}`) return makeTicket();
          throw new Error(`Unexpected read: ${path}`);
        },
        write: async (path, body, key) => {
          expect(path).toBe("/api/after-sales");
          const existing = idempotencyTable.get(key);
          if (existing) {
            return { data: existing, status: 200, idempotencyKey: key, idempotencyReplayed: true };
          }
          // Server requires valid staged photo on first create, then consumes it atomically!
          expect(body.staged_evidence_ids).toEqual([stagedId1]);
          expect(serverStaged.map(s => s.id)).toEqual([stagedId1]);
          serverCreates += 1;
          serverStaged = [];
          const created = makeTicket();
          idempotencyTable.set(key, created);
          // Drop the first HTTP response before the client sees it!
          throw new Error("ECONNRESET_LOST_RESPONSE");
        },
      }, orderId, () => true);
      return createAfterSaleApplicationController(client, {
        isCurrent: () => true,
        createKey: () => "87000000-0000-4000-8000-000000000999",
      });
    };

    const bindRealController = () => {
      const ctrl = buildController();
      fixture.get.mockImplementation((id: string) => ctrl.get(id));
      fixture.list.mockImplementation((cursor?: string | null) => ctrl.list(cursor));
      fixture.listStagedEvidence.mockImplementation((fid: string) => ctrl.listStagedEvidence(fid));
      fixture.readEligibility.mockImplementation((fid: string) => ctrl.readEligibility(fid));
      fixture.submit.mockImplementation((inp: Parameters<typeof ctrl.submit>[0], opts?: Parameters<typeof ctrl.submit>[1]) => ctrl.submit(inp, opts));
    };

    // Process 1: submits with staged photo -> server creates ticket & consumes photo, then drops response
    bindRealController();
    const proc1 = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    expect(await screen.findByText("real-controller-1.jpg")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "退货退款" }));
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.change(screen.getByLabelText("问题描述"), { target: { value: "真实控制器端到端验证" } });
    // Also fail post-error list check so Process 1 genuinely terminates unconfirmed
    listShouldFail = true;
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(serverCreates).toBe(1));
    await waitFor(() => expect(screen.getByText(/ECONNRESET_LOST_RESPONSE/u)).toBeDefined());
    await flushAfterSaleDraftWrites();
    proc1.unmount();

    // Process 2 (fresh controller + empty in-memory cache + consumed staged photo + failing list + ineligible AFTER_SALE_ALREADY_ACTIVE!)
    resetInMemoryAfterSaleDraftCacheForTests();
    bindRealController();
    const proc2 = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText("质量问题")).toBeDefined());
    await waitFor(() => expect(screen.queryByText("real-controller-1.jpg")).toBeNull());
    const eligibilityCountBeforeReplay = eligibilityCalls;
    const replayBtn = screen.getByRole("button", { name: "核对并继续原申请" }) as HTMLButtonElement;
    expect(replayBtn.disabled).toBe(false);

    // Tap reconcile -> real controller skips eligibility preflight, replays exact key & input, recovers the 1 formal ticket!
    fireEvent.click(replayBtn);
    expect(await screen.findByText(/申请已提交/u)).toBeDefined();
    expect(serverCreates).toBe(1);
    expect(fixture.stageEvidence).not.toHaveBeenCalled();
    expect(eligibilityCalls).toBe(eligibilityCountBeforeReplay);
    await flushAfterSaleDraftWrites();
    expect(await loadAfterSaleDraft("account:89000000-0000-4000-8000-000000000001", fulfillmentId)).toBeNull();
    proc2.unmount();
  });
});
