import { StrictMode, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PressableProps, ViewProps } from "react-native";

const h = vi.hoisted(() => ({
  turboGet: vi.fn() as ReturnType<typeof vi.fn>,
  nativeClipboardSetString: undefined as undefined | ((value: string) => void),
  includeTurbo: false,
  includeNativeModules: false,
  toastShow: vi.fn(),
  order: null as Record<string, unknown> | null,
  orderRetry: vi.fn(),
  addresses: [] as Record<string, unknown>[],
  addressExecute: vi.fn(),
  addressRetry: vi.fn(),
  msgContext: vi.fn(),
  msgOpen: vi.fn(),
  msgConversation: vi.fn(),
  msgRefresh: vi.fn(),
  msgActive: true,
  msgRevision: 0,
}));

function flatStyle(value: unknown): Record<string, unknown> {
  if (typeof value === "function") return flatStyle(value({ pressed: false }));
  return Array.isArray(value)
    ? Object.assign({}, ...value.map(flatStyle))
    : value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
}

vi.mock("react-native", async importOriginal => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    get TurboModuleRegistry() {
      return h.includeTurbo ? { get: (...args: unknown[]) => h.turboGet(...args) } : undefined;
    },
    get NativeModules() {
      return h.includeNativeModules
        ? { Clipboard: h.nativeClipboardSetString ? { setString: h.nativeClipboardSetString } : undefined }
        : undefined;
    },
    View: ({ children, testID, style }: ViewProps) => (
      <div data-testid={testID} data-style={JSON.stringify(flatStyle(style))}>
        {children}
      </div>
    ),
    Pressable: ({ children, onPress, disabled, accessibilityLabel, style, testID }: PressableProps) => {
      const resolvedStyle = flatStyle(style);
      return (
        <button
          data-testid={testID}
          data-style={JSON.stringify(resolvedStyle)}
          aria-label={accessibilityLabel}
          disabled={Boolean(disabled)}
          onClick={onPress as never}
        >
          {typeof children === "function" ? children({ pressed: false } as never) : children}
        </button>
      );
    },
  };
});

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    operation: null,
    sessionBinding: "synthetic-ws1-binding-0001",
    accountRead: { status: "ready" },
    account: { profile: { id: "u-ws1", accountStatus: "active" } },
    signIn: vi.fn(),
    verify: vi.fn(),
  }),
}));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({
  useScreenRequestGate: () => ({ active: false, revision: 0, client: {}, isActive: () => false }),
}));
vi.mock("../src/shared/ui/toastContext.ts", () => ({
  useToast: () => ({ show: h.toastShow, hide: vi.fn() }),
}));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceOrder: () => ({ state: { status: "content", data: h.order }, retry: h.orderRetry }),
  useCommerceAddresses: () => ({
    state: h.addresses.length ? { status: "content", data: h.addresses } : { status: "empty" },
    retry: h.addressRetry,
    authorityReceiver: {},
  }),
}));
vi.mock("../src/features/commerce/useCommerceMutationController.ts", () => ({
  useCommerceMutationController: () => ({
    busy: false,
    canRetrySameKey: false,
    feedback: { status: "idle" },
    execute: h.addressExecute,
    reset: vi.fn(),
    retry: vi.fn(),
  }),
}));
vi.mock("../src/features/commerce/OrderPaymentStatusCard.tsx", () => ({ OrderPaymentStatusCard: () => null }));
vi.mock("../src/shared/ui/AppModal", async original => ({
  ...await original<object>(),
  AppModal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => (visible ? <section role="dialog">{children}</section> : null),
}));
vi.mock("../src/features/messages/MessageCenterProvider.tsx", () => {
  const center = { binding: "synthetic-ws1-binding-0001", refresh: (...args: unknown[]) => h.msgRefresh(...args) };
  const repository = {
    context: (...args: unknown[]) => h.msgContext(...args),
    open: (...args: unknown[]) => h.msgOpen(...args),
    conversation: (...args: unknown[]) => h.msgConversation(...args),
  };
  return {
    useMessageAccess: () => ({
      active: h.msgActive,
      revision: h.msgRevision,
      center,
      repository,
    }),
  };
});
vi.mock("../src/shared/ui/OutlineIcon.tsx", () => ({
  OutlineIcon: ({ name, size }: { name: string; size?: number }) => <span data-icon={name} data-size={size} />,
}));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: () => null }));

import { copyPlainText } from "../src/shared/platform/copyPlainText.ts";
import { OrderDetailScreen } from "../src/features/commerce/OrderDetailScreen.tsx";
import { AddressCenterScreen } from "../src/features/commerce/AddressCenterScreen.tsx";
import { MessageContextScreen } from "../src/features/messages/MessageContextScreen.tsx";

const stampA = "2026-12-20T08:00:00.000Z";
const stampB = "2026-12-20T09:15:00.000Z";
const stampC = "2026-12-20T10:30:00.000Z";

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "80000000-0000-4000-8000-000000000091",
    number: "OD202612200000000091",
    status: "paid",
    paymentStatus: "paid",
    subtotal: 299,
    shippingFee: 0,
    discount: 0,
    total: 299,
    currency: "CNY",
    note: "",
    address: null,
    items: [],
    fulfillments: [],
    trackingCarrier: null,
    trackingNumber: null,
    createdAt: stampA,
    updatedAt: stampC,
    paidAt: stampB,
    processingAt: stampB,
    shippedAt: null,
    completedAt: null,
    cancelledAt: null,
    refundedAt: null,
    paymentDueAt: stampC,
    expiredAt: null,
    ...overrides,
  };
}

let originalClipboard: unknown;

beforeEach(() => {
  vi.clearAllMocks();
  h.includeTurbo = false;
  h.includeNativeModules = false;
  h.nativeClipboardSetString = undefined;
  h.turboGet.mockReset();
  h.order = makeOrder();
  h.addresses = [];
  h.addressExecute.mockResolvedValue("success");
  h.msgActive = true;
  h.msgRevision = 0;
  h.msgRefresh.mockResolvedValue(true);
  h.msgConversation.mockResolvedValue({ id: "conv-1" });
  originalClipboard = (globalThis.navigator as { clipboard?: unknown } | undefined)?.clipboard;
  Object.defineProperty(globalThis.navigator, "clipboard", { value: undefined, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(globalThis.navigator, "clipboard", { value: originalClipboard, configurable: true, writable: true });
});

describe("copyPlainText", () => {
  it("uses TurboModuleRegistry Clipboard first, then NativeModules, then Web Clipboard, and never throws", async () => {
    const turboSet = vi.fn();
    h.includeTurbo = true;
    h.turboGet.mockReturnValue({ setString: turboSet });
    expect(await copyPlainText("OD-TURBO")).toBe(true);
    expect(h.turboGet).toHaveBeenCalledWith("Clipboard");
    expect(turboSet).toHaveBeenCalledWith("OD-TURBO");

    // Turbo throws -> falls back to NativeModules.Clipboard
    const legacySet = vi.fn();
    h.turboGet.mockImplementation(() => { throw new Error("turbo unavailable"); });
    h.includeNativeModules = true;
    h.nativeClipboardSetString = legacySet;
    expect(await copyPlainText("OD-NATIVE")).toBe(true);
    expect(legacySet).toHaveBeenCalledWith("OD-NATIVE");

    // Both native clipboards absent -> falls back to navigator.clipboard.writeText
    h.includeTurbo = false;
    h.includeNativeModules = false;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText }, configurable: true, writable: true });
    expect(await copyPlainText("OD-WEB")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("OD-WEB");

    // Web clipboard rejects -> returns false without throwing
    writeText.mockRejectedValueOnce(new Error("denied"));
    expect(await copyPlainText("OD-FAIL")).toBe(false);

    // Everything absent -> returns false without throwing
    Object.defineProperty(globalThis.navigator, "clipboard", { value: undefined, configurable: true, writable: true });
    expect(await copyPlainText("OD-NONE")).toBe(false);
  });
});

describe("OrderDetailScreen minimalist icons, copyable order number, and stripped meta", () => {
  it("renders 20pt icon-only header buttons without visible text labels and copies order number with toast feedback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText }, configurable: true, writable: true });
    const onContact = vi.fn();
    const view = render(<OrderDetailScreen orderId="o-1" onAfterSales={vi.fn()} onContact={onContact} onBack={vi.fn()} />);

    const csBtn = view.getByRole("button", { name: "联系商家" });
    const refreshBtn = view.getByRole("button", { name: "刷新订单" });
    expect(csBtn.textContent).toBe("");
    expect(refreshBtn.textContent).toBe("");
    expect(csBtn.querySelector('[data-icon="messageSquare"]')?.getAttribute("data-size")).toBe("20");
    expect(refreshBtn.querySelector('[data-icon="repeat"]')?.getAttribute("data-size")).toBe("20");

    fireEvent.click(view.getByRole("button", { name: "复制订单编号" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("OD202612200000000091"));
    expect(h.toastShow).toHaveBeenCalledWith("已复制订单编号", "success");

    // Unavailable clipboard shows fallback toast
    h.toastShow.mockClear();
    Object.defineProperty(globalThis.navigator, "clipboard", { value: undefined, configurable: true, writable: true });
    fireEvent.click(view.getByRole("button", { name: "复制订单编号" }));
    await waitFor(() => expect(h.toastShow).toHaveBeenCalledWith("请长按订单编号复制", "warn"));
  });

  it.each([
    ["pending_payment", { status: "pending_payment", paymentStatus: "unpaid", paidAt: null, paymentDueAt: stampC }, false, null],
    ["paid", { status: "paid", paymentStatus: "paid", paidAt: stampB }, true, "付款时间"],
    ["processing", { status: "processing", paymentStatus: "paid", paidAt: stampB, processingAt: stampC }, true, "付款时间"],
    ["shipped", { status: "shipped", paymentStatus: "paid", paidAt: stampB, shippedAt: stampC }, true, "发货时间"],
    ["completed", { status: "completed", paymentStatus: "paid", paidAt: stampB, shippedAt: stampB, completedAt: stampC }, true, "完成时间"],
    ["refunded", { status: "refunded", paymentStatus: "refunded", paidAt: stampB, refundedAt: stampC }, true, "退款时间"],
    ["cancelled", { status: "cancelled", paymentStatus: "unpaid", paidAt: null, cancelledAt: stampC, expiredAt: stampC }, false, "关闭时间"],
  ] as const)("renders only clean meta rows and at most 1 milestone for %s orders", (_name, overrides, expectPaymentMethod, expectedMilestone) => {
    h.order = makeOrder(overrides);
    render(<OrderDetailScreen orderId="o-meta" onAfterSales={vi.fn()} onBack={vi.fn()} />);

    expect(screen.getByText("订单编号")).toBeDefined();
    expect(screen.getByText("下单时间")).toBeDefined();
    expect(screen.queryByText(/展开更多信息|收起更多信息/u)).toBeNull();
    expect(screen.queryByText("待支付截止")).toBeNull();
    expect(screen.queryByText("最近更新")).toBeNull();
    expect(screen.queryByText("取消时间")).toBeNull();
    expect(screen.queryByText("超时关闭")).toBeNull();
    expect(screen.queryByText("未支付")).toBeNull();

    if (expectPaymentMethod) {
      expect(screen.getByText("支付方式").parentElement?.textContent).toContain("支付宝");
    } else {
      expect(screen.queryByText("支付方式")).toBeNull();
    }

    const allMilestoneLabels = ["付款时间", "发货时间", "完成时间", "退款时间", "关闭时间"];
    for (const label of allMilestoneLabels) {
      if (label === expectedMilestone) expect(screen.getByText(label)).toBeDefined();
      else expect(screen.queryByText(label)).toBeNull();
    }
  });
});

describe("AddressCenterScreen Scheme A 4-corner card & plain-text header action", () => {
  it("renders recipient + phone on first row, monochrome default badge, plain-text 编辑/删除, and right-aligned delete confirm", () => {
    h.addresses = [
      {
        id: "addr-1",
        recipient: "林雪",
        phone: "13800138000",
        province: "浙江省",
        city: "杭州市",
        district: "西湖区",
        detail: "文三路 88 号",
        isDefault: true,
        createdAt: stampA,
        updatedAt: stampA,
      },
      {
        id: "addr-2",
        recipient: "陈晨",
        phone: "13900139000",
        province: "上海市",
        city: "上海市",
        district: "静安区",
        detail: "南京西路 100 号",
        isDefault: false,
        createdAt: stampA,
        updatedAt: stampA,
      },
    ];
    const view = render(<AddressCenterScreen onBack={vi.fn()} />);

    const headerAdd = view.getByRole("button", { name: "新增收货地址" });
    expect(headerAdd.textContent).toBe("新增地址");
    expect(JSON.parse(headerAdd.getAttribute("data-style") ?? "{}").backgroundColor).toBe("transparent");

    // First card has recipient and phone inside the same identity row container + monochrome 默认 badge
    const recipientNode = view.getByText("林雪");
    const phoneNode = view.getByText("13800138000");
    expect(recipientNode.parentElement).toBe(phoneNode.parentElement);
    expect(view.getAllByText("默认")).toHaveLength(1);

    // Plain-text 编辑 & 删除 buttons have transparent background (no gray box)
    const editBtn = view.getByRole("button", { name: "编辑林雪的收货地址" });
    const deleteBtn = view.getByRole("button", { name: "删除林雪的收货地址" });
    expect(JSON.parse(editBtn.getAttribute("data-style") ?? "{}").backgroundColor).toBe("transparent");
    expect(JSON.parse(deleteBtn.getAttribute("data-style") ?? "{}").backgroundColor).toBe("transparent");

    // Clicking 删除 shows right-aligned 取消 + 确认删除 while keeping 编辑 button in place
    fireEvent.click(deleteBtn);
    expect(view.getByRole("button", { name: "编辑林雪的收货地址" })).toBeDefined();
    expect(view.getByRole("button", { name: "取消" })).toBeDefined();
    expect(view.getByRole("button", { name: "确认删除林雪的收货地址" })).toBeDefined();

    fireEvent.click(view.getByRole("button", { name: "取消" }));
    expect(view.queryByRole("button", { name: "确认删除林雪的收货地址" })).toBeNull();
    expect(view.getByRole("button", { name: "删除林雪的收货地址" })).toBeDefined();
  });
});

describe("MessageContextScreen direct customer service autoStartChat", () => {
  const orderTarget = { kind: "order" as const, id: "80000000-0000-4000-8000-000000000091" };

  it("skips intermediate context UI and auto-opens chat once under StrictMode when 1 contact resolves", async () => {
    const onConversation = vi.fn();
    h.msgContext.mockResolvedValue({
      target: orderTarget,
      title: "订单 OD202612200000000091",
      imageUrl: null,
      contacts: [{ id: "merchant-1", name: "店铺管理员", role: "merchant" }],
    });
    h.msgOpen.mockResolvedValue({ id: "conv-direct-1" });

    render(
      <StrictMode>
        <MessageContextScreen
          target={orderTarget}
          autoStartChat
          onBack={vi.fn()}
          onOpen={vi.fn()}
          onConversation={onConversation}
        />
      </StrictMode>,
    );

    expect(screen.getByText("联系客服")).toBeDefined();
    expect(screen.queryByText("查看关联内容")).toBeNull();
    expect(screen.queryByText("查看订单")).toBeNull();
    expect(screen.queryByText("正在接入客服…")).toBeNull();

    await waitFor(() => expect(onConversation).toHaveBeenCalledExactlyOnceWith("conv-direct-1"));
    expect(h.msgOpen).toHaveBeenCalledTimes(1);
    expect(h.msgOpen).toHaveBeenCalledWith(orderTarget, "merchant-1", expect.any(String), undefined);
    expect(screen.queryByText("查看订单")).toBeNull();
    expect(screen.queryByText("与店铺管理员沟通")).toBeNull();
  });

  it("shows subtle 正在接入客服… only after 250ms delay while waiting", async () => {
    vi.useFakeTimers();
    let resolveContext!: (value: unknown) => void;
    h.msgContext.mockImplementation(() => new Promise(resolve => { resolveContext = resolve; }));

    render(
      <MessageContextScreen
        target={orderTarget}
        autoStartChat
        onBack={vi.fn()}
        onOpen={vi.fn()}
        onConversation={vi.fn()}
      />,
    );

    expect(screen.queryByText("正在接入客服…")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(249); });
    expect(screen.queryByText("正在接入客服…")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2); });
    expect(screen.getByText("正在接入客服…")).toBeDefined();

    // Resolve with 0 contacts -> cleanly falls back to fallback UI
    await act(async () => {
      resolveContext({ target: orderTarget, title: "订单 OD-0", imageUrl: null, contacts: [] });
      await Promise.resolve();
    });
    expect(screen.queryByText("正在接入客服…")).toBeNull();
    expect(screen.getByText(/暂无可在线沟通的联系人/u)).toBeDefined();
  });

  it("falls back to contact picker when >1 contacts exist, and falls back with retry when openChat fails", async () => {
    h.msgContext.mockResolvedValue({
      target: orderTarget,
      title: "多店订单",
      imageUrl: null,
      contacts: [
        { id: "m-1", name: "甲店客服", role: "merchant" },
        { id: "m-2", name: "乙店客服", role: "merchant" },
      ],
    });
    const onConversation = vi.fn();
    const view = render(
      <MessageContextScreen
        target={orderTarget}
        autoStartChat
        onBack={vi.fn()}
        onOpen={vi.fn()}
        onConversation={onConversation}
      />,
    );

    await waitFor(() => expect(view.getByRole("button", { name: "与甲店客服沟通" })).toBeDefined());
    expect(view.getByRole("button", { name: "与乙店客服沟通" })).toBeDefined();
    expect(h.msgOpen).not.toHaveBeenCalled();

    cleanup();
    h.msgContext.mockResolvedValue({
      target: orderTarget,
      title: "单店订单",
      imageUrl: null,
      contacts: [{ id: "m-err", name: "雪线客服", role: "merchant" }],
    });
    h.msgOpen
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ id: "conv-retried" });

    render(
      <MessageContextScreen
        target={orderTarget}
        autoStartChat
        onBack={vi.fn()}
        onOpen={vi.fn()}
        onConversation={onConversation}
      />,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "重试" })).toBeDefined());
    expect(onConversation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(onConversation).toHaveBeenCalledExactlyOnceWith("conv-retried"));

    // Context query failure -> shows retry button; retrying succeeds and auto-opens single contact
    cleanup();
    const onConvAfterQueryRetry = vi.fn();
    h.msgContext
      .mockRejectedValueOnce(new Error("context network drop"))
      .mockResolvedValueOnce({
        target: orderTarget,
        title: "重试恢复订单",
        imageUrl: null,
        contacts: [{ id: "m-recovered", name: "雪线客服", role: "merchant" }],
      });
    h.msgOpen.mockResolvedValueOnce({ id: "conv-query-retried" });

    render(
      <MessageContextScreen
        target={orderTarget}
        autoStartChat
        onBack={vi.fn()}
        onOpen={vi.fn()}
        onConversation={onConvAfterQueryRetry}
      />,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "重试" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(onConvAfterQueryRetry).toHaveBeenCalledExactlyOnceWith("conv-query-retried"));
  });

  it("keeps standard 查看关联内容 view without auto-opening when autoStartChat is false/omitted", async () => {
    const onConversation = vi.fn();
    h.msgContext.mockResolvedValue({
      target: orderTarget,
      title: "通知关联订单",
      imageUrl: null,
      contacts: [{ id: "m-1", name: "店铺管理员", role: "merchant" }],
    });
    render(
      <MessageContextScreen
        target={orderTarget}
        onBack={vi.fn()}
        onOpen={vi.fn()}
        onConversation={onConversation}
      />,
    );

    expect(screen.getByText("查看关联内容")).toBeDefined();
    await waitFor(() => expect(screen.getByRole("button", { name: "与店铺管理员沟通" })).toBeDefined());
    expect(h.msgOpen).not.toHaveBeenCalled();
    expect(onConversation).not.toHaveBeenCalled();
  });
});
