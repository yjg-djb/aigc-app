import { useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConnectedMarketData } from "../src/features/market/useMarketCatalog.ts";
import type { PublicProductListItem } from "../src/shared/catalog/publicCatalogTypes.ts";
import type { Campaign } from "../src/shared/catalog/crowdfundingRepository.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const h = vi.hoisted(() => ({ binding: "account-A", pendingFavorites: false, refreshing: false, refreshError: null as MobileApiError | null,
  gates: new Map<string, boolean>(), mounts: new Map<string, number>(), images: new Map<string, number>(),
  frames: new Map<number, FrameRequestCallback>(), frameId: 0, recommendedVisibility: vi.fn(),
}));
vi.mock("react-native", async importOriginal => ({ ...await importOriginal<typeof import("react-native")>(), ...await import("./market-test-native.tsx") }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: h.binding, signIn: vi.fn(), verify: vi.fn() }) }));
vi.mock("../src/platform/navigation/LoginRedirect.tsx", () => ({ useLoginRedirect: () => null }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid/api" } }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: ({ uri }: { uri: string }) => {
  useEffect(() => { h.images.set(uri, (h.images.get(uri) ?? 0) + 1); }, [uri]);
  return <img src={uri} alt="商品图片" />;
} }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: () => null }));
vi.mock("../src/features/content/useCreatorFollow.ts", () => ({ useCreatorFollow: () => ({ following: true, busy: false, error: null, toggle: vi.fn() }) }));
vi.mock("../src/features/market/useMarketFollowing.ts", async () => {
  const { useScreenActivity } = await import("../src/platform/navigation/ScreenFocus.tsx");
  return { useMarketFollowing: (source: string, visible: boolean) => {
    const active = useScreenActivity() && visible; useTrack(`following-${source}`, active);
    return { stores: [store], suggestions: [], storesLoading: false, storesError: null,
      view: source === "favorites" && h.pendingFavorites ? { status: "loading" } : { status: "ready", stores: [store], suggestions: [],
        products: [{ id: source, name: source === "stores" ? "上新戒指" : "收藏戒指", coverUrl: `https://synthetic.invalid/${source}.jpg`, category: "戒指", basePrice: 199, currency: "CNY", customizable: true, storeId: store.id, storeName: store.name, isNew: true }], nextCursor: "page-2" },
      retry: vi.fn(), refresh: vi.fn(), loadMore: vi.fn(), loadingMore: false, pageFailure: null, capped: false, refreshing: h.refreshing, refreshError: h.refreshError };
  } };
});
vi.mock("../src/features/market/useCrowdfunding.ts", async () => {
  const { useScreenActivity } = await import("../src/platform/navigation/ScreenFocus.tsx");
  return { useCrowdfundingList: (filter: string, visible: boolean) => {
    useTrack(`crowdfunding-${filter}`, useScreenActivity() && visible);
    return { read: { status: "ready", data: { items: [{ ...campaign, id: filter }], nextCursor: null } }, retry: vi.fn(), loadMore: vi.fn(), loadingMore: false, moreFailed: false, capped: false, refreshing: h.refreshing, refreshError: h.refreshError };
  } };
});
vi.mock("../src/features/market/CrowdfundingDetailScreen.tsx", async () => {
  const { useScreenActivity } = await import("../src/platform/navigation/ScreenFocus.tsx");
  return { CrowdfundingDetailScreen: ({ onBack, onOpenStore }: { onBack: () => void; onOpenStore: (value: typeof store) => void }) => {
    useTrack("campaign-detail", useScreenActivity()); const [note, setNote] = useState("");
    return <div><input aria-label="预约备注" value={note} onChange={event => setNote(event.target.value)} /><button onClick={() => onOpenStore(store)}>众筹店铺</button><button onClick={onBack}>返回众筹列表</button></div>;
  } };
});
vi.mock("../src/features/content/PublicEntityDetailScreen.tsx", async () => {
  const { useScreenActivity } = await import("../src/platform/navigation/ScreenFocus.tsx");
  return { PublicEntityDetailScreen: ({ onBack }: { onBack: () => void }) => {
    useTrack("store-detail", useScreenActivity()); return <button onClick={onBack}>返回店铺上层</button>;
  } };
});

import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { ConnectedMarketScreen } from "../src/features/market/ConnectedMarketScreen.tsx";
import { marketNativeLists } from "./market-test-native-state.ts";

function useTrack(key: string, active: boolean) {
  useEffect(() => { h.mounts.set(key, (h.mounts.get(key) ?? 0) + 1); return () => { h.gates.delete(key); }; }, [key]);
  useEffect(() => { h.gates.set(key, active); }, [key, active]);
}
const store = { id: "store-A", creatorId: "creator-A", name: "微光首饰", logoUrl: null, products: 2, newProducts: 1 };
const campaign = { id: "campaign-A", status: "live", title: "银戒众筹", coverUrl: "https://synthetic.invalid/campaign.jpg", reservedQuantity: 12, targetQuantity: 100,
  endsAt: "2099-12-01T00:00:00Z", viewerReservation: null, finalPrice: null, priceMin: 99, priceMax: 129, currency: "CNY", store } as Campaign;
const product: PublicProductListItem = { id: "product-A", name: "推荐戒指", category: "戒指", resourceType: "product", description: "支持刻字", coverUrl: "https://synthetic.invalid/recommended.jpg", gallery: [],
  basePrice: 199, currency: "CNY", deliveryDays: { minimum: 1, maximum: 2 }, afterSalesSummary: "", shipping: { method: "快递", fee: 0 }, priceVersion: "price-A", priceUpdatedAt: "2026-11-10", customizable: true, metadata: {}, store: null, storeId: null, variantCount: 0, hasVariants: false };
const evidence = { auth: "none" as const, scope: "public-product-page" as const, clientRequestId: "client-A", requestId: "request-A", traceId: null };
const data: ConnectedMarketData = { products: [product], nextProductCursor: null, productsCapped: false, productPresentationEvidence: evidence,
  experiencePresentationEvidence: { ...evidence, scope: "public-market-experience" }, experience: { version: { id: "v", number: 1, label: "栏目", cacheVersion: "v", source: "database" }, items: [], nextCursor: null, fallback: false, capped: false } };
function screen(active = true) { return <ScreenFocusContext.Provider value={active}><ConnectedMarketScreen key={h.binding} state={{ status: "content", data }} loadingMoreProducts={false} productPageFailure={null} maxLoaded={100}
  onLoadMoreProducts={vi.fn()} onOpenProduct={vi.fn()} onRetry={vi.fn()} onOpenCart={vi.fn()} onOpenSearch={vi.fn()} onRecommendedVisibleChange={h.recommendedVisibility} /></ScreenFocusContext.Provider>; }
function flushFrames() { act(() => { const frames = [...h.frames.values()]; h.frames.clear(); for (const frame of frames) frame(0); }); }
beforeEach(() => {
  h.binding = "account-A"; h.pendingFavorites = false; h.refreshing = false; h.refreshError = null; h.gates.clear(); h.mounts.clear(); h.images.clear(); h.frames.clear(); h.frameId = 0; h.recommendedVisibility.mockClear();
  vi.stubGlobal("require", () => 1);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { const id = ++h.frameId; h.frames.set(id, callback); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => h.frames.delete(id));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("lazily retains subpages, source selection and image instances with only the selected pane focused", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const view = render(screen()); const recommended = view.getByTestId("market-recommended-list");
  expect(h.mounts.size).toBe(0); expect(h.recommendedVisibility).toHaveBeenLastCalledWith(true);
  fireEvent.click(view.getByRole("button", { name: "关注" }));
  expect(h.gates.get("following-stores")).toBe(true); expect(h.recommendedVisibility).toHaveBeenLastCalledWith(false);
  h.pendingFavorites = true;
  fireEvent.click(view.getByRole("button", { name: "我收藏的" }));
  const favorites = view.getByTestId("market-following-favorites-list");
  expect(within(favorites).getByRole("button", { name: "进入微光首饰店铺" })).toBeDefined();
  expect(within(favorites).getByRole("button", { name: "店铺上新" })).toBeDefined();
  expect(within(favorites).queryByRole("progressbar", { name: "正在加载关注…" })).toBeNull();
  act(() => { vi.advanceTimersByTime(220); });
  expect(within(favorites).getByRole("progressbar", { name: "正在加载关注…" })).toBeDefined();
  h.pendingFavorites = false; view.rerender(screen());
  vi.useRealTimers();
  expect(h.gates.get("following-stores")).toBe(false); expect(h.gates.get("following-favorites")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "推荐" }));
  expect(view.getByTestId("market-recommended-list")).toBe(recommended);
  expect(h.images.get(product.coverUrl!)).toBe(1);
  fireEvent.click(view.getByRole("button", { name: "关注" }));
  expect(view.getByTestId("market-following-favorites-list")).toBe(favorites);
  expect(h.mounts.get("following-favorites")).toBe(1);
  view.rerender(screen(false)); expect([...h.gates.values()].every(active => !active)).toBe(true);
  view.rerender(screen(true)); expect(h.gates.get("following-favorites")).toBe(true); expect(h.gates.get("following-stores")).toBe(false);
});

it("restores each list offset after a hidden zero layout without treating hidden scroll events as user movement", () => {
  const view = render(screen()); const recommendation = marketNativeLists.get("market-recommended-list")!;
  act(() => recommendation.scroll(420)); fireEvent.click(view.getByRole("button", { name: "关注" }));
  const stores = marketNativeLists.get("market-following-stores-list")!;
  act(() => { recommendation.layout(0); recommendation.scroll(0); stores.scroll(180); });
  fireEvent.click(view.getByRole("button", { name: "推荐" })); flushFrames(); expect(recommendation.restores).toEqual([]);
  act(() => recommendation.layout(640)); flushFrames(); expect(recommendation.restores).toEqual([420]);
  fireEvent.click(view.getByRole("button", { name: "关注" })); flushFrames(); expect(stores.restores).toEqual([180]);
  expect(marketNativeLists.get("market-recommended-list")).toBe(recommendation);
});


it("ignores a late native clamp until restoration is acknowledged and yields to a new user drag", () => {
  const view = render(screen()); const list = marketNativeLists.get("market-recommended-list")!;
  act(() => list.scroll(360)); fireEvent.click(view.getByRole("button", { name: "关注" }));
  // Some native sequences deliver visibility before the hidden zero-height layout.
  fireEvent.click(view.getByRole("button", { name: "推荐" })); flushFrames();
  expect(list.restores).toEqual([360]);
  act(() => { list.layout(0); list.scroll(0); list.layout(640); list.contentSize(1400); }); flushFrames();
  expect(list.restores).toEqual([360, 360]);
  act(() => list.scroll(360));
  fireEvent.click(view.getByRole("button", { name: "关注" })); fireEvent.click(view.getByRole("button", { name: "推荐" }));
  // A touch drag before the queued restoration wins; no delayed scroll command fights the user.
  act(() => { list.drag(90); list.scroll(90); }); flushFrames(); expect(list.restores).toEqual([360, 360]);
  fireEvent.click(view.getByRole("button", { name: "关注" })); fireEvent.click(view.getByRole("button", { name: "推荐" })); flushFrames();
  expect(list.restores.at(-1)).toBe(90);
});

it("retains crowdfunding filter lists and the current campaign while its store is open", () => {
  const view = render(screen()); fireEvent.click(view.getByRole("button", { name: "众筹" }));
  const live = view.getByTestId("market-crowdfunding-live-list");
  fireEvent.click(view.getByRole("button", { name: "即将截止" }));
  const ending = view.getByTestId("market-crowdfunding-ending-list");
  fireEvent.click(view.getByRole("button", { name: "已达成" }));
  fireEvent.click(view.getByRole("button", { name: "即将截止" }));
  expect(view.getByTestId("market-crowdfunding-ending-list")).toBe(ending); expect(h.mounts.get("crowdfunding-ending")).toBe(1);
  fireEvent.click(view.getByRole("button", { name: "查看众筹银戒众筹" }));
  const note = view.getByRole("textbox", { name: "预约备注" }); fireEvent.change(note, { target: { value: "保留预约选择" } });
  expect(h.gates.get("crowdfunding-ending")).toBe(false);
  fireEvent.click(view.getByRole("button", { name: "众筹店铺" })); expect(h.gates.get("campaign-detail")).toBe(false);
  fireEvent.click(view.getByRole("button", { name: "返回店铺上层" }));
  expect(view.getByRole("textbox", { name: "预约备注" })).toBe(note); expect((note as HTMLInputElement).value).toBe("保留预约选择"); expect(h.mounts.get("campaign-detail")).toBe(1);
  fireEvent.click(view.getByRole("button", { name: "返回众筹列表" }));
  expect(view.queryByRole("textbox", { name: "预约备注" })).toBeNull(); expect(view.getByTestId("market-crowdfunding-ending-list")).toBe(ending);
  fireEvent.click(view.getByRole("button", { name: "进行中" })); expect(view.getByTestId("market-crowdfunding-live-list")).toBe(live);
  expect(h.gates.get("crowdfunding-live")).toBe(true); expect(h.gates.get("crowdfunding-ending")).toBe(false);
});

it("keeps source content on refresh failure and disables stale-cursor pagination while refreshing", () => {
  const view = render(screen()); fireEvent.click(view.getByRole("button", { name: "关注" })); const list = view.getByTestId("market-following-stores-list");
  h.refreshing = true; view.rerender(screen());
  expect(view.getByRole("button", { name: "加载更多" }).hasAttribute("disabled")).toBe(true);
  h.refreshing = false; h.refreshError = new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic" }); view.rerender(screen());
  expect(view.getByTestId("market-following-stores-list")).toBe(list); expect(view.getByText("刷新失败，暂时显示上次内容。")).toBeDefined();
  expect(view.getByRole("button", { name: "查看上新戒指商品详情" })).toBeDefined(); expect(view.getByRole("button", { name: "加载更多" }).hasAttribute("disabled")).toBe(false);
});

it("drops all retained lists and selections with the account-owned navigation tree", () => {
  const view = render(screen()); fireEvent.click(view.getByRole("button", { name: "关注" })); fireEvent.click(view.getByRole("button", { name: "我收藏的" }));
  const previous = view.getByTestId("market-recommended-list"); h.binding = "account-B"; view.rerender(screen());
  expect(view.queryByTestId("market-following-favorites-list")).toBeNull(); expect(view.getByTestId("market-recommended-list")).not.toBe(previous);
  expect(h.gates.size).toBe(0); expect(h.recommendedVisibility).toHaveBeenLastCalledWith(true);
});
