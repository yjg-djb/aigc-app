import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  View: ({ children, onTouchStart }: { children?: ReactNode; onTouchStart?: () => void }) => (
    <div onMouseDown={onTouchStart}>{children}</div>
  ),
  Pressable: ({ children, onPress, onLongPress, disabled, accessibilityLabel, accessibilityActions, onAccessibilityAction }: {
    children?: ReactNode; onPress?: () => void; onLongPress?: () => void; disabled?: boolean; accessibilityLabel?: string;
    accessibilityActions?: readonly { name: string; label?: string }[]; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
      onContextMenu={event => { event.preventDefault(); if (!disabled) onLongPress?.(); }}
      onKeyDown={event => {
        if (event.key === "ContextMenu" && !disabled) {
          onAccessibilityAction?.({ nativeEvent: { actionName: accessibilityActions?.[0]?.name ?? "remove" } });
        }
      }}
    >{children}</button>
  ),
}));
const h = vi.hoisted(() => ({ binding: "synthetic-favorite-account-A" as string | null, request: vi.fn(), detail: vi.fn(), active: () => true }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({
  status: h.binding ? "authenticated" : "signed-out", operation: null, sessionBinding: h.binding,
  accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } },
}) }));
vi.mock("../src/platform/navigation/ScreenFocus", () => {
  const client = { requestWithMetadata: h.request };
  return { useScreenRequestGate: (enabled: boolean) => ({ active: enabled, revision: 0, client, isActive: h.active }) };
});
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://example.test" } }));
vi.mock("../src/shared/catalog/publicCatalogRepository", () => ({ createPublicCatalogRepository: () => ({ getProductDetail: h.detail }) }));
vi.mock("../src/shared/ui/RemoteImage", () => ({ RemoteImage: () => null }));
import { ProfileProductFavorites } from "../src/features/profile/ProfileProductFavorites";
const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const page = (n: number, cursor: string | null = null) => ({ status: 200, data: { items: [{ product_id: id(n), active: true, created_at: "2026-09-22T12:00:00Z" }], next_cursor: cursor, has_more: !!cursor } });
afterEach(() => { cleanup(); vi.resetAllMocks(); h.binding = "synthetic-favorite-account-A"; });
it("reads server collection pages, opens the exact product, and never writes when viewing", async () => {
  h.request.mockResolvedValueOnce(page(1, "next-page")).mockResolvedValueOnce(page(2));
  h.detail.mockImplementation(async (productId: string) => ({ value: { product: { name: `商品${productId}`, coverUrl: null } } }));
  const open = vi.fn(), view = render(<ProfileProductFavorites onOpenAccount={vi.fn()} onOpenProduct={open} />);
  await waitFor(() => expect(view.getByRole("button", { name: `查看商品${id(1)}` })).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "加载更多" }));
  await waitFor(() => expect(view.getByRole("button", { name: `查看商品${id(2)}` })).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: `查看商品${id(2)}` })); expect(open).toHaveBeenCalledWith(id(2));
  expect(h.request.mock.calls.map(([path]) => path)).toEqual(["/api/favorites?limit=20", "/api/favorites?limit=20&cursor=next-page"]);
  expect(h.request.mock.calls.every(([, options]) => options.auth === "required" && options.method === undefined)).toBe(true);
});
it("does not expose an old account's late collection after switching accounts", async () => {
  let finish!: (value: unknown) => void;
  h.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(page(2));
  h.detail.mockImplementation(async (productId: string) => ({ value: { product: { name: `商品${productId}`, coverUrl: null } } }));
  const props = { onOpenAccount: vi.fn(), onOpenProduct: vi.fn() }, view = render(<ProfileProductFavorites {...props} />);
  h.binding = "synthetic-favorite-account-B"; view.rerender(<ProfileProductFavorites {...props} />);
  await waitFor(() => expect(view.getByText(`商品${id(2)}`)).toBeDefined());
  await act(async () => { finish(page(1)); });
  expect(view.queryByText(`商品${id(1)}`)).toBeNull();
});
it("requires login without sending private reads for a signed-out visitor", () => {
  h.binding = null; const signIn = vi.fn();
  const view = render(<ProfileProductFavorites onOpenAccount={signIn} onOpenProduct={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "登录后查看收藏商品" }));
  expect(signIn).toHaveBeenCalledOnce(); expect(h.request).not.toHaveBeenCalled();
});
it("renders centered empty state with a market action consistent with saved works", async () => {
  h.request.mockResolvedValueOnce({ status: 200, data: { items: [], next_cursor: null, has_more: false } });
  const explore = vi.fn();
  const view = render(<ProfileProductFavorites onExplore={explore} onOpenAccount={vi.fn()} onOpenProduct={vi.fn()} />);
  await waitFor(() => expect(view.getByText("还没有收藏商品")).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "去市场看看" }));
  expect(explore).toHaveBeenCalledOnce();
});

it("shows formatted price without a bottom remove pill, supports long-press centered overlay with dismiss and unsave", async () => {
  h.request
    .mockResolvedValueOnce(page(1))
    .mockImplementationOnce(async (_path: string, options: { idempotencyKey?: string }) => ({
      status: 200,
      idempotencyKey: options.idempotencyKey,
      idempotencyReplayed: false,
      data: { product_id: id(1), active: false, created_at: null },
    }));
  h.detail.mockResolvedValue({ value: { product: { name: "星环银戒", basePrice: 299, currency: "CNY", coverUrl: null }, variants: { items: [] } } });
  const open = vi.fn();
  const onOverlayActiveChange = vi.fn();
  const onOverlayTouchStart = vi.fn();
  const view = render(
    <ProfileProductFavorites
      dismissOverlaySignal={0}
      onOverlayActiveChange={onOverlayActiveChange}
      onOverlayTouchStart={onOverlayTouchStart}
      onOpenAccount={vi.fn()}
      onOpenProduct={open}
    />,
  );
  const card = await view.findByRole("button", { name: "查看星环银戒" });
  expect(view.getByText("¥299")).toBeDefined();
  expect(view.queryByRole("button", { name: "取消收藏星环银戒" })).toBeNull();

  // Long-press opens centered overlay, backdrop click closes it
  fireEvent.contextMenu(card);
  expect(view.getByRole("button", { name: "取消收藏星环银戒" })).toBeDefined();
  expect(onOverlayActiveChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(view.getByRole("button", { name: "关闭星环银戒操作" }));
  expect(view.queryByRole("button", { name: "取消收藏星环银戒" })).toBeNull();

  // Long-press again and dismiss via tap-outside signal
  fireEvent.contextMenu(card);
  expect(view.getByRole("button", { name: "取消收藏星环银戒" })).toBeDefined();
  view.rerender(
    <ProfileProductFavorites
      dismissOverlaySignal={1}
      onOverlayActiveChange={onOverlayActiveChange}
      onOverlayTouchStart={onOverlayTouchStart}
      onOpenAccount={vi.fn()}
      onOpenProduct={open}
    />,
  );
  expect(view.queryByRole("button", { name: "取消收藏星环银戒" })).toBeNull();

  // Long-press and tap 取消收藏 notifies overlay touch start and removes card
  fireEvent.contextMenu(card);
  const removeBtn = view.getByRole("button", { name: "取消收藏星环银戒" });
  fireEvent.mouseDown(removeBtn);
  expect(onOverlayTouchStart).toHaveBeenCalledOnce();
  fireEvent.click(removeBtn);
  await waitFor(() => expect(view.queryByRole("button", { name: "查看星环银戒" })).toBeNull());
  expect(open).not.toHaveBeenCalled();
  expect(h.request).toHaveBeenLastCalledWith(`/api/favorites/${id(1)}`, expect.objectContaining({ method: "DELETE" }));
});
