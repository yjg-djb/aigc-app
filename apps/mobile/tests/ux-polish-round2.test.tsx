import type { ReactNode } from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectDirectPurchase } from "../src/shared/commerce/directPurchase";
import type { PublicProduct } from "../src/shared/catalog/publicCatalogTypes";
import {
  clearSearchHistoryScope,
  loadSearchHistory,
  readCachedSearchHistory,
  recordSearchHistoryTerm,
  resolveSearchHistoryScope,
  saveSearchHistory,
} from "../src/features/content/searchHistoryStore";
import { setLocalPreferenceStoreForTests } from "../src/platform/auth/localPreferenceStore";
import { createPublicContentRepository } from "../src/shared/content/publicContentRepository";

vi.mock("react-native", async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <section role="dialog">{children}</section> : null,
  Pressable: ({ children, onPress, onLongPress, disabled, accessibilityLabel, testID }: {
    children?: ReactNode;
    onPress?: () => void;
    onLongPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) => (
    <button
      data-testid={testID}
      disabled={disabled}
      aria-label={accessibilityLabel}
      onClick={onPress}
      onContextMenu={event => {
        if (!onLongPress) return;
        event.preventDefault();
        onLongPress();
      }}
    >
      {children}
    </button>
  ),
}));

const h = vi.hoisted(() => ({
  addresses: [] as unknown[],
  execute: vi.fn(),
  retry: vi.fn(),
  submitReport: vi.fn(),
  setAuthorBlocked: vi.fn(),
  setCreationHidden: vi.fn(),
  deleteComment: vi.fn(),
  dismissRecommendation: vi.fn(),
  commentsState: { status: "empty", data: { items: [], nextCursor: null } } as Record<string, unknown>,
  sessionStatus: "authenticated",
}));

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({ status: h.sessionStatus, sessionBinding: "synthetic-ux-round2-binding-0001", busy: false, signIn: vi.fn(), verify: vi.fn() }),
}));
vi.mock("../src/features/commerce/useCommerceReads.ts", () => ({
  useCommerceAddresses: () => ({ state: h.addresses.length ? { status: "content", data: h.addresses } : { status: "empty" }, retry: h.retry, authorityReceiver: {} }),
}));
vi.mock("../src/features/commerce/useCommerceMutationController.ts", () => ({
  useCommerceMutationController: () => ({ busy: false, canRetrySameKey: false, feedback: { status: "idle" }, execute: h.execute, reset: vi.fn(), retry: vi.fn() }),
}));
vi.mock("../src/shared/accessibility/useReducedMotion.ts", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/shared/content/publicContent.ts", () => ({
  publicContent: {
    submitReport: h.submitReport,
    setAuthorBlocked: h.setAuthorBlocked,
    setCreationHidden: h.setCreationHidden,
  },
}));
vi.mock("../src/features/discover/useRecommendationFeedback.ts", () => ({
  useRecommendationFeedback: () => ({ onProgress: vi.fn(), onProductOpened: vi.fn(), dismiss: h.dismissRecommendation }),
}));
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
vi.mock("../src/features/content/usePublicContentComments.ts", () => ({
  usePublicContentComments: () => ({
    sessionStatus: h.sessionStatus,
    sessionBinding: "synthetic-ux-round2-binding-0001",
    sessionBusy: false,
    authenticate: vi.fn(),
    loadingMore: false,
    loadMoreError: null,
    maxLoaded: 100,
    mutation: { busy: false, feedback: { status: "idle" }, retry: vi.fn() },
    createComment: vi.fn(),
    deleteComment: h.deleteComment,
    retryRead: vi.fn(),
    state: h.commentsState,
  }),
}));

import { AddressCenterScreen } from "../src/features/commerce/AddressCenterScreen";
import { PublicContentCommentsSheet } from "../src/features/content/PublicContentCommentsSheet";
import { PublicStoryPage } from "../src/features/discover/PublicStoryPage";
import { ProductDetailOverview } from "../src/features/market/PublicProductDetailScreen";
import { ToastProvider } from "../src/shared/ui/ToastProvider";

const sampleProduct: PublicProduct = {
  id: "94000000-0000-4000-8000-000000000001",
  storeId: "92000000-0000-4000-8000-000000000001",
  name: "极光雪服",
  category: "滑雪服",
  resourceType: "product",
  description: "防风防水三层结构",
  coverUrl: "https://assets.example/cover.webp",
  gallery: ["https://assets.example/cover.webp", "https://assets.example/detail-2.webp", "https://assets.example/detail-3.webp"],
  basePrice: 999,
  currency: "CNY",
  deliveryDays: { minimum: 3, maximum: 5 },
  afterSalesSummary: "七天无理由",
  shipping: { method: "顺丰", fee: 0 },
  priceVersion: "86000000-0000-4000-8000-000000000001",
  priceUpdatedAt: "2026-12-05T00:00:00Z",
  customizable: true,
  metadata: {},
  variants: [{
    id: "85000000-0000-4000-8000-000000000001",
    productId: "94000000-0000-4000-8000-000000000001",
    name: "M 码",
    imageUrl: null,
    attributes: { size: "M" },
    price: 999,
    priceVersion: "86000000-0000-4000-8000-000000000001",
    stock: 3,
  }],
  store: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.addresses = [];
  h.sessionStatus = "authenticated";
  h.execute.mockResolvedValue("success");
  h.deleteComment.mockResolvedValue("success");
  h.dismissRecommendation.mockResolvedValue(undefined);
  h.setAuthorBlocked.mockResolvedValue({ value: true, idempotencyKey: "k-block", replayed: false, requestId: "req-b", traceId: null });
  h.setCreationHidden.mockResolvedValue({ value: true, idempotencyKey: "k-hide", replayed: false, requestId: "req-h", traceId: null });
  h.submitReport.mockResolvedValue({ accepted: true, reportId: "97000000-0000-4000-8000-000000000111", resourceType: "creation", resourceId: "97000000-0000-4000-8000-000000000099", category: "infringement", status: "pending", requestId: "req-1" });
});
afterEach(() => { setLocalPreferenceStoreForTests(null); cleanup(); });

describe("UX polish round 2 guarantees", () => {
  it("supports quantity bounds in selectDirectPurchase without exceeding variant stock", () => {
    expect(selectDirectPurchase(sampleProduct, sampleProduct.variants[0]!, 2)).toMatchObject({ quantity: 2 });
    expect(selectDirectPurchase(sampleProduct, sampleProduct.variants[0]!, 4)).toBeNull();
    expect(selectDirectPurchase(sampleProduct, sampleProduct.variants[0]!, 0)).toMatchObject({ quantity: 1 });
  });

  it("renders deduplicated multi-image product gallery with counter and fullscreen zoom", () => {
    const detail = {
      product: sampleProduct,
      customization: null,
      variants: { total: 1, items: sampleProduct.variants, nextCursor: null, capped: false },
      commerce: { checkedAt: "2026-12-05T00:00:00Z", deliveryDays: sampleProduct.deliveryDays, afterSalesSummary: sampleProduct.afterSalesSummary, shipping: sampleProduct.shipping, priceVersion: sampleProduct.priceVersion, priceUpdatedAt: sampleProduct.priceUpdatedAt },
      reviews: { average: 5, total: 0, items: [], nextCursor: null, capped: false },
      presentationEvidence: null,
    } as never;
    const view = render(<ProductDetailOverview detail={detail} />);
    expect(view.getByText("1 / 3")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "放大查看极光雪服第1张图片" }));
    expect(view.getByRole("button", { name: "关闭图片预览" })).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "关闭图片预览" }));
    expect(view.queryByRole("button", { name: "关闭图片预览" })).toBeNull();
  });

  it("validates mainland 11-digit phone and required region before submitting an address", () => {
    const view = render(<AddressCenterScreen onBack={vi.fn()} />);
    fireEvent.click(view.getByRole("button", { name: "新增收货地址" }));
    expect(view.queryByText("还没有收货地址")).toBeNull();
    expect(view.queryByText("下次下单自动优先选择")).toBeNull();
    fireEvent.change(view.getByRole("textbox", { name: "收货人" }), { target: { value: "张三" } });
    fireEvent.change(view.getByRole("textbox", { name: "联系电话" }), { target: { value: "12345" } });
    fireEvent.change(view.getByRole("textbox", { name: "详细地址" }), { target: { value: "科技园 1 号" } });
    fireEvent.click(view.getByRole("button", { name: "保存地址" }));
    expect(view.getByText("请输入正确的 11 位大陆手机号。")).toBeDefined();
    expect(view.getByText("请选择或填写完整的省 / 市 / 区县。")).toBeDefined();
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("uses Douyin minimal white-card sheet for comment actions with 2-step delete and single-tap report", async () => {
    h.commentsState = {
      status: "content",
      data: {
        nextCursor: null,
        items: [
          { id: "97000000-0000-4000-8000-000000000011", creationId: "97000000-0000-4000-8000-000000000001", parentId: null, author: { id: "a1", name: "林风", avatarUrl: null }, body: "我的评论", createdAt: "2026-12-05T00:00:00Z", moderationStatus: "active", presentationState: "active", viewerCanDelete: true },
          { id: "97000000-0000-4000-8000-000000000012", creationId: "97000000-0000-4000-8000-000000000001", parentId: null, author: { id: "a2", name: "路人甲", avatarUrl: null }, body: "广告内容", createdAt: "2026-12-05T00:00:00Z", moderationStatus: "active", presentationState: "active", viewerCanDelete: false },
        ],
      },
    };
    const content = {
      id: "97000000-0000-4000-8000-000000000001", kind: "scene" as const, title: "作品", body: "", coverUrl: null, videoUrl: null,
      author: { id: "a1", name: "林风", avatarUrl: null }, relatedProductIds: [], publicationVersion: 1, publishedAt: "2026-12-05T00:00:00Z",
      metrics: { likes: 0, comments: 2, saves: null, shares: 0 }, viewer: { liked: false, saved: false, followingAuthor: false },
    };
    const view = render(<PublicContentCommentsSheet content={content} visible onClose={vi.fn()} onContentChange={vi.fn()} />);
    expect(view.queryByText("ID")).toBeNull();
    expect(view.getByText("林")).toBeDefined();
    expect(view.getByText("路")).toBeDefined();
    // Inline clutter buttons are gone until the minimal action sheet opens.
    expect(view.queryByText("举报")).toBeNull();

    // Opening own comment menu: first tap arms confirmation, second tap deletes + shows T1 toast.
    fireEvent.click(view.getByRole("button", { name: "更多操作，林风的评论" }));
    fireEvent.click(view.getByRole("button", { name: "删除我的这条评论" }));
    expect(h.deleteComment).not.toHaveBeenCalled();
    expect(view.getByText("再次点击确认删除")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "确认删除我的这条评论" }));
    expect(h.deleteComment).toHaveBeenCalledWith("97000000-0000-4000-8000-000000000011");
    await waitFor(() => expect(view.getByText("评论已删除")).toBeDefined());

    // Opening another user's comment menu -> 举报 -> single-tap reason submits POST /api/content/reports and hides it.
    fireEvent.click(view.getByRole("button", { name: "更多操作，路人甲的评论" }));
    fireEvent.click(view.getByRole("button", { name: "举报路人甲的评论" }));
    fireEvent.click(view.getByText("垃圾广告"));
    await waitFor(() => expect(h.submitReport).toHaveBeenCalledWith(expect.objectContaining({
      resourceType: "comment",
      resourceId: "97000000-0000-4000-8000-000000000012",
      category: "spam",
    })));
    await waitFor(() => expect(view.queryByText("广告内容")).toBeNull());
    expect(view.getByText("已收到举报，该评论已隐藏")).toBeDefined();
  });

  it("opens D2 dark frosted sheet on home long-press for not-interested, block author, and report", async () => {
    const onDismissed = vi.fn();
    const onBlockAuthor = vi.fn();
    const onHideContent = vi.fn();
    const content = {
      id: "97000000-0000-4000-8000-000000000099", kind: "scene" as const, title: "暗夜机能风", body: "灵感记录", coverUrl: null, videoUrl: null,
      author: { id: "author-99", name: "雪线工作室", avatarUrl: null }, relatedProductIds: [], publicationVersion: 1, publishedAt: "2026-12-05T00:00:00Z",
      metrics: { likes: 12, comments: 0, saves: 3, shares: 1 }, viewer: { liked: false, saved: false, followingAuthor: false },
    };
    const view = render(
      <ToastProvider>
        <PublicStoryPage
          content={content}
          height={760}
          onContentChange={vi.fn()}
          onDismissed={onDismissed}
          onBlockAuthor={onBlockAuthor}
          onHideContent={onHideContent}
          onOpenContent={vi.fn()}
          onOpenAccount={vi.fn()}
          relatedProductsMode={null}
          onChangeRelatedMode={vi.fn()}
          onCloseRelatedProducts={vi.fn()}
          onOpenProduct={vi.fn()}
        />
      </ToastProvider>,
    );

    // Long press media -> D2 single-card dark options appear with no cancel button.
    fireEvent.contextMenu(view.getByTestId("story-media-control"));
    expect(view.getByText("不感兴趣")).toBeDefined();
    expect(view.getByText("屏蔽该作者")).toBeDefined();
    expect(view.getByText("举报")).toBeDefined();
    expect(view.queryByText("取消")).toBeNull();

    // Block author persists server-side via setAuthorBlocked, then invokes callbacks + shows toast (#29 4B).
    fireEvent.click(view.getByText("屏蔽该作者"));
    await waitFor(() => expect(h.setAuthorBlocked).toHaveBeenCalledWith("author-99", true, expect.any(String)));
    await waitFor(() => expect(onBlockAuthor).toHaveBeenCalledWith("author-99"));
    expect(onHideContent).toHaveBeenCalledWith("97000000-0000-4000-8000-000000000099");
    expect(view.getByText("已屏蔽 @雪线工作室")).toBeDefined();

    // Long press again -> 举报 -> nudity and violence are separated (#30) + retry reuses identical Idempotency-Key.
    h.submitReport.mockRejectedValueOnce(new Error("network drop"));
    fireEvent.contextMenu(view.getByTestId("story-media-control"));
    fireEvent.click(view.getByText("举报"));
    expect(view.getByText("色情低俗")).toBeDefined();
    expect(view.getByText("暴力血腥 / 危险行为")).toBeDefined();
    fireEvent.click(view.getByText("色情低俗"));
    await waitFor(() => expect(h.submitReport).toHaveBeenCalledTimes(1));
    const firstReportKey = h.submitReport.mock.calls[0]![0].idempotencyKey;
    expect(h.submitReport.mock.calls[0]![0]).toMatchObject({ resourceType: "creation", category: "nudity" });
    fireEvent.click(view.getByText("色情低俗"));
    await waitFor(() => expect(h.submitReport).toHaveBeenCalledTimes(2));
    expect(h.submitReport.mock.calls[1]![0].idempotencyKey).toBe(firstReportKey);
    await waitFor(() => expect(view.getByText("已收到举报，已为你隐藏该作品")).toBeDefined());
  });

  it("normalizes formatted 11-digit phones before saving an address (#31)", async () => {
    const onBack = vi.fn();
    h.execute.mockResolvedValueOnce("success");
    const view = render(<AddressCenterScreen onBack={onBack} returnOnCreate />);
    fireEvent.click(view.getByRole("button", { name: "新增收货地址" }));
    fireEvent.change(view.getByRole("textbox", { name: "收货人" }), { target: { value: "张三" } });
    fireEvent.change(view.getByRole("textbox", { name: "联系电话" }), { target: { value: "138 0013-8000" } });
    fireEvent.click(view.getByText("找不到地区？手动填写"));
    fireEvent.change(view.getByRole("textbox", { name: "省份" }), { target: { value: "广东省" } });
    fireEvent.change(view.getByRole("textbox", { name: "城市" }), { target: { value: "深圳市" } });
    fireEvent.change(view.getByRole("textbox", { name: "区县" }), { target: { value: "南山区" } });
    fireEvent.change(view.getByRole("textbox", { name: "详细地址" }), { target: { value: "科技园 1 号" } });
    fireEvent.click(view.getByRole("button", { name: "保存地址" }));
    expect(h.execute).toHaveBeenCalledOnce();
    expect(view.queryByText("请输入正确的 11 位大陆手机号。")).toBeNull();
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce());
  });

  it("validates report response receipts strictly in publicContentRepository (#30)", async () => {
    const repo = createPublicContentRepository({
      requestWithMetadata: vi.fn().mockResolvedValue({
        status: 201,
        data: { ok: true },
        requestId: "req-bad",
        traceId: "trace-bad",
        clientRequestId: "c-1",
        idempotencyKey: null,
        idempotencyReplayed: null,
      }),
    } as never);
    await expect(repo.submitReport({
      resourceType: "creation",
      resourceId: "97000000-0000-4000-8000-000000000099",
      category: "nudity",
      idempotencyKey: "97000000-0000-4000-8000-000000000055",
    })).rejects.toMatchObject({ code: "CONTENT_REPORT_RECEIPT_INVALID" });
  });

  it("isolates search history by stable accountId across re-login, merges cold-start writes, and keeps clear persistent (#24)", async () => {
    // Stable scope prefers accountId over ephemeral sessionBinding
    expect(resolveSearchHistoryScope({ status: "authenticated", account: { accountId: "acc-1" }, sessionBinding: "binding-old" })).toBe("account:acc-1");
    expect(resolveSearchHistoryScope({ status: "authenticated", account: { accountId: "acc-1" }, sessionBinding: "binding-new" })).toBe("account:acc-1");

    // Cold-start race: write while slow initial read is still in flight must merge both terms, and clear must not be resurrected
    const backing = new Map<string, string>();
    let resolveSlowRead!: (val: string | null) => void;
    let firstRead = true;
    setLocalPreferenceStoreForTests({
      getItemAsync: async (k) => {
        if (firstRead) {
          firstRead = false;
          return new Promise<string | null>((resolve) => { resolveSlowRead = resolve; });
        }
        return backing.get(k) ?? null;
      },
      setItemAsync: async (k, v) => { backing.set(k, v); },
      deleteItemAsync: async (k) => { backing.delete(k); },
    });

    const loadPromise = loadSearchHistory("account:race");
    const writePromise = recordSearchHistoryTerm("account:race", "新搜词");
    await Promise.resolve();
    await Promise.resolve();
    resolveSlowRead(JSON.stringify(["历史词"]));
    await Promise.all([loadPromise, writePromise]);
    expect(readCachedSearchHistory("account:race")).toEqual(["新搜词", "历史词"]);

    await clearSearchHistoryScope("account:race");
    expect(readCachedSearchHistory("account:race")).toEqual([]);
    expect(await loadSearchHistory("account:race")).toEqual([]);

    setLocalPreferenceStoreForTests(null);
    await saveSearchHistory("account-A", ["滑雪服", "冲锋衣"]);
    await saveSearchHistory("account-B", ["银饰"]);
    expect(readCachedSearchHistory("account-A")).toEqual(["滑雪服", "冲锋衣"]);
    expect(await loadSearchHistory("account-B")).toEqual(["银饰"]);
  });
});
