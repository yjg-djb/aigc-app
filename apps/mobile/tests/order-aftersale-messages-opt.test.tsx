import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildVariantOptions, isVariantBuyable, variantStockHint, visibleBuyerVariants } from "../src/features/market/productVariantOptions.ts";
import { ProductVariantPicker } from "../src/features/market/ProductVariantPicker.tsx";
import { useProductVariantPresentation } from "../src/features/market/useProductVariantPresentation.ts";
import { presentCheckoutFailure } from "../src/features/commerce/checkoutFailure.ts";
import { afterSaleApplyEligible, afterSaleAvailable } from "../src/shared/commerce/commercePresentation.ts";
import { afterSalesLifecycle } from "../src/shared/messages/afterSales.ts";
import { classifyTradeNotification, groupTradeNotifications, partitionMessageInbox, sanitizeConsumerTradeCopy } from "../src/features/messages/tradeNotificationModel.ts";
import type { PublicProductVariant } from "../src/shared/catalog/publicCatalogTypes.ts";
import type { MessageInboxItem } from "../src/shared/messages/messageCenterTypes.ts";

const mockNav = vi.hoisted(() => ({
  orders: [] as Record<string, unknown>[],
  afterSalesItems: [] as Record<string, unknown>[],
  inboxItems: [] as MessageInboxItem[],
  readNotice: vi.fn(),
  readAll: vi.fn(),
  context: vi.fn(),
  refreshCenter: vi.fn(),
  getCase: vi.fn(),
  messages: vi.fn(),
  evidence: vi.fn(),
  postMessage: vi.fn(),
  uploadEvidence: vi.fn(),
  readEligibility: vi.fn(),
  submit: vi.fn(),
  pickAlbumFile: vi.fn(),
  fulfillmentStatus: "shipped" as "paid" | "shipped",
}));

vi.mock("react-native", async () => ({
  ...await vi.importActual<object>("react-native"),
  Keyboard: { dismiss: vi.fn() },
  ActivityIndicator: () => null,
  RefreshControl: () => null,
  FlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }: {
    data: unknown[];
    renderItem: (entry: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) => createElement(
    "div",
    null,
    ListHeaderComponent,
    data.length ? data.map((item, index) => createElement("div", { key: index }, renderItem({ item, index }))) : ListEmptyComponent,
    ListFooterComponent,
  ),
}));

vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({
  useMobileSession: () => ({
    status: "authenticated",
    operation: null,
    sessionBinding: "synthetic-opt-session-binding",
    accountRead: { status: "ready" },
    account: { profile: { accountStatus: "active" } },
    signIn: vi.fn(),
    verify: vi.fn(),
  }),
}));

vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => {
  const client = {
    requestWithMetadata: vi.fn().mockResolvedValue({
      status: 200,
      data: { tab: "pending", items: [], counts: { pending: 0, submitted: 0 }, next_cursor: null },
    }),
  };
  const isActive = () => true;
  const gate = { active: true, revision: 0, client, isActive };
  return { useScreenRequestGate: () => gate };
});

vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" },
}));

vi.mock("../src/shared/ui/OutlineIcon.tsx", () => ({ OutlineIcon: () => null }));
vi.mock("../src/shared/ui/FigmaIcon.tsx", () => ({ FigmaIcon: () => null }));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: () => null }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({
  ConsumerSheet: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? createElement("div", { role: "dialog" }, children) : null,
}));

vi.mock("../src/features/commerce/useCommerceReads.ts", () => {
  const makeOrder = (status: "paid" | "shipped") => ({
    state: {
      status: "content" as const,
      data: {
        id: "80000000-0000-4000-8000-000000000026",
        number: "OD202612090000000026",
        currency: "CNY",
        total: 299,
        items: [{ id: "item-1", productName: "极夜黑重磅连帽卫衣", productImage: null, variantName: "极夜黑 / M", quantity: 1 }],
        fulfillments: [{
          id: "81000000-0000-4000-8000-000000000026",
          orderId: "80000000-0000-4000-8000-000000000026",
          storeId: "82000000-0000-4000-8000-000000000026",
          storeName: "日常衣橱",
          status,
          subtotal: 299,
          trackingCarrier: null,
          trackingNumber: null,
          processingAt: null,
          shippedAt: status === "shipped" ? "2026-12-09T10:00:00Z" : null,
          completedAt: null,
          updatedAt: "2026-12-09T10:00:00Z",
        }],
      },
    },
  });
  const ordersByStatus = { paid: makeOrder("paid"), shipped: makeOrder("shipped") };
  return {
    useCommerceOrders: () => ({
      state: mockNav.orders.length ? { status: "content", data: { items: mockNav.orders, nextCursor: null } } : { status: "empty" },
      loadingMore: false,
      loadMoreFailure: null,
      retry: vi.fn(),
      loadMore: vi.fn(),
    }),
    useCommerceOrder: () => ordersByStatus[mockNav.fulfillmentStatus],
  };
});

vi.mock("../src/shared/afterSales/afterSalesRepository.ts", () => ({
  createMobileAfterSaleApplication: () => ({
    get: mockNav.getCase,
    list: vi.fn(async () => ({ items: mockNav.afterSalesItems, next_cursor: null })),
    messages: mockNav.messages,
    evidence: mockNav.evidence,
    postMessage: mockNav.postMessage,
    uploadEvidence: mockNav.uploadEvidence,
    readEligibility: mockNav.readEligibility,
    submit: mockNav.submit,
  }),
  listAccountAfterSales: vi.fn(async () => ({ items: mockNav.afterSalesItems, next_cursor: null })),
}));

vi.mock("../src/platform/media/materials/albumPicker.ts", () => ({
  pickAlbumFile: mockNav.pickAlbumFile,
  readAlbumImageBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
}));

vi.mock("../src/features/messages/MessageCenterProvider.tsx", () => {
  const center = {
    binding: "synthetic-opt-session-binding",
    summary: { total: 2, conversation: 0, interaction: 0, notification: 2 },
    disabledReason: null,
    inboxMemory: { filter: "all" as const, pages: 1 },
    rememberInbox: vi.fn(),
    rememberInboxOffset: vi.fn(),
    readInboxOffset: () => 0,
    refresh: mockNav.refreshCenter,
  };
  const repository = {
    inbox: vi.fn(async () => ({
      items: mockNav.inboxItems,
      nextCursor: null,
      summary: { total: 2, conversation: 0, interaction: 0, notification: 2 },
    })),
    readNotice: mockNav.readNotice,
    readAll: mockNav.readAll,
    context: mockNav.context,
  };
  const access = { active: true, revision: 0, center, repository };
  return { useMessageAccess: () => access };
});

import { OrderCenterScreen } from "../src/features/orders/OrderCenterScreen.tsx";
import { AfterSalesScreen } from "../src/features/afterSales/AfterSalesScreen.tsx";
import { AfterSaleRequestCard } from "../src/features/afterSales/AfterSaleRequestCard.tsx";
import { clearAllAfterSaleDrafts } from "../src/features/afterSales/afterSaleDraftStore.ts";
import { setLocalPreferenceStoreForTests } from "../src/platform/auth/localPreferenceStore.ts";
import { MessageCenterScreen } from "../src/features/messages/MessageCenterScreen.tsx";
import { TradeNotificationsScreen } from "../src/features/messages/TradeNotificationsScreen.tsx";

const testStorage = new Map<string, string>();

const sku = (id: string, color: string, size: string, stock: number, salePaused = false): PublicProductVariant => ({
  id,
  productId: "p-1",
  name: `${color} / ${size}`,
  attributes: { color, size },
  stock,
  salePaused,
  imageUrl: null,
  price: 199,
  priceVersion: `${id}-v1`,
});

beforeEach(async () => {
  vi.clearAllMocks();
  testStorage.clear();
  setLocalPreferenceStoreForTests({
    getItemAsync: async (key) => testStorage.get(key) ?? null,
    setItemAsync: async (key, value) => { testStorage.set(key, value); },
    deleteItemAsync: async (key) => { testStorage.delete(key); },
  });
  await clearAllAfterSaleDrafts(true);
  mockNav.orders = [];
  mockNav.afterSalesItems = [];
  mockNav.inboxItems = [];
  mockNav.fulfillmentStatus = "shipped";
  mockNav.readNotice.mockResolvedValue({ read: true });
  mockNav.readAll.mockResolvedValue({ read: true });
  mockNav.refreshCenter.mockResolvedValue(true);
  mockNav.readEligibility.mockResolvedValue({ eligible: true, available_amount: 299, currency: "CNY", reason: null });
  mockNav.messages.mockResolvedValue({ items: [], next_cursor: null });
  mockNav.evidence.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  setLocalPreferenceStoreForTests(null);
});

describe("Marketplace paused-SKU hiding & checkout conflict copy", () => {
  it("completely hides paused SKUs while retaining active out-of-stock SKUs", () => {
    const variants = [
      sku("v-active", "极夜黑", "M", 5, false),
      sku("v-oos", "极夜黑", "L", 0, false),
      sku("v-paused", "极夜黑", "XL", 10, true),
    ];
    expect(isVariantBuyable(variants[0])).toBe(true);
    expect(isVariantBuyable(variants[1])).toBe(false);
    expect(isVariantBuyable(variants[2])).toBe(false);
    expect(visibleBuyerVariants(variants).map(v => v.id)).toEqual(["v-active", "v-oos"]);

    const model = buildVariantOptions(variants);
    const sizeAxis = model.axes.find(a => a.key === "size");
    expect(sizeAxis?.values).toEqual(["M", "L"]);
    expect(sizeAxis?.values).not.toContain("XL");
  });

  it("maps 409 CHECKOUT_VARIANT_UNAVAILABLE to explicit paused/unavailable copy", () => {
    const view = presentCheckoutFailure({
      phase: "create",
      code: "CHECKOUT_VARIANT_UNAVAILABLE",
      message: "所选规格已停售或不可用，请重新选择",
      retryPolicy: "refresh",
      requestId: "req-1",
      traceId: null,
    });
    expect(view.message).toBe("所选规格已停售或不可用，请重新选择");
  });

  it("applies e-commerce stock display tiers: 1..10 urgent, 11..99 count, >=100 hidden", () => {
    const urgent = sku("v-urgent", "极夜黑", "S", 8, false);
    const normal = sku("v-normal", "极夜黑", "M", 45, false);
    const plenty = sku("v-plenty", "极夜黑", "L", 100, false);
    const oos = sku("v-oos", "极夜黑", "XL", 0, false);
    const paused = sku("v-paused", "极夜黑", "2XL", 5, true);

    expect(variantStockHint(urgent)).toEqual({ tone: "urgent", count: 8 });
    expect(variantStockHint(normal)).toEqual({ tone: "normal", count: 45 });
    expect(variantStockHint(plenty)).toBeNull();
    expect(variantStockHint(oos)).toBeNull();
    expect(variantStockHint(paused)).toBeNull();

    const product = {
      id: "p-1",
      name: "定制重磅卫衣",
      basePrice: 199,
      currency: "CNY",
      coverUrl: null,
      variants: [urgent, normal, plenty],
      store: null,
      storeId: null,
      category: "服装",
      resourceType: "product" as const,
      description: null,
      gallery: [],
      priceVersion: "v1",
      priceUpdatedAt: "2026-12-10",
      deliveryDays: { minimum: 1, maximum: 3 },
      afterSalesSummary: "",
      shipping: { method: "", fee: 0 },
      customizable: true,
      metadata: {},
    };

    function PickerHarness({ selected }: { readonly selected: PublicProductVariant }) {
      const presentation = useProductVariantPresentation(product.variants, selected, vi.fn(), false);
      return <ProductVariantPicker product={product} presentation={presentation} selected={selected} disabled={false} footer={null} />;
    }

    const view = render(<PickerHarness selected={urgent} />);
    expect(view.getByText("仅剩 8 件")).toBeDefined();
    view.rerender(<PickerHarness selected={normal} />);
    expect(view.getByText("库存 45 件")).toBeDefined();
    expect(view.queryByText(/仅剩/u)).toBeNull();
    view.rerender(<PickerHarness selected={plenty} />);
    expect(view.queryByText(/库存|仅剩/u)).toBeNull();
  });
});

describe("Orders inline after-sales, layered apply, and terminal card lock", () => {
  it("excludes refunded and cancelled orders from afterSaleApplyEligible while keeping refunded order detail viewable", () => {
    expect(afterSaleAvailable({ status: "refunded", paymentStatus: "refunded" })).toBe(true);
    expect(afterSaleApplyEligible({ status: "paid", paymentStatus: "paid" })).toBe(true);
    expect(afterSaleApplyEligible({ status: "refunded", paymentStatus: "refunded" })).toBe(false);
    expect(afterSaleApplyEligible({ status: "cancelled", paymentStatus: "unpaid" })).toBe(false);
    expect(afterSaleApplyEligible({ status: "completed", paymentStatus: "refunded" })).toBe(false);
    expect(afterSalesLifecycle.refundConfirmed).toBe("退款已原路退回");
  });

  it("renders inline 退款/售后 inside OrderCenterScreen with 可申请订单 first and filters refunded orders", async () => {
    mockNav.orders = [
      { id: "o-paid", number: "OD202612090000000026", status: "paid", paymentStatus: "paid", total: 299, currency: "CNY", itemCount: 1, firstItem: { productName: "极夜黑卫衣", productImage: null }, createdAt: "2026-12-09T10:00:00Z", updatedAt: "2026-12-09T10:00:00Z" },
      { id: "o-refunded", number: "OD202612080000000023", status: "refunded", paymentStatus: "refunded", total: 0.1, currency: "CNY", itemCount: 1, firstItem: { productName: "已退款商品", productImage: null }, createdAt: "2026-12-08T10:00:00Z", updatedAt: "2026-12-08T10:00:00Z" },
    ];
    const onAfterSales = vi.fn();
    render(<OrderCenterScreen onAfterSales={onAfterSales} onBack={vi.fn()} onOpenOrder={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "退款/售后" }));
    expect(await screen.findByText("极夜黑卫衣")).toBeDefined();
    expect(screen.queryByText("已退款商品")).toBeNull();
    expect(screen.getByRole("button", { name: "可申请订单 (1)" })).toBeDefined();
    expect(screen.getByRole("button", { name: "售后记录" })).toBeDefined();
    expect(onAfterSales).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "申请售后，极夜黑卫衣" }));
    expect(onAfterSales).toHaveBeenCalledWith("o-paid");
  });

  it("requires at least 1 evidence photo on shipped after-sale apply", async () => {
    mockNav.fulfillmentStatus = "shipped";
    render(<AfterSalesScreen orderId="80000000-0000-4000-8000-000000000026" onBack={vi.fn()} />);
    await waitFor(() => expect(mockNav.readEligibility).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole("button", { name: "选择申请原因" }));
    fireEvent.click(await screen.findByRole("button", { name: "尺码不合适" }));
    const blockedButton = screen.getByRole("button", { name: "请先上传图片凭证" });
    expect(blockedButton.hasAttribute("disabled")).toBe(true);
    expect(mockNav.submit).not.toHaveBeenCalled();
  });

  it("hides inline composer/upload on terminal AfterSaleRequestCard, toggles details, and opens dedicated chat", async () => {
    const onOpenChat = vi.fn();
    const controller = {
      messages: mockNav.messages,
      evidence: mockNav.evidence,
      act: vi.fn(),
    } as never;
    render(
      <AfterSaleRequestCard
        standalone
        currency="CNY"
        controller={controller}
        onUpdated={vi.fn()}
        onRefresh={vi.fn(async () => undefined)}
        item={{
          id: "85000000-0000-4000-8000-000000000001",
          request_no: "AS202612090000000001",
          order_id: "80000000-0000-4000-8000-000000000026",
          fulfillment_id: "81000000-0000-4000-8000-000000000026",
          request_type: "refund_only",
          status: "refund_confirmed",
          reason: "尺码不合适",
          requested_amount: 299,
          approved_amount: 299,
          version: 2,
          created_at: "2026-12-09T10:00:00Z",
          updated_at: "2026-12-09T10:10:00Z",
          response_due_at: null,
          store_name: "日常衣橱",
          fulfillment_status: "shipped",
          return_due_at: null,
          refund_due_at: null,
          refund_confirmed_at: "2026-12-09T10:10:00Z",
          resolved_at: "2026-12-09T10:10:00Z",
        }}
        onOpenChat={onOpenChat}
      />,
    );

    expect(screen.queryByText("添加图片凭证")).toBeNull();
    expect(screen.queryByText("刷新进度")).toBeNull();
    expect(screen.queryByText("AS202612090000000001")).toBeNull();
    expect(await screen.findByText("该售后已办结，无协商记录")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /售后明细/u }));
    expect(await screen.findByText("AS202612090000000001")).toBeDefined();

    cleanup();
    render(
      <AfterSaleRequestCard
        standalone
        currency="CNY"
        controller={controller}
        onUpdated={vi.fn()}
        onRefresh={vi.fn(async () => undefined)}
        item={{
          id: "85000000-0000-4000-8000-000000000002",
          request_no: "AS202612090000000002",
          order_id: "80000000-0000-4000-8000-000000000026",
          fulfillment_id: "81000000-0000-4000-8000-000000000026",
          request_type: "exchange",
          status: "awaiting_consumer",
          reason: "尺码不合适",
          requested_amount: 299,
          approved_amount: null,
          version: 2,
          created_at: "2026-12-09T10:00:00Z",
          updated_at: "2026-12-09T10:10:00Z",
          response_due_at: null,
          store_name: "日常衣橱",
          fulfillment_status: "shipped",
          return_due_at: null,
          refund_due_at: null,
          refund_confirmed_at: null,
          resolved_at: null,
        }}
        onOpenChat={onOpenChat}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /沟通与处理/u }));
    expect(onOpenChat).toHaveBeenCalledOnce();
  });
});

describe("Option-A trade notifications aggregation, silence rules, and 1-tap jump", () => {
  const orderId = "80000000-0000-4000-8000-000000000023";
  const afterSaleId = "85000000-0000-4000-8000-000000000001";
  const messageId = "86000000-0000-4000-8000-000000000001";

  const makeNotice = (overrides: Partial<MessageInboxItem>): MessageInboxItem => ({
    id: "90000000-0000-4000-8000-000000000001",
    kind: "notification",
    category: "notification",
    title: "订单已创建",
    preview: "订单已创建",
    role: "订单",
    unread: 1,
    updatedAt: "2026-12-09T10:00:00.000Z",
    notificationType: "order",
    target: { kind: "order", id: orderId },
    tradeMeta: { orderId, orderNo: "OD202612090000000023" },
    ...overrides,
  });

  it("silences self-triggered/internal milestones and sanitizes legacy jargon", () => {
    expect(classifyTradeNotification(makeNotice({ notificationType: "order" }))).toBe("silent");
    expect(classifyTradeNotification(makeNotice({ notificationType: "payment_succeeded", title: "支付成功" }))).toBe("silent");
    expect(classifyTradeNotification(makeNotice({ notificationType: "order_status", title: "订单已取消", preview: "买家主动取消未支付订单，占用库存已释放", tradeMeta: { orderId, status: "cancelled", reason: "buyer_cancelled" } }))).toBe("silent");
    expect(classifyTradeNotification(makeNotice({ notificationType: "after_sale", title: "退款处理中", tradeMeta: { orderId, afterSaleId, status: "refund_processing" } }))).toBe("silent");

    const legacyCancelled = sanitizeConsumerTradeCopy(makeNotice({
      notificationType: "order_status",
      title: "订单已取消",
      preview: "订单超时关闭，占用库存已释放",
      tradeMeta: { orderId, status: "cancelled", reason: "timeout" },
    }));
    expect(legacyCancelled.preview).not.toContain("库存");

    const legacyRefund = sanitizeConsumerTradeCopy(makeNotice({
      notificationType: "after_sale",
      title: "退款已确认",
      preview: "渠道确认退款 ¥0.10，售后已办结",
      tradeMeta: { orderId, afterSaleId, status: "refund_confirmed", amount: 0.1 },
    }));
    expect(legacyRefund.title).toBe("退款已到账 · ¥0.10");
    expect(legacyRefund.preview).not.toContain("渠道");
  });

  it("groups multiple trade notices into one Option-A row in MessageCenterScreen and jumps in 1 tap in TradeNotificationsScreen", async () => {
    const shippedNotice = makeNotice({
      id: "90000000-0000-4000-8000-000000000010",
      notificationType: "store_fulfillment",
      title: "商品已发出",
      preview: "顺丰速运 SF123456",
      updatedAt: "2026-12-09T10:00:00.000Z",
      tradeMeta: { orderId, orderNo: "OD202612090000000023", status: "shipped" },
    });
    const replyNotice = makeNotice({
      id: "90000000-0000-4000-8000-000000000011",
      notificationType: "after_sale",
      title: "售后沟通有新回复",
      preview: "请拍一张吊牌照片",
      updatedAt: "2026-12-09T11:00:00.000Z",
      target: { kind: "after-sale", id: afterSaleId },
      tradeMeta: { orderId, orderNo: "OD202612090000000023", afterSaleId, requestNo: "AS202612090000000001", afterSaleMessageId: messageId },
    });
    const silentNotice = makeNotice({
      id: "90000000-0000-4000-8000-000000000012",
      notificationType: "order",
      title: "订单已创建",
      updatedAt: "2026-12-09T09:00:00.000Z",
    });

    const partitioned = partitionMessageInbox([replyNotice, shippedNotice, silentNotice]);
    expect(partitioned.tradeChannel?.title).toBe("交易与订单通知");
    expect(partitioned.tradeChannel?.unread).toBe(2);
    expect(partitioned.tradeGroups).toHaveLength(1);
    expect(partitioned.tradeGroups[0]?.milestones).toHaveLength(2);
    expect(groupTradeNotifications([silentNotice])).toHaveLength(0);

    mockNav.inboxItems = [replyNotice, shippedNotice, silentNotice];
    const openTrade = vi.fn();
    render(<MessageCenterScreen onBack={vi.fn()} onOpen={vi.fn()} onOpenTradeChannel={openTrade} />);
    const channelRow = await screen.findByRole("button", { name: /交易与订单通知，2 条未读/u });
    expect(channelRow).toBeDefined();
    fireEvent.click(channelRow);
    expect(openTrade).toHaveBeenCalledOnce();
    cleanup();

    const onOpenAfterSales = vi.fn();
    render(
      <TradeNotificationsScreen
        onBack={vi.fn()}
        onOpenOrder={vi.fn()}
        onOpenAfterSales={onOpenAfterSales}
        onOpenNotice={vi.fn()}
      />,
    );
    expect(await screen.findByText("商家发来售后消息")).toBeDefined();
    expect(screen.getByText("展开 2 条进展 ▾")).toBeDefined();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "去沟通 ›" }));
    });
    expect(onOpenAfterSales).toHaveBeenCalledWith(orderId, afterSaleId, true);
  });

  it("gates empty initial load by 250ms and never flashes loading during polling once TradeNotificationsScreen has data", async () => {
    vi.useFakeTimers();
    try {
      let releaseInitial!: () => void;
      const initialGate = new Promise<void>(resolve => { releaseInitial = resolve; });
      const shippedNotice = makeNotice({
        id: "90000000-0000-4000-8000-000000000099",
        notificationType: "store_fulfillment",
        title: "商品已发出",
        preview: "顺丰速运 SF999999",
        updatedAt: "2026-12-09T10:00:00.000Z",
        tradeMeta: { orderId, orderNo: "OD202612090000000023", status: "shipped" },
      });
      mockNav.inboxItems = [shippedNotice];
      const { useMessageAccess } = await import("../src/features/messages/MessageCenterProvider.tsx");
      const inboxSpy = vi.mocked(useMessageAccess().repository.inbox);
      inboxSpy.mockImplementationOnce(async () => {
        await initialGate;
        return {
          items: [shippedNotice],
          nextCursor: null,
          summary: { total: 1, conversation: 0, interaction: 0, notification: 1 },
        };
      });

      render(
        <TradeNotificationsScreen
          onBack={vi.fn()}
          onOpenOrder={vi.fn()}
          onOpenAfterSales={vi.fn()}
          onOpenNotice={vi.fn()}
        />,
      );
      expect(screen.queryByText("正在加载消息…")).toBeNull();
      act(() => { vi.advanceTimersByTime(249); });
      expect(screen.queryByText("正在加载消息…")).toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByText("正在加载消息…")).toBeDefined();

      releaseInitial();
      await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
      expect(screen.queryByText("正在加载消息…")).toBeNull();
      expect(screen.getByText("商品已发出")).toBeDefined();

      // Slow 15s polling read never flashes loading banner while notifications remain displayed.
      inboxSpy.mockImplementationOnce(() => new Promise(() => undefined));
      await act(async () => { await vi.advanceTimersByTimeAsync(15500); });
      expect(screen.queryByText("正在加载消息…")).toBeNull();
      expect(screen.getByText("商品已发出")).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
