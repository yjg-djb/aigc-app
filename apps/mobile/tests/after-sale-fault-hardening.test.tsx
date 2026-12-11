import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AFTER_SALE_DRAFT_INDEX_KEY,
  notifySessionDraftScopeChanged,
  parseAfterSaleDraftIndex,
  readLocalPreferenceStrict,
  setLocalPreferenceStoreForTests,
} from "../src/platform/auth/localPreferenceStore.ts";
import {
  buildPendingAfterSaleSubmit,
  clearAfterSaleDraft,
  clearAllAfterSaleDrafts,
  flushAfterSaleDraftWrites,
  loadAfterSaleDraft,
  persistPendingAfterSaleSubmit,
  resetInMemoryAfterSaleDraftCacheForTests,
  writeAfterSaleDraft,
} from "../src/features/afterSales/afterSaleDraftStore.ts";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const persistedDisk = new Map<string, string>();
const orderId = "80000000-0000-4000-8000-000000000001";
const fulfillmentId = "81000000-0000-4000-8000-000000000001";
const accountAScope = "account:89000000-0000-4000-8000-000000000001";
const accountBScope = "account:89000000-0000-4000-8000-000000000002";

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
    sessionBinding: "synthetic-after-sale-fault-session-a",
    account: { accountId: "89000000-0000-4000-8000-000000000001" },
  },
  gate: { client: {}, isActive: () => true, revision: 0 },
  fulfillmentStatus: "shipped" as "paid" | "processing" | "shipped",
}));

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => fixture.session }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => fixture.gate }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceOrder: () => ({
    state: {
      status: "content",
      data: {
        id: "80000000-0000-4000-8000-000000000001",
        number: "OD202612110001",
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
          updatedAt: "2026-12-11T10:00:00Z",
        }],
      },
    },
  }),
  useCommerceOrders: () => ({
    state: { status: "content", data: { items: [], nextCursor: null } },
    loadMore: vi.fn(),
    loadingMore: false,
    loadMoreFailure: null,
    retry: vi.fn(),
  }),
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
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({
  ConsumerSheet: ({ visible, children }: { visible: boolean; children: unknown }) => (visible ? <div role="dialog">{children as never}</div> : null),
}));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({
  pickAlbumFile: (...args: unknown[]) => fixture.pickAlbumFile(...args),
  readAlbumImageBytes: (...args: unknown[]) => fixture.readAlbumImageBytes(...args),
}));

const sampleTicket = {
  id: "85000000-0000-4000-8000-000000000555",
  request_no: "AS202612110555",
  order_id: orderId,
  fulfillment_id: fulfillmentId,
  request_type: "return_refund" as const,
  status: "pending_merchant" as const,
  reason: "质量问题：原待确认申请",
  requested_amount: 99,
  approved_amount: null,
  version: 1,
  created_at: "2026-12-11T10:01:00Z",
  updated_at: "2026-12-11T10:01:00Z",
  response_due_at: null,
  store_name: "测试工坊",
  fulfillment_status: "shipped",
  return_due_at: null,
  refund_due_at: null,
  refund_confirmed_at: null,
  resolved_at: null,
};

beforeEach(async () => {
  vi.resetAllMocks();
  persistedDisk.clear();
  setLocalPreferenceStoreForTests({
    getItemAsync: async (key) => persistedDisk.get(key) ?? null,
    setItemAsync: async (key, value) => { persistedDisk.set(key, value); },
    deleteItemAsync: async (key) => { persistedDisk.delete(key); },
  });
  await clearAllAfterSaleDrafts(true);
  fixture.session = {
    sessionBinding: "synthetic-after-sale-fault-session-a",
    account: { accountId: "89000000-0000-4000-8000-000000000001" },
  };
  fixture.fulfillmentStatus = "shipped";
  fixture.list.mockResolvedValue({ items: [], next_cursor: null });
  fixture.listStagedEvidence.mockResolvedValue([]);
  fixture.readEligibility.mockResolvedValue({
    eligible: true,
    available_amount: 99,
    currency: "CNY",
    reason: null,
  });
  fixture.get.mockResolvedValue(sampleTicket);
  fixture.messages.mockResolvedValue({ items: [], next_cursor: null });
  fixture.evidence.mockResolvedValue([]);
  fixture.submit.mockResolvedValue(sampleTicket);
});

afterEach(() => {
  cleanup();
  setLocalPreferenceStoreForTests(null);
});

describe("AfterSalesScreen & draft store fault hardening (Round 5)", () => {
  it("P1-1: retains committed pending submit across transient payload or index read failure, blocks new submits until recovered, then replays exact key once", async () => {
    const stagedId = "86000000-0000-4000-8000-000000000111";
    const pending = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000111", {
      fulfillmentId,
      requestType: "return_refund",
      reason: "质量问题：原待确认申请",
      reasonCode: "quality_issue",
      stagedEvidenceIds: [stagedId],
    });
    await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "原待确认申请",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: pending,
    });
    const payloadKey = [...persistedDisk.keys()].find(k => k !== AFTER_SALE_DRAFT_INDEX_KEY)!;
    expect(payloadKey).toBeTruthy();

    // Cold restart with first payload read failing transiently
    resetInMemoryAfterSaleDraftCacheForTests();
    let failPayloadReadOnce = true;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => {
        if (k === payloadKey && failPayloadReadOnce) {
          failPayloadReadOnce = false;
          throw new Error("keychain temporarily locked");
        }
        return persistedDisk.get(k) ?? null;
      },
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => { persistedDisk.delete(k); },
    });

    const view = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(fixture.listStagedEvidence).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText(/读取本机暂存售后草稿失败/u)).toBeDefined());
    await flushAfterSaleDraftWrites();

    // Disk MUST NOT be deleted or overwritten, and submit MUST be disabled (0 calls!)
    expect(failPayloadReadOnce).toBe(false);
    expect(persistedDisk.size).toBe(2);
    expect(persistedDisk.get(payloadKey)).toContain(pending.idempotencyKey);
    const blockedBtn = screen.getByRole("button", { name: "本地草稿待恢复，请先重试" }) as HTMLButtonElement;
    expect(blockedBtn.disabled).toBe(true);
    fireEvent.click(blockedBtn);
    expect(fixture.submit).toHaveBeenCalledTimes(0);

    // Retry local draft read -> 2nd read succeeds and restores exact pending input + key!
    fireEvent.click(screen.getByRole("button", { name: "重新读取本地草稿" }));
    const replayBtn = await screen.findByRole("button", { name: "核对并继续原申请" }) as HTMLButtonElement;
    expect(replayBtn.disabled).toBe(false);
    expect((screen.getByLabelText("问题描述") as HTMLInputElement).value).toBe("原待确认申请");

    // Replaying sends exact original input, stagedEvidenceIds & idempotencyKey -> 1 formal ticket!
    fireEvent.click(replayBtn);
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(1));
    expect(fixture.submit).toHaveBeenCalledWith(
      {
        fulfillmentId,
        requestType: "return_refund",
        reason: "质量问题：原待确认申请",
        reasonCode: "quality_issue",
        stagedEvidenceIds: [stagedId],
      },
      { idempotencyKey: pending.idempotencyKey, replayPending: true },
    );
    await flushAfterSaleDraftWrites();
    expect(persistedDisk.size).toBe(0);
    view.unmount();

    // Also verify transient INDEX read failure preserves disk identically
    await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "索引读失败测试",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: pending,
    });
    resetInMemoryAfterSaleDraftCacheForTests();
    let failIndexReadOnce = true;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => {
        if (k === AFTER_SALE_DRAFT_INDEX_KEY && failIndexReadOnce) {
          failIndexReadOnce = false;
          throw new Error("index temporarily unreadable");
        }
        return persistedDisk.get(k) ?? null;
      },
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => { persistedDisk.delete(k); },
    });
    render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText(/读取本机暂存售后草稿失败/u)).toBeDefined());
    await flushAfterSaleDraftWrites();
    expect(persistedDisk.size).toBe(2);
    expect(persistedDisk.get(payloadKey)).toContain(pending.idempotencyKey);
  });

  it("P1-2: late upload error OR success from Account A after unmount/logout never writes into signed-out disk or overwrites Account B, while same-account leave & re-enter still recovers", async () => {
    const bIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000222", {
      fulfillmentId,
      requestType: "refund_only",
      reason: "不想要了：B的待确认申请",
      reasonCode: "no_longer_needed",
      stagedEvidenceIds: ["86000000-0000-4000-8000-000000000222"],
    });
    const bForm = {
      type: "refund_only" as const,
      reasonCode: "no_longer_needed",
      description: "B的待确认申请",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: bIntent,
    };

    // Case 2a: A's upload fails AFTER unmount + logout + B saves pending submit -> B stays byte-for-byte intact!
    await notifySessionDraftScopeChanged(accountAScope);
    fixture.pickAlbumFile.mockResolvedValueOnce({ uri: "file:///a-photo-1.jpg", name: "a-photo-1.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockResolvedValueOnce(new Uint8Array([1, 2, 3, 4]));
    let failUploadA!: (e: Error) => void;
    fixture.stageEvidence.mockImplementationOnce(() => new Promise((_resolve, reject) => { failUploadA = reject; }));

    const aPage1 = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(fixture.readEligibility).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await screen.findByText("a-photo-1.jpg");
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.stageEvidence).toHaveBeenCalledTimes(1));

    aPage1.unmount();
    await notifySessionDraftScopeChanged(null);
    expect(persistedDisk.size).toBe(0);
    await notifySessionDraftScopeChanged(accountBScope);
    await persistPendingAfterSaleSubmit(accountBScope, fulfillmentId, bForm);
    const snapshotBeforeError = [...persistedDisk.entries()].sort();

    failUploadA(new Error("network disconnected"));
    await new Promise(r => setTimeout(r, 30));
    await flushAfterSaleDraftWrites();
    expect([...persistedDisk.entries()].sort()).toEqual(snapshotBeforeError);
    expect(fixture.submit).toHaveBeenCalledTimes(0);

    // Case 2b: A's upload SUCCEEDS AFTER unmount + logout -> signed-out disk stays completely empty!
    await notifySessionDraftScopeChanged(accountAScope);
    fixture.pickAlbumFile.mockResolvedValueOnce({ uri: "file:///a-photo-2.jpg", name: "a-photo-2.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockResolvedValueOnce(new Uint8Array([5, 6, 7, 8]));
    let resolveUploadA!: (v: unknown) => void;
    fixture.stageEvidence.mockImplementationOnce(() => new Promise(resolve => { resolveUploadA = resolve; }));

    const aPage2 = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "选择申请原因" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await screen.findByText("a-photo-2.jpg");
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.stageEvidence).toHaveBeenCalledTimes(2));

    aPage2.unmount();
    await notifySessionDraftScopeChanged(null);
    expect(persistedDisk.size).toBe(0);

    resolveUploadA({
      id: "86000000-0000-4000-8000-000000000901",
      fulfillment_id: fulfillmentId,
      file_name: "a-photo-2.jpg",
      content_type: "image/jpeg",
      byte_length: 4,
      sha256: "a".repeat(64),
      expires_at: "2026-12-12T10:00:00Z",
      created_at: "2026-12-11T10:00:00Z",
    });
    await new Promise(r => setTimeout(r, 30));
    await flushAfterSaleDraftWrites();
    expect(persistedDisk.size).toBe(0);
    expect(fixture.submit).toHaveBeenCalledTimes(0);

    // Case 2b-ii: A's upload SUCCEEDS AFTER unmount + logout + B saves pending submit -> B stays byte-for-byte intact!
    await notifySessionDraftScopeChanged(accountAScope);
    fixture.pickAlbumFile.mockResolvedValueOnce({ uri: "file:///a-photo-2b.jpg", name: "a-photo-2b.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockResolvedValueOnce(new Uint8Array([5, 6, 7, 8]));
    let resolveUploadAB!: (v: unknown) => void;
    fixture.stageEvidence.mockImplementationOnce(() => new Promise(resolve => { resolveUploadAB = resolve; }));

    const aPage2b = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "选择申请原因" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.click(screen.getByRole("button", { name: "添加图片凭证" }));
    await screen.findByText("a-photo-2b.jpg");
    fireEvent.click(screen.getByRole("button", { name: "提交售后申请" }));
    await waitFor(() => expect(fixture.stageEvidence).toHaveBeenCalledTimes(3));

    aPage2b.unmount();
    await notifySessionDraftScopeChanged(null);
    await notifySessionDraftScopeChanged(accountBScope);
    await persistPendingAfterSaleSubmit(accountBScope, fulfillmentId, bForm);
    const snapshotBeforeSuccess = [...persistedDisk.entries()].sort();

    resolveUploadAB({
      id: "86000000-0000-4000-8000-000000000909",
      fulfillment_id: fulfillmentId,
      file_name: "a-photo-2b.jpg",
      content_type: "image/jpeg",
      byte_length: 4,
      sha256: "c".repeat(64),
      expires_at: "2026-12-12T10:00:00Z",
      created_at: "2026-12-11T10:00:00Z",
    });
    await new Promise(r => setTimeout(r, 30));
    await flushAfterSaleDraftWrites();
    expect([...persistedDisk.entries()].sort()).toEqual(snapshotBeforeSuccess);
    expect(fixture.submit).toHaveBeenCalledTimes(0);

    // Case 2c: Same account A merely leaves the screen & re-enters without logging out -> staged photo still recovers!
    await notifySessionDraftScopeChanged(accountAScope);
    const sameAcctStagedId = "86000000-0000-4000-8000-000000000902";
    const sameAcctPhoto = {
      id: sameAcctStagedId,
      fulfillment_id: fulfillmentId,
      file_name: "same-account-photo.jpg",
      content_type: "image/jpeg" as const,
      byte_length: 4,
      sha256: "b".repeat(64),
      expires_at: "2026-12-12T10:00:00Z",
      created_at: "2026-12-11T10:00:00Z",
    };
    fixture.pickAlbumFile.mockResolvedValueOnce({ uri: "file:///same-account-photo.jpg", name: "same-account-photo.jpg", contentType: "image/jpeg" });
    fixture.readAlbumImageBytes.mockResolvedValueOnce(new Uint8Array([9, 10, 11, 12]));
    fixture.stageEvidence.mockResolvedValueOnce(sameAcctPhoto);
    fixture.listStagedEvidence.mockResolvedValue([sameAcctPhoto]);

    const aPage3 = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText("same-account-photo.jpg")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "质量问题" }));
    fireEvent.change(screen.getByLabelText("问题描述"), { target: { value: "同账号退出重进可恢复" } });
    await flushAfterSaleDraftWrites();
    aPage3.unmount();

    const aPage4 = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText("质量问题")).toBeDefined());
    expect((screen.getByLabelText("问题描述") as HTMLInputElement).value).toBe("同账号退出重进可恢复");
    expect(screen.getByText("same-account-photo.jpg")).toBeDefined();
    aPage4.unmount();
  });

  it("P2-3: write-ahead index ensures zero unindexed payload on index failure, mid-step crash, or payload write failure, while normal persist recovers across cold restart", async () => {
    const intent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000333", {
      fulfillmentId,
      requestType: "refund_only",
      reason: "质量问题：写前索引一致性测试",
      reasonCode: "quality_issue",
      stagedEvidenceIds: ["86000000-0000-4000-8000-000000000333"],
    });
    const form = {
      type: "refund_only" as const,
      reasonCode: "quality_issue",
      description: "写前索引一致性测试",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: intent,
    };

    // Subcase 3a: Index write fails -> 0 payload bytes ever written; cold logout leaves 0 entries!
    await notifySessionDraftScopeChanged(accountAScope);
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => {
        if (k === AFTER_SALE_DRAFT_INDEX_KEY) throw new Error("index write failure");
        persistedDisk.set(k, v);
      },
      deleteItemAsync: async (k) => { persistedDisk.delete(k); },
    });
    await expect(persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, form)).rejects.toMatchObject({ code: "LOCAL_PREFERENCE_WRITE_FAILED" });
    expect(persistedDisk.size).toBe(0);
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(null);
    expect(persistedDisk.size).toBe(0);

    // Subcase 3b: Crash / failure BETWEEN index registration (Step 1) and payload write (Step 2)
    // -> index tracks key (0 user payload bytes!), submit=0, cold logout AND cold account switch wipe to 0!
    await notifySessionDraftScopeChanged(accountAScope);
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => {
        if (k !== AFTER_SALE_DRAFT_INDEX_KEY) throw new Error("process killed before payload write");
        persistedDisk.set(k, v);
      },
      deleteItemAsync: async (k) => { persistedDisk.delete(k); },
    });
    await expect(persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, form)).rejects.toMatchObject({ code: "LOCAL_PREFERENCE_WRITE_FAILED" });
    expect([...persistedDisk.keys()]).toEqual([AFTER_SALE_DRAFT_INDEX_KEY]);
    expect(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY)).not.toContain(intent.idempotencyKey);

    // Same-account cold restart tolerates index pointing to unwritten payload
    resetInMemoryAfterSaleDraftCacheForTests();
    expect(await loadAfterSaleDraft(accountAScope, fulfillmentId)).toBeNull();

    // Cold process logout wipes the dangling index completely to 0
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(null);
    expect(persistedDisk.size).toBe(0);

    // Subcase 3c: Same crash followed by cold account switch to B also wipes to 0
    await notifySessionDraftScopeChanged(accountAScope);
    await expect(persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, form)).rejects.toMatchObject({ code: "LOCAL_PREFERENCE_WRITE_FAILED" });
    expect([...persistedDisk.keys()]).toEqual([AFTER_SALE_DRAFT_INDEX_KEY]);
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountBScope);
    expect(persistedDisk.size).toBe(0);

    // Subcase 3d: Normal persistence writes both index & payload -> cold restart recovers exact pending submit!
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => { persistedDisk.delete(k); },
    });
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountAScope);
    await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, form);
    expect(persistedDisk.size).toBe(2);
    resetInMemoryAfterSaleDraftCacheForTests();
    const restored = await loadAfterSaleDraft(accountAScope, fulfillmentId);
    expect(restored?.pendingSubmit).toEqual(intent);
  });

  it("R5-1: throws LOCAL_PREFERENCE_STORE_UNAVAILABLE when read adapter is missing during cold hydration, preserves disk untouched, blocks submit, and replays once storage recovers", async () => {
    const stagedId = "86000000-0000-4000-8000-000000000444";
    const pending = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000444", {
      fulfillmentId,
      requestType: "return_refund",
      reason: "质量问题：适配器暂缺恢复测试",
      reasonCode: "quality_issue",
      stagedEvidenceIds: [stagedId],
    });
    await notifySessionDraftScopeChanged(accountAScope);
    await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, {
      type: "return_refund",
      reasonCode: "quality_issue",
      description: "适配器暂缺恢复测试",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: pending,
    });
    const diskBefore = new Map(persistedDisk);
    const payloadKey = [...diskBefore.keys()].find(k => k !== AFTER_SALE_DRAFT_INDEX_KEY)!;

    // Cold restart with adapter temporarily lacking getItemAsync ({}) and recovering right as listStagedEvidence resolves
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountAScope);
    setLocalPreferenceStoreForTests({});
    await expect(readLocalPreferenceStrict(payloadKey)).rejects.toMatchObject({ code: "LOCAL_PREFERENCE_STORE_UNAVAILABLE" });

    fixture.listStagedEvidence.mockImplementationOnce(async () => {
      setLocalPreferenceStoreForTests({
        getItemAsync: async (k) => persistedDisk.get(k) ?? null,
        setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
        deleteItemAsync: async (k) => { persistedDisk.delete(k); },
      });
      return [];
    });

    const view = render(<AfterSalesScreen orderId={orderId} onBack={() => {}} />);
    await waitFor(() => expect(fixture.listStagedEvidence).toHaveBeenCalledOnce());
    await flushAfterSaleDraftWrites();

    // Disk MUST stay byte-for-byte identical, submit=0, retry button visible!
    expect(persistedDisk).toEqual(diskBefore);
    expect(fixture.submit).toHaveBeenCalledTimes(0);
    const retryBtn = await screen.findByRole("button", { name: "重新读取本地草稿" });
    const blockedSubmit = screen.getByRole("button", { name: "本地草稿待恢复，请先重试" }) as HTMLButtonElement;
    expect(blockedSubmit.disabled).toBe(true);

    // Retry reads from recovered store -> replays exact original key and input once!
    fireEvent.click(retryBtn);
    const replayBtn = await screen.findByRole("button", { name: "核对并继续原申请" }) as HTMLButtonElement;
    expect(replayBtn.disabled).toBe(false);
    fireEvent.click(replayBtn);
    expect(await screen.findByText(/申请已提交/u)).toBeDefined();
    expect(fixture.submit).toHaveBeenCalledTimes(1);
    expect(fixture.submit).toHaveBeenCalledWith(
      {
        fulfillmentId,
        requestType: "return_refund",
        reason: "质量问题：适配器暂缺恢复测试",
        reasonCode: "quality_issue",
        stagedEvidenceIds: [stagedId],
      },
      { idempotencyKey: pending.idempotencyKey, replayPending: true },
    );
    await flushAfterSaleDraftWrites();
    expect(persistedDisk.size).toBe(0);
    view.unmount();

    // Also verify missing store altogether (null override in jsdom/Node) throws identically
    setLocalPreferenceStoreForTests(null);
    await expect(readLocalPreferenceStrict(payloadKey)).rejects.toMatchObject({ code: "LOCAL_PREFERENCE_STORE_UNAVAILABLE" });
  });

  it("R5-2: retains failed payload deletions in pendingDeleteKeys across logout/clear/B-writes, blocks A resurrection, and drains to 0 once storage recovers", async () => {
    const aIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000555", {
      fulfillmentId,
      requestType: "refund_only",
      reason: "质量问题：A待删申请",
      reasonCode: "quality_issue",
      stagedEvidenceIds: ["86000000-0000-4000-8000-000000000555"],
    });
    const bIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000666", {
      fulfillmentId,
      requestType: "return_refund",
      reason: "尺码不合适：B的新申请",
      reasonCode: "size_mismatch",
      stagedEvidenceIds: ["86000000-0000-4000-8000-000000000666"],
    });
    const aForm = { type: "refund_only" as const, reasonCode: "quality_issue", description: "A待删申请", evidenceItems: [], dismissedStagedIds: [], pendingSubmit: aIntent };
    const bForm = { type: "return_refund" as const, reasonCode: "size_mismatch", description: "B的新申请", evidenceItems: [], dismissedStagedIds: [], pendingSubmit: bIntent };

    // 1. A persists draft; logout encounters transient delete failure on A's payload key
    await notifySessionDraftScopeChanged(accountAScope);
    await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, aForm);
    const keyA = [...persistedDisk.keys()].find(k => k !== AFTER_SALE_DRAFT_INDEX_KEY)!;

    let failDeleteKeyA = true;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => {
        if (k === keyA && failDeleteKeyA) throw new Error("transient delete failure");
        persistedDisk.delete(k);
      },
    });
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(null);

    // Payload A is still on disk AND MUST remain discoverable in DRAFT_INDEX_KEY!
    expect(persistedDisk.has(keyA)).toBe(true);
    expect(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY)).toContain(keyA);

    // 2. Even if A logs back in while delete still fails, A CANNOT resurrect the tombstoned logged-out draft!
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountAScope);
    expect(await loadAfterSaleDraft(accountAScope, fulfillmentId)).toBeNull();
    expect(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY)).toContain(keyA);

    // 3. B logs in and persists B's own pending submit while A's delete is STILL failing -> B is saved AND A's key stays tracked!
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountBScope);
    await persistPendingAfterSaleSubmit(accountBScope, fulfillmentId, bForm);
    const keyB = [...persistedDisk.keys()].find(k => k !== AFTER_SALE_DRAFT_INDEX_KEY && k !== keyA)!;
    expect(persistedDisk.has(keyB)).toBe(true);
    expect(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY)).toContain(keyA);
    expect(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY)).toContain(keyB);

    // 4. Storage delete recovers -> cold restart as B drains A's stale key while keeping B's pending submit intact!
    failDeleteKeyA = false;
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountBScope);
    expect(persistedDisk.has(keyA)).toBe(false);
    expect(persistedDisk.has(keyB)).toBe(true);
    const restoredB = await loadAfterSaleDraft(accountBScope, fulfillmentId);
    expect(restoredB?.pendingSubmit).toEqual(bIntent);

    // 5. Clearing B's draft when deleteItemAsync fails once retains keyB in pendingDeleteKeys, then logout drains to 0!
    let failDeleteKeyBOnce = true;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => {
        if (k === keyB && failDeleteKeyBOnce) { failDeleteKeyBOnce = false; throw new Error("delete B failed once"); }
        persistedDisk.delete(k);
      },
    });
    await clearAfterSaleDraft(accountBScope, fulfillmentId);
    expect(persistedDisk.has(keyB)).toBe(true);
    expect(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY)).toContain(keyB);
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(null);
    expect(persistedDisk.size).toBe(0);
  });

  it.each(["autosave", "submit"] as const)(
    "R6-1 (%s): never un-tombstones a logged-out same-fulfillment payload on rewrite failure, preserves other fulfillments & account B, and allows clean retry after recovery",
    async (method) => {
      const otherFulfillmentId = "81000000-0000-4000-8000-000000000002";
      const oldIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000701", {
        fulfillmentId,
        requestType: "refund_only",
        reason: "质量问题：已退出旧申请",
        reasonCode: "quality_issue",
      });
      const nextIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000702", {
        fulfillmentId,
        requestType: "refund_only",
        reason: "质量问题：恢复后新申请",
        reasonCode: "quality_issue",
      });
      const otherIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000703", {
        fulfillmentId: otherFulfillmentId,
        requestType: "return_refund",
        reason: "尺码不合适：另一履约单申请",
        reasonCode: "size_mismatch",
      });
      const bIntent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000704", {
        fulfillmentId,
        requestType: "refund_only",
        reason: "质量问题：B账号独立申请",
        reasonCode: "quality_issue",
      });

      const fault = { remove: false, writePayload: false };
      setLocalPreferenceStoreForTests({
        getItemAsync: async (k) => persistedDisk.get(k) ?? null,
        setItemAsync: async (k, v) => {
          if (fault.writePayload && k !== AFTER_SALE_DRAFT_INDEX_KEY) throw new Error("payload write interrupted");
          persistedDisk.set(k, v);
        },
        deleteItemAsync: async (k) => {
          if (fault.remove && k !== AFTER_SALE_DRAFT_INDEX_KEY) throw new Error("payload delete unavailable");
          persistedDisk.delete(k);
        },
      });

      // 1. Account A persists old intent, then logs out while payload delete fails -> tombstoned in pendingDeleteKeys
      await notifySessionDraftScopeChanged(accountAScope);
      await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, {
        type: "refund_only",
        reasonCode: "quality_issue",
        description: "已退出旧申请",
        evidenceItems: [],
        dismissedStagedIds: [],
        pendingSubmit: oldIntent,
      });
      const keyA1 = [...persistedDisk.keys()].find(k => k !== AFTER_SALE_DRAFT_INDEX_KEY)!;

      fault.remove = true;
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(null);
      expect(persistedDisk.has(keyA1)).toBe(true);
      expect(parseAfterSaleDraftIndex(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY) ?? null)?.pendingDeleteKeys).toEqual([keyA1]);

      // 2. Account A logs back in -> reads null, AND can still save a different fulfillment while fid(1) stays tombstoned!
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountAScope);
      expect(await loadAfterSaleDraft(accountAScope, fulfillmentId)).toBeNull();
      await persistPendingAfterSaleSubmit(accountAScope, otherFulfillmentId, {
        type: "return_refund",
        reasonCode: "size_mismatch",
        description: "另一履约单申请",
        evidenceItems: [],
        dismissedStagedIds: [],
        pendingSubmit: otherIntent,
      });

      // 3. Rewriting the SAME tombstoned fulfillment while delete fails (and payload write fails) MUST NOT un-tombstone oldIntent!
      fault.writePayload = true;
      const nextDraft = {
        type: "refund_only" as const,
        reasonCode: "quality_issue",
        description: "恢复后新申请",
        evidenceItems: [],
        dismissedStagedIds: [],
        pendingSubmit: nextIntent,
      };
      if (method === "submit") {
        await expect(persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, nextDraft)).rejects.toMatchObject({
          code: "LOCAL_PREFERENCE_PENDING_DELETE_BLOCKED",
        });
      } else {
        await writeAfterSaleDraft(accountAScope, fulfillmentId, { ...nextDraft, pendingSubmit: null });
      }
      const idxMid = parseAfterSaleDraftIndex(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY) ?? null);
      expect(idxMid?.pendingDeleteKeys).toContain(keyA1);
      expect(idxMid?.keys).not.toContain(keyA1);

      // 4. Storage recovers -> fresh process login as A drains old tombstoned fid(1) (never resurrects oldIntent!), preserves otherFulfillmentId
      fault.remove = false;
      fault.writePayload = false;
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountAScope);
      expect(await loadAfterSaleDraft(accountAScope, fulfillmentId)).toBeNull();
      expect((await loadAfterSaleDraft(accountAScope, otherFulfillmentId))?.pendingSubmit).toEqual(otherIntent);

      // 5. Normal retry on fid(1) now cleanly persists nextIntent!
      await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, nextDraft);
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountAScope);
      expect((await loadAfterSaleDraft(accountAScope, fulfillmentId))?.pendingSubmit).toEqual(nextIntent);

      // 6. Account B switch cleanly replaces A's drafts and persists B's pending submit independently
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountBScope);
      await persistPendingAfterSaleSubmit(accountBScope, fulfillmentId, {
        type: "refund_only",
        reasonCode: "quality_issue",
        description: "B账号独立申请",
        evidenceItems: [],
        dismissedStagedIds: [],
        pendingSubmit: bIntent,
      });
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountBScope);
      expect((await loadAfterSaleDraft(accountBScope, fulfillmentId))?.pendingSubmit).toEqual(bIntent);
    },
  );

  it("R6-2: preserves every cleanup record across the 31/32/33 boundary, refuses untracked 33rd payload on both submit and autosave, and drains completely to 0 on recovery", async () => {
    const fid = (n: number) => `81000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const makeDraft = (n: number, seq: number) => ({
      type: "refund_only" as const,
      reasonCode: "quality_issue",
      description: `draft-${seq}`,
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: buildPendingAfterSaleSubmit(`87000000-0000-4000-8000-${String(seq).padStart(12, "0")}`, {
        fulfillmentId: fid(n),
        requestType: "refund_only",
        reason: "质量问题",
        reasonCode: "quality_issue",
      }),
    });

    const fault = { remove: true };
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => {
        if (fault.remove && k !== AFTER_SALE_DRAFT_INDEX_KEY) throw new Error("delete unavailable");
        persistedDisk.delete(k);
      },
    });

    // Subcase A: 1..33 sequential submit + clear under persistent delete failure
    await notifySessionDraftScopeChanged(accountAScope);
    let refusedAt = -1;
    for (let i = 1; i <= 33; i += 1) {
      try {
        await persistPendingAfterSaleSubmit(accountAScope, fid(i), makeDraft(i, i));
      } catch (err) {
        refusedAt = i;
        expect(err).toMatchObject({ code: "LOCAL_PREFERENCE_INDEX_FULL" });
        break;
      }
      await clearAfterSaleDraft(accountAScope, fid(i));
    }
    expect(refusedAt).toBe(33);

    // Autosave for 33rd fulfillment must ALSO refuse without creating any untracked payload!
    const diskSizeAt32 = persistedDisk.size;
    await writeAfterSaleDraft(accountAScope, fid(33), { ...makeDraft(33, 33), pendingSubmit: null });
    expect(persistedDisk.size).toBe(diskSizeAt32);

    const parsedAt32 = parseAfterSaleDraftIndex(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY) ?? null);
    expect(parsedAt32?.pendingDeleteKeys.length).toBe(32);
    expect(parsedAt32?.keys.length).toBe(0);
    // Every single payload on disk must be tracked in the index!
    expect(persistedDisk.size).toBe(33); // 1 index + 32 tracked payloads

    // Storage recovers -> cold process switch to B drains EVERY payload and index to 0!
    fault.remove = false;
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountBScope);
    expect(persistedDisk.size).toBe(0);

    // Account A logs back in -> none of 1..33 can be read back!
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountAScope);
    for (let i = 1; i <= 33; i += 1) {
      expect(await loadAfterSaleDraft(accountAScope, fid(i))).toBeNull();
    }

    // Subcase B: 16 active + 16 failed LRU evictions = 32 tracked -> 33rd refused, updating an existing active draft still works,
    // and logout under delete failure retains all 32 keys until recovery drains to 0!
    fault.remove = true;
    for (let i = 1; i <= 32; i += 1) {
      await persistPendingAfterSaleSubmit(accountAScope, fid(i), makeDraft(i, 100 + i));
    }
    await expect(persistPendingAfterSaleSubmit(accountAScope, fid(33), makeDraft(33, 133))).rejects.toMatchObject({
      code: "LOCAL_PREFERENCE_INDEX_FULL",
    });
    // Updating an already-active draft (#32) adds 0 disk keys and still succeeds
    const updated32 = makeDraft(32, 232);
    await persistPendingAfterSaleSubmit(accountAScope, fid(32), updated32);
    expect((await loadAfterSaleDraft(accountAScope, fid(32)))?.pendingSubmit).toEqual(updated32.pendingSubmit);

    // Logout while delete still fails moves all 16 active + 16 pendingDelete -> 32 pendingDelete without dropping any!
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(null);
    const parsedAfterLogout = parseAfterSaleDraftIndex(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY) ?? null);
    expect(parsedAfterLogout?.keys.length).toBe(0);
    expect(parsedAfterLogout?.pendingDeleteKeys.length).toBe(32);

    // Recovery drains all 32 keys to 0!
    fault.remove = false;
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountBScope);
    expect(persistedDisk.size).toBe(0);
  });

  it.each([
    ["autosave", "sequential"],
    ["submit", "sequential"],
    ["autosave", "parallel-load-first"],
    ["submit", "parallel-load-first"],
    ["autosave", "parallel-save-first"],
    ["submit", "parallel-save-first"],
  ] as const)(
    "R7-1 (%s / %s): serializes expired-draft cleanup with concurrent new-draft writes so the new draft stays indexed until cold logout",
    async (method, ordering) => {
      let fifoQueue: Promise<unknown> = Promise.resolve();
      const fifo = <T,>(op: () => T): Promise<T> => {
        const res = fifoQueue.then(op);
        fifoQueue = res.catch(() => {});
        return res;
      };
      setLocalPreferenceStoreForTests({
        getItemAsync: (k) => fifo(() => persistedDisk.get(k) ?? null),
        setItemAsync: (k, v) => fifo(() => { persistedDisk.set(k, v); }),
        deleteItemAsync: (k) => fifo(() => { persistedDisk.delete(k); }),
      });

      const oldId = "81000000-0000-4000-8000-000000000001";
      const newId = "81000000-0000-4000-8000-000000000002";
      const requestKey = "87000000-0000-4000-8000-000000000002";
      const baseForm = {
        type: "refund_only" as const,
        reasonCode: "quality_issue",
        description: "concurrency-fixture",
        evidenceItems: [],
        dismissedStagedIds: [],
        pendingSubmit: null,
      };

      // Seed an already-expired draft (25h ago) on disk, then cold-restart into same account
      await notifySessionDraftScopeChanged(accountAScope);
      await writeAfterSaleDraft(accountAScope, oldId, baseForm, Date.now() - 25 * 3600_000);
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountAScope);

      const pendingSubmit = buildPendingAfterSaleSubmit(requestKey, {
        fulfillmentId: newId,
        requestType: "refund_only",
        reasonCode: "quality_issue",
        reason: "concurrency-fixture",
      });
      const save = () => method === "submit"
        ? persistPendingAfterSaleSubmit(accountAScope, newId, { ...baseForm, pendingSubmit })
        : writeAfterSaleDraft(accountAScope, newId, baseForm);

      if (ordering === "sequential") {
        expect(await loadAfterSaleDraft(accountAScope, oldId)).toBeNull();
        await save();
      } else if (ordering === "parallel-load-first") {
        const [loadedOld] = await Promise.all([loadAfterSaleDraft(accountAScope, oldId), save()]);
        expect(loadedOld).toBeNull();
      } else {
        const [, loadedOld] = await Promise.all([save(), loadAfterSaleDraft(accountAScope, oldId)]);
        expect(loadedOld).toBeNull();
      }

      const bodies = [...persistedDisk.keys()].filter(k => k !== AFTER_SALE_DRAFT_INDEX_KEY);
      expect(bodies).toHaveLength(1);
      const idx = parseAfterSaleDraftIndex(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY) ?? null);
      expect(idx?.keys ?? []).toEqual(bodies);

      // Cold logout MUST purge the newly saved draft and index completely to 0!
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(null);
      expect(persistedDisk.size).toBe(0);

      // Same-account re-login MUST NOT recover the purged draft or idempotency key!
      resetInMemoryAfterSaleDraftCacheForTests();
      await notifySessionDraftScopeChanged(accountAScope);
      expect(await loadAfterSaleDraft(accountAScope, newId)).toBeNull();
    },
  );

  it("R7-2: same-tick logout followed immediately by same-account re-login under delete failure still tombstones the logged-out draft", async () => {
    const intent = buildPendingAfterSaleSubmit("87000000-0000-4000-8000-000000000888", {
      fulfillmentId,
      requestType: "refund_only",
      reason: "质量问题：同tick退出重登防复活",
      reasonCode: "quality_issue",
    });
    const fault = { remove: false };
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => persistedDisk.get(k) ?? null,
      setItemAsync: async (k, v) => { persistedDisk.set(k, v); },
      deleteItemAsync: async (k) => {
        if (fault.remove && k !== AFTER_SALE_DRAFT_INDEX_KEY) throw new Error("delete unavailable");
        persistedDisk.delete(k);
      },
    });

    await notifySessionDraftScopeChanged(accountAScope);
    await persistPendingAfterSaleSubmit(accountAScope, fulfillmentId, {
      type: "refund_only",
      reasonCode: "quality_issue",
      description: "同tick退出重登防复活",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: intent,
    });
    const keyA = [...persistedDisk.keys()].find(k => k !== AFTER_SALE_DRAFT_INDEX_KEY)!;

    // Fire logout and immediate same-account re-login back-to-back without awaiting between them while delete fails
    fault.remove = true;
    await Promise.all([
      notifySessionDraftScopeChanged(null),
      notifySessionDraftScopeChanged(accountAScope),
    ]);

    expect(await loadAfterSaleDraft(accountAScope, fulfillmentId)).toBeNull();
    expect(parseAfterSaleDraftIndex(persistedDisk.get(AFTER_SALE_DRAFT_INDEX_KEY) ?? null)?.pendingDeleteKeys).toContain(keyA);

    // Storage recovers -> cold login drains completely to 0
    fault.remove = false;
    resetInMemoryAfterSaleDraftCacheForTests();
    await notifySessionDraftScopeChanged(accountAScope);
    expect(persistedDisk.size).toBe(0);
  });
});
