import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CommerceOrderSummary } from "../src/shared/commerce/commerceTypes.ts";

const boundary = vi.hoisted(() => { vi.stubGlobal("require", () => 1); return { items: [] as CommerceOrderSummary[], retry: vi.fn(), loadMore: vi.fn() }; });
vi.mock("react-native", async () => ({ ...await vi.importActual<object>("react-native"), Keyboard: { dismiss: vi.fn() }, ActivityIndicator: () => null,
  FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, ListFooterComponent }: { data: CommerceOrderSummary[]; renderItem: (entry: { item: CommerceOrderSummary }) => ReactNode; ListHeaderComponent?: ReactNode; ListEmptyComponent?: ReactNode; ListFooterComponent?: ReactNode }) => createElement("div", null, ListHeaderComponent, data.length ? data.map(item => createElement("div", { key: item.id }, renderItem({ item }))) : ListEmptyComponent, ListFooterComponent),
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "authenticated", operation: null, sessionBinding: "synthetic-order-session-binding", accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } }, signIn: vi.fn(), verify: vi.fn() }) }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => {
  const client = { requestWithMetadata: vi.fn().mockResolvedValue({ status: 200, data: { tab: "pending", items: [], counts: { pending: 0, submitted: 0 }, next_cursor: null } }) };
  const isActive = () => true;
  return { useScreenRequestGate: (enabled: boolean) => ({ active: enabled, revision: 0, client, isActive }) };
});
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://example.test" } }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children }: { visible: boolean; children: unknown }) => visible ? <div role="dialog">{children as never}</div> : null }));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({ useCommerceOrders: () => ({ state: boundary.items.length ? { status: "content", data: { items: boundary.items, nextCursor: null } } : { status: "empty" }, loadingMore: false, loadMoreFailure: null, retry: boundary.retry, loadMore: boundary.loadMore }) }));
import { OrderCenterScreen } from "../src/features/orders/OrderCenterScreen.tsx";
const order: CommerceOrderSummary = { id: "completed-A", number: "ORDER-A", status: "completed", paymentStatus: "paid", total: 1280, currency: "CNY", itemCount: 1, firstItem: { productName: "熔岩雪服", productImage: null }, createdAt: "2026-09-09T00:00:00Z", updatedAt: "2026-09-09T00:00:00Z" };
beforeEach(() => { boundary.items = []; vi.clearAllMocks(); });
afterEach(cleanup);

it("keeps status destinations available for an empty order list", async () => {
  const view = render(<OrderCenterScreen onAfterSales={vi.fn()} onBack={vi.fn()} onOpenOrder={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "待评价" }));
  expect(await view.findByText("暂无待评价订单")).toBeDefined();
  expect(view.queryByText("没有匹配订单")).toBeNull();
  expect(boundary.loadMore).not.toHaveBeenCalled();
});

it("loads authoritative pending reviews instead of reusing the all-orders list when opening 待评价", async () => {
  boundary.items = [order]; const open = vi.fn();
  const view = render(<OrderCenterScreen onAfterSales={vi.fn()} onBack={vi.fn()} onOpenOrder={open} />);
  expect(view.getByText("熔岩雪服")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "待评价" }));
  expect(await view.findByText("暂无待评价订单")).toBeDefined();
  expect(view.queryByText("熔岩雪服")).toBeNull(); expect(open).not.toHaveBeenCalled();
});
