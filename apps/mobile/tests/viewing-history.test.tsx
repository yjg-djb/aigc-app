import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Approved UI item C (2026-10-20): real viewing history in the existing layout.
const boundary = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return { view: { status: "loading" } as Record<string, unknown>, filters: [] as (string | null)[], clear: vi.fn(), remove: vi.fn(), loadMore: vi.fn(), retry: vi.fn(), login: vi.fn() as (() => void) | null };
});
vi.mock("react-native", async () => {
  const original = await vi.importActual<object>("react-native");
  const View = ({ children, testID }: { children?: ReactNode; testID?: string }) => createElement("div", { "data-testid": testID }, children);
  return { ...original, View, ScrollView: View, ActivityIndicator: () => null,
    Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? createElement("div", { role: "dialog" }, children) : null };
});
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: ({ label }: { label: string }) => createElement("img", { alt: label }) }));
vi.mock("../src/platform/navigation/LoginRedirect.tsx", () => ({ useLoginRedirect: () => boundary.login }));
vi.mock("../src/features/content/PublicContentDetailScreen.tsx", () => ({
  PublicContentDetailScreen: ({ contentId, onBack }: { contentId: string; onBack: () => void }) =>
    createElement("div", { "data-testid": "content-detail" }, contentId, createElement("button", { onClick: onBack }, "关闭作品")) }));
vi.mock("../src/features/history/useViewingHistory.ts", () => ({ useViewingHistory: (type: string | null) => {
  boundary.filters.push(type);
  return { view: boundary.view, busy: null, actionFailure: null, capped: false, loadMore: boundary.loadMore, clear: boundary.clear, remove: boundary.remove, retry: boundary.retry };
} }));

import { initialViewingHistoryState, ViewingHistoryScreen, type ViewingHistoryState } from "../src/features/history/ViewingHistoryScreen";
import { createViewingHistoryClient } from "../src/shared/history/viewingHistoryRepository";
import { viewingDayGroups, viewingSection, viewingTimeLabel } from "../src/features/history/viewingHistoryPresentation";

const productId = "b3000000-0000-4000-8000-000000000001", workId = "b4000000-0000-4000-8000-000000000001";
const today = new Date(); today.setHours(9, 42, 0, 0);
const older = new Date(today.getTime() - 3 * 24 * 60 * 60 * 1000);
const items = [
  { type: "product", id: productId, title: "熔岩雪服", imageUrl: "https://assets.example/p.webp", viewedAt: today.toISOString(), price: 899, currency: "CNY", authorName: null },
  { type: "content", id: workId, title: "星环手记", imageUrl: null, viewedAt: older.toISOString(), price: null, currency: null, authorName: "作者甲" },
];
function screen(state: ViewingHistoryState = initialViewingHistoryState, onChangeState = vi.fn(), onOpenProduct = vi.fn()) {
  return { view: render(<ViewingHistoryScreen state={state} onBack={vi.fn()} onChangeState={onChangeState} onOpenProduct={onOpenProduct} />), onChangeState, onOpenProduct };
}
beforeEach(() => { boundary.view = { status: "loading" }; boundary.filters = []; boundary.clear.mockReset().mockResolvedValue(true); boundary.remove.mockReset().mockResolvedValue(true); boundary.login = vi.fn(); });
afterEach(cleanup);

describe("viewing history screen", () => {
  it("groups real entries by day, shows price or author, and opens the real product or work", () => {
    boundary.view = { status: "ready", items, nextCursor: null };
    const { view, onOpenProduct } = screen();
    expect(view.getByText("今天")).toBeDefined(); expect(view.getByText(`${older.getMonth() + 1}月${older.getDate()}日`)).toBeDefined();
    expect(view.getByText("¥899")).toBeDefined(); expect(view.getByText("作者甲")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "熔岩雪服，¥899，今天 09:42" }));
    expect(onOpenProduct).toHaveBeenCalledWith(productId);
    fireEvent.click(view.getByRole("button", { name: "星环手记，作者甲，3 天前" }));
    expect(view.getByTestId("viewing-history-content-overlay")).toBeDefined();
    expect(view.getByTestId("content-detail").textContent).toContain(workId);
    fireEvent.click(view.getByRole("button", { name: "关闭作品" }));
    expect(view.queryByTestId("content-detail")).toBeNull();
  });

  it("delegates opening a work to onOpenContent when provided by the app router", () => {
    boundary.view = { status: "ready", items, nextCursor: null };
    const onOpenContent = vi.fn();
    const view = render(<ViewingHistoryScreen state={initialViewingHistoryState} onBack={vi.fn()} onChangeState={vi.fn()} onOpenContent={onOpenContent} onOpenProduct={vi.fn()} />);
    fireEvent.click(view.getByRole("button", { name: "星环手记，作者甲，3 天前" }));
    expect(onOpenContent).toHaveBeenCalledExactlyOnceWith(workId);
    expect(view.queryByTestId("viewing-history-content-overlay")).toBeNull();
  });

  it("keeps only 全部/作品/商品 and maps them to the server filter", () => {
    boundary.view = { status: "ready", items, nextCursor: null };
    const { view, onChangeState } = screen();
    for (const label of ["全部", "作品", "商品"]) expect(view.getByRole("button", { name: label })).toBeDefined();
    expect(view.queryByText("未看完")).toBeNull(); expect(view.queryByText("已看完")).toBeNull(); expect(view.queryByText("创作者")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "作品" }));
    expect(onChangeState).toHaveBeenCalledWith({ ...initialViewingHistoryState, primary: "work" });
    cleanup(); screen({ ...initialViewingHistoryState, primary: "work" }); screen({ ...initialViewingHistoryState, primary: "product" });
    expect(boundary.filters).toEqual(expect.arrayContaining([null, "content", "product"]));
  });

  it("shows the empty, signed-out and error states honestly", () => {
    boundary.view = { status: "ready", items: [], nextCursor: null };
    let view = screen().view;
    expect(view.getByText("还没有浏览记录")).toBeDefined();
    // Nothing to manage: neither 管理 nor clearing is offered (the header keeps only search).
    expect(view.queryByRole("button", { name: "管理" })).toBeNull();
    expect(view.queryByRole("button", { name: "清空浏览记录" })).toBeNull();
    expect(view.getByRole("button", { name: "搜索浏览记录" })).toBeDefined();
    cleanup(); boundary.view = { status: "signed-out" }; view = screen().view;
    fireEvent.click(view.getByRole("button", { name: "去登录" })); expect(boundary.login).toHaveBeenCalledOnce();
    cleanup(); boundary.view = { status: "error", code: "X" }; view = screen().view;
    fireEvent.click(view.getByRole("button", { name: "重新加载" })); expect(boundary.retry).toHaveBeenCalledOnce();
  });

  it("clears on the server only after confirmation and loads more on request", async () => {
    boundary.view = { status: "ready", items, nextCursor: "next" };
    const { view, onChangeState } = screen();
    fireEvent.click(view.getByRole("button", { name: "加载更多" })); expect(boundary.loadMore).toHaveBeenCalledOnce();
    expect(view.queryByRole("button", { name: "清空浏览记录" })).toBeNull();  // Approved 2026-11-04: clearing lives in the manage bar.
    fireEvent.click(view.getByRole("button", { name: "管理" }));
    fireEvent.click(view.getByRole("button", { name: "清空浏览记录" }));
    const dialog = within(view.getByRole("dialog"));
    expect(dialog.getByText("将移除这个账号的全部浏览记录，此操作无法撤销。")).toBeDefined();
    expect(boundary.clear).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "确认清空" }));
    await waitFor(() => expect(onChangeState).toHaveBeenCalledWith(initialViewingHistoryState));
    expect(boundary.clear).toHaveBeenCalledOnce();
  });
});

describe("viewing history presentation and client", () => {
  it("labels local days", () => {
    const now = new Date(); now.setHours(12, 0, 0, 0);
    const at = (days: number, hour = 8) => { const date = new Date(now); date.setDate(date.getDate() - days); date.setHours(hour, 5, 0, 0); return date.toISOString(); };
    expect(viewingTimeLabel(at(0), now.getTime())).toBe("今天 08:05");
    expect(viewingTimeLabel(at(1, 21), now.getTime())).toBe("昨天 21:05");
    expect(viewingTimeLabel(at(3), now.getTime())).toBe("3 天前");
    const old = new Date(at(30));
    expect(viewingTimeLabel(old.toISOString(), now.getTime())).toBe(`${old.getMonth() + 1}月${old.getDate()}日`);
    expect(viewingSection(at(0), now.getTime())).toBe("today"); expect(viewingSection(at(1, 23), now.getTime())).toBe("earlier");
  });

  it("decodes the server contract strictly", async () => {
    const calls: { path: string; method?: string }[] = [];
    const responses: unknown[] = [];
    const client = { requestWithMetadata: vi.fn(async (path: string, options: { method?: string }) => { calls.push({ path, method: options.method }); return responses.shift(); }) };
    const history = createViewingHistoryClient(client as never, "binding-0123456789abcdef", () => undefined, "https://api.example");
    responses.push({ status: 200, data: { type: "product", id: productId, recorded: true } });
    await expect(history.record("product", productId)).resolves.toBe(true);
    responses.push({ status: 200, data: { items: [{ type: "content", id: workId, title: "星环手记", image_url: "/content/w.webp", viewed_at: "2026-10-20T01:02:03.123456Z" }], next_cursor: "c2" } });
    await expect(history.list("content", null)).resolves.toEqual({ nextCursor: "c2", items: [{ type: "content", id: workId, title: "星环手记", imageUrl: "https://api.example/content/w.webp", viewedAt: "2026-10-20T01:02:03.123456Z", price: null, currency: null, authorName: null }] });
    responses.push({ status: 200, data: { items: [{ type: "product", id: productId, title: "x", image_url: null, viewed_at: "2026-10-20T01:02:03.123456Z" }], next_cursor: null } });
    await expect(history.list("content", null)).rejects.toMatchObject({ code: "VIEWING_HISTORY_RESPONSE_INVALID" });  // Wrong type for the filter.
    responses.push({ status: 200, data: { items: [], next_cursor: "c2" } });
    await expect(history.list(null, "c2")).rejects.toMatchObject({ code: "VIEWING_HISTORY_RESPONSE_INVALID" });  // Stalled cursor.
    responses.push({ status: 200, data: { cleared: 2 } });
    await expect(history.clear()).resolves.toBe(2);
    expect(calls).toEqual([
      { path: `/api/me/viewing-history/product/${productId}`, method: "PUT" },
      { path: "/api/me/viewing-history?limit=30&type=content", method: undefined },
      { path: "/api/me/viewing-history?limit=30&type=content", method: undefined },
      { path: "/api/me/viewing-history?limit=30&cursor=c2", method: undefined },
      { path: "/api/me/viewing-history", method: "DELETE" }]);
    expect(() => history.record("product", "not-an-id")).rejects.toMatchObject({ code: "VIEWING_HISTORY_RESPONSE_INVALID" });
  });
});

describe("viewing history management and day groups", () => {
  it("selects entries in manage mode and deletes only the chosen ones", async () => {
    boundary.view = { status: "ready", items, nextCursor: null };
    const { view, onOpenProduct } = screen();
    fireEvent.click(view.getByRole("button", { name: "管理" }));
    fireEvent.click(view.getByRole("button", { name: "熔岩雪服，¥899，今天 09:42" }));
    expect(onOpenProduct).not.toHaveBeenCalled();  // Manage mode selects instead of opening.
    fireEvent.click(view.getByRole("button", { name: "删除（1）" }));
    await waitFor(() => expect(boundary.remove).toHaveBeenCalledWith([expect.objectContaining({ id: productId })]));
  });
  it("groups today, yesterday and then each calendar day, newest first", () => {
    const now = new Date(2026, 10, 3, 12).getTime(), day = (offset: number) => new Date(2026, 10, 3 - offset, 10).toISOString();
    const entry = (offset: number, id: string) => ({ ...items[0]!, id, viewedAt: day(offset) }) as never;
    expect(viewingDayGroups([entry(0, "a"), entry(1, "b"), entry(3, "c"), entry(3, "d"), entry(400, "e")], now).map(group => [group.title, group.entries.length]))
      .toEqual([["今天", 1], ["昨天", 1], ["10月31日", 2], ["2025年9月29日", 1]]);
  });
  it("decodes price for products and author for works, tolerating older servers", async () => {
    const responses: unknown[] = [{ status: 200, data: { items: [
      { type: "product", id: productId, title: "熔岩雪服", image_url: null, viewed_at: "2026-10-20T01:02:03.123456Z", price: 899, currency: "CNY", author_name: null },
      { type: "content", id: workId, title: "星环手记", image_url: null, viewed_at: "2026-10-20T01:02:03.123456Z", price: null, currency: null, author_name: "作者甲" }], next_cursor: null } },
      { status: 200, data: { items: [{ type: "product", id: productId, title: "x", image_url: null, viewed_at: "2026-10-20T01:02:03.123456Z", price: -1 }], next_cursor: null } },
      { status: 200, data: { type: "product", id: productId, removed: true } }];
    const client = { requestWithMetadata: vi.fn(async () => responses.shift()) };
    const history = createViewingHistoryClient(client as never, "binding-0123456789abcdef", () => undefined, "https://api.example");
    const page = await history.list(null, null);
    expect(page.items.map(item => [item.price, item.currency, item.authorName])).toEqual([[899, "CNY", null], [null, null, "作者甲"]]);
    await expect(history.list(null, null)).rejects.toMatchObject({ code: "VIEWING_HISTORY_RESPONSE_INVALID" });  // A negative price is refused.
    await expect(history.remove("product", productId)).resolves.toBe(true);
    expect(client.requestWithMetadata).toHaveBeenLastCalledWith(`/api/me/viewing-history/product/${productId}`, expect.objectContaining({ method: "DELETE", replayPolicy: "never" }));
  });
});
