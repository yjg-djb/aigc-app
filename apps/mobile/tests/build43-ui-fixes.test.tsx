import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImageProps, PressableProps, ViewProps } from "react-native";

const h = vi.hoisted(() => ({
  panConfig: null as Record<string, (...args: never[]) => unknown> | null,
  pressables: [] as { label?: string; style: Record<string, unknown> }[],
  images: [] as ImageProps[],
  mutationFeedback: { status: "idle" } as Record<string, unknown>,
  execute: vi.fn(),
  retry: vi.fn(),
  paymentRequest: vi.fn(),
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
    Platform: { ...(original.Platform as object), OS: "ios" },
    PanResponder: {
    create: (config: Record<string, (...args: never[]) => unknown>) => {
      h.panConfig = config;
      return { panHandlers: {} };
    },
  },
  View: ({ children, testID, onLayout, style, collapsable }: ViewProps) => (
    <div
      data-testid={testID}
      data-collapsable={collapsable === false ? "false" : undefined}
      data-style={JSON.stringify(flatStyle(style))}
      onClick={() => onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 374, height: 414 } } } as never)}
    >
      {children}
    </div>
  ),
  Pressable: ({ children, onPress, disabled, accessibilityLabel, style, testID }: PressableProps) => {
    const resolvedStyle = flatStyle(style);
    h.pressables.push({ label: accessibilityLabel, style: resolvedStyle });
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
  Image: (props: ImageProps) => {
    h.images.push(props);
    const { source, accessibilityLabel, resizeMode, style, blurRadius } = props;
    const item = typeof source === "number" ? { uri: `bundled:${source}` } : Array.isArray(source) ? source[0] : source;
    return <img src={item?.uri} alt={accessibilityLabel ?? ""} data-resize={resizeMode} data-blur={String(blurRadius ?? "")} data-style={JSON.stringify(flatStyle(style))} />;
  },
  };
});

vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/platform/navigation/ScreenFocus", () => ({ useScreenActivity: () => true }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    operation: null,
    sessionBinding: "synthetic-build43-binding-0001",
    accountRead: { status: "ready" },
    account: { profile: { id: "10000000-0000-4000-8000-000000000043", accountStatus: "active" } },
    signIn: vi.fn(),
    verify: vi.fn(),
  }),
}));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceAddresses: () => ({ state: { status: "empty" }, retry: h.retry, authorityReceiver: {} }),
}));
vi.mock("../src/features/commerce/useCommerceMutationController.ts", () => ({
  useCommerceMutationController: () => ({
    busy: false,
    canRetrySameKey: false,
    feedback: h.mutationFeedback,
    execute: h.execute,
    reset: vi.fn(),
    retry: vi.fn(),
  }),
}));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: { request: (...args: unknown[]) => h.paymentRequest(...args), requestWithMetadata: vi.fn() } }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/app-api" } }));
vi.mock("../src/platform/payments/mainAlipayBridge.ts", () => ({
  mainAlipayBridge: {
    pay: vi.fn(),
    configuration: () => ({
      candidateId: "alipay-ios-prod-20261211-v1",
      bundleId: "com.fcztcx.mobile",
      paymentScheme: "fcztcx-alipay-pay",
      environment: "production",
    }),
  },
}));
vi.mock("../src/platform/payments/alipayPrivacy.ts", () => ({ openAlipayPrivacy: vi.fn() }));

import { CreateViewSwipe } from "../src/features/create/CreateViewSwipe.tsx";
import { StudioHeroImage } from "../src/features/studio/StudioHeroImage.tsx";
import { AddressCenterScreen } from "../src/features/commerce/AddressCenterScreen.tsx";
import { OrderPaymentStatusCard } from "../src/features/commerce/OrderPaymentStatusCard.tsx";
import { AlipayCandidateSessionProvider } from "../src/platform/payments/AlipayCandidateSessionProvider.tsx";
import type { CommerceOrder } from "../src/shared/commerce/commerceTypes.ts";

const pendingOrder: CommerceOrder = {
  id: "43000000-0000-4000-8000-000000000001",
  number: "OD202612140000000001",
  status: "pending_payment",
  paymentStatus: "unpaid",
  paymentAnomaly: null,
  subtotal: 49,
  shippingFee: 0,
  discount: 0,
  total: 49,
  currency: "CNY",
  paymentDueAt: new Date(Date.now() + 25 * 60_000).toISOString(),
  paidAt: null,
  processingAt: null,
  shippedAt: null,
  completedAt: null,
  cancelledAt: null,
  expiredAt: null,
  refundedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  address: null,
  items: [],
  fulfillments: [],
};

afterEach(() => {
  cleanup();
  h.panConfig = null;
  h.pressables = [];
  h.images = [];
  h.mutationFeedback = { status: "idle" };
  h.execute.mockReset();
  h.retry.mockReset();
  h.paymentRequest.mockReset();
});

describe("Build 43 real-device UI & interaction fixes", () => {
  it("CreateViewSwipe uses non-collapsible Fabric hit surface and steps views on horizontal swipe", () => {
    const onStep = vi.fn();
    const view = render(<CreateViewSwipe width={390} disabled={false} count={5} index={0} onStep={onStep} />);
    const swipe = view.getByTestId("create-view-swipe");
    expect(swipe.getAttribute("data-collapsable")).toBe("false");
    expect(JSON.parse(swipe.getAttribute("data-style") ?? "{}").backgroundColor).toBe("rgba(0,0,0,0.001)");
    expect(h.panConfig?.onMoveShouldSetPanResponder?.(null as never, { dx: -40, dy: 4, x0: 180, numberActiveTouches: 1 } as never)).toBe(true);
    expect(h.panConfig?.onPanResponderTerminationRequest?.()).toBe(false);
    h.panConfig?.onPanResponderRelease?.(null as never, { dx: -42, dy: 5, vx: -0.6 } as never);
    expect(onStep).toHaveBeenCalledWith(1);
    h.panConfig?.onPanResponderRelease?.(null as never, { dx: 42, dy: 3, vx: 0.5 } as never);
    expect(onStep).toHaveBeenLastCalledWith(-1);
    const responder = h.panConfig, nextStep = vi.fn();
    view.rerender(<CreateViewSwipe width={390} disabled={false} count={5} index={0} onStep={nextStep} />);
    expect(h.panConfig === responder).toBe(true);
    responder?.onPanResponderRelease?.(null as never, { dx: -42, dy: 5, vx: -0.6 } as never);
    expect(nextStep).toHaveBeenCalledWith(1);
  });

  it("StudioHeroImage renders mirrored edge-pixel extension strips instead of grey gradient haze when featherEdges is true", () => {
    const view = render(<StudioHeroImage featherEdges source={{ uri: "https://assets.example/model.webp" }} accessibilityLabel="展示模特" />);
    fireEvent.click(view.getByTestId("studio-image-stage"));
    act(() => {
      h.images.at(-1)?.onLoad?.({ nativeEvent: { source: { width: 320, height: 480 } } } as never);
    });
    const feather = view.getByTestId("studio-image-feather");
    expect(feather).toBeDefined();
    expect(feather.querySelectorAll("img")).toHaveLength(2);
    expect(feather.innerHTML).not.toContain("#EAECED");
  });

  it("AddressCenterScreen shows plain-text 新增地址 in DetailHeader, centered empty CTA, and hides empty card while editing", () => {
    h.mutationFeedback = { status: "success", message: "收货地址已创建。" };
    const view = render(<AddressCenterScreen onBack={vi.fn()} />);
    expect(view.queryByText("收货地址已创建。")).toBeNull();
    expect(view.queryByText("刷新地址")).toBeNull();
    expect(view.getByText("还没有收货地址")).toBeDefined();
    const headerAdd = view.getByRole("button", { name: "新增收货地址" });
    expect(headerAdd.textContent).toBe("新增地址");
    expect(JSON.parse(headerAdd.getAttribute("data-style") ?? "{}").backgroundColor).toBe("transparent");
    expect(view.getByRole("button", { name: "添加收货地址" })).toBeDefined();
    fireEvent.click(headerAdd);
    expect(view.queryByRole("button", { name: "新增收货地址" })).toBeNull();
    expect(view.queryByText("还没有收货地址")).toBeNull();
    expect(view.queryByText("下次下单自动优先选择")).toBeNull();
    // Returning from editor restores empty state; centered 添加收货地址 also opens the create form.
    fireEvent.click(view.getByRole("button", { name: "返回" }));
    fireEvent.click(view.getByRole("button", { name: "添加收货地址" }));
    expect(view.getByRole("textbox", { name: "收货人" })).toBeDefined();
  });

  it("OrderPaymentStatusCard compact mode avoids column flexBasis 100% arch distortion and streamlines read failure UI", async () => {
    h.paymentRequest.mockRejectedValue(Object.assign(new Error("boom"), { statusCode: 503, code: "ALIPAY_RUNTIME_UNAVAILABLE" }));
    render(
      <AlipayCandidateSessionProvider binding="synthetic-build43-binding-0001">
        <OrderPaymentStatusCard compact order={pendingOrder} onRefreshOrder={vi.fn()} />
      </AlipayCandidateSessionProvider>,
    );
    await waitFor(() => expect(screen.getByText("支付状态获取失败")).toBeDefined());
    expect(screen.queryByText("支付状态尚未确认")).toBeNull();
    expect(screen.queryByText("读取完成后显示这笔订单的支付状态。")).toBeNull();
    const payButton = screen.getByRole("button", { name: "支付宝支付" });
    const payStyle = JSON.parse(payButton.getAttribute("data-style") ?? "{}");
    expect(payStyle.height).toBe(50);
    expect(payStyle.flexBasis).toBe("auto");
    expect(payStyle.flexGrow).toBe(0);
    expect(screen.getByRole("button", { name: "重新核对支付" })).toBeDefined();
  });
});
