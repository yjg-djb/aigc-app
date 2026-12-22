import { act, cleanup, fireEvent, render, renderHook, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", async importOriginal => ({ ...await importOriginal<typeof import("react-native")>(), ...await import("./market-test-native.tsx") }));

const h = vi.hoisted(() => ({
  session: { status: "authenticated", sessionBinding: "binding-for-follow-tests-0001", signIn: vi.fn(), verify: vi.fn() } as Record<string, unknown>,
  login: null as null | (() => void),
  setFollow: vi.fn(),
  entityCalls: [] as { tab: string; sort?: string; q?: string }[],
  profile: null as null | Record<string, unknown>,
  refresh: vi.fn(async () => undefined),
  following: null as null | Record<string, unknown>,
  followingSources: [] as string[],
}));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => h.session }));
vi.mock("../src/platform/navigation/LoginRedirect.tsx", () => ({ useLoginRedirect: () => h.login }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", async importOriginal => ({ ...await importOriginal<typeof import("../src/platform/navigation/ScreenFocus.tsx")>(), useScreenRequestGate: () => ({ client: {}, active: true, revision: 0 }) }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://api.example" } }));
vi.mock("../src/shared/content/publicContentRepository.ts", () => ({ createPublicContentRepository: () => ({ setFollow: h.setFollow }) }));
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: () => <span>image</span> }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children, title }: { visible: boolean; children: unknown; title: string }) => visible ? <section aria-label={title}>{children as never}</section> : null }));
vi.mock("../src/features/content/usePublicEntity.ts", () => ({ usePublicEntity: (_type: string, _id: string, tab: string, order: { sort?: string; q?: string } = {}) => {
  // Like the real hook: order and keyword apply to the product tab only.
  h.entityCalls.push({ tab, ...(tab === "product" && order.sort ? { sort: order.sort } : {}), ...(tab === "product" && order.q ? { q: order.q } : {}) });
  const items = tab === "product" ? [{ type: "product", id: P1, title: "圆月吊坠项链", subtitle: "", imageUrl: null, badge: "", score: 0, target: { type: "product", resourceId: P1 }, product: { category: "首饰", basePrice: 199, currency: "CNY", customizable: true } }] : [];
  return { state: { status: items.length ? "content" : "empty", data: { profile: h.profile, items, nextCursor: null, capped: false } }, retry: vi.fn(), refresh: h.refresh, loadMore: vi.fn(), pageFailure: null, loadingMore: false };
} }));
vi.mock("../src/features/market/useMarketFollowing.ts", () => ({ useMarketFollowing: (source: string) => { h.followingSources.push(source); const view = h.following?.view as { stores?: unknown[]; suggestions?: unknown[] }; return { ...h.following, stores: view?.stores ?? [], suggestions: view?.suggestions ?? [], storesLoading: false, storesError: null, refreshing: false, refreshError: null }; } }));

import { formatStoreQualificationExpiry, StoreEntityDetail } from "../src/features/content/StoreEntityDetail.tsx";
import { useCreatorFollow } from "../src/features/content/useCreatorFollow.ts";
import { MarketFollowingSection } from "../src/features/market/MarketFollowingSection.tsx";
import { createMarketFollowingRepository } from "../src/shared/catalog/marketFollowingRepository.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const S1 = "92000000-0000-4000-8000-000000000001", S2 = "92000000-0000-4000-8000-000000000002", C1 = "91000000-0000-4000-8000-000000000001", P1 = "94000000-0000-4000-8000-000000000001";
const profile = (overrides: Record<string, unknown> = {}) => ({ type: "store", id: S1, title: "微光首饰", subtitle: "戒指、项链与手环", imageUrl: null, badge: "merchant",
  creatorId: C1, storeId: S1, counts: { works: 15, followers: 2, products: 15 }, viewer: { following: false }, ...overrides });
const store = (id: string, name: string, newProducts = 0) => ({ id, creatorId: C1, name, logoUrl: null, products: 3, newProducts });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); h.entityCalls = []; h.followingSources = []; h.login = null; h.session = { ...h.session, status: "authenticated" }; });

describe("store page", () => {
  const open = () => render(<StoreEntityDetail entity={{ type: "store", id: S1, title: "微光首饰", subtitle: "", imageUrl: null, badge: "" }} onBack={vi.fn()} onOpenProduct={vi.fn()} backLabel="返回" />);

  it("shows the store tag, not its raw type, follow beside the name, and no duplicate browse button", () => {
    h.profile = profile();
    const view = open();
    expect(view.getByText("店铺")).toBeDefined();
    expect(view.queryByText(/merchant/u)).toBeNull();
    expect(view.getByRole("button", { name: "关注店铺" })).toBeDefined();
    expect(view.queryByRole("button", { name: "进店看商品" })).toBeNull();
    expect(h.entityCalls.at(-1)).toEqual({ tab: "product", sort: "popular" });
  });

  it("orders products by 综合, 上新 and price both ways, and the counts open their tabs", () => {
    h.profile = profile();
    const view = open();
    fireEvent.click(view.getByRole("button", { name: "上新" }));
    expect(h.entityCalls.at(-1)).toEqual({ tab: "product", sort: "newest" });
    fireEvent.click(view.getByRole("button", { name: "价格从低到高" }));
    expect(h.entityCalls.at(-1)).toEqual({ tab: "product", sort: "price_asc" });
    fireEvent.click(view.getByRole("button", { name: "价格从高到低" }));
    expect(h.entityCalls.at(-1)).toEqual({ tab: "product", sort: "price_desc" });
    fireEvent.click(view.getByRole("button", { name: "作品 15" }));
    expect(h.entityCalls.at(-1)).toEqual({ tab: "content" });
    expect(view.getByText("暂无作品")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "商品 15" }));
    expect(h.entityCalls.at(-1)?.tab).toBe("product");
  });

  it("searches within the store and clears the keyword", () => {
    h.profile = profile();
    const view = open();
    fireEvent.click(view.getByRole("button", { name: "搜索店内商品" }));
    const input = view.getByRole("textbox", { name: "搜索店内商品" });
    fireEvent.change(input, { target: { value: " 吊坠 " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(h.entityCalls.at(-1)).toEqual({ tab: "product", sort: "popular", q: "吊坠" });
    fireEvent.click(view.getAllByRole("button", { name: "清空店内搜索" }).at(-1)!);
    expect(h.entityCalls.at(-1)).toEqual({ tab: "product", sort: "popular" });
  });

  it("offers no follow button when the store has no single owner to follow", () => {
    h.profile = profile({ creatorId: null, counts: { works: 0, followers: null, products: 1 } });
    expect(open().queryByRole("button", { name: "关注店铺" })).toBeNull();
  });

  it("displays 长期有效 instead of 9999-12-31 for open-ended store qualification expiry", () => {
    expect(formatStoreQualificationExpiry("9999-12-31T15:59:59.999Z")).toBe("长期有效");
    expect(formatStoreQualificationExpiry("9999-12-31T23:59:59.000Z")).toBe("长期有效");
    expect(formatStoreQualificationExpiry("9999-12-31")).toBe("长期有效");
    expect(formatStoreQualificationExpiry("2028-06-30T15:59:59.000Z")).toBe("2028-06-30");
  });
});

describe("following a store's owner", () => {
  it("sends the change, then rereads; shows the confirmed state until the reread replaces the profile", async () => {
    h.setFollow.mockResolvedValue({ value: true });
    const settled = vi.fn(async () => undefined), first = {};
    const hook = renderHook(({ authority }) => useCreatorFollow(C1, false, authority, settled), { initialProps: { authority: first as unknown } });
    await act(async () => { await hook.result.current.toggle(); });
    expect(h.setFollow).toHaveBeenCalledWith(C1, true, expect.stringMatching(/^[0-9a-f-]{36}$/u));
    expect(settled).toHaveBeenCalledOnce();
    expect(hook.result.current.following).toBe(true);
    hook.rerender({ authority: {} });  // The authoritative profile arrives (still unfollowed here): it wins.
    expect(hook.result.current.following).toBe(false);
  });

  it("retries an unconfirmed change with the same key and does not reread", async () => {
    h.setFollow.mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "OFFLINE", message: "网络不可用" })).mockResolvedValueOnce({ value: true });
    const settled = vi.fn(async () => undefined);
    const hook = renderHook(() => useCreatorFollow(C1, false, null, settled));
    await act(async () => { await hook.result.current.toggle(); });
    expect(hook.result.current.error).toBe("网络不可用");
    expect(settled).not.toHaveBeenCalled();
    await act(async () => { await hook.result.current.toggle(); });
    expect(h.setFollow.mock.calls[0]![2]).toBe(h.setFollow.mock.calls[1]![2]);
    expect(settled).toHaveBeenCalledOnce();
  });

  it("asks a signed-out visitor to sign in instead of sending anything", async () => {
    h.session = { ...h.session, status: "signed-out" }; h.login = vi.fn();
    const hook = renderHook(() => useCreatorFollow(C1, false, null, vi.fn()));
    await act(async () => { await hook.result.current.toggle(); });
    expect(h.login).toHaveBeenCalledOnce(); expect(h.setFollow).not.toHaveBeenCalled();
  });
});

describe("market following reads", () => {
  const client = (data: unknown) => ({ requestWithMetadata: vi.fn(async () => ({ status: 200, data, requestId: "r", clientRequestId: "c", traceId: null })) });
  it("decodes followed stores and products strictly", async () => {
    const stores = client({ items: [{ id: S1, creator_id: C1, name: "微光首饰", logo_url: "/logo.webp", products: 3, new_products: 2, followed_at: "2026-11-03T00:00:00Z" }], suggestions: [] });
    await expect(createMarketFollowingRepository(stores as never, { publicAssetOrigin: "https://api.example" }).stores()).resolves.toEqual({
      items: [{ id: S1, creatorId: C1, name: "微光首饰", logoUrl: "https://api.example/logo.webp", products: 3, newProducts: 2 }], suggestions: [] });
    const both = client({ items: [{ id: S1, creator_id: C1, name: "甲", logo_url: null, products: 1, new_products: 0 }], suggestions: [{ id: S2, creator_id: C1, name: "乙", logo_url: null, products: 1, new_products: 0 }] });
    await expect(createMarketFollowingRepository(both as never).stores()).rejects.toMatchObject({ code: "INVALID_MARKET_FOLLOWING_RESPONSE" });
    const products = client({ source: "favorites", items: [{ id: P1, name: "圆月吊坠项链", cover_url: null, category: "首饰", base_price: 199, currency: "CNY", customizable: true, store: { id: S1, name: "微光首饰" }, is_new: false }], next_cursor: null });
    const repository = createMarketFollowingRepository(products as never);
    await expect(repository.products("favorites")).resolves.toMatchObject({ items: [{ id: P1, storeName: "微光首饰", basePrice: 199, isNew: false }], nextCursor: null });
    expect(products.requestWithMetadata).toHaveBeenCalledWith("/api/market/following/products?source=favorites&limit=20", { auth: "required" });
    await expect(repository.products("stores")).rejects.toMatchObject({ code: "INVALID_MARKET_FOLLOWING_RESPONSE" });  // Wrong source echoed.
  });
});

describe("market 关注 tab", () => {
  const ready = (overrides: Record<string, unknown> = {}) => ({ view: { status: "ready", stores: [store(S1, "微光首饰", 2), store(S2, "雪线户外")], suggestions: [],
    products: [{ id: P1, name: "圆月吊坠项链", coverUrl: null, category: "首饰", basePrice: 199, currency: "CNY", customizable: true, storeId: S1, storeName: "微光首饰", isNew: true }], nextCursor: null, ...overrides },
  retry: vi.fn(), refresh: vi.fn(async () => undefined), loadMore: vi.fn(), loadingMore: false, pageFailure: null, capped: false });

  it("asks a signed-out visitor to sign in", () => {
    h.following = { view: { status: "signed-out" }, retry: vi.fn(), refresh: vi.fn(), loadMore: vi.fn(), loadingMore: false, pageFailure: null, capped: false };
    const signIn = vi.fn(); h.session = { ...h.session, status: "signed-out", signIn };
    const view = render(<MarketFollowingSection onOpenStore={vi.fn()} onOpenProduct={vi.fn()} onFindStores={vi.fn()} />);
    fireEvent.click(view.getByRole("button", { name: "登录" }));
    expect(signIn).toHaveBeenCalledOnce();
  });

  it("shows followed stores with new-product hints, opens a store, switches to saved products, and lists all with unfollow", () => {
    h.following = ready();
    const openStore = vi.fn(), openProduct = vi.fn(), findStores = vi.fn();
    const view = render(<MarketFollowingSection onOpenStore={openStore} onOpenProduct={openProduct} onFindStores={findStores} />);
    expect(view.getByText("上新 2")).toBeDefined(); expect(view.queryByText("无新品")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "进入微光首饰店铺" }));
    expect(openStore).toHaveBeenCalledWith(expect.objectContaining({ id: S1 }));
    const card = view.getByRole("button", { name: "查看圆月吊坠项链商品详情" });
    expect(within(card).getByText("新")).toBeDefined();
    fireEvent.click(card); expect(openProduct).toHaveBeenCalledWith(P1);
    fireEvent.click(view.getByRole("button", { name: "找店铺" })); expect(findStores).toHaveBeenCalledOnce();
    fireEvent.click(view.getByRole("button", { name: "我收藏的" }));
    expect(h.followingSources.at(-1)).toBe("favorites");
    fireEvent.click(view.getByRole("button", { name: "全部 2 ›" }));
    const sheet = within(view.getByRole("region", { name: "我关注的店铺" }));
    expect(sheet.getAllByRole("button", { name: "取消关注店铺" })).toHaveLength(2);
  });

  it("suggests stores to follow cleanly without stacking a second empty card when the caller follows none", () => {
    h.following = ready({ stores: [], suggestions: [store(S1, "微光首饰")], products: [] });
    const view = render(<MarketFollowingSection onOpenStore={vi.fn()} onOpenProduct={vi.fn()} onFindStores={vi.fn()} />);
    expect(view.getByText("推荐关注")).toBeDefined();
    expect(view.queryByText("还没有关注店铺")).toBeNull();
    expect(view.queryByText("关注喜欢的店铺，第一时间看到上新。")).toBeNull();
    expect(view.getByRole("button", { name: "关注店铺" })).toBeDefined();
    expect(view.getByText("关注上方店铺后，最新上架会显示在这里")).toBeDefined();
    expect(view.queryByText("暂无上新商品")).toBeNull();
  });

  it("shows the empty product card when followed stores currently have no new items", () => {
    h.following = ready({ stores: [store(S1, "微光首饰", 0)], suggestions: [], products: [] });
    const view = render(<MarketFollowingSection onOpenStore={vi.fn()} onOpenProduct={vi.fn()} onFindStores={vi.fn()} />);
    expect(view.getByText("暂无上新商品")).toBeDefined();
    expect(view.getByRole("button", { name: "去推荐逛逛" })).toBeDefined();
  });

  it("suppresses loading flash under 220ms and renders matching CardsSkeleton after 220ms", () => {
    vi.useFakeTimers();
    h.following = { view: { status: "loading" }, retry: vi.fn(), refresh: vi.fn(), loadMore: vi.fn(), loadingMore: false, pageFailure: null, capped: false };
    const view = render(<MarketFollowingSection onOpenStore={vi.fn()} onOpenProduct={vi.fn()} onFindStores={vi.fn()} />);
    expect(view.queryByRole("progressbar", { name: "正在加载关注…" })).toBeNull();
    expect(view.queryByText("正在加载关注…")).toBeNull();
    act(() => { vi.advanceTimersByTime(219); });
    expect(view.queryByRole("progressbar", { name: "正在加载关注…" })).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(view.getByRole("progressbar", { name: "正在加载关注…" })).toBeDefined();
    expect(view.queryByText("正在加载关注…")).toBeNull();
  });
});
