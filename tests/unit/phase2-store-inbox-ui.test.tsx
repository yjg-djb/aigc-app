import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoreInboxPage } from "../../src/app/features/inbox/StoreInboxPage";
import { AfterSalesQueueSection } from "../../src/app/features/after-sales/AfterSalesQueueSection";
import { SettlementEntriesSection } from "../../src/app/features/after-sales/MerchantSettlementSections";
import { evaluateLiveProductEditTier } from "../../src/app/components/StoreProductManagerPage";
import type { AfterSaleRequest, SettlementReport } from "../../src/app/features/after-sales/types";
import type { MarketApiProduct } from "../../src/app/features/catalog/types";

const inboxMocks = vi.hoisted(() => ({
  listStoreInboxConversations: vi.fn(),
  getStoreInboxThread: vi.fn(),
  sendStoreInboxReply: vi.fn(),
  markStoreInboxRead: vi.fn(),
  listStoreReviews: vi.fn(),
  replyStoreReview: vi.fn(),
}));

vi.mock("../../src/app/features/inbox/api", () => inboxMocks);

beforeEach(() => {
  for (const fn of Object.values(inboxMocks)) fn.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Phase 2 Store Inbox & Reviews live UI", () => {
  it("loads conversations, sends a reply, and switches to reviews tab to submit a merchant reply", async () => {
    const convId = "11111111-1111-4111-8111-111111111111";
    const reviewId = "22222222-2222-4222-8222-222222222222";
    const conversation = {
      id: convId,
      buyer_id: "33333333-3333-4333-8333-333333333333",
      buyer_name: "林晓",
      context_type: "order" as const,
      context_id: "44444444-4444-4444-8444-444444444444",
      context_title: "230g重磅纯棉T恤",
      context_image: null,
      order_id: "44444444-4444-4444-8444-444444444444",
      order_no: "OD2026120800088",
      order_status: "paid",
      after_sale_id: null,
      after_sale_no: null,
      after_sale_status: null,
      last_message: "请问明天能发货吗？",
      unread_count: 1,
      next_sequence: 2,
      read_sequence: 1,
      can_send: true,
      updated_at: "2026-12-08T12:00:00.000Z",
    };

    inboxMocks.listStoreInboxConversations.mockResolvedValue({
      items: [conversation],
      unread_total: 1,
      total: 1,
      schema_ready: true,
    });
    inboxMocks.getStoreInboxThread.mockResolvedValue({
      conversation,
      items: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          conversation_id: convId,
          sequence: 2,
          sender_role: "customer",
          mine: false,
          body: "请问明天能发货吗？",
          created_at: "2026-12-08T12:00:00.000Z",
        },
      ],
      through_sequence: 2,
      next_before: null,
      order_context: {
        order_id: conversation.order_id,
        order_no: "OD2026120800088",
        fulfillment_id: "66666666-6666-4666-8666-666666666666",
        fulfillment_status: "paid",
        total_amount: 129,
        tracking_company: null,
        tracking_number: null,
        created_at: "2026-12-08T11:30:00.000Z",
        items: [{ product_name: "230g重磅纯棉T恤", product_image: null, quantity: 1, line_total: 129, has_customization: true }],
      },
      after_sale_context: null,
    });
    inboxMocks.markStoreInboxRead.mockResolvedValue({ id: convId, read_sequence: 2 });
    inboxMocks.sendStoreInboxReply.mockResolvedValue({
      id: "77777777-7777-4777-8777-777777777777",
      conversation_id: convId,
      sequence: 3,
      sender_role: "merchant",
      mine: true,
      body: "您好，已安排顺丰今天发出",
      created_at: "2026-12-08T12:01:00.000Z",
    });
    const reviewItem = {
      id: reviewId,
      order_id: conversation.order_id,
      order_no: "OD2026120800088",
      order_item_id: "88888888-8888-4888-8888-888888888888",
      product_id: "99999999-9999-4999-8999-999999999999",
      product_name: "230g重磅纯棉T恤",
      product_image: null,
      variant_name: "黑色 / L",
      reviewer_name: "林晓",
      rating: 5,
      body: "面料很厚实，定制图案很清晰！",
      status: "published",
      merchant_reply: null,
      merchant_replied_at: null,
      published_at: "2026-12-08T12:05:00.000Z",
    };
    inboxMocks.listStoreReviews.mockResolvedValue({
      items: [reviewItem],
      summary: {
        total: 1,
        avg_rating: 5,
        unreplied_count: 1,
        positive_rate: 100,
      },
    });
    inboxMocks.replyStoreReview.mockResolvedValue({
      ...reviewItem,
      merchant_reply: "感谢您的认可，欢迎下次再来！",
      merchant_replied_at: "2026-12-08T12:10:00.000Z",
    });

    render(
      <MemoryRouter initialEntries={["/manage/store/inbox"]}>
        <StoreInboxPage />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText("林晓")).length).toBeGreaterThan(0);
    expect(await screen.findByText("OD2026120800088")).toBeInTheDocument();
    expect(await screen.findByText("AI 定制")).toBeInTheDocument();

    const textarea = await screen.findByPlaceholderText(/输入回复内容/);
    fireEvent.change(textarea, { target: { value: "您好，已安排顺丰今天发出" } });
    fireEvent.click(screen.getByRole("button", { name: /发送/ }));

    await waitFor(() => expect(inboxMocks.sendStoreInboxReply).toHaveBeenCalledTimes(1));
    expect(inboxMocks.sendStoreInboxReply.mock.calls[0][0]).toBe(convId);
    expect(inboxMocks.sendStoreInboxReply.mock.calls[0][1]).toBe("您好，已安排顺丰今天发出");
    expect((await screen.findAllByText("您好，已安排顺丰今天发出")).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("tab", { name: /商品评价回复/ }));
    expect(await screen.findByText("面料很厚实，定制图案很清晰！")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /回复评价/ }));
    fireEvent.change(screen.getByPlaceholderText(/请输入面向买家的公开回复/), { target: { value: "感谢您的认可，欢迎下次再来！" } });
    fireEvent.click(screen.getByRole("button", { name: /发布回复/ }));

    await waitFor(() => expect(inboxMocks.replyStoreReview).toHaveBeenCalledTimes(1));
    expect(inboxMocks.replyStoreReview.mock.calls[0][0]).toBe(reviewId);
    expect(await screen.findByText(/感谢您的认可，欢迎下次再来！/)).toBeInTheDocument();
  });
});

describe("Phase 2 Rule 1 After-Sales UI badges, Rule 2 live tiering, and humanized settlement ledger", () => {
  it("renders Rule 1 direct-refund vs settled-escalation badges on merchant after-sales cards", () => {
    const directItem: AfterSaleRequest = {
      id: "a1000000-0000-4000-8000-000000000001",
      order_id: "b1000000-0000-4000-8000-000000000001",
      order_no: "OD2026120800101",
      fulfillment_id: "c1000000-0000-4000-8000-000000000001",
      request_no: "AS2026120800101",
      request_type: "refund_only",
      status: "pending_merchant",
      reason: "尺码选错了",
      requested_amount: 188,
      approved_amount: null,
      version: 1,
      created_at: "2026-12-08T10:00:00.000Z",
      updated_at: "2026-12-08T10:00:00.000Z",
      response_due_at: null,
      store_name: "日常衣橱",
      fulfillment_status: "paid",
      buyer_name: "买家甲",
      product_name: "墨蓝丹宁长裤",
      is_settled: false,
      direct_refund_eligible: true,
      direct_refund_limit: 2000,
    };
    const settledItem: AfterSaleRequest = {
      ...directItem,
      id: "a1000000-0000-4000-8000-000000000002",
      request_no: "AS2026120800102",
      is_settled: true,
      direct_refund_eligible: false,
    };

    const mockState = {
      queue: {
        items: [directItem, settledItem],
        nextCursor: null,
        history: [],
        loading: false,
        pageBusy: false,
        error: "",
        reasonFilter: null,
        setReasonFilter: vi.fn(),
        refresh: vi.fn(),
        nextPage: vi.fn(),
        previousPage: vi.fn(),
      },
      controller: {
        phase: "idle" as const,
        targetId: null,
        detail: null,
        action: null,
        note: "",
        approvedAmount: "",
        carrier: "",
        trackingNo: "",
        error: "",
        receiptMessage: "",
        inputError: "",
      },
      queueLocked: false,
      inspect: vi.fn(),
      beginAction: vi.fn(),
      close: vi.fn(),
      rereadDetail: vi.fn(),
      setNote: vi.fn(),
      setApprovedAmount: vi.fn(),
      setCarrier: vi.fn(),
      setTrackingNo: vi.fn(),
      submitAction: vi.fn(),
      retryOriginal: vi.fn(),
      rereadOnly: vi.fn(),
    } as unknown as Parameters<typeof AfterSalesQueueSection>[0]["state"];

    render(<AfterSalesQueueSection role="merchant" state={mockState} />);

    expect(screen.getByText(/商家直退 ≤¥2000/)).toBeInTheDocument();
    expect(screen.getByText(/已结算·转平台复核/)).toBeInTheDocument();
    expect(screen.getAllByText(/墨蓝丹宁长裤/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/订单 OD2026120800101/).length).toBeGreaterThan(0);
  });

  it("evaluates Rule 2 live product edit tier accurately in the UI helper", () => {
    const activeProduct: MarketApiProduct = {
      id: "p1000000-0000-4000-8000-000000000001",
      store_id: "s1000000-0000-4000-8000-000000000001",
      name: "墨蓝丹宁长裤",
      sku: "PANTS-01",
      category: "长裤",
      category_id: "cat10000-0000-4000-8000-000000000001",
      brand_id: null,
      ip_license_id: null,
      resource_type: "product",
      description: "高密斜纹丹宁布料",
      cover_url: "https://cdn.example.test/pants.webp",
      gallery: [],
      base_price: 200,
      shipping_fee: 0,
      delivery_min_days: 7,
      delivery_max_days: 14,
      after_sales_summary: "质量问题可申请售后复核",
      status: "active",
      customizable: true,
      metadata: { material: "棉质", size: "M" },
      updated_at: "2026-12-08T00:00:00.000Z",
    };
    const baseForm = {
      name: "墨蓝丹宁长裤",
      sku: "PANTS-01",
      category: "长裤",
      categoryId: "cat10000-0000-4000-8000-000000000001",
      policyMode: "none" as const,
      brandId: "",
      licenseId: "",
      price: "230",
      shippingFee: "10",
      deliveryMinDays: "3",
      deliveryMaxDays: "5",
      afterSalesSummary: "支持7天无理由",
      coverUrl: "https://cdn.example.test/pants.webp",
      gallery: [],
      description: "高密斜纹丹宁布料",
      material: "棉质",
      size: "M",
      customizable: true,
      status: "active" as const,
    };

    const exempt = evaluateLiveProductEditTier(activeProduct, baseForm, false);
    expect(exempt?.tier).toBe("exempt");

    const overPrice = evaluateLiveProductEditTier(activeProduct, { ...baseForm, price: "260" }, false);
    expect(overPrice?.tier).toBe("review_required");
    expect(overPrice?.reasons.join(" ")).toContain("20%");

    const titleEdit = evaluateLiveProductEditTier(activeProduct, { ...baseForm, name: "新标题长裤" }, false);
    expect(titleEdit?.tier).toBe("review_required");
  });

  it("displays readable order_no and after_sale_request_no and filters settlement entries", () => {
    const report: SettlementReport = {
      store_id: "s1",
      currency: "CNY",
      entry_next_cursor: null,
      batch_next_cursor: null,
      payment_provider_configured: true,
      summary: {
        gross_sales: 269,
        commission_fees: 13.45,
        refunds: 269,
        commission_refunds: 13.45,
        net_total: 0,
        available_balance: 0,
        pending_balance: 0,
        in_batch_balance: 0,
        paid_total: 0,
      },
      batches: [],
      entries: [
        {
          id: "e1",
          entry_type: "sale",
          source_event_key: "sale:f1",
          amount: 269,
          order_no: "OD2026120800555",
          after_sale_request_no: null,
          available_at: "2026-12-15T00:00:00.000Z",
          created_at: "2026-12-08T10:00:00.000Z",
        },
        {
          id: "e2",
          entry_type: "refund",
          source_event_key: "refund:a1",
          amount: -269,
          order_no: "OD2026120800555",
          after_sale_request_no: "AS2026120800099",
          available_at: "2026-12-08T11:00:00.000Z",
          created_at: "2026-12-08T11:00:00.000Z",
        },
      ],
    };

    render(
      <SettlementEntriesSection
        report={report}
        busy={false}
        error=""
        loadMore={vi.fn()}
      />,
    );

    expect(screen.getAllByText(/OD2026120800555/).length).toBeGreaterThan(0);
    expect(screen.getByText(/售后 AS2026120800099/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "售后退款" }));
    expect(screen.getByText(/售后 AS2026120800099/)).toBeInTheDocument();
    expect(screen.queryByText("sale:f1")).toBeNull();
  });
});
