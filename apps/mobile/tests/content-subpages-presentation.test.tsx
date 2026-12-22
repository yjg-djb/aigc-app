import { createElement, useEffect, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PublicContent } from "../src/shared/content/publicContentTypes.ts";
import type { PublicSearchResult } from "../src/shared/catalog/publicCatalogTypes.ts";

const boundary = vi.hoisted(() => {
  vi.stubGlobal("require", () => 1);
  return {
    status: "signed-out", commentOutcome: "failure", authenticationOrder: [] as string[],
    recommendations: [] as PublicContent[], recommendationRetry: vi.fn(),
    detail: null as PublicContent | null, catalog: vi.fn(), authenticate: vi.fn(), like: vi.fn(), save: vi.fn(), follow: vi.fn(), accept: vi.fn(), createComment: vi.fn(), deleteComment: vi.fn(), retry: vi.fn(),
    entityError: false, entityRequests: [] as { type: string; id: string; tab: string; sort?: string }[], entityRows: [] as PublicSearchResult[],
    searchResults: [] as PublicSearchResult[], queries: [] as { query: string; type: string }[], back: null as null | (() => boolean),
  };
});

// Render actual TSX and controllers with only the native surface and service boundaries replaced.
vi.mock("react-native", async importOriginal => {
  const { PanResponder, Animated, Easing, PixelRatio, AppState } = await importOriginal<typeof import("react-native")>();
  const View = ({ children, onLayout, testID }: { children?: ReactNode; onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void; testID?: string }) => {
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { width: 390, height: 760 } } }); }, []);
    return createElement("div", { "data-testid": testID }, children);
  };
  const Pressable = ({ children, onPress, disabled, accessibilityLabel, accessibilityState }: { children?: ReactNode; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string; accessibilityState?: { selected?: boolean; expanded?: boolean } }) => createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel, "aria-pressed": accessibilityState?.selected, "aria-expanded": accessibilityState?.expanded }, children);
  return { Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
    View, ScrollView: View, SafeAreaView: View, KeyboardAvoidingView: View, PanResponder, Animated, Easing, PixelRatio, AppState,
    Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children), Pressable,
    Image: ({ accessibilityLabel, source }: { accessibilityLabel?: string; source?: { uri?: string } }) => createElement("img", { alt: accessibilityLabel ?? "", src: source?.uri }),
    ActivityIndicator: () => createElement("span", null, "loading"),
    Modal: ({ visible, children, onShow }: { visible?: boolean; children?: ReactNode; onShow?: () => void }) => {
      useEffect(() => { if (visible) onShow?.(); }, [visible]);
      return visible ? createElement("section", { role: "dialog" }, children) : null;
    },
    TextInput: ({ value, onChangeText, onSubmitEditing, accessibilityLabel, editable }: { value?: string; onChangeText?: (value: string) => void; onSubmitEditing?: () => void; accessibilityLabel?: string; editable?: boolean }) => createElement("input", { value, disabled: editable === false, "aria-label": accessibilityLabel, onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value), onKeyDown: (event: { key: string }) => { if (event.key === "Enter") onSubmitEditing?.(); } }),
    FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, ListFooterComponent }: { data: readonly unknown[]; renderItem: (value: { item: unknown }) => ReactNode; ListHeaderComponent?: ReactNode; ListEmptyComponent?: ReactNode; ListFooterComponent?: ReactNode }) => createElement("div", null, ListHeaderComponent, data.length ? data.map((item, key) => createElement("div", { key }, renderItem({ item }))) : ListEmptyComponent, ListFooterComponent),
    BackHandler: { addEventListener: (_event: string, callback: () => boolean) => { boundary.back = callback; return { remove: () => { if (boundary.back === callback) boundary.back = null; } }; } },
    StatusBar: { currentHeight: 32 },
    Platform: { OS: "android", select: (values: { android?: unknown; default?: unknown }) => values.android ?? values.default },
    StyleSheet: { create: <T,>(value: T) => value, absoluteFill: {}, hairlineWidth: 1 }, useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  };
});
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ status: boundary.status, sessionBinding: "synthetic-feed-A", busy: false }) }));
vi.mock("../src/shared/api/runtimeReadiness.ts", () => ({ runtimeReadinessRepository: { getSnapshots: async () => [] } }));
vi.mock("../src/shared/api/runtimeReadinessRepository.ts", () => ({ assessRuntimeReadiness: () => ({ status: "ready" }) }));
vi.mock("../src/shared/catalog/publicCatalog.ts", () => ({ publicCatalog: { getProductDetail: boundary.catalog } }));
vi.mock("../src/features/content/usePublicContentDetail.ts", () => ({ usePublicContentDetail: () => ({ state: boundary.detail ? { status: "content", data: { content: boundary.detail } } : { status: "loading" }, retry: boundary.retry, acceptAuthoritative: boundary.accept }) }));
vi.mock("../src/features/content/usePublicContentActions.ts", () => ({ usePublicContentActions: () => ({ sessionStatus: boundary.status, sessionBusy: false, authenticate: boundary.authenticate, toggleLike: boundary.like, toggleSave: boundary.save, toggleFollow: boundary.follow, mutation: { busy: false, feedback: { status: "idle" }, retry: boundary.retry } }) }));
vi.mock("../src/features/content/usePublicContentComments.ts", () => {
  // Match the real controller's immutable read result: rerendering does not manufacture a new server result.
  const state = { status: "empty", data: { items: [], nextCursor: null } };
  return { usePublicContentComments: () => ({ sessionStatus: boundary.status, sessionBusy: false, authenticate: boundary.authenticate, loadingMore: false, loadMoreError: null, maxLoaded: 100, mutation: { busy: false, feedback: { status: "idle" }, retry: boundary.retry }, createComment: boundary.createComment, deleteComment: boundary.deleteComment, retryRead: boundary.retry, state }) };
});
vi.mock("../src/features/content/usePublicContentFeed.ts", () => ({ usePublicContentFeed: () => ({ state: boundary.recommendations.length ? { status: "content", data: { items: boundary.recommendations } } : { status: "empty", data: { items: [] } }, retry: boundary.recommendationRetry }) }));
vi.mock("../src/features/content/usePublicSearch.ts", () => ({ usePublicSearch: (query: string, type: string) => {
  boundary.queries.push({ query, type });
  const items = boundary.searchResults.filter((item) => type === "all" || item.type === type);
  return { state: !query ? { status: "idle" } : { status: "content", data: { items, suggestions: [], nextCursor: null, capped: false } }, retry: boundary.retry, loadMore: boundary.retry, pageFailure: null, loadingMore: false, maxLoaded: 100 };
} }));

vi.mock("../src/features/content/usePublicEntity.ts", () => ({ usePublicEntity: (type: "creator" | "store", id: string, tab: string, order?: { sort?: string }) => {
  boundary.entityRequests.push({ type, id, tab, ...(order?.sort ? { sort: order.sort } : {}) });
  const items = boundary.entityRows.filter(item => item.type === tab);
  const summary = boundary.searchResults.find(item => item.type === type && item.id === id);
  return { state: boundary.entityError ? { status: "error", error: Error("offline") } : { status: items.length ? "content" : "empty", data: {
    profile: { type, id, title: summary?.title ?? "设计师甲", subtitle: "服务端简介", imageUrl: null, badge: "", creatorId: type === "creator" ? id : null, storeId: type === "store" ? id : null, counts: { works: 12, followers: 3, products: 1 }, viewer: { following: false } }, items, nextCursor: null, capped: false,
  } }, retry: boundary.retry, loadMore: boundary.retry, pageFailure: null, loadingMore: false };
} }));

import { PublicContentDetailScreen } from "../src/features/content/PublicContentDetailScreen.tsx";
import { PublicContentCommentsSheet } from "../src/features/content/PublicContentCommentsSheet.tsx";
import { PublicSearchScreen } from "../src/features/content/PublicSearchScreen.tsx";
import { PublicStoryPage } from "../src/features/discover/PublicStoryPage.tsx";
import { PublicDiscoverScreen } from "../src/features/discover/PublicDiscoverScreen.tsx";
import { useContentRelatedProducts } from "../src/features/content/useContentRelatedProducts.ts";
import { ConsumerMediaContext, type FeedVideoProps } from "../src/platform/media/consumerMediaRuntime.tsx";

const content: PublicContent = { id: "content-A", title: "雪线跃迁", body: "两套雪服的运动细节", kind: "product", coverUrl: "https://assets.example/content.webp", videoUrl: null, author: { id: "author-A", name: "设计师甲", avatarUrl: "https://assets.example/avatar.webp" }, relatedProductIds: ["product-A"], publicationVersion: 1, publishedAt: "2026-09-09T00:00:00Z", metrics: { saves: null, likes: 7, comments: 2, shares: 1 }, viewer: { liked: false, saved: false, followingAuthor: false } };
const product = { id: "product-A", name: "熔岩雪脊滑雪服", coverUrl: "https://assets.example/product.webp", basePrice: 1280, currency: "CNY", category: "滑雪服", customizable: true };
const result = (type: PublicSearchResult["type"], id: string, title: string): PublicSearchResult => ({ type, id, title, subtitle: "公开简介", imageUrl: `https://assets.example/${id}.webp`, badge: "", score: 1, target: { type, resourceId: id } });
const openContent = vi.fn(), openProduct = vi.fn(), back = vi.fn();
beforeEach(() => {
  vi.clearAllMocks(); boundary.status = "signed-out"; boundary.detail = content; boundary.authenticationOrder = []; boundary.queries = []; boundary.searchResults = []; boundary.recommendations = []; boundary.entityError = false; boundary.entityRequests = []; boundary.entityRows = [];
  boundary.authenticate.mockImplementation(async () => { boundary.authenticationOrder.push("authenticate"); });
  boundary.createComment.mockImplementation(async () => boundary.commentOutcome);
  boundary.catalog.mockResolvedValue({ value: { product } }); boundary.commentOutcome = "failure";
});
afterEach(() => cleanup());

it("renders linked product strip collapsed by default, expands cards from the repository, and opens the exact product ID", async () => {
  const view = render(<PublicContentDetailScreen contentId={content.id} onBack={back} onContentChange={vi.fn()} onOpenProduct={openProduct} />);
  expect(view.getByTestId("public-content-player")).toBeDefined();
  expect(view.getByTestId("related-products-collapsed")).toBeDefined();
  expect(view.getByText("关联商品 · 1")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看关联商品" }));
  expect(view.getByTestId("related-products-half")).toBeDefined();
  await view.findByRole("button", { name: `查看商品${product.name}` });
  expect(boundary.catalog).toHaveBeenCalledWith("product-A", { variantLimit: 1, reviewLimit: 1 });
  // RemoteImage mounts its image after the asynchronous layout measurement, later than the button.
  expect(view.getByText("¥1,280")).toBeDefined(); expect((await view.findByAltText(`${product.name}图片`)).getAttribute("src")).toBe(product.coverUrl);
  expect(view.queryByText("product-A")).toBeNull(); expect(view.queryByText(/Request ID|权威|真实发布/)).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "收起关联商品" }));
  expect(view.getByTestId("related-products-collapsed")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看关联商品" }));
  fireEvent.click(view.getByRole("button", { name: `查看商品${product.name}` })); expect(openProduct).toHaveBeenCalledExactlyOnceWith("product-A");
});

it("hides linked-product strip when empty and strips placeholder title 未命名作品", () => {
  boundary.detail = { ...content, title: "未命名作品", body: "纯正文描述", relatedProductIds: [] };
  const view = render(<PublicContentDetailScreen contentId={content.id} onBack={back} onContentChange={vi.fn()} onOpenProduct={openProduct} />);
  expect(view.queryByTestId("related-products-bounds")).toBeNull();
  expect(view.queryByText("未命名作品")).toBeNull();
  expect(view.getByText("纯正文描述")).toBeDefined();
  expect(view.getByText(`@${content.author.name}`)).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "返回" }));
  expect(back).toHaveBeenCalledOnce();
});

it("plays video works fullscreen immediately in PublicContentDetailScreen and pauses when comments, related products, or author opens", () => {
  const states: boolean[] = [];
  const StubVideo = ({ playing }: FeedVideoProps) => {
    states.push(playing);
    return createElement("div", { "data-testid": "detail-video", "data-playing": String(playing) });
  };
  boundary.detail = { ...content, kind: "video", videoUrl: "https://assets.example/work.mp4" };
  const view = render(
    <ConsumerMediaContext.Provider value={{ Video: StubVideo, voice: null, sharing: null }}>
      <PublicContentDetailScreen contentId={content.id} onBack={back} onContentChange={vi.fn()} onOpenProduct={openProduct} />
    </ConsumerMediaContext.Provider>,
  );
  expect(view.getByTestId("detail-video").getAttribute("data-playing")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: "查看关联商品" }));
  expect(view.getByTestId("detail-video").getAttribute("data-playing")).toBe("false");
  fireEvent.click(view.getByRole("button", { name: "收起关联商品" }));
  expect(view.getByTestId("detail-video").getAttribute("data-playing")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: `查看创作者${content.author.name}` }));
  expect(view.getByTestId("detail-video").getAttribute("data-playing")).toBe("false");
  fireEvent.click(view.getByRole("button", { name: "返回作品" }));
  expect(view.getByTestId("detail-video").getAttribute("data-playing")).toBe("true");
  expect(states).toContain(true);
});

it("routes protected detail actions to login without replaying writes or inventing counts", async () => {
  const view = render(<PublicContentDetailScreen contentId={content.id} onBack={back} onContentChange={vi.fn()} onOpenProduct={openProduct} />);
  fireEvent.click(view.getByRole("button", { name: "点赞，7" })); fireEvent.click(view.getByRole("button", { name: "关注创作者" }));
  expect(boundary.authenticate).toHaveBeenCalledTimes(2); expect(boundary.like).not.toHaveBeenCalled(); expect(boundary.follow).not.toHaveBeenCalled();
  boundary.status = "authenticated"; view.rerender(<PublicContentDetailScreen contentId={content.id} onBack={back} onContentChange={vi.fn()} onOpenProduct={openProduct} />);
  expect(boundary.like).not.toHaveBeenCalled(); fireEvent.click(view.getByRole("button", { name: "点赞，7" })); expect(boundary.like).toHaveBeenCalledTimes(1);
  expect(view.getByRole("button", { name: "点赞，7" })).toBeDefined();
  expect(view.getByText("关联商品 · 1")).toBeDefined();
});

it("closes the comments sheet before opening login and preserves a failed draft until confirmed success", async () => {
  const close = vi.fn(() => { boundary.authenticationOrder.push("close"); });
  const view = render(<PublicContentCommentsSheet content={content} visible onClose={close} onContentChange={vi.fn()} />);
  fireEvent.click(view.getByRole("button", { name: "登录" })); expect(boundary.authenticationOrder).toEqual(["close", "authenticate"]); expect(boundary.createComment).not.toHaveBeenCalled();
  boundary.status = "authenticated"; view.rerender(<PublicContentCommentsSheet content={content} visible onClose={close} onContentChange={vi.fn()} />);
  const input = view.getByRole("textbox", { name: "评论内容" }); fireEvent.change(input, { target: { value: "雪服 比例很好" } });
  fireEvent.click(view.getByRole("button", { name: "提交评论" })); await waitFor(() => expect(boundary.createComment).toHaveBeenCalledWith("雪服 比例很好"));
  expect((input as HTMLInputElement).value).toBe("雪服 比例很好"); boundary.commentOutcome = "success";
  fireEvent.click(view.getByRole("button", { name: "提交评论" })); await waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
});

it("opens ID-bound creator and store subpages and preserves search state on back", async () => {
  boundary.searchResults = [result("creator", "creator-A", "创作者甲"), result("store", "store-A", "雪线店铺"), result("product", "product-A", "熔岩雪服")];
  boundary.entityRows = [{ ...result("product", "product-A", "熔岩雪服"), product: { category: "滑雪服", basePrice: 1299, currency: "CNY", customizable: true } }];
  const view = render(<PublicSearchScreen onBack={back} onOpenContent={openContent} onOpenProduct={openProduct} />);
  let input = view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" }); fireEvent.change(input, { target: { value: "雪服" } }); fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(view.getByRole("button", { name: "查看创作者创作者甲" })); expect(view.getByText("12")).toBeDefined(); expect(view.getByText("3")).toBeDefined(); expect(view.queryByText("—")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "返回搜索" })); input = view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" }); expect((input as HTMLInputElement).value).toBe("雪服");
  fireEvent.click(view.getByRole("button", { name: "查看店铺雪线店铺" }));
  // The store page (2026-11-03): labelled 店铺, products first with 综合 order, works and introduction in their own tabs,
  // and no duplicate "进店看商品" button.
  expect(view.getByText("店铺")).toBeDefined(); expect(view.queryByRole("button", { name: "进店看商品" })).toBeNull();
  expect(view.queryByText("创作者")).toBeNull(); fireEvent.click(view.getByRole("button", { name: "介绍" })); expect(view.getByText("店铺介绍")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "商品" }));
  expect(boundary.entityRequests).toContainEqual({ type: "store", id: "store-A", tab: "product", sort: "popular" });
  expect(boundary.queries.some(query => query.query === "雪线店铺")).toBe(false);
  // The store page uses the market's product card without the repeated store line (2026-10-20).
  const card = view.getByRole("button", { name: "查看熔岩雪服商品详情" });
  expect(within(card).queryByText("雪线店铺")).toBeNull(); expect(within(card).getByText("¥1,299")).toBeDefined();
  fireEvent.click(card); expect(openProduct).toHaveBeenCalledWith("product-A");
  act(() => { expect(boundary.back?.()).toBe(true); }); expect(view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" })).toBeDefined();
});

it("records only searches made in this screen and clears their history independently", () => {
  const view = render(<PublicSearchScreen onBack={back} onOpenContent={openContent} onOpenProduct={openProduct} />);
  expect(view.getByText("暂无搜索历史")).toBeDefined();
  const input = view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" }); fireEvent.change(input, { target: { value: "  ＩＤＯ  雪服 " } }); fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(view.getByRole("button", { name: "清空搜索" })); expect(view.getByRole("button", { name: "再次搜索IDO 雪服" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "清空搜索历史" })); expect(view.getByText("暂无搜索历史")).toBeDefined();
});

it("ignores a related-product read that completes after the content changes", async () => {
  let finishOld: ((value: unknown) => void) | undefined;
  boundary.catalog.mockImplementation((id: string) => id === "old" ? new Promise((resolve) => { finishOld = resolve; }) : Promise.resolve({ value: { product: { ...product, id, name: "新商品" } } }));
  const hook = renderHook(({ ids }) => useContentRelatedProducts(ids), { initialProps: { ids: ["old"] } });
  await waitFor(() => expect(boundary.catalog).toHaveBeenCalledWith("old", expect.anything()));
  hook.rerender({ ids: ["new"] }); await waitFor(() => expect(hook.result.current.items.new?.status).toBe("content"));
  await act(async () => { finishOld?.({ value: { product: { ...product, id: "old" } } }); });
  expect(hook.result.current.items.old).toBeUndefined(); expect(hook.result.current.items.new?.status).toBe("content");
});

it("shows actual linked products in both feed sheet sizes without repeating reads when resizing", async () => {
  boundary.recommendations = [content];
  const navigate = vi.fn();
  const view = render(<><PublicDiscoverScreen onOpenPublishing={vi.fn()} contentFeedRevision={0} onSearch={vi.fn()} onOpenContent={openContent} onOpenProduct={openProduct} onOpenAccount={boundary.authenticate} /><button onClick={navigate}>主导航：创作</button></>);
  expect(boundary.catalog).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "查看关联商品" }));
  expect(view.getByTestId("related-products-half")).toBeDefined();
  expect(view.getByTestId("public-discover-immersive").contains(view.getByTestId("related-products-bounds"))).toBe(true);
  expect(view.getByTestId("public-story-page").contains(view.getByTestId("related-products-bounds"))).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "主导航：创作" })); expect(navigate).toHaveBeenCalledOnce();
  await view.findByRole("button", { name: `查看商品${product.name}` });
  expect((await view.findByAltText(`${product.name}图片`)).getAttribute("src")).toBe(product.coverUrl);
  expect(view.getByText("¥1,280")).toBeDefined(); expect(view.queryByText("商品 1")).toBeNull();
  expect(view.getAllByText("关联商品 · 1")).toHaveLength(1);
  expect(boundary.catalog).toHaveBeenCalledExactlyOnceWith("product-A", { variantLimit: 1, reviewLimit: 1 });
  fireEvent.click(view.getByRole("button", { name: "收起关联商品" }));
  expect(view.getByRole("button", { name: "查看关联商品" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "查看关联商品" }));
  expect(view.getByRole("button", { name: "收起关联商品" })).toBeDefined(); expect(boundary.catalog).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button", { name: `查看商品${product.name}` }));
  expect(openProduct).toHaveBeenCalledExactlyOnceWith("product-A"); expect(view.queryByRole("dialog")).toBeNull();
  expect(view.queryByTestId("related-products-half")).toBeNull();
  expect(view.getByTestId("related-products-collapsed")).toBeDefined();
});

it("opens authoritative author pages from feed and content without substituting name searches", async () => {
  const view = render(<PublicStoryPage content={content} height={760} onContentChange={vi.fn()} onOpenContent={openContent} relatedProductsMode={null} onChangeRelatedMode={vi.fn()} onCloseRelatedProducts={vi.fn()} onOpenProduct={vi.fn()} onOpenAccount={boundary.authenticate} />);
  fireEvent.click(view.getByRole("button", { name: `查看创作者${content.author.name}` }));
  expect(view.getByText(content.author.name)).toBeDefined(); expect(within(view.getByRole("dialog")).getByText("12")).toBeDefined();
  expect(view.queryByText("相关作品搜索")).toBeNull(); expect(view.getByText("暂无作品")).toBeDefined();
  expect(boundary.queries.every(query => query.query === "")).toBe(true); expect(boundary.follow).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "返回首页" })); expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: `打开${content.author.name}的主页` }));
  fireEvent.click(view.getByRole("button", { name: "返回首页" })); view.unmount();
  const detail = render(<PublicContentDetailScreen contentId={content.id} onBack={back} onContentChange={vi.fn()} onOpenProduct={openProduct} />);
  fireEvent.click(detail.getByRole("button", { name: `查看创作者${content.author.name}` }));
  expect(detail.getByText("暂无作品")).toBeDefined(); expect(back).not.toHaveBeenCalled();
  fireEvent.click(detail.getByRole("button", { name: "返回作品" }));
  expect(detail.queryByRole("dialog")).toBeNull();
  expect(detail.getByText(`@${content.author.name}`)).toBeDefined();
  expect(detail.getByText("关联商品 · 1")).toBeDefined();
  expect(boundary.queries.every(query => query.query === "")).toBe(true);
});

it("hides voice search and dead image search entry points for 1.0.0", () => {
  const view = render(<PublicSearchScreen onBack={back} onOpenContent={openContent} onOpenProduct={openProduct} />);
  expect(view.queryByRole("button", { name: "语音搜索" })).toBeNull();  // Removed from search (user 2026-11-03).
  expect(view.queryByText("语音搜索")).toBeNull();
  expect(view.queryByRole("button", { name: "图片搜索" })).toBeNull();  // Hidden until real image search ships (user 2026-12-05).
  expect(view.queryByText("以图搜图")).toBeNull();
  const input = view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" });
  fireEvent.change(input, { target: { value: "雪服 面料" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(boundary.queries.some(query => query.query === "雪服 面料")).toBe(true);
});

it("keeps search and browsing history separate and records only content actually opened", () => {
  boundary.searchResults = [result("product", "product-A", "熔岩雪服"), result("store", "store-A", "雪线店铺")];
  const view = render(<PublicSearchScreen onBack={back} onOpenContent={openContent} onOpenProduct={openProduct} />);
  fireEvent.click(view.getByRole("button", { name: "浏览记录" })); expect(view.getByText("暂无浏览记录")).toBeDefined();
  const input = view.getByRole("textbox", { name: "搜索作品、商品、店铺或创作者" });
  fireEvent.change(input, { target: { value: "雪服" } }); fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(view.getByRole("button", { name: "查看商品熔岩雪服" })); expect(openProduct).toHaveBeenCalledWith("product-A");
  fireEvent.click(view.getByRole("button", { name: "清空搜索" }));
  fireEvent.click(view.getByRole("button", { name: "浏览记录" }));
  expect(view.getByRole("button", { name: "重新查看熔岩雪服" })).toBeDefined();
  expect(view.queryByRole("button", { name: "重新查看雪线店铺" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "重新查看熔岩雪服" }));
  expect(view.getAllByRole("button", { name: "重新查看熔岩雪服" })).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: "清空浏览记录" }));
  expect(view.getByText("浏览记录已清空")).toBeDefined(); expect(view.getByText("暂无浏览记录")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "搜索历史" }));
  expect(view.getByRole("button", { name: "再次搜索雪服" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "清空搜索历史" }));
  expect(view.getByText("搜索历史已清空")).toBeDefined(); expect(view.getByText("暂无搜索历史")).toBeDefined();
});

it("rotates recommendation words with feedback and opens real feed cards without fake browsing entries", () => {
  boundary.recommendations = [content, { ...content, id: "content-B", title: "冰川系列", coverUrl: "https://assets.example/ice.webp" }];
  const view = render(<PublicSearchScreen onBack={back} onOpenContent={openContent} onOpenProduct={openProduct} />);
  const words = () => view.getAllByRole("button", { name: /^搜索推荐词/ }).map(button => button.getAttribute("aria-label"));
  const before = words(); fireEvent.click(view.getByRole("button", { name: "换一换" }));
  expect(words()).not.toEqual(before); expect(new Set(words())).toEqual(new Set(before));
  expect(view.getByText("推荐词已更新")).toBeDefined(); expect(boundary.recommendationRetry).not.toHaveBeenCalled();
  expect(view.getByAltText(`${content.title}推荐图片`).getAttribute("src")).toBe(content.coverUrl);
  fireEvent.click(view.getByRole("button", { name: `查看推荐作品${content.title}` }));
  expect(openContent).toHaveBeenCalledExactlyOnceWith(content.id);
  fireEvent.click(view.getByRole("button", { name: "浏览记录" }));
  expect(view.getByRole("button", { name: `重新查看${content.title}` })).toBeDefined();
  expect(view.queryByRole("button", { name: "重新查看冰川系列" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "搜索推荐词机能穿搭设计" }));
  expect(boundary.queries.some(query => query.query === "机能穿搭设计")).toBe(true);
});

it("on the feed the page's own media shows behind the panel: no copied cover image, closing reports when it is gone (2026-11-09)", () => {
  const closed = vi.fn();
  const view = render(<PublicContentCommentsSheet content={{ ...content, kind: "video", videoUrl: "https://assets.example/clip.mp4" }} visible mediaBehind onClosed={closed} onClose={vi.fn()} onContentChange={vi.fn()} />);
  expect(view.queryByAltText(`${content.title} · 作品静态封面`)).toBeNull();
  expect(view.getByText("评论 2")).toBeTruthy();
  view.rerender(<PublicContentCommentsSheet content={{ ...content, kind: "video", videoUrl: "https://assets.example/clip.mp4" }} visible={false} mediaBehind onClosed={closed} onClose={vi.fn()} onContentChange={vi.fn()} />);
  expect(closed).toHaveBeenCalledOnce();
});

it("shows the actual static cover above comments without claiming video playback", () => {
  const view = render(<PublicContentCommentsSheet content={{ ...content, kind: "video", videoUrl: "https://assets.example/clip.mp4" }} visible onClose={vi.fn()} onContentChange={vi.fn()} />);
  const cover = view.getByAltText(`${content.title} · 作品静态封面`);
  expect(cover.getAttribute("src")).toBe(content.coverUrl);
  expect(cover.compareDocumentPosition(view.getByText("评论 2")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(view.queryByRole("button", { name: /播放|暂停/ })).toBeNull();
  expect(view.container.querySelector("video")).toBeNull();
  expect(view.getByRole("textbox", { name: "评论内容" })).toBeDefined();
});


it("closes the home related-products sheet when its source work disappears",async()=>{
  boundary.recommendations=[content];
  const page=()=> <PublicDiscoverScreen onOpenPublishing={vi.fn()} contentFeedRevision={0} onSearch={vi.fn()} onOpenContent={openContent} onOpenProduct={openProduct} onOpenAccount={boundary.authenticate}/>;
  const view=render(page());fireEvent.click(view.getByRole("button",{name:"查看关联商品"}));await view.findByRole("button",{name:`查看商品${product.name}`});
  boundary.recommendations=[];view.rerender(page());
  await waitFor(()=>expect(view.queryByTestId("related-products-bounds")).toBeNull());expect(openProduct).not.toHaveBeenCalled();
});


it("keeps failed profile counts unknown and retries without fabricating an empty collection", () => {
  boundary.entityError = true;
  const view = render(<PublicStoryPage content={content} height={760} onContentChange={vi.fn()} onOpenContent={openContent} relatedProductsMode={null} onChangeRelatedMode={vi.fn()} onCloseRelatedProducts={vi.fn()} onOpenProduct={openProduct} onOpenAccount={boundary.authenticate} />);
  fireEvent.click(view.getByRole("button", { name: `查看创作者${content.author.name}` }));
  const dialog = within(view.getByRole("dialog"));
  expect(dialog.getAllByText("—")).toHaveLength(3); expect(dialog.queryByText("暂无作品")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "重新加载" })); expect(boundary.retry).toHaveBeenCalledOnce();
  fireEvent.click(dialog.getByRole("button", { name: "介绍" }));
  fireEvent.click(dialog.getByRole("button", { name: "重新加载" })); expect(boundary.retry).toHaveBeenCalledTimes(2);
});

it("opens the exact owned work/product from the feed author sheet and closes the sheet", () => {
  boundary.entityRows = [result("content", "owned-work", "作者作品"), result("product", "owned-product", "作者商品")];
  const view = render(<PublicStoryPage content={content} height={760} onContentChange={vi.fn()} onOpenContent={openContent} relatedProductsMode={null} onChangeRelatedMode={vi.fn()} onCloseRelatedProducts={vi.fn()} onOpenProduct={openProduct} onOpenAccount={boundary.authenticate} />);
  fireEvent.click(view.getByRole("button", { name: `查看创作者${content.author.name}` }));
  fireEvent.click(view.getByRole("button", { name: "查看作品作者作品" })); expect(openContent).toHaveBeenCalledExactlyOnceWith("owned-work"); expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: `查看创作者${content.author.name}` }));
  fireEvent.click(within(view.getByRole("dialog")).getByRole("button", { name: "商品" }));
  fireEvent.click(view.getByRole("button", { name: "查看商品作者商品" })); expect(openProduct).toHaveBeenCalledExactlyOnceWith("owned-product"); expect(view.queryByRole("dialog")).toBeNull();
});
