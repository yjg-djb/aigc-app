import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { candidate } from "../config/alipay-main-candidate.cjs";
import {
  ALIPAY_CONSENT_KEY,
  resetSessionDraftScopeStateForTests,
  notifySessionDraftScopeChanged,
  setLocalPreferenceStoreForTests,
} from "../src/platform/auth/localPreferenceStore.ts";
import { AlipayCandidateSessionProvider } from "../src/platform/payments/AlipayCandidateSessionProvider.tsx";
import { OrderPaymentStatusCard } from "../src/features/commerce/OrderPaymentStatusCard.tsx";
import { ProfileSettingsSheet } from "../src/features/profile/ProfileSettingsSheet.tsx";
import { MessageGenerationScreen } from "../src/features/messages/MessageGenerationScreen.tsx";
import { commentsMediaLayout, computeCommentMediaPreview } from "../src/features/content/commentsMediaLayout.ts";
import type { CommerceOrder } from "../src/shared/commerce/commerceTypes.ts";
import { createAlipayAppOrderSigner } from "../../../server/integrations/alipay-app-order.ts";
import { alipayInput, alipayOptions } from "../../../tests/fixtures/alipay-app.ts";

const h = vi.hoisted(() => ({
  binding: "synthetic-ui-polish-account-A-123456",
  accountId: "99000000-0000-4000-8000-000000000001",
  request: vi.fn(),
  write: vi.fn(),
  pay: vi.fn(),
  privacy: vi.fn(),
  privateResultState: { phase: "idle" as string, dataUri: null as string | null },
  privateResultLoad: vi.fn(),
}));

vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request: h.request, requestWithMetadata: h.write } }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/app-api" } }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    operation: null,
    busy: false,
    sessionBinding: h.binding,
    accountRead: { status: "ready" },
    account: { accountId: h.accountId, profile: { accountStatus: "active" } },
    signOut: vi.fn(),
    message: "",
  }),
}));
vi.mock("../src/platform/payments/mainAlipayBridge.ts", () => ({
  mainAlipayBridge: {
    pay: h.pay,
    configuration: () => ({
      candidateId: "alipay-ios-prod-20261211-v1",
      bundleId: "com.fcztcx.mobile",
      paymentScheme: "fcztcx-alipay-pay",
      environment: "production",
    }),
  },
}));
vi.mock("../src/platform/payments/alipayPrivacy.ts", () => ({ openAlipayPrivacy: h.privacy }));
vi.mock("../src/features/create/useAiPrivateResult.ts", () => ({
  useAiPrivateResult: () => ({
    canLoad: true,
    state: h.privateResultState,
    load: h.privateResultLoad,
    remove: vi.fn(),
    askRemoval: vi.fn(),
    cancelRemoval: vi.fn(),
    imageFailed: vi.fn(),
  }),
}));
vi.mock("../src/shared/ui/AppModal.tsx", () => ({
  AppModal: ({ visible, children }: { visible: boolean; children: ReactNode }) => (visible ? <div role="dialog">{children}</div> : null),
  SheetSurface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../src/shared/ui/AppIcon.tsx", () => ({ AppIcon: () => null }));
vi.mock("react-native", async original => {
  const native = await original<{ Platform: object }>();
  return { ...native, Platform: { ...native.Platform, OS: "ios" } };
});

const disk = new Map<string, string>();
const now = Date.parse("2026-12-11T10:00:00Z");
const iso = new Date(now).toISOString();
const input = { ...alipayInput(), expiresAt: new Date(now + 1800_000).toISOString() };
const order: CommerceOrder = {
  id: input.orderId,
  number: input.orderNo,
  status: "pending_payment",
  paymentStatus: "unpaid",
  total: 1199,
  subtotal: 1199,
  shippingFee: 0,
  discount: 0,
  currency: "CNY",
  note: "",
  address: null,
  items: [],
  fulfillments: [],
  trackingCarrier: null,
  trackingNumber: null,
  createdAt: iso,
  updatedAt: iso,
  paidAt: null,
  processingAt: null,
  shippedAt: null,
  completedAt: null,
  cancelledAt: null,
  refundedAt: null,
  expiredAt: null,
  paymentDueAt: input.expiresAt,
};

function setupPaymentAuthority() {
  const prepared = createAlipayAppOrderSigner({ ...alipayOptions(), ...candidate.alipay, now: () => now }).prepareIntent(input, "Synthetic physical item");
  const authority = {
    order: { id: order.id, orderNo: order.number, status: "pending_payment", paymentStatus: "unpaid", totalMinor: 119900, currency: "CNY", paymentDueAt: input.expiresAt, paymentAnomaly: null },
    attempts: [],
    hasMoreAttempts: false,
    gateway: { configured: true, providers: ["alipay"] },
  };
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/alipay-app-action")) {
      return {
        status: "ready",
        action: {
          version: 1,
          type: "alipay_app",
          localPaymentId: input.localPaymentId,
          orderId: input.orderId,
          idempotencyKey: prepared.request.idempotencyKey,
          providerPaymentId: prepared.reference.providerPaymentId,
          issuedAt: prepared.signedAt,
          expiresAt: prepared.effectiveExpiresAt,
          parameters: { orderString: prepared.orderString },
        },
      };
    }
    return authority;
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  resetSessionDraftScopeStateForTests();
  disk.clear();
  setLocalPreferenceStoreForTests({
    getItemAsync: async key => disk.get(key) ?? null,
    setItemAsync: async (key, value) => { disk.set(key, value); },
    deleteItemAsync: async key => { disk.delete(key); },
  });
  h.binding = "synthetic-ui-polish-account-A-123456";
  h.accountId = "99000000-0000-4000-8000-000000000001";
  h.request.mockReset();
  h.write.mockReset();
  h.pay.mockReset();
  h.privacy.mockReset().mockResolvedValue(undefined);
  h.privateResultState = { phase: "idle", dataUri: null };
  h.privateResultLoad.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setLocalPreferenceStoreForTests(null);
});

describe("v1.0 UI & UX polish regressions", () => {
  it("ProfileSettingsSheet shows color-coded real-name status without L1 or AI quota copy", () => {
    const onClose = vi.fn();
    const onRealName = vi.fn();
    const view = render(
      <ProfileSettingsSheet
        visible
        reducedMotion
        maxHeight={700}
        accountCard={<span>账号卡片</span>}
        preferences={null}
        realNameStatus="unverified"
        onClose={onClose}
        onAccount={vi.fn()}
        onRealName={onRealName}
        onAddresses={vi.fn()}
        onMessages={vi.fn()}
      />,
    );
    expect(view.getByText("实名认证")).toBeDefined();
    expect(view.getByText("未认证")).toBeDefined();
    expect(view.queryByText(/L1|L2|AI 额度/)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "实名认证，未认证" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onRealName).toHaveBeenCalledOnce();
  });

  it("Cashier checkbox triggers zero payment.read jolt, remembers consent per account, and clears on sign-out", async () => {
    setupPaymentAuthority();
    const first = render(
      <AlipayCandidateSessionProvider key={h.binding} binding={h.binding}>
        <OrderPaymentStatusCard compact order={order} onRefreshOrder={() => undefined} />
      </AlipayCandidateSessionProvider>,
    );
    await waitFor(() => expect(screen.getByText("支付方式")).toBeDefined());
    await waitFor(() => expect(h.request).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/安全快捷/)).toBeNull();
    expect(screen.queryByText(/点击直接支付/)).toBeNull();

    // Toggling consent MUST NOT trigger another payment.read() network jolt
    fireEvent.click(screen.getByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" }));
    const payBtn = screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement;
    await waitFor(() => expect(payBtn.disabled).toBe(false));
    expect(h.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(disk.has(ALIPAY_CONSENT_KEY)).toBe(true));
    first.unmount();

    // Repeat visit for the SAME account hydrates remembered consent cleanly without a checkbox
    const second = render(
      <AlipayCandidateSessionProvider key={`${h.binding}:repeat`} binding={h.binding}>
        <OrderPaymentStatusCard compact order={order} onRefreshOrder={() => undefined} />
      </AlipayCandidateSessionProvider>,
    );
    await waitFor(() => expect(screen.getByText("已同意")).toBeDefined());
    expect(screen.queryByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" })).toBeNull();
    expect(screen.queryByText(/点击直接支付/)).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement).disabled).toBe(false));
    second.unmount();

    // Sign-out clears persisted consent so next login requires fresh explicit consent
    await act(async () => { await notifySessionDraftScopeChanged(null); });
    expect(disk.has(ALIPAY_CONSENT_KEY)).toBe(false);
    render(
      <AlipayCandidateSessionProvider key={`${h.binding}:after-logout`} binding={h.binding}>
        <OrderPaymentStatusCard compact order={order} onRefreshOrder={() => undefined} />
      </AlipayCandidateSessionProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" })).toBeDefined());
    expect((screen.getByRole("button", { name: "支付宝支付" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("removes an in-flight consent write before the next login can restore it", async () => {
    await notifySessionDraftScopeChanged(`account:${h.accountId}`);
    let finishWrite!: () => void;
    setLocalPreferenceStoreForTests({
      getItemAsync: async key => disk.get(key) ?? null,
      setItemAsync: async (key, value) => {
        await new Promise<void>(resolve => { finishWrite = resolve; });
        disk.set(key, value);
      },
      deleteItemAsync: async key => { disk.delete(key); },
    });
    const mount = () => render(<AlipayCandidateSessionProvider binding={h.binding}>
      <OrderPaymentStatusCard compact order={order} onRefreshOrder={vi.fn()} />
    </AlipayCandidateSessionProvider>);
    const first = mount();
    fireEvent.click(await screen.findByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" }));
    await waitFor(() => expect(finishWrite).toBeTypeOf("function"));
    first.unmount();
    const logout = notifySessionDraftScopeChanged(null);
    finishWrite();
    await logout;
    await notifySessionDraftScopeChanged(`account:${h.accountId}`);
    mount();
    expect(await screen.findByRole("button", { name: "我已阅读并同意支付宝支付服务隐私说明。" })).toBeDefined();
    expect(disk.has(ALIPAY_CONSENT_KEY)).toBe(false);
  });

  it("MessageGenerationScreen auto-loads on mount and routes to creation drafts (never wrong My Works)", async () => {
    const onOpenDrafts = vi.fn();
    h.privateResultState = { phase: "idle", dataUri: null };
    const view = render(
      <MessageGenerationScreen
        id="99000000-0000-4000-8000-000000000099"
        binding={h.binding}
        onBack={vi.fn()}
        onOpenCreationDrafts={onOpenDrafts}
      />,
    );
    await waitFor(() => expect(h.privateResultLoad).toHaveBeenCalledTimes(1));

    // Ready state shows preview + AI badge + accurate Creation Drafts button
    h.privateResultState = { phase: "ready", dataUri: "data:image/png;base64,iVBORw0KGgo=" };
    view.rerender(
      <MessageGenerationScreen
        id="99000000-0000-4000-8000-000000000099"
        binding={h.binding}
        onBack={vi.fn()}
        onOpenCreationDrafts={onOpenDrafts}
      />,
    );
    expect(screen.getByText("AI 生成内容")).toBeDefined();
    expect(screen.queryByText(/我的作品/)).toBeTruthy(); // explanation text clarifies confirmation saves to My Works
    expect(screen.queryByRole("button", { name: /我的作品/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "前往创作草稿继续确认" }));
    expect(onOpenDrafts).toHaveBeenCalledTimes(1);

    // Expired/unavailable state shows friendly expiry copy + Creation Drafts button
    h.privateResultState = { phase: "unavailable", dataUri: null };
    view.rerender(
      <MessageGenerationScreen
        id="99000000-0000-4000-8000-000000000099"
        binding={h.binding}
        onBack={vi.fn()}
        onOpenCreationDrafts={onOpenDrafts}
      />,
    );
    expect(screen.getByText("临时预览已过期")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "前往创作草稿" }));
    expect(onOpenDrafts).toHaveBeenCalledTimes(2);
  });

  it("commentsMediaLayout leaves 44% top space and scales contain product media cleanly like Douyin", () => {
    const window = { width: 393, height: 852, scale: 3, fontScale: 1 };
    const layout = commentsMediaLayout(window);
    expect(layout.roomy).toBe(true);
    expect(layout.sheetHeight).toBeCloseTo(852 * 0.56, 2);
    const productPreview = computeCommentMediaPreview({
      windowWidth: 393,
      mediaFrame: { x: 0, y: 59, width: 393, height: 700 },
      coverTop: layout.coverTop,
      containMedia: true,
    });
    expect(productPreview.shrink).toBeGreaterThanOrEqual(0.65);
    const videoPreview = computeCommentMediaPreview({
      windowWidth: 393,
      mediaFrame: { x: 0, y: 59, width: 393, height: 700 },
      coverTop: layout.coverTop,
      containMedia: false,
    });
    expect(videoPreview.shrink).toBeGreaterThanOrEqual(0.44);
  });
});
