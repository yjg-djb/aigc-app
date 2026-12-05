import { createElement, forwardRef, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";

const h = vi.hoisted(() => {
  (globalThis as Record<string, unknown>).__DEV__ = false;
  return {
    getProductDetail: vi.fn(),
    listPending: vi.fn(),
    listSubmitted: vi.fn(),
    submitReview: vi.fn(),
    loadMoreOrders: vi.fn(),
    loadMoreFeed: vi.fn(),
    ordersState: { status: "empty" } as Record<string, unknown>,
    orderState: { status: "empty" } as Record<string, unknown>,
    loadMoreFailure: null as null | { message: string },
    feedItems: [] as Record<string, unknown>[],
    feedNextCursor: null as string | null,
    onBlockAuthor: null as null | ((authorId: string) => void),
    onHideContent: null as null | ((contentId: string) => void),
  };
});

function flattenStyle(style: unknown): Record<string, unknown> {
  const resolved = typeof style === "function" ? style({ pressed: false }) : style;
  if (!resolved) return {};
  if (Array.isArray(resolved)) {
    return Object.assign({}, ...resolved.map(item => flattenStyle(item)));
  }
  if (typeof resolved === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(resolved as Record<string, unknown>)) {
      if (value === undefined || value === null || typeof value === "boolean") continue;
      if (typeof value === "number" && (key === "minHeight" || key === "height" || key === "width" || key === "minWidth")) {
        out[key] = `${value}px`;
      } else if (typeof value === "string" || typeof value === "number") {
        out[key] = value;
      }
    }
    return out;
  }
  return {};
}

vi.mock("react-native", async original => {
  const native = await original<typeof import("./native-test-boundary.tsx")>();
  function TestView({
    children,
    testID,
    accessibilityRole,
    accessibilityLabel,
    accessibilityElementsHidden,
    importantForAccessibility,
    onLayout,
    style,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityElementsHidden?: boolean;
    importantForAccessibility?: string;
    onLayout?: (event: { nativeEvent: { layout: { width: number; height: number; x: number; y: number } } }) => void;
    style?: unknown;
  }) {
    useLayoutEffect(() => {
      onLayout?.({ nativeEvent: { layout: { width: 400, height: 760, x: 0, y: 0 } } });
    }, [onLayout]);
    return createElement("div", {
      "data-testid": testID,
      role: accessibilityRole,
      "aria-label": accessibilityLabel,
      "data-hidden": accessibilityElementsHidden,
      "data-accessibility": importantForAccessibility,
      style: flattenStyle(style),
    }, children);
  }
  const TestFlatList = forwardRef<unknown, {
    data: readonly unknown[];
    renderItem: (value: { item: unknown; index: number }) => ReactNode;
    keyExtractor: (item: unknown, index: number) => string;
    numColumns?: number;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }>(function TestFlatList({ data, renderItem, keyExtractor, numColumns, ListEmptyComponent, ListFooterComponent }, ref) {
    void ref;
    return createElement(
      "div",
      { "data-columns": numColumns },
      data.length ? data.map((item, index) => createElement("div", { key: keyExtractor(item, index) }, renderItem({ item, index }))) : ListEmptyComponent,
      ListFooterComponent,
    );
  });
  return {
    ...native,
    View: TestView,
    SafeAreaView: TestView,
    KeyboardAvoidingView: TestView,
    ScrollView: TestView,
    FlatList: TestFlatList,
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
      style,
    }: {
      children?: ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
      style?: unknown;
    }) => createElement("button", {
      onClick: onPress,
      disabled,
      "aria-label": accessibilityLabel,
      role: accessibilityRole ?? "button",
      "data-testid": testID,
      style: flattenStyle(style),
    }, children),
    Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
    Image: ({ source, onLoad, onError, style, accessibilityLabel }: {
      source?: unknown;
      onLoad?: (e: unknown) => void;
      onError?: (e: unknown) => void;
      style?: unknown;
      accessibilityLabel?: string;
    }) => createElement("img", {
      alt: accessibilityLabel ?? "",
      "data-source": typeof source === "object" && source && "uri" in source ? String((source as { uri: string }).uri) : String(source ?? ""),
      style: flattenStyle(style),
      onLoad: () => onLoad?.({ nativeEvent: { source: { width: 400, height: 800 } } }),
      onError: () => onError?.({ nativeEvent: { error: "failed" } }),
    }),
  };
});

vi.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-file-system/legacy", () => ({}));
vi.mock("../src/features/afterSales/AfterSaleDetailScreen.tsx", () => ({ AfterSaleDetailScreen: () => null }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    operation: null,
    sessionBinding: "synthetic-rectification-binding-0001",
    accountRead: { status: "ready" },
    account: { profile: { id: "u-1", accountStatus: "active" } },
    busy: false,
    signIn: vi.fn(),
    verify: vi.fn(),
  }),
}));
vi.mock("../src/shared/api/runtimeReadiness.ts", () => ({
  runtimeReadinessRepository: { getSnapshots: async () => [] },
}));
vi.mock("../src/shared/api/runtimeReadinessRepository.ts", () => ({
  assessRuntimeReadiness: () => ({ status: "ready" }),
}));
vi.mock("../src/shared/catalog/publicCatalog.ts", () => ({
  publicCatalog: { getProductDetail: h.getProductDetail },
}));
vi.mock("../src/shared/commerce/orderReviewsRepository.ts", () => ({
  createOrderReviewsRepository: () => ({
    listPending: h.listPending,
    listSubmitted: h.listSubmitted,
    submitReview: h.submitReview,
  }),
}));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceOrders: () => ({
    state: h.ordersState,
    retry: vi.fn(),
    loadMore: h.loadMoreOrders,
    loadingMore: false,
    loadMoreFailure: h.loadMoreFailure,
  }),
  useCommerceOrder: () => ({
    state: h.orderState,
    retry: vi.fn(),
  }),
}));
vi.mock("../src/features/afterSales/useAfterSales.ts", () => ({
  useAfterSales: () => ({
    state: { status: "empty" },
    retry: vi.fn(),
    loadingMore: false,
    loadMore: vi.fn(),
    loadMoreError: null,
    hasMore: false,
  }),
}));
vi.mock("../src/features/content/usePublicContentFeed.ts", () => ({
  usePublicContentFeed: () => ({
    state: { status: "content", data: { items: h.feedItems, nextCursor: h.feedNextCursor, capped: false } },
    retry: vi.fn(),
    revalidating: false,
    acceptAuthoritative: vi.fn(),
    removeRecommendation: vi.fn(),
    loadMore: h.loadMoreFeed,
    loadingMore: false,
    loadMoreError: null,
    maxLoaded: 100,
  }),
}));
vi.mock("../src/features/discover/PublicStoryPage.tsx", () => ({
  PublicStoryPage: ({ content, onBlockAuthor, onHideContent }: {
    content: { id: string; title: string; author: { id: string } };
    onBlockAuthor?: (authorId: string) => void;
    onHideContent?: (contentId: string) => void;
  }) => {
    h.onBlockAuthor = onBlockAuthor ?? null;
    h.onHideContent = onHideContent ?? null;
    return <div data-testid={`story-${content.id}`}>{content.title}</div>;
  },
}));
vi.mock("../src/features/history/useRecordViewing.ts", () => ({ useRecordViewing: () => undefined }));

import { PublicProductCartPanel } from "../src/features/market/PublicProductCartPanel.tsx";
import { StudioHeroImage } from "../src/features/studio/StudioHeroImage.tsx";
import { CanvasModelSettings } from "../src/features/studio/CanvasModelSettings.tsx";
import { RelatedProductsSheet } from "../src/features/discover/RelatedProductsSheet.tsx";
import { OrderReviewSheet } from "../src/features/orders/OrderReviewSheet.tsx";
import { OrderDetailScreen } from "../src/features/commerce/OrderDetailScreen.tsx";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";
import { PublicDiscoverScreen } from "../src/features/discover/PublicDiscoverScreen.tsx";
import { touchTargets } from "../src/shared/theme/tokens.ts";

beforeEach(() => {
  vi.clearAllMocks();
  h.ordersState = { status: "empty" };
  h.orderState = { status: "empty" };
  h.loadMoreFailure = null;
  h.feedItems = [];
  h.feedNextCursor = null;
  h.onBlockAuthor = null;
  h.onHideContent = null;
  h.getProductDetail.mockImplementation(async (id: string) => ({
    value: {
      product: {
        id,
        storeId: "s1",
        name: `商品 ${id}`,
        category: "服装",
        resourceType: "product",
        description: "",
        coverUrl: `https://assets.example/${id}.webp`,
        gallery: [],
        basePrice: 199,
        currency: "CNY",
        deliveryDays: { minimum: 2, maximum: 5 },
        afterSalesSummary: "",
        shipping: { method: "快递", fee: 0 },
        priceVersion: "pv1",
        priceUpdatedAt: "2026-12-06T00:00:00Z",
        customizable: false,
        metadata: {},
        variants: [],
        store: null,
      },
    },
  }));
});
afterEach(cleanup);

describe("rectification regressions (#07, #08, #10, #11, #13, #14, #17, #29)", () => {
  it("#11: passes actual quantity on both initial add and retry success in PublicProductCartPanel", async () => {
    const onAdded = vi.fn();
    const add = vi.fn().mockResolvedValue("success");
    const retryMutation = vi.fn().mockResolvedValue("success");
    const baseController = {
      authenticated: true,
      add,
      authenticate: vi.fn(),
      cart: { state: { status: "empty" }, retry: vi.fn() },
      customizationConflict: false,
      existingItem: null,
      mutation: { busy: false, canRetrySameKey: false, feedback: { status: "idle" } },
      retryMutation,
      selectedVariant: null,
      selectedVariantId: null,
      selectionReady: true,
      selectVariant: vi.fn(),
      sessionBusy: false,
      sessionBinding: "synthetic-rectification-binding-0001",
    };
    const product = { id: "p1", name: "测试商品", variants: [] } as never;

    const view = render(
      <PublicProductCartPanel
        controller={baseController as never}
        product={product}
        quantity={3}
        onOpenAccount={vi.fn()}
        onBuyNow={vi.fn()}
        onRefreshProduct={vi.fn()}
        onAdded={onAdded}
      />,
    );
    fireEvent.click(view.getByRole("button", { name: "加入购物车" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledExactlyOnceWith(3));

    // When retryable failure occurs, clicking Retry invokes the same onAdded(3) callback
    const retryController = {
      ...baseController,
      mutation: {
        busy: false,
        canRetrySameKey: true,
        feedback: { status: "failure", message: "网络波动", retryPolicy: "same-key", actionLabel: "重试" },
      },
    };
    view.rerender(
      <PublicProductCartPanel
        controller={retryController as never}
        product={product}
        quantity={3}
        onOpenAccount={vi.fn()}
        onBuyNow={vi.fn()}
        onRefreshProduct={vi.fn()}
        onAdded={onAdded}
      />,
    );
    fireEvent.click(view.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(retryMutation).toHaveBeenCalledOnce());
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(2));
    expect(onAdded).toHaveBeenLastCalledWith(3);
  });

  it("#13: StudioHeroImage renders 4-edge feather mask ONLY when featherEdges is explicitly true", () => {
    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <StudioHeroImage source={{ uri: "https://assets.example/result.webp" }} accessibilityLabel="生成结果" />
      </ScreenFocusContext.Provider>,
    );
    fireEvent.load(view.getByAltText("生成结果"));
    expect(view.queryByTestId("studio-image-feather")).toBeNull();

    view.rerender(
      <ScreenFocusContext.Provider value={true}>
        <StudioHeroImage featherEdges source={{ uri: "https://assets.example/model.webp" }} accessibilityLabel="模特预览" />
      </ScreenFocusContext.Provider>,
    );
    fireEvent.load(view.getByAltText("模特预览"));
    expect(view.getByTestId("studio-image-feather")).toBeDefined();
  });

  it("#14: CanvasModelSettings gender tabs, upload pill, and scene inline actions meet minimum touch targets", () => {
    const view = render(
      <CanvasModelSettings
        models={[]}
        modelId={null}
        onSelectModel={vi.fn()}
        scene=""
        onScene={vi.fn()}
        disabled={false}
        personal={{
          photo: null,
          usable: false,
          busy: false,
          deleting: false,
          hasPending: false,
          error: null,
          accepted: false,
          setAccepted: vi.fn(),
          choose: vi.fn(),
          retry: vi.fn(),
          remove: vi.fn(),
          refresh: vi.fn(),
          use: vi.fn(),
          image: { preview: null, error: null, onImageError: vi.fn(), retry: vi.fn() },
        } as never}
      />,
    );
    const tabs = view.getAllByRole("tab");
    expect(tabs.length).toBe(3);
    for (const tab of tabs) {
      expect(parseFloat(tab.style.minHeight)).toBeGreaterThanOrEqual(touchTargets.minimum);
    }
    const uploadBtn = view.getByRole("button", { name: "上传本人" });
    expect(parseFloat(uploadBtn.style.minHeight)).toBeGreaterThanOrEqual(touchTargets.minimum);
    const customSceneBtn = view.getByRole("button", { name: "自定义场景" });
    expect(parseFloat(customSceneBtn.style.minHeight)).toBeGreaterThanOrEqual(touchTargets.minimum);
    const noModelBtn = view.getByRole("button", { name: "仅展示产品场景" });
    expect(parseFloat(noModelBtn.style.minHeight)).toBeGreaterThanOrEqual(touchTargets.minimum);
  });

  it("#17: RelatedProductsSheet skips off-screen prefetch, reuses preloaded items on expand without duplicate fetches, and falls back on thumbnail error", async () => {
    const ids = ["p-1", "p-2", "p-3", "p-4"];
    // Off-screen (active=false) must make ZERO product fetches
    const view = render(
      <RelatedProductsSheet
        active={false}
        mode={null}
        productIds={ids}
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        onOpenProduct={vi.fn()}
      />,
    );
    expect(h.getProductDetail).not.toHaveBeenCalled();

    // Active collapsed page fetches only top 3 preview products
    view.rerender(
      <RelatedProductsSheet
        active
        mode={null}
        productIds={ids}
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        onOpenProduct={vi.fn()}
      />,
    );
    await waitFor(() => expect(h.getProductDetail).toHaveBeenCalledTimes(3));
    expect(h.getProductDetail.mock.calls.map(c => c[0]).sort()).toEqual(["p-1", "p-2", "p-3"]);

    // Thumbnail load error switches to fallback placeholder instead of broken box
    const thumbImgs = view.container.querySelectorAll('img[data-source*="assets.example"]');
    expect(thumbImgs.length).toBe(3);
    fireEvent.error(thumbImgs[0]!);
    expect(view.getByTestId("related-thumb-fallback")).toBeDefined();

    // Expanding the sheet reuses p-1..p-3 and fetches ONLY p-4 (total 4 calls, never 7)
    view.rerender(
      <RelatedProductsSheet
        active
        mode="half"
        productIds={ids}
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        onOpenProduct={vi.fn()}
      />,
    );
    await waitFor(() => expect(h.getProductDetail).toHaveBeenCalledTimes(4));
    expect(h.getProductDetail.mock.calls[3]![0]).toBe("p-4");
  });

  it("#07: OrderReviewSheet recovers cleanly on foreground resume if response settled while backgrounded", async () => {
    let rejectPending!: (error: Error) => void;
    h.submitReview.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectPending = reject; }));
    const submittedRecord = {
      id: "rev-recovered",
      orderId: "ord-1",
      orderNo: "OD001",
      orderItemId: "item-1",
      productId: "p-1",
      productName: "雪服",
      productImage: null,
      variantName: "M",
      reviewerName: "买家",
      rating: 5,
      body: "很保暖",
      status: "active",
      moderationNote: null,
      publishedAt: "2026-12-06T00:00:00Z",
    };
    h.listSubmitted.mockResolvedValue({ tab: "submitted", items: [submittedRecord], counts: { pending: 0, submitted: 1 }, nextCursor: null });
    const onSubmitted = vi.fn();
    const item = {
      orderId: "ord-1", orderNo: "OD001", orderItemId: "item-1", productId: "p-1",
      productName: "雪服", productImage: null, variantName: "M", quantity: 1,
      lineTotal: 599, currency: "CNY", completedAt: "2026-12-05T00:00:00Z",
    };

    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <OrderReviewSheet target={item} onClose={vi.fn()} onSubmitted={onSubmitted} />
      </ScreenFocusContext.Provider>,
    );
    fireEvent.click(view.getByRole("button", { name: "发布评价" }));
    await waitFor(() => expect(h.submitReview).toHaveBeenCalledOnce());

    // App goes background while request is in flight and network drops
    view.rerender(
      <ScreenFocusContext.Provider value={false}>
        <OrderReviewSheet target={item} onClose={vi.fn()} onSubmitted={onSubmitted} />
      </ScreenFocusContext.Provider>,
    );
    await act(async () => { rejectPending(new Error("connection dropped in background")); });
    expect(onSubmitted).not.toHaveBeenCalled();

    // App returns to foreground -> re-queries listSubmitted, reconciles committed review, delivers once!
    view.rerender(
      <ScreenFocusContext.Provider value={true}>
        <OrderReviewSheet target={item} onClose={vi.fn()} onSubmitted={onSubmitted} />
      </ScreenFocusContext.Provider>,
    );
    await waitFor(() => expect(h.listSubmitted).toHaveBeenCalledWith({ orderId: "ord-1", cursor: null, limit: 50 }));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(submittedRecord));
  });

  it("#08: OrderDetailScreen paginates pending reviews, exposes per-item review entry, and displays explicit retry banner on error", async () => {
    const makePending = (orderItemId: string, productName: string) => ({
      orderId: "ord-multi", orderNo: "OD-MULTI", orderItemId, productId: `prod-${orderItemId}`,
      productName, productImage: null, variantName: "标准", quantity: 1,
      lineTotal: 199, currency: "CNY", completedAt: "2026-12-05T00:00:00Z",
    });
    h.orderState = {
      status: "content",
      data: {
        id: "ord-multi",
        number: "OD-MULTI",
        status: "completed",
        currency: "CNY",
        subtotal: 398,
        shippingFee: 0,
        discount: 0,
        total: 398,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-05T00:00:00Z",
        completedAt: "2026-12-05T00:00:00Z",
        items: [
          { id: "oi-1", productId: "prod-oi-1", name: "滑雪服 A", variantName: "L", quantity: 1, unitPrice: 199, total: 199, imageUrl: null, storeId: "s1", storeName: "门店A" },
          { id: "oi-2", productId: "prod-oi-2", name: "护目镜 B", variantName: "黑", quantity: 1, unitPrice: 199, total: 199, imageUrl: null, storeId: "s2", storeName: "门店B" },
        ],
        fulfillments: [],
        address: null,
        payment: null,
      },
    };

    // First attempt fails -> must surface visible error + retry button instead of silent hide
    h.listPending.mockRejectedValueOnce(new Error("network failed"));
    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <OrderDetailScreen orderId="ord-multi" onAfterSales={vi.fn()} onBack={vi.fn()} />
      </ScreenFocusContext.Provider>,
    );
    await waitFor(() => expect(view.getByText("待评价状态读取失败，无法确认该订单可评价商品。")).toBeDefined());

    // Retry paginates across 2 pages -> shows both items & multi-item picker button
    h.listPending
      .mockResolvedValueOnce({ tab: "pending", items: [makePending("oi-1", "滑雪服 A")], counts: { pending: 2, submitted: 0 }, nextCursor: "cur-p2" })
      .mockResolvedValueOnce({ tab: "pending", items: [makePending("oi-2", "护目镜 B")], counts: { pending: 2, submitted: 0 }, nextCursor: null });

    fireEvent.click(view.getByRole("button", { name: "重试读取评价状态" }));
    await waitFor(() => expect(view.getByRole("button", { name: "去评价 (2)" })).toBeDefined());
    expect(h.listPending).toHaveBeenCalledWith({ orderId: "ord-multi", cursor: null, limit: 50 });
    expect(h.listPending).toHaveBeenCalledWith({ orderId: "ord-multi", cursor: "cur-p2", limit: 50 });
    // Opening multi-item CTA shows selection sheet with both items
    fireEvent.click(view.getByRole("button", { name: "去评价 (2)" }));
    expect(view.getByRole("button", { name: "评价 滑雪服 A" })).toBeDefined();
    expect(view.getByRole("button", { name: "评价 护目镜 B" })).toBeDefined();
  });

  it("#10: AfterSalesScreen automatically loads page 2 when page 1 has zero eligible orders and surfaces retry on failure", async () => {
    h.ordersState = {
      status: "content",
      data: {
        items: [{
          id: "o-unpaid",
          number: "OD-UNPAID-0001",
          status: "pending_payment",
          paymentStatus: "unpaid",
          total: 100,
          currency: "CNY",
          itemCount: 1,
          firstItem: null,
          createdAt: "2026-12-05T00:00:00Z",
          updatedAt: "2026-12-05T00:00:00Z",
        }],
        nextCursor: "orders-page-2",
      },
    };
    const view = render(
      <AfterSalesScreen onBack={vi.fn()} onOpenOrder={vi.fn()} onOpenAccount={vi.fn()} />,
    );
    await waitFor(() => expect(h.loadMoreOrders).toHaveBeenCalledOnce());
    // Must not falsely display empty state while more pages exist
    expect(view.queryByText("没有可申请售后的订单")).toBeNull();

    // When loadMore fails, must show explicit error + retry button instead of silent empty state
    h.loadMoreFailure = { message: "读取更多订单失败" };
    view.rerender(<AfterSalesScreen onBack={vi.fn()} onOpenOrder={vi.fn()} onOpenAccount={vi.fn()} />);
    expect(view.getByText("读取更多订单失败")).toBeDefined();
    expect(view.getByRole("button", { name: "重新读取" })).toBeDefined();
    expect(view.queryByText("没有可申请售后的订单")).toBeNull();
  });

  it("#29: PublicDiscoverScreen automatically calls loadMore when all loaded items on page 1 are hidden/blocked and nextCursor exists", async () => {
    h.feedItems = [{
      id: "c-only",
      title: "唯一作品",
      author: { id: "author-blocked", name: "被屏蔽作者", avatarUrl: null },
      relatedProductIds: [],
    }];
    h.feedNextCursor = "next-page-cursor";
    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <PublicDiscoverScreen
          contentFeedRevision={0}
          onOpenContent={vi.fn()}
          onOpenProduct={vi.fn()}
          onOpenAccount={vi.fn()}
          onSearch={vi.fn()}
          onOpenMessages={vi.fn()}
          onOpenPublishing={vi.fn()}
        />
      </ScreenFocusContext.Provider>,
    );
    await waitFor(() => expect(view.getByTestId("story-c-only")).toBeDefined());
    // Trigger hiding/blocking the only item on page 1
    act(() => { h.onBlockAuthor?.("author-blocked"); });
    await waitFor(() => expect(h.loadMoreFeed).toHaveBeenCalledOnce());
  });
});
