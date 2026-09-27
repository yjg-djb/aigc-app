import { createElement, useContext, useState, type ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nativeEvents, emitKeyboard, Keyboard, keyboardListeners } from "./native-test-boundary";
import type { useMobileSession } from "../src/platform/auth/MobileSessionProvider";
vi.mock("../src/platform/payments/mainAlipayBridge.ts", () => ({ mainAlipayBridge: null }));

type SessionFixture = ReturnType<typeof useMobileSession>;
const harness = vi.hoisted(() => {
  const unexpectedSessionAction = async (): Promise<never> => { throw new Error("Navigation fixture must not execute session actions"); };
  function createSession(status: SessionFixture["status"], sessionBinding: string | null): SessionFixture {
    return {
      status, sessionBinding, operation: null, busy: false, expiresAt: null, requestId: null, traceId: null,
      message: "Synthetic navigation session",
      accountRead: status === "authenticated" ? { status: "ready" } : {
        status: "authentication-required", code: "AUTHENTICATION_REQUIRED", message: "Synthetic sign-in required", retryable: false, traceId: null,
      },
      account: status === "authenticated" ? {
        profile: { displayName: sessionBinding ?? "Synthetic account", bio: null, avatarUrl: null, version: 1, accountStatus: "active", updatedAt: null },
        preferences: { autoSaveCreations: false, publishPublicByDefault: false, personalizedRecommendations: false,
          analyticsConsent: false, discoverableProfile: false, version: 1, updatedAt: null },
        exportCount: 0, hasDeletionRequest: false, exports: [], deletion: null,
      } : null,
      signIn: unexpectedSessionAction, signOut: unexpectedSessionAction, verify: unexpectedSessionAction,
      refresh: unexpectedSessionAction, updateProfile: unexpectedSessionAction, updatePreferences: unexpectedSessionAction,
    };
  }
  return {
    os: "ios",
    createSession,
    session: createSession("signed-out", null),
    props: {} as Record<string, Record<string, unknown>>,
    data: new Map<string, string>(),
    writeGate: null as Promise<void> | null,
    consumeGate: null as Promise<void> | null,
    readCount: 0,
    gateAt: 0,
  };
});
function stub(name: string) { return (props: Record<string, unknown>) => {
  const [draft, setDraft] = useState("");
  harness.props[name] = { ...props, focused: useContext(ScreenFocusContext), draft, setDraft };
  return createElement("div", { "data-screen": name });
}; }
vi.mock("react-native", async original => ({
  ...await original<object>(),
  Platform: { get OS() { return harness.os; }, select: <T,>(values: { ios?: T; android?: T; default?: T }) => (harness.os === "ios" ? values.ios : values.android) ?? values.default },
  KeyboardAvoidingView: ({ children, ...props }: { children?: ReactNode; [key: string]: unknown }) => {
    harness.props.keyboardAvoidance = props;
    return children;
  },
}));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({
  MobileSessionProvider: ({ children }: { children: ReactNode }) => children,
  useMobileSession: () => harness.session,
}));
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  isAvailableAsync: async () => true,
  getItemAsync: async (key: string) => {
    harness.readCount++;
    if (harness.readCount === harness.gateAt) await harness.consumeGate;
    return harness.data.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => { await harness.writeGate; harness.data.set(key, value); },
  deleteItemAsync: async (key: string) => { harness.data.delete(key); },
}));
vi.mock("../src/shared/api/mobileApi", () => ({ registerPrivateImageTransport: () => undefined,
  mobileApi: { request() { throw new Error("Navigation test must not request payment"); }, requestWithMetadata() { throw new Error("Navigation test must not create payment"); } } }));
vi.mock("../src/platform/network/privateImageFetch", () => ({ privateImageFetch: () => undefined }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/features/create/CreateScreen", () => ({ CreateScreen: stub("create") }));
vi.mock("../src/features/account/AccountCenterScreen", () => ({ AccountCenterScreen: stub("account") }));
vi.mock("../src/features/account/SignInPanel", () => ({ SignInPanel: stub("login") }));
vi.mock("../src/features/afterSales/AfterSalesScreen", () => ({ AfterSalesScreen: stub("afterSales") }));
vi.mock("../src/features/commerce/CommerceFlowScreen", () => ({ CommerceFlowScreen: stub("commerce") }));
vi.mock("../src/features/commerce/AddressCenterScreen", () => ({ AddressCenterScreen: stub("addresses") }));
vi.mock("../src/features/content/CreatorDetailScreen", () => ({ initialCreatorDetailState: { selected: false } }));
vi.mock("../src/features/content/ContentFlowScreen", () => ({ ContentFlowScreen: stub("content") }));
vi.mock("../src/features/content/PublicContentDetailScreen", () => ({ PublicContentDetailScreen: stub("publicContent") }));
vi.mock("../src/features/publication/ContentPublishingScreen", () => ({ ContentPublishingScreen: stub("publishing") }));
vi.mock("../src/features/creation/CreationFlowScreen", () => ({ CreationFlowScreen: stub("creation") }));
vi.mock("../src/features/discover/DiscoverScreen", () => ({ DiscoverScreen: stub("discover") }));
vi.mock("../src/features/history/ViewingHistoryScreen", () => ({ initialViewingHistoryState: {}, ViewingHistoryScreen: stub("history") }));
vi.mock("../src/features/market/MarketScreen", () => ({ MarketScreen: stub("market") }));
vi.mock("../src/features/market/PublicProductDetailScreen", () => ({ PublicProductDetailScreen: stub("product") }));
vi.mock("../src/features/market/StoreDetailScreen", () => ({ StoreDetailScreen: stub("store") }));
vi.mock("../src/features/orders/OrderCenterScreen", () => ({ OrderCenterScreen: stub("orders") }));
vi.mock("../src/features/profile/ProfileScreen", () => ({ ProfileScreen: stub("profile") }));
vi.mock("../src/features/profile/ProfileDestinations", () => ({ ProfileDestinations: stub("profileDestination") }));
vi.mock("../src/features/studio/StudioScreen", () => ({ StudioScreen: stub("studio") }));
vi.mock("../src/shared/ui/BottomEntryBar", () => ({ BottomEntryBar: stub("bar") }));
vi.mock("../src/shared/ui/AppSafeArea", () => ({ AppSafeArea: ({ children, ...props }: { children: ReactNode; bottomBackgroundColor: string }) => {
  harness.props.safeArea = props;
  return children;
} }));
vi.mock("../src/shared/ui/NavigationStatusNotice", () => ({ NavigationStatusNotice: stub("notice") }));

import App from "../App";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
const accountA = "synthetic-session-account-A";
const accountB = "synthetic-session-account-B";
const order = "80000000-0000-4000-8000-000000000023";
const orderUrl = `fcztcx://app/order/${order}`;
const flush = async () => { await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); };
function invoke(screen: string, name: string, ...args: unknown[]) {
  act(() => { (harness.props[screen]![name] as (...args: unknown[]) => void)(...args); });
}
async function link(url: string) { act(() => { nativeEvents.url?.({ url }); }); await flush(); }
beforeEach(() => {
  harness.os = "ios";
  harness.session = harness.createSession("signed-out", null);
  harness.props = {}; harness.data.clear(); harness.writeGate = null; harness.consumeGate = null;
  harness.readCount = 0; harness.gateAt = 0;
  nativeEvents.initialUrl = null;
  Keyboard.visible = false;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("retains opened creation/display workspaces across tabs, pauses their focus and clears both on account change", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush();
  expect(harness.props.create).toBeUndefined(); expect(harness.props.studio).toBeUndefined();
  invoke("bar", "onSelect", "create"); invoke("create", "setDraft", "尚未发送的创作描述");
  const creation = view.container.querySelector('[data-screen="create"]');
  invoke("bar", "onSelect", "studio"); invoke("studio", "setDraft", "我的收藏：上衣和长裤");
  const studio = view.container.querySelector('[data-screen="studio"]');
  expect(harness.props.create?.focused).toBe(false); expect(harness.props.studio?.focused).toBe(true);
  expect(creation?.closest('[data-hidden="true"]')).not.toBeNull();
  invoke("bar", "onSelect", "market");
  expect(harness.props.create?.focused).toBe(false); expect(harness.props.studio?.focused).toBe(false);
  invoke("bar", "onSelect", "create");
  expect(view.container.querySelector('[data-screen="create"]')).toBe(creation);
  expect(harness.props.create?.draft).toBe("尚未发送的创作描述");
  invoke("create", "onOpenAccount"); expect(harness.props.create?.focused).toBe(false);
  invoke("account", "onBack"); expect(harness.props.create?.focused).toBe(true);
  invoke("bar", "onSelect", "studio");
  expect(view.container.querySelector('[data-screen="studio"]')).toBe(studio);
  expect(harness.props.studio?.draft).toBe("我的收藏：上衣和长裤");
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="create"]')).toBeNull();
  expect(view.container.querySelector('[data-screen="studio"]')).toBeNull();
  invoke("bar", "onSelect", "create"); expect(harness.props.create?.draft).toBe("");
  invoke("bar", "onSelect", "studio"); expect(harness.props.studio?.draft).toBe("");
});

it.each([
  { windowHeight: 844, top: 59, bottom: 34, keyboardHeight: 346 },
  { windowHeight: 896, top: 62, bottom: 34, keyboardHeight: 301 },
  { windowHeight: 667, top: 20, bottom: 0, keyboardHeight: 260 },
  { windowHeight: 390, top: 0, bottom: 21, keyboardHeight: 210 },
])("keeps the compact composer above the iOS keyboard using measured window coordinates: $top/$keyboardHeight", async ({ windowHeight, top, bottom, keyboardHeight }) => {
  const view = render(<App />); await flush();
  invoke("bar", "onSelect", "create");
  const canvas = view.container.querySelector('[data-screen="create"]');
  const restingStyle = harness.props.keyboardAvoidance?.style;
  invoke("safeArea", "onContentWindowTopChange", top);
  act(() => emitKeyboard(true));
  const offset = harness.props.keyboardAvoidance?.keyboardVerticalOffset as number;
  expect(harness.props.keyboardAvoidance?.behavior).toBe("padding");
  // RN's padding KAV uses local frame.y + height - (keyboard.screenY - offset).
  // The composer occupies the final 44 pt of that content. DOM tests do not run Yoga.
  const contentHeight = windowHeight - top - bottom;
  const keyboardTop = windowHeight - keyboardHeight;
  const padding = Math.max(0, contentHeight - (keyboardTop - offset));
  const composerBottom = top + contentHeight - padding;
  expect(composerBottom).toBe(keyboardTop);
  expect(composerBottom - 44).toBeGreaterThanOrEqual(top);
  expect(view.container.querySelector('[data-screen="bar"]')).toBeNull();
  act(() => emitKeyboard(false));
  expect(view.container.querySelector('[data-screen="create"]')).toBe(canvas);
  expect(view.container.querySelector('[data-screen="bar"]')).not.toBeNull();
  expect(harness.props.keyboardAvoidance?.style).toEqual(restingStyle);
});

it("leaves Android's existing height avoidance in charge without adding the iOS offset", async () => {
  harness.os = "android";
  render(<App />); await flush();
  expect(harness.props.safeArea?.onContentWindowTopChange).toBeUndefined();
  expect(harness.props.keyboardAvoidance?.behavior).toBe("height");
  expect(harness.props.keyboardAvoidance?.keyboardVerticalOffset).toBe(0);
});

it("hides navigation for the native keyboard and restores it after back-dismiss without changing the current page", async () => {
  const view = render(<App />); await flush();
  invoke("bar", "onSelect", "create");
  expect(view.container.querySelector('[data-screen="create"]')).not.toBeNull();
  act(() => emitKeyboard(true));
  expect(view.container.querySelector('[data-screen="bar"]')).toBeNull();
  expect(harness.props.safeArea?.bottomBackgroundColor).toBe("#F2F2F2");
  expect(view.container.querySelector('[data-screen="create"]')).not.toBeNull();
  act(() => emitKeyboard(false));
  expect(view.container.querySelector('[data-screen="bar"]')).not.toBeNull();
  expect(harness.props.safeArea?.bottomBackgroundColor).toBe("#FFFFFF");
  expect(view.container.querySelector('[data-screen="create"]')).not.toBeNull();
  view.unmount();
  expect([...keyboardListeners.values()].every(listeners => listeners.size === 0)).toBe(true);
});

it("keeps the bottom safe area white with the navigation across all five main pages", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush();
  for (const entry of ["discover", "create", "studio", "market", "profile"]) {
    invoke("bar", "onSelect", entry);
    expect(view.container.querySelector('[data-screen="bar"]')).not.toBeNull();
    expect(harness.props.safeArea?.bottomBackgroundColor).toBe("#FFFFFF");
  }
});

it("opens the existing studio with the confirmed work and clears its source on account replacement", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush();
  invoke("bar", "onSelect", "create");
  const source = { id: order, accountId: "80000000-0000-4000-8000-000000000001", agent: "creative", projectId: order };
  const confirmed = { source, confirmationId: "confirmation-A", design: { taskId: "upstream-A", taskVersion: 7, identitySha256: "a".repeat(64) }, replayed: false };
  invoke("create", "onDisplay", confirmed); await flush();
  expect(view.container.querySelector('[data-screen="studio"]')).not.toBeNull();
  expect(view.container.querySelector('[data-screen="creation"]')).toBeNull();
  expect(harness.props.studio?.confirmedDesign).toEqual(confirmed);
  invoke("studio", "onOpenCart"); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).not.toBeNull();
  expect(harness.props.commerce?.route).toBe("cart");
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />); await flush();
  invoke("bar", "onSelect", "studio");
  expect(harness.props.studio?.confirmedDesign).toBeUndefined();
});

it("opens login for My and returns to My only after a verified account", async () => {
  const view = render(<App />); await flush();
  invoke("bar", "onSelect", "profile");
  expect(view.container.querySelector('[data-screen="login"]')).not.toBeNull();
  expect(view.container.querySelector('[data-screen="profile"]')).toBeNull();
  harness.session = harness.createSession("unverified", accountA); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="profile"]')).toBeNull();
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="profile"]')).not.toBeNull();
  expect(view.container.querySelector('[data-screen="login"]')).toBeNull();
});

it("uses the history navigation stack for wallet and features, including nested returns and the selected profile tab", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush();
  invoke("bar", "onSelect", "profile"); invoke("profile", "onTabChange", 2);
  invoke("profile", "onOpenHistory");
  expect(view.container.querySelector('[data-screen="history"]')).not.toBeNull();
  expect(view.container.querySelector('[data-screen="bar"]')).toBeNull();
  invoke("history", "onBack");
  for (const destination of ["wallet", "features"]) {
    invoke("profile", "onOpenDestination", destination);
    expect(harness.props.profileDestination?.destination).toBe(destination);
    expect(harness.props.profile?.focused).toBe(false);
    expect(view.container.querySelector('[data-screen="bar"]')).toBeNull();
    expect(view.queryByRole("dialog")).toBeNull();
    if (destination === "wallet") invoke("profileDestination", "onBack");
    else act(() => { expect(nativeEvents.back?.()).toBe(true); });
    expect(view.container.querySelector('[data-screen="profileDestination"]')).toBeNull();
    expect(harness.props.profile?.activeTab).toBe(2);
    expect(view.container.querySelector('[data-screen="bar"]')).not.toBeNull();
  }
  invoke("profile", "onOpenDestination", "features");
  invoke("profileDestination", "onFeature", "wallet");
  invoke("profileDestination", "onBack");
  expect(harness.props.profileDestination?.destination).toBe("features");
  invoke("profileDestination", "onFeature", "history");
  invoke("history", "onBack");
  expect(harness.props.profileDestination?.destination).toBe("features");
  invoke("profileDestination", "onFeature", "saved");
  expect(view.container.querySelector('[data-screen="profileDestination"]')).toBeNull();
  expect(harness.props.profile?.activeTab).toBe(2);
});

it("returns to the same public product without replaying add-to-cart after login", async () => {
  const view = render(<App />); await flush();
  invoke("discover", "onOpenProduct", "public-apparel-A");
  invoke("product", "onOpenAccount");
  expect(view.container.querySelector('[data-screen="login"]')).not.toBeNull();
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
  expect(harness.props.product?.productId).toBe("public-apparel-A");
  expect(view.container.querySelector('[data-screen="product"]')).not.toBeNull();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
});

it("cancels a pending return with system back and keeps failed login on the login route", async () => {
  const view = render(<App />); await flush();
  invoke("discover", "onOpen", "cart");
  harness.session = harness.createSession("error", null); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="login"]')).not.toBeNull();
  act(() => { nativeEvents.back?.(); });
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  expect(view.container.querySelector('[data-screen="discover"]')).not.toBeNull();
});

it("redirects an expired same-account protected route before accepting more private actions", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush();
  invoke("discover", "onOpen", "address-center");
  harness.session = harness.createSession("unverified", accountA); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="login"]')).not.toBeNull();
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="addresses"]')).not.toBeNull();
});

it("clears A's root route and order selection at logout start, then B cannot inherit them", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush(); await link(orderUrl);
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  const lateOpenOrder = harness.props.commerce!.onOpenOrder as (id: string) => void;
  harness.session = { ...harness.session, operation: "sign-out", busy: true }; view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  harness.session = harness.createSession("signed-out", null); view.rerender(<App />); await flush();
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />); await flush();
  act(() => lateOpenOrder(order));
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  invoke("discover", "onOpen", "order-detail");
  expect(harness.props.commerce?.selectedOrderId).toBe("");
});

it("replaces local draft/navigation state on direct A to B and preserves same-session refresh", async () => {
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush(); await link(orderUrl);
  harness.session = { ...harness.session, operation: "refresh", busy: true }; view.rerender(<App />); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
});

it("resumes an anonymous protected link after login even when secure storage finishes late", async () => {
  let finish!: () => void;
  harness.writeGate = new Promise(resolve => { finish = resolve; });
  const view = render(<App />); await flush(); await link(orderUrl);
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />);
  finish(); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  expect(harness.props.commerce?.route).toBe("order-detail");
  expect(harness.data.size).toBe(0);
  invoke("commerce", "onBack"); expect(view.container.querySelector('[data-screen="orders"]')).not.toBeNull();
});

it("resumes the once-claimed anonymous cold-start link through secure continuation storage", async () => {
  nativeEvents.initialUrl = orderUrl;
  const view = render(<App />); await flush();
  expect(view.container.querySelector('[data-screen="account"]')).not.toBeNull();
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  expect(harness.data.size).toBe(0);
});

it("rejects an A-bound continuation after switching to B", async () => {
  harness.session = harness.createSession("unverified", accountA);
  const view = render(<App />); await flush(); await link(orderUrl);
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  expect(harness.props.notice).toBeDefined();
  expect(harness.data.size).toBe(0);
});

it("discards a secure continuation receipt that resolves after A has been replaced by B", async () => {
  const view = render(<App />); await flush(); await link(orderUrl);
  let finish!: () => void;
  harness.consumeGate = new Promise(resolve => { finish = resolve; });
  harness.gateAt = harness.readCount + 2;
  harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
  expect(harness.readCount).toBe(harness.gateAt);
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />);
  finish(); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  expect(harness.data.size).toBe(0);
});

it("does not replay an already handled initial URL across logout/login", async () => {
  vi.useFakeTimers();
  nativeEvents.initialUrl = orderUrl;
  harness.session = harness.createSession("authenticated", accountA);
  const view = render(<App />); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  await act(async () => { await vi.advanceTimersByTimeAsync(1501); });
  await link("fcztcx://app/market");
  harness.session = harness.createSession("signed-out", null); view.rerender(<App />); await flush();
  harness.session = harness.createSession("authenticated", accountB); view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
});

for (const operation of ["refresh", "update-profile"] as const) {
  it(`continues the actual pending SecureStore consume through ${operation}`, async () => {
    const view = render(<App />); await flush(); await link(orderUrl);
    let finish!: () => void;
    harness.consumeGate = new Promise(resolve => { finish = resolve; });
    harness.gateAt = harness.readCount + 2;
    harness.session = harness.createSession("authenticated", accountA); view.rerender(<App />); await flush();
    expect(harness.readCount).toBe(harness.gateAt);
    harness.session = { ...harness.session, operation, busy: true }; view.rerender(<App />); await flush();
    finish(); await flush();
    expect(harness.props.commerce?.selectedOrderId).toBe(order);
    expect(harness.data.size).toBe(0);
    harness.session = { ...harness.session, operation: null, busy: false }; view.rerender(<App />); await flush();
    expect(view.container.querySelector('[data-screen="commerce"]')).not.toBeNull();
  });
}

it("keeps the main screen mounted but unfocused and inaccessible under detail, then restores focus on back", async () => {
  const view = render(<App />); await flush();
  expect(harness.props.discover?.focused).toBe(true);
  invoke("discover", "onOpenProduct", "server-product");
  expect(view.container.querySelector('[data-screen="discover"]')).not.toBeNull();
  expect(harness.props.discover?.focused).toBe(false);
  expect(view.container.querySelector('[data-hidden="true"][data-accessibility="no-hide-descendants"]')).not.toBeNull();
  invoke("product", "onBack");
  expect(harness.props.discover?.focused).toBe(true);
});
