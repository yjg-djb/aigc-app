import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
