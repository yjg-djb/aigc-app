import { createElement, type ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nativeEvents } from "./native-test-boundary";

const harness = vi.hoisted(() => ({
  session: { status: "signed-out", sessionBinding: null as string | null, operation: null as string | null },
  props: {} as Record<string, Record<string, unknown>>,
  data: new Map<string, string>(),
  writeGate: null as Promise<void> | null,
  consumeGate: null as Promise<void> | null,
}));
function stub(name: string) { return (props: Record<string, unknown>) => {
  harness.props[name] = props;
  return createElement("div", { "data-screen": name });
}; }
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({
  MobileSessionProvider: ({ children }: { children: ReactNode }) => children,
  useMobileSession: () => harness.session,
}));
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  isAvailableAsync: async () => true,
  getItemAsync: async (key: string) => { await harness.consumeGate; return harness.data.get(key) ?? null; },
  setItemAsync: async (key: string, value: string) => { await harness.writeGate; harness.data.set(key, value); },
  deleteItemAsync: async (key: string) => { harness.data.delete(key); },
}));
vi.mock("../src/shared/api/mobileApi", () => ({ registerPrivateImageTransport: () => undefined }));
vi.mock("../src/platform/network/privateImageFetch", () => ({ privateImageFetch: () => undefined }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/features/create/CreateScreen", () => ({ CreateScreen: stub("create") }));
vi.mock("../src/features/account/AccountCenterScreen", () => ({ AccountCenterScreen: stub("account") }));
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
vi.mock("../src/features/studio/StudioScreen", () => ({ StudioScreen: stub("studio") }));
vi.mock("../src/shared/ui/BottomEntryBar", () => ({ BottomEntryBar: stub("bar") }));
vi.mock("../src/shared/ui/NavigationStatusNotice", () => ({ NavigationStatusNotice: stub("notice") }));

import App from "../App";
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
  harness.session = { status: "signed-out", sessionBinding: null, operation: null };
  harness.props = {}; harness.data.clear(); harness.writeGate = null; harness.consumeGate = null;
  nativeEvents.initialUrl = null;
});
afterEach(cleanup);

it("clears A's root route and order selection at logout start, then B cannot inherit them", async () => {
  harness.session = { status: "authenticated", sessionBinding: accountA, operation: null };
  const view = render(<App />); await flush(); await link(orderUrl);
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  const lateOpenOrder = harness.props.commerce!.onOpenOrder as (id: string) => void;
  harness.session = { ...harness.session, operation: "sign-out" }; view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  harness.session = { status: "signed-out", sessionBinding: null, operation: null }; view.rerender(<App />); await flush();
  harness.session = { status: "authenticated", sessionBinding: accountB, operation: null }; view.rerender(<App />); await flush();
  act(() => lateOpenOrder(order));
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  invoke("discover", "onOpen", "order-detail");
  expect(harness.props.commerce?.selectedOrderId).toBe("");
});

it("replaces local draft/navigation state on direct A to B and preserves same-session refresh", async () => {
  harness.session = { status: "authenticated", sessionBinding: accountA, operation: null };
  const view = render(<App />); await flush(); await link(orderUrl);
  harness.session = { ...harness.session, operation: "refresh" }; view.rerender(<App />); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  harness.session = { status: "authenticated", sessionBinding: accountB, operation: null }; view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
});

it("resumes an anonymous protected link after login even when secure storage finishes late", async () => {
  let finish!: () => void;
  harness.writeGate = new Promise(resolve => { finish = resolve; });
  const view = render(<App />); await flush(); await link(orderUrl);
  harness.session = { status: "authenticated", sessionBinding: accountA, operation: null }; view.rerender(<App />);
  finish(); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  expect(harness.props.commerce?.route).toBe("order-detail");
  expect(harness.data.size).toBe(0);
  invoke("commerce", "onBack"); expect(view.container.querySelector('[data-screen="orders"]')).not.toBeNull();
});

it("rejects an A-bound continuation after switching to B", async () => {
  harness.session = { status: "unverified", sessionBinding: accountA, operation: null };
  const view = render(<App />); await flush(); await link(orderUrl);
  harness.session = { status: "authenticated", sessionBinding: accountB, operation: null }; view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
  expect(harness.props.notice).toBeDefined();
  expect(harness.data.size).toBe(0);
});

it("does not replay an already handled initial URL across logout/login", async () => {
  nativeEvents.initialUrl = orderUrl;
  harness.session = { status: "authenticated", sessionBinding: accountA, operation: null };
  const view = render(<App />); await flush();
  expect(harness.props.commerce?.selectedOrderId).toBe(order);
  harness.session = { status: "signed-out", sessionBinding: null, operation: null }; view.rerender(<App />); await flush();
  harness.session = { status: "authenticated", sessionBinding: accountB, operation: null }; view.rerender(<App />); await flush();
  expect(view.container.querySelector('[data-screen="commerce"]')).toBeNull();
});
