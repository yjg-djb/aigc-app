import { createElement, forwardRef, useEffect, useImperativeHandle, type Ref, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PublicContent } from "../src/shared/content/publicContentTypes.ts";
import type { PublicReadState } from "../src/shared/api/publicReadState.ts";
import type { PublicContentFeedView } from "../src/features/content/usePublicContentFeed.ts";
import type { ConnectedMarketData } from "../src/features/market/useMarketCatalog.ts";
import type { PublicProductListItem } from "../src/shared/catalog/publicCatalogTypes.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";

const boundary = vi.hoisted(() => ({
  feed: { status: "loading" } as PublicReadState<PublicContentFeedView>,
  feedback: "idle", pageError: null as MobileApiError|null, endReached: null as null|(()=>void),
  listMounts: 0, scrollToIndex: vi.fn(), anchor: null as string | null,
  viewable: null as null | ((event: { viewableItems: { index: number; isViewable: boolean }[] }) => void),
  layoutHeight: 640, keyboard: new Map<string, Set<() => void>>(),
  status: "signed-out", retry: vi.fn(), loadMore: vi.fn(), signIn: vi.fn(), verify: vi.fn(), accept: vi.fn(), like: vi.fn(), save: vi.fn(), follow: vi.fn(),
}));
// DOM rendering checks real page composition and event wiring, not native pixels or API acceptance.
vi.mock("react-native", async importOriginal => {
  const { PanResponder, Animated, BackHandler, PixelRatio, AppState, Dimensions, Easing } = await importOriginal<typeof import("react-native")>();
  function View({ children, testID, onLayout }: { children?: ReactNode; testID?: string; onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void }) {
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { width: 390, height: boundary.layoutHeight } } }); }, [onLayout]);
    return createElement("div", { "data-testid": testID }, children);
  }
  function Pressable({ children, onPress, disabled, accessibilityLabel, accessibilityState }: { children?: ReactNode; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string; accessibilityState?: { selected?: boolean; expanded?: boolean } }) {
    return createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel, "aria-pressed": accessibilityState?.selected, "aria-expanded": accessibilityState?.expanded }, children);
  }
  const FlatList = forwardRef(function FlatList({ data, renderItem, ListHeaderComponent, ListFooterComponent, pagingEnabled, onEndReached, initialScrollIndex, onViewableItemsChanged }: {
    data: readonly unknown[]; renderItem: (value: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode; ListFooterComponent?: ReactNode; pagingEnabled?: boolean; initialScrollIndex?: number;
    onEndReached?: () => void; onViewableItemsChanged?: NonNullable<typeof boundary.viewable>;
  }, ref: Ref<{ scrollToIndex: typeof boundary.scrollToIndex }>) {
    if (pagingEnabled) { boundary.endReached = onEndReached ?? null; boundary.viewable = onViewableItemsChanged ?? null; }
    useEffect(() => { if (pagingEnabled) boundary.listMounts++; }, [pagingEnabled]);
    useImperativeHandle(ref, () => ({ scrollToIndex: boundary.scrollToIndex }), []);
    return createElement("div", { "data-testid": pagingEnabled ? "paged-feed" : "catalog-list", "data-initial-index": initialScrollIndex },
      ListHeaderComponent, data.map((item, i) => createElement("div", { key: i }, renderItem({ item, index: i }))), ListFooterComponent);
  });
  const Keyboard = { isVisible: () => false, addListener: (name: string, callback: () => void) => {
    const listeners = boundary.keyboard.get(name) ?? new Set<() => void>(); boundary.keyboard.set(name, listeners); listeners.add(callback);
    return { remove: () => { listeners.delete(callback); } };
  } };
  return { View, Keyboard, KeyboardAvoidingView: View, SafeAreaView: View, ScrollView: View, Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children), Pressable, FlatList, PanResponder, Animated, BackHandler, PixelRatio, AppState, Dimensions, Easing,
    Modal: ({ visible, children, onShow }: { visible?: boolean; children?: ReactNode; onShow?: () => void }) => {
      useEffect(() => { if (visible) onShow?.(); }, [visible]);
      return visible ? createElement("section", null, children) : null;
    },
    Image: ({ accessibilityLabel }: { accessibilityLabel?: string }) => createElement("img", { alt: accessibilityLabel ?? "" }),
    TextInput: ({ value, onChangeText, accessibilityLabel }: { value: string; onChangeText: (value: string) => void; accessibilityLabel?: string }) => createElement("input", { value, "aria-label": accessibilityLabel, onChange: (event: { target: { value: string } }) => onChangeText(event.target.value) }),
    ActivityIndicator: () => createElement("span", null, "loading"), useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    StatusBar: { currentHeight: 32 },
    Platform: { OS: "android", select: (value: { android?: unknown; default?: unknown }) => value.android ?? value.default }, StyleSheet: { create: <T,>(value: T) => value, absoluteFill: {}, hairlineWidth: 1 },
  };
});
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid/api" } }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: boundary.status, sessionBinding: null, busy: false, signIn: boundary.signIn, verify: boundary.verify }) }));
vi.mock("../src/features/content/usePublicContentFeed.ts", () => ({ usePublicContentFeed: (_mode: string, _revision: number, anchor: string | null) => (boundary.anchor = anchor, { state: boundary.feed, retry: boundary.retry, loadMore: boundary.loadMore, acceptAuthoritative: boundary.accept, loadingMore: false, loadMoreError: boundary.pageError, maxLoaded: 100 }) }));
vi.mock("../src/features/content/usePublicContentActions.ts", () => ({ usePublicContentActions: () => ({ sessionStatus: boundary.status, sessionBusy: false, authenticate: boundary.signIn, toggleLike: boundary.like, toggleSave: boundary.save, toggleFollow: boundary.follow, mutation: { busy: false, feedback: { status: boundary.feedback, message:"已点赞" }, retry: vi.fn() } }) }));
vi.mock("../src/features/content/PublicContentCommentsSheet.tsx", () => ({ PublicContentCommentsSheet: ({ visible }: { visible: boolean }) => visible ? <div>评论面板</div> : null }));
vi.mock("../src/features/content/useContentRelatedProducts.ts", () => ({ useContentRelatedProducts: () => ({ items: { "product-A": { status: "error", error: new MobileApiError({ kind: "network", code: "OFFLINE", message: "商品暂时无法加载。" }) } }, retry: vi.fn() }) }));
vi.mock("../src/features/content/usePublicSearch.ts", () => ({ usePublicSearch: () => ({ state: { status: "empty" }, retry: vi.fn() }) }));
vi.mock("../src/features/content/ContentMutationFeedbackView.tsx", () => ({ ContentMutationFeedbackView: ({ onAuthenticate }: { onAuthenticate: () => void }) => <button onClick={onAuthenticate}>登录反馈</button> }));
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { PublicDiscoverScreen } from "../src/features/discover/PublicDiscoverScreen.tsx";
import { ConnectedMarketScreen } from "../src/features/market/ConnectedMarketScreen.tsx";
import { MarketProductCard } from "../src/features/market/MarketProductCard.tsx";
import { ContentRelatedProducts } from "../src/features/content/ContentRelatedProducts.tsx";
import { selectMarketPresentation } from "../src/features/market/marketPresentation.ts";

const content: PublicContent = { id: "content-A", kind: "product", title: "服务端作品甲", body: "真实作品说明", coverUrl: null, videoUrl: null, author: { id: "author-A", name: "作者甲", avatarUrl: null }, relatedProductIds: ["product-A"], publicationVersion: 1, publishedAt: "2026-09-08T00:00:00Z", metrics: { saves: null, likes: 7, comments: 2, shares: 0 }, viewer: { liked: false, saved: false, followingAuthor: false } };
const evidence = { auth: "none" as const, scope: "public-product-page" as const, clientRequestId: "client-A", requestId: "request-A", traceId: null };
const product: PublicProductListItem = { id: "product-A", name: "星环戒指", category: "戒指", resourceType: "product", description: "支持刻字的商品说明", coverUrl: null, gallery: [], basePrice: 199, currency: "CNY", deliveryDays: { minimum: 1, maximum: 2 }, afterSalesSummary: "", shipping: { method: "快递", fee: 0 }, priceVersion: "price-A", priceUpdatedAt: "2026-09-08", customizable: true, metadata: {}, store: null, storeId: null, variantCount: 0, hasVariants: false };
const data: ConnectedMarketData = { products: [product, { ...product, id: "template-B", name: "雪山模板", category: "服装", resourceType: "template", customizable: false }], nextProductCursor: "page-2", productsCapped: false, productPresentationEvidence: evidence, experiencePresentationEvidence: { ...evidence, scope: "public-market-experience" }, experience: { version: { id: "version-A", number: 1, label: "栏目", cacheVersion: "cache-A", source: "database" }, items: [], nextCursor: null, fallback: false, capped: false } };
const openProduct = vi.fn();
const openAccount = vi.fn();
const openSearch = vi.fn();
function market(state: Parameters<typeof ConnectedMarketScreen>[0]["state"]) { return <ConnectedMarketScreen state={state} loadingMoreProducts={false} productPageFailure={null} loadingMoreExperience={false} experiencePageFailure={null} maxLoaded={100} onLoadMoreProducts={boundary.loadMore} onLoadMoreExperience={vi.fn()} onOpenProduct={openProduct} onRetry={boundary.retry} onOpenCart={boundary.signIn} onOpenSearch={openSearch} />; }
function discover() { return <PublicDiscoverScreen onOpenPublishing={vi.fn()} contentFeedRevision={0} onOpenContent={vi.fn()} onOpenProduct={openProduct} onOpenAccount={openAccount} onSearch={vi.fn()} />; }
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("require", () => 1); boundary.layoutHeight = 640; boundary.listMounts = 0; boundary.anchor = null; boundary.viewable = null; boundary.keyboard.clear(); boundary.feed = { status: "loading" }; boundary.status = "signed-out"; boundary.feedback = "idle"; boundary.pageError=null; boundary.endReached=null; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps the immersive shell and retry instead of demo stories when the API fails", () => {
  boundary.feed = { status: "error", error: new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic transport detail" }) };
  const view = render(discover()); expect(view.getByTestId("public-discover-immersive")).toBeDefined(); expect(view.getByText("推荐")).toBeDefined(); expect(view.queryByText("真实内容流")).toBeNull(); expect(view.queryByText(content.title)).toBeNull();
  fireEvent.click(view.getByText("重新加载")); expect(boundary.retry).toHaveBeenCalledTimes(1); expect(view.queryByText(/OFFLINE/)).toBeNull();
  fireEvent.click(view.getByText("查看连接详情")); expect(view.getByText(/OFFLINE/)).toBeDefined();
});
it("opens the sign-in panel for a protected following feed without starting browser login", () => {
  boundary.feed = { status: "error", error: new MobileApiError({ kind: "authentication", code: "AUTHENTICATION_REQUIRED", message: "authentication required", status: 401 }) };
  const view = render(discover()); fireEvent.click(view.getByText("登录")); expect(openAccount).toHaveBeenCalledTimes(1); expect(boundary.signIn).not.toHaveBeenCalled(); expect(boundary.verify).not.toHaveBeenCalled(); expect(view.queryByTestId("public-story-page")).toBeNull();
});
it("opens sign-in for anonymous interactions and never resumes a write automatically after login", () => {
  boundary.feed = { status: "content", data: { items: [content], nextCursor: null, capped: false, presentationEvidence: { ...evidence, auth: "optional", scope: "public-content-feed-recommend" } } };
  const view = render(discover()); expect(view.getByTestId("paged-feed")).toBeDefined(); expect(view.getByText(content.title)).toBeDefined();
  expect(view.getByRole("button", { name: `分享，${content.metrics.shares}` })).toBeDefined();
  // Zero or unknown counts show the action word; a real count shows the number.
  expect(view.getByText("收藏")).toBeDefined(); expect(view.getByText("分享")).toBeDefined();
  expect(view.getByText("7")).toBeDefined(); expect(view.queryByText("0")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "点赞，7" }));
  fireEvent.click(view.getByRole("button", { name: "收藏" }));
  fireEvent.click(within(view.getByTestId("public-story-page")).getByRole("button", { name: "关注" }));
  expect(openAccount).toHaveBeenCalledTimes(3); expect(boundary.signIn).not.toHaveBeenCalled(); expect(boundary.verify).not.toHaveBeenCalled();
  boundary.status = "authenticated"; view.rerender(discover());
  expect(boundary.like).not.toHaveBeenCalled(); expect(boundary.save).not.toHaveBeenCalled(); expect(boundary.follow).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "点赞，7" })); expect(boundary.like).toHaveBeenCalledTimes(1);
});
it("wires the real DiscoverScreen account route for retained-session verification", async () => {
  const { DiscoverScreen } = await import("../src/features/discover/DiscoverScreen.tsx");
  boundary.status = "unverified";
  boundary.feed = { status: "error", error: new MobileApiError({ kind: "authentication", code: "AUTHENTICATION_REQUIRED", message: "authentication required", status: 401 }) };
  const navigate = vi.fn();
  const view = render(<DiscoverScreen contentFeedRevision={0} onCheckout={vi.fn()} onCustomize={vi.fn()} onOpen={navigate} onOpenContent={vi.fn()} onOpenProduct={openProduct} />);
  fireEvent.click(view.getByText("重新登录")); expect(navigate).toHaveBeenCalledExactlyOnceWith("account-center");
  expect(boundary.signIn).not.toHaveBeenCalled(); expect(boundary.verify).not.toHaveBeenCalled();
  expect(boundary.like).not.toHaveBeenCalled(); expect(boundary.save).not.toHaveBeenCalled(); expect(boundary.follow).not.toHaveBeenCalled();
});
it("closes interaction feedback before navigating to sign-in", () => {
  boundary.status = "authenticated"; boundary.feedback = "failure";
  boundary.feed = { status: "content", data: { items: [content], nextCursor: null, capped: false, presentationEvidence: { ...evidence, auth: "optional", scope: "public-content-feed-recommend" } } };
  const view = render(discover()); fireEvent.click(view.getByText("查看操作结果"));
  fireEvent.click(view.getByRole("button", { name: "登录反馈" }));
  expect(openAccount).toHaveBeenCalledTimes(1); expect(view.queryByText("登录反馈")).toBeNull();
  expect(boundary.signIn).not.toHaveBeenCalled(); expect(boundary.like).not.toHaveBeenCalled();
});
it("dispatches authenticated actions without locally incrementing counts and opens exact related IDs", () => {
  boundary.status = "authenticated"; boundary.feed = { status: "content", data: { items: [content], nextCursor: null, capped: false, presentationEvidence: { ...evidence, auth: "optional", scope: "public-content-feed-recommend" } } };
  const view = render(discover()); fireEvent.click(view.getByRole("button", { name: "点赞，7" })); expect(boundary.like).toHaveBeenCalledTimes(1); expect(view.getByRole("button", { name: "点赞，7" })).toBeDefined();
  fireEvent.click(view.getByText("关联商品 · 1")); fireEvent.click(view.getByRole("button", { name: "查看关联商品1" })); expect(openProduct).toHaveBeenCalledWith("product-A");
});
it("keeps search and retry on failure and makes subsidiary collections reachable through the stores sheet", () => {
  const view = render(market({ status: "error", error: new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic error" }) }));
  expect(view.queryByTestId("market-template-section")).toBeNull();
  expect(view.queryByText(product.name)).toBeNull(); expect(view.queryByText("真实数据 · 只读")).toBeNull(); fireEvent.click(view.getByText("重新加载")); expect(boundary.retry).toHaveBeenCalledTimes(1);
  expect(view.queryByRole("button", { name: "品牌店铺" })).toBeNull();
  expect(view.queryByRole("button", { name: "商品管理" })).toBeNull();
});
it("filters real product rows by category and routes exact IDs to detail", () => {
  const view = render(market({ status: "content", data }));
  expect(view.queryByText("查看连接详情")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "戒指" })); expect(view.getByText(product.name)).toBeDefined(); expect(view.queryByText("雪山模板")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: /查看星环戒指/ })); expect(openProduct).toHaveBeenCalledWith(product.id); expect(view.queryByText(/GET Request ID/)).toBeNull();
});
it("does not classify an ordinary product or topic as a template or a store", () => {
  const result = selectMarketPresentation({ ...data, products: [product], experience: { ...data.experience, items: [{ id: "topic-A", key: "topic", type: "topic", sortOrder: 0, title: "专题", subtitle: "", assetUrl: null, payload: {}, storeId: null }] } }, "", null, "all");
  expect(result.templates).toEqual([]); expect(result.brands).toEqual([]); expect(result.topics).toHaveLength(1); expect(result.products).toEqual([product]);
});
it("normalizes query text and combines category and capability filters without mutating data", () => {
  const snapshot = JSON.stringify(data); expect(selectMarketPresentation(data, " 星环 ", "戒指", "customizable").products).toEqual([product]); expect(selectMarketPresentation(data, "不存在", null, "all").products).toEqual([]); expect(selectMarketPresentation(data, "雪山", "服装", "template").templates).toHaveLength(0); expect(JSON.stringify(data)).toBe(snapshot);
});

it("keeps standard stock in the market while excluding it from both template projections", () => {
  const template: PublicProductListItem = { ...product, id: "custom-template", resourceType: "template" };
  const mixed = { ...data, products: [...data.products, template] };
  expect(selectMarketPresentation(mixed, "", null, "all").products).toHaveLength(3);
  expect(selectMarketPresentation(mixed, "", null, "all").templates).toEqual([template]);
  expect(selectMarketPresentation(mixed, "", null, "template").products).toEqual([template]);
});

it("opens the standalone public search page from the market search entry", () => {
 const view=render(market({status:"content",data}));fireEvent.click(view.getByRole("button",{name:"搜索商品或店铺"}));expect(openSearch).toHaveBeenCalledTimes(1);
});


it("keeps submitting and confirmed interactions inline instead of covering the feed",()=>{
  boundary.status="authenticated";boundary.feed={status:"content",data:{items:[content],nextCursor:null,capped:false,presentationEvidence:{...evidence,auth:"optional",scope:"public-content-feed-recommend"}}};
  const view=render(discover());fireEvent.click(view.getByRole("button",{name:"点赞，7"}));
  boundary.feedback="submitting";view.rerender(discover());expect(view.queryByText("登录反馈")).toBeNull();
  boundary.feedback="success";view.rerender(discover());expect(view.queryByText("已点赞")).toBeNull();expect(view.queryByText("登录反馈")).toBeNull();
  expect(view.getByRole("button", { name: "点赞，7" })).toBeDefined();
});

it("stops automatic pagination after failure and lets the reader explicitly retry or refresh at the end",()=>{
  boundary.feed={status:"content",data:{items:[content],nextCursor:"next-page",capped:false,presentationEvidence:{...evidence,auth:"optional",scope:"public-content-feed-recommend"}}};
  const view=render(discover());boundary.endReached?.();expect(boundary.loadMore).toHaveBeenCalledTimes(1);
  boundary.pageError=new MobileApiError({kind:"network",code:"OFFLINE",message:"续页失败"});view.rerender(discover());boundary.endReached?.();boundary.endReached?.();expect(boundary.loadMore).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button",{name:"重新加载"}));expect(boundary.loadMore).toHaveBeenCalledTimes(2);
  boundary.pageError=null;boundary.feed={...boundary.feed,data:{...boundary.feed.data,nextCursor:null,capped:true}};view.rerender(discover());
  fireEvent.click(view.getByRole("button",{name:"刷新看看新作品"}));expect(boundary.retry).toHaveBeenCalledTimes(1);
});


it("anchors an opened home work and resets to the latest list on explicit refresh",()=>{
  boundary.feed={status:"content",data:{items:[content,{...content,id:"content-B",title:"第二条作品"}],nextCursor:null,capped:false,presentationEvidence:{...evidence,auth:"optional",scope:"public-content-feed-recommend"}}};
  const open=vi.fn();const view=render(<PublicDiscoverScreen onOpenPublishing={vi.fn()} contentFeedRevision={0} onOpenContent={open} onOpenProduct={openProduct} onOpenAccount={openAccount} onSearch={openSearch}/>);
  fireEvent.click(view.getByText("第二条作品"));expect(open).toHaveBeenCalledWith("content-B");expect(view.getByTestId("paged-feed").getAttribute("data-initial-index")).toBe("1");
  fireEvent.click(view.getByRole("button",{name:"刷新看看新作品"}));expect(view.getByTestId("paged-feed").getAttribute("data-initial-index")).toBe("0");
});


it("opens publishing from the actual home entry without submitting or starting login itself", async () => {
  const { DiscoverScreen } = await import("../src/features/discover/DiscoverScreen.tsx");
  const navigate = vi.fn();
  const view = render(<DiscoverScreen contentFeedRevision={0} onCheckout={vi.fn()} onCustomize={vi.fn()} onOpen={navigate} onOpenContent={vi.fn()} onOpenProduct={openProduct} />);
  fireEvent.click(view.getByRole("button", { name: "发布作品" }));
  expect(navigate).toHaveBeenCalledExactlyOnceWith("content-publishing");
  expect(boundary.signIn).not.toHaveBeenCalled();
  expect(boundary.like).not.toHaveBeenCalled();
});

it("uses authoritative store names instead of product descriptions without changing product navigation", () => {
  const item = { ...product, store: { id: "store-A", name: "日常衣橱 · 体验店", type: "merchant" as const, status: "active" } };
  const view = render(market({ status: "content", data: { ...data, products: [item] } }));
  expect(view.getByText(item.store.name)).toBeDefined();
  expect(view.queryByText(item.description!)).toBeNull();
  expect(view.getByText("可定制")).toBeDefined(); // A corner label, not the old button-like "+".
  fireEvent.click(view.getByRole("button", { name: `查看${item.name}商品详情` }));
  expect(openProduct).toHaveBeenCalledExactlyOnceWith(item.id);
  view.rerender(market({ status: "content", data: { ...data, products: [{ ...item, store: null }] } }));
  expect(view.queryByText(item.store.name)).toBeNull();
  expect(view.getByText("店铺信息暂缺")).toBeDefined();
});

it("places customization beside the price rather than over the image and leaves a plain card unlabelled", () => {
  const view = render(<MarketProductCard name="样品" imageUrl={null} storeName="店铺" price="¥1,199" customizable width={170} onOpen={vi.fn()} />);
  const price = view.getByText("¥1,199"), label = view.getByText("可定制");
  expect(price.parentElement).toBe(label.parentElement?.parentElement);
  expect(price.parentElement?.textContent).toBe("¥1,199可定制");
  expect(view.queryByText("IDO")).toBeNull();
  expect(view.getByTestId("market-product-placeholder").contains(label)).toBe(false);
  view.rerender(<MarketProductCard name="样品" imageUrl={null} storeName="店铺" price="¥1,199" customizable={false} width={170} onOpen={vi.fn()} />);
  expect(view.queryByText("可定制")).toBeNull();
});
it("hides the related-product section for an unlinked video and retains linked product retry", () => {
  const view = render(<ContentRelatedProducts productIds={[]} onOpenProduct={vi.fn()} />);
  expect(view.container.textContent).toBe("");
  view.rerender(<ContentRelatedProducts productIds={["product-A"]} onOpenProduct={vi.fn()} />);
  expect(view.getByText("关联商品")).toBeDefined(); expect(view.getByText("商品暂时无法加载")).toBeDefined();
});

it("keeps a page's open comments when the keyboard shrinks the feed, and applies the new height after both close", () => {
  boundary.feed = { status: "content", data: { items: [content], nextCursor: null, capped: false, presentationEvidence: null } } as never;
  const emit = (name: string) => boundary.keyboard.get(name)?.forEach(callback => callback());
  const view = render(discover());
  fireEvent.click(view.getByRole("button", { name: /^评论/ }));
  expect(view.getByText("评论面板")).toBeDefined();
  emit("keyboardDidShow"); boundary.layoutHeight = 380; view.rerender(discover());  // The App's keyboard-avoiding root shrinks the feed.
  expect(view.getByText("评论面板")).toBeDefined();  // Previously the list was rebuilt here and the panel vanished.
  emit("keyboardDidHide"); boundary.layoutHeight = 640; view.rerender(discover());
  expect(view.getByText("评论面板")).toBeDefined();
});

it("keeps the same feed list and current work while a covered home gains and loses the bottom-bar height", () => {
  const items = Array.from({ length: 4 }, (_, i) => ({ ...content, id: `work-${i}`, relatedProductIds: [] }));
  boundary.feed = { status: "content", data: { items, nextCursor: null, capped: false, presentationEvidence: { ...evidence, scope: "public-content-feed-recommend" } } };
  const tree = (focused: boolean) => <ScreenFocusContext.Provider value={focused}>{discover()}</ScreenFocusContext.Provider>;
  const view = render(tree(true));
  act(() => boundary.viewable?.({ viewableItems: [{ index: 3, isViewable: true }] }));
  const original = view.getByTestId("paged-feed");
  boundary.layoutHeight = 700; view.rerender(tree(false));
  expect(view.getByTestId("paged-feed")).toBe(original);
  expect(boundary.listMounts).toBe(1);
  expect(boundary.anchor).toBe("work-3");
  boundary.layoutHeight = 640; view.rerender(tree(true));
  expect(view.getByTestId("paged-feed")).toBe(original);
  expect(boundary.listMounts).toBe(1);
  expect(boundary.anchor).toBe("work-3");
});

it("resizes the focused feed without recreating its rows and repositions to the current work", () => {
  const items = Array.from({ length: 4 }, (_, i) => ({ ...content, id: `work-${i}`, relatedProductIds: [] }));
  boundary.feed = { status: "content", data: { items, nextCursor: null, capped: false, presentationEvidence: { ...evidence, scope: "public-content-feed-recommend" } } };
  const view = render(discover());
  act(() => boundary.viewable?.({ viewableItems: [{ index: 2, isViewable: true }] }));
  const original = view.getByTestId("paged-feed");
  boundary.layoutHeight = 680; view.rerender(discover());
  expect(view.getByTestId("paged-feed")).toBe(original);
  expect(boundary.scrollToIndex).toHaveBeenCalledWith({ index: 2, animated: false });
  expect(boundary.listMounts).toBe(1);
});
