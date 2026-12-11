import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalPreferenceStoreForTests } from "../src/platform/auth/localPreferenceStore.ts";
import { clearAllAfterSaleDrafts, flushAfterSaleDraftWrites } from "../src/features/afterSales/afterSaleDraftStore.ts";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";

const orderId = "80000000-0000-4000-8000-000000000029";
const fulfillmentId = "81000000-0000-4000-8000-000000000029";

const fixture = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  readEligibility: vi.fn(),
  listStagedEvidence: vi.fn(),
  messages: vi.fn(),
  evidence: vi.fn(),
  submit: vi.fn(),
  session: {
    sessionBinding: "synthetic-real-gate-after-sale-session",
    account: { accountId: "89000000-0000-4000-8000-000000000029" },
  },
}));

// NOTE: Do NOT mock ScreenFocus.tsx / useScreenRequestGate or ConsumerSheet! This test exercises the real hooks.
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request: vi.fn(), requestWithMetadata: vi.fn() } }));
vi.mock("../src/shared/ui/FigmaIcon.tsx", () => ({ FigmaIcon: () => null }));
vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({
  pickAlbumFile: vi.fn(),
  readAlbumImageBytes: vi.fn(),
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => fixture.session }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceOrder: () => ({
    state: {
      status: "content",
      data: {
        id: orderId,
        number: "OD2026121100000029",
        currency: "CNY",
        total: 0.1,
        status: "paid",
        items: [{ id: "item-29", productName: "支付退款测试商品（0.10元）", productImage: null }],
        fulfillments: [{
          id: fulfillmentId,
          orderId,
          storeId: "82000000-0000-4000-8000-000000000029",
          storeName: "测试工坊",
          status: "paid",
          subtotal: 0.1,
          trackingCarrier: null,
          trackingNumber: null,
          processingAt: null,
          shippedAt: null,
          completedAt: null,
          updatedAt: "2026-12-11T07:40:00Z",
        }],
      },
    },
    retry: vi.fn(),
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
    readEligibility: fixture.readEligibility,
    listStagedEvidence: fixture.listStagedEvidence,
    stageEvidence: vi.fn(),
    submit: fixture.submit,
    act: vi.fn(),
    messages: fixture.messages,
    evidence: fixture.evidence,
    sendMessage: vi.fn(),
    uploadEvidence: vi.fn(),
  }),
  listAccountAfterSales: vi.fn(),
}));

const disk = new Map<string, string>();
let diskReads = 0;

beforeEach(async () => {
  disk.clear();
  diskReads = 0;
  setLocalPreferenceStoreForTests({
    getItemAsync: async (key) => {
      diskReads += 1;
      return disk.get(key) ?? null;
    },
    setItemAsync: async (key, value) => { disk.set(key, value); },
    deleteItemAsync: async (key) => { disk.delete(key); },
  });
  await clearAllAfterSaleDrafts(true);
  diskReads = 0;
  fixture.get.mockReset();
  fixture.list.mockReset().mockResolvedValue({ items: [], next_cursor: null });
  fixture.readEligibility.mockReset().mockResolvedValue({
    eligible: true,
    available_amount: 0.1,
    currency: "CNY",
    reason: null,
  });
  fixture.listStagedEvidence.mockReset().mockResolvedValue([]);
  fixture.messages.mockReset().mockResolvedValue({ items: [], next_cursor: null });
  fixture.evidence.mockReset().mockResolvedValue([]);
  fixture.submit.mockReset();
});

afterEach(async () => {
  cleanup();
  await clearAllAfterSaleDrafts(true);
  setLocalPreferenceStoreForTests(null);
});

describe("AfterSalesScreen with real unmocked useScreenRequestGate (iOS freeze regression)", () => {
  it("fetches once without looping, allows selecting a reason, preserves state across focus revision, and enables submit", async () => {
    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <AfterSalesScreen orderId={orderId} onBack={() => undefined} />
      </ScreenFocusContext.Provider>,
    );

    // Wait for initial eligibility & draft hydration to settle
    expect(await screen.findByText(/最多可退 ¥0\.10/)).toBeDefined();
    await flushAfterSaleDraftWrites();
    await new Promise((r) => setTimeout(r, 80));

    // Must NOT loop requests or Keychain reads!
    expect(fixture.list).toHaveBeenCalledTimes(1);
    expect(fixture.readEligibility).toHaveBeenCalledTimes(1);
    expect(fixture.listStagedEvidence).toHaveBeenCalledTimes(1);
    expect(diskReads).toBeLessThanOrEqual(4);

    // Open reason sheet and tap "不想要了"
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByText("不想要了"));

    // Reason MUST stay selected (never wiped back to "请选择") and submit button MUST become enabled
    await waitFor(() => {
      expect(screen.getByText("不想要了")).toBeDefined();
      const submitBtn = screen.getByRole("button", { name: "提交售后申请" });
      expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
    });
    await flushAfterSaleDraftWrites();
    await new Promise((r) => setTimeout(r, 80));

    // Still zero extra HTTP storms after selecting a reason
    expect(fixture.list).toHaveBeenCalledTimes(1);
    expect(fixture.readEligibility).toHaveBeenCalledTimes(1);

    // Simulate returning from iOS photo picker / background (ScreenFocus true -> false -> true increments gate.revision)
    view.rerender(
      <ScreenFocusContext.Provider value={false}>
        <AfterSalesScreen orderId={orderId} onBack={() => undefined} />
      </ScreenFocusContext.Provider>,
    );
    view.rerender(
      <ScreenFocusContext.Provider value={true}>
        <AfterSalesScreen orderId={orderId} onBack={() => undefined} />
      </ScreenFocusContext.Provider>,
    );
    await new Promise((r) => setTimeout(r, 80));

    // Selected reason and enabled submit button MUST remain intact across focus bounce
    expect(screen.getByText("不想要了")).toBeDefined();
    const submitBtn = screen.getByRole("button", { name: "提交售后申请" }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);

    // End-to-end submit on unshipped paid order works cleanly
    const created = {
      id: "85000000-0000-4000-8000-000000000029",
      request_no: "AS20261211000029",
      order_id: orderId,
      fulfillment_id: fulfillmentId,
      request_type: "cancel_refund",
      status: "pending_merchant",
      reason: "不想要了",
      requested_amount: 0.1,
      approved_amount: null,
      currency: "CNY",
      store_name: "测试工坊",
      created_at: "2026-12-11T07:45:00Z",
      updated_at: "2026-12-11T07:45:00Z",
    };
    fixture.submit.mockResolvedValueOnce(created);
    fixture.get.mockResolvedValue(created);
    fireEvent.click(submitBtn);
    await waitFor(() => expect(fixture.submit).toHaveBeenCalledTimes(1));
    expect(fixture.submit.mock.calls[0]?.[0]).toMatchObject({
      fulfillmentId,
      requestType: "cancel_refund",
      reasonCode: "no_longer_needed",
      reason: "不想要了",
    });
    expect(await screen.findByText("售后详情")).toBeDefined();
  });

  it("does not overwrite a freshly selected reason when a slow local draft read resolves later", async () => {
    let resolveDraftRead!: (value: string | null) => void;
    let interceptedFirstDraftRead = false;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (key) => {
        if (!interceptedFirstDraftRead && key.startsWith("ido_as_draft_v1_")) {
          interceptedFirstDraftRead = true;
          return await new Promise<string | null>((resolve) => { resolveDraftRead = resolve; });
        }
        return disk.get(key) ?? null;
      },
      setItemAsync: async (key, value) => { disk.set(key, value); },
      deleteItemAsync: async (key) => { disk.delete(key); },
    });

    render(
      <ScreenFocusContext.Provider value={true}>
        <AfterSalesScreen orderId={orderId} onBack={() => undefined} />
      </ScreenFocusContext.Provider>,
    );

    expect(await screen.findByText(/最多可退 ¥0\.10/)).toBeDefined();
    // User picks a reason BEFORE the slow local draft hydration finishes
    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByText("不想要了"));
    expect(screen.getByText("不想要了")).toBeDefined();

    // Now the slow draft read completes with an empty / older draft
    resolveDraftRead(JSON.stringify({
      v: 1,
      type: "cancel_refund",
      reasonCode: "quality_issue",
      description: "",
      evidenceItems: [],
      dismissedStagedIds: [],
      pendingSubmit: null,
      updatedAt: Date.now() - 5000,
    }));
    await flushAfterSaleDraftWrites();
    await new Promise((r) => setTimeout(r, 40));

    // User's fresh selection MUST win and never be clobbered by late hydration
    expect(screen.getByText("不想要了")).toBeDefined();
    expect(screen.queryByText("质量问题")).toBeNull();
  });
});
