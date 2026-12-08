import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  getPlatformOverview: vi.fn(),
  listAdminOrders: vi.fn(),
  getAdminOrder: vi.fn(),
  updateAdminOrder: vi.fn(),
  listContentSafetyCases: vi.fn(),
  listContentSafetyEvents: vi.fn(),
  moderateContentSafetyCase: vi.fn(),
}));

vi.mock("../../src/app/services/httpClient", () => ({ apiRequest: mocks.apiRequest }));
vi.mock("../../src/app/features/admin/api", () => ({ getPlatformOverview: mocks.getPlatformOverview }));
vi.mock("../../src/app/features/orders/api", () => ({
  listAdminOrders: mocks.listAdminOrders,
  getAdminOrder: mocks.getAdminOrder,
  updateAdminOrder: mocks.updateAdminOrder,
}));
vi.mock("../../src/app/features/content/api", () => ({
  listContentSafetyCases: mocks.listContentSafetyCases,
  listContentSafetyEvents: mocks.listContentSafetyEvents,
  moderateContentSafetyCase: mocks.moderateContentSafetyCase,
}));

import { OrderReviewModerationTab } from "../../src/app/features/content/OrderReviewModerationTab";
import { ContentSafetyPanel } from "../../src/app/features/content/ContentSafetyPanel";
import { ProductReviewDetail } from "../../src/app/features/catalog/ProductReviewQueueSections";
import { ManagementOverview } from "../../src/app/features/management/ManagementOverview";
import { PlatformOrderManagementPage } from "../../src/app/components/PlatformOrderManagementPage";
import { AiOperationsSettings } from "../../src/app/features/management/AiOperationsSettings";
import { AiManualTasks } from "../../src/app/features/management/AiManualTasks";

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
});
afterEach(cleanup);

describe("Phase 3 Platform Console UI & real workflows", () => {
  it("lists pending buyer reviews, approves with idempotency key, and rereads queue", async () => {
    const review = {
      id: "rev-001",
      order_id: "ord-001",
      order_no: "OD20261208001",
      order_item_id: "item-001",
      product_id: "prod-001",
      product_name: "重磅纯棉连帽卫衣",
      product_image: null,
      variant_name: "深灰 / L",
      reviewer_name: "内测买家A",
      rating: 5,
      body: "面料很厚实，版型非常贴身",
      status: "pending_review" as const,
      moderation_note: null,
      published_at: "2026-12-08T10:00:00.000Z",
      user_id: "u-001",
      created_at: "2026-12-08T10:00:00.000Z",
      moderated_at: null,
    };
    mocks.apiRequest
      .mockResolvedValueOnce({ items: [review], has_more: false, next_cursor: null })
      .mockResolvedValueOnce({ item: { ...review, status: "active" }, replayed: false })
      .mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null });

    render(<OrderReviewModerationTab canModerate />);
    expect((await screen.findAllByText("重磅纯棉连帽卫衣")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("内测买家A").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "驳回评价" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "通过发布" }));
    expect(await screen.findByRole("status")).toHaveTextContent("已通过并公开发布该评价");

    const patchCall = mocks.apiRequest.mock.calls.find(call => call[1]?.method === "PATCH");
    expect(patchCall?.[0]).toBe("/api/admin/order-reviews/rev-001");
    const parsed = JSON.parse(String(patchCall?.[1]?.body));
    expect(parsed).toMatchObject({ action: "approve", reason: "评价内容符合社区规范" });
    expect(patchCall?.[1]?.headers["Idempotency-Key"]).toBe(parsed.idempotency_key);
  });

  it("switches from Content Safety cases tab into Buyer Product Review Moderation tab", async () => {
    mocks.listContentSafetyCases.mockResolvedValue({ items: [], next_cursor: null, has_more: false });
    mocks.apiRequest.mockResolvedValue({ items: [], has_more: false, next_cursor: null });

    render(<ContentSafetyPanel canModerate />);
    expect(await screen.findByText("当前没有待处理案件")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "买家商品评价审核" }));
    expect(await screen.findByText("当前筛选下没有买家评价")).toBeInTheDocument();
    expect(mocks.apiRequest).toHaveBeenCalledWith("/api/admin/order-reviews?status=pending_review&limit=20");
  });

  it("renders Rule 2 before/after diff table in ProductReviewDetail", () => {
    render(
      <ProductReviewDetail
        item={{
          id: "prod-1",
          store_id: "store-1",
          store_name: "日常衣橱",
          name: "测试卫衣（调价后）",
          category: "卫衣",
          description: "升级重磅卫衣描述",
          cover_url: null,
          sku: null,
          base_price: 199,
          customizable: true,
          status: "pending_review",
          current_review_version_id: "ver-1",
          reviewed_at: null,
          review_reason: null,
          change_request: true,
          change_diff: [
            { field: "name", label: "商品名称", before: "测试卫衣", after: "测试卫衣（调价后）" },
            { field: "base_price", label: "商品价格", before: "¥150.00", after: "¥199.00", price_delta_pct: 32.7 },
          ],
          submitted_at: "2026-12-08T08:00:00.000Z",
          updated_at: "2026-12-08T08:00:00.000Z",
        }}
        reason=""
        busy={false}
        onReasonChange={() => undefined}
        onReview={() => undefined}
      />,
    );
    expect(screen.getByText(/规则 2 在售商品变更复审/)).toBeInTheDocument();
    expect(screen.getByText("¥150.00")).toBeInTheDocument();
    expect(screen.getByText("+32.7%")).toBeInTheDocument();
  });

  it("renders PlatformOverview 4 KPIs, permission-filtered todos, review link, and AI quota bars", async () => {
    mocks.getPlatformOverview.mockResolvedValue({
      checked_at: "2026-12-08T12:00:00.000Z",
      queues: { stores: 1, products: 2, crowdfunding: 1, publications: 0, order_reviews: 3, orders: 4, after_sales: 1, ai: 0, finance: 2 },
      today: { orders: 7, sales: 199.5, new_users: 3, ai_generations: 12, ai_failures: 1 },
    });
    mocks.apiRequest.mockResolvedValue({
      available: true,
      settings: { dialogue_limit: 10000, image_limit: 1000, vision_limit: 5000, review_limit: 5000, alert_percent: 80 },
      usage: [{ capability: "image", reserved_calls: 850 }],
    });

    render(
      <ManagementOverview
        scope="platform"
        base="/manage/platform"
        permissions={["platform.merchant.read", "platform.catalog.read", "platform.content.read", "platform.orders.read", "platform.ai.read"]}
      />,
    );

    expect(await screen.findByText("待审买家评价")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /待审买家评价/ })).toHaveAttribute("href", "/manage/platform/content?tab=reviews");
    expect(screen.queryByText("结算与调账")).toBeNull();
    expect(screen.getByText("850/1,000")).toBeInTheDocument();
  });

  it("renders PlatformOrderManagementPage console mode without dead-end after-sales button and with cancelled tab", async () => {
    mocks.listAdminOrders.mockResolvedValue({
      items: [
        {
          id: "o-1",
          order_no: "OD20261208009",
          status: "paid",
          payment_status: "paid",
          total: 299,
          currency: "CNY",
          created_at: "2026-12-08T10:00:00.000Z",
          updated_at: "2026-12-08T10:00:00.000Z",
          item_count: 1,
          fulfillment_count: 1,
          first_item_name: "定制潮流 T 恤",
          store_names: "日常衣橱",
          buyer_name: "买家小明",
          has_customization: true,
          open_after_sale_status: "pending_platform",
        },
      ],
      next_cursor: null,
      has_more: false,
      counts: { all: 1, paid: 1, cancelled: 0 },
    });

    render(<PlatformOrderManagementPage onBack={() => undefined} layout="console" />);
    expect(await screen.findByText("OD20261208009")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "平台售后" })).toBeNull();
    expect(screen.getByRole("button", { name: /已取消/ })).toBeInTheDocument();
    expect(screen.getByText("买家小明")).toBeInTheDocument();
    expect(screen.getByText("AI 定制")).toBeInTheDocument();
    expect(screen.getByText("售后中")).toBeInTheDocument();
    expect(screen.getByText("已支付")).toBeInTheDocument();
  });

  it("does not trigger false alarm in AiOperationsSettings when capability cap is 0", async () => {
    mocks.apiRequest.mockResolvedValue({
      available: true,
      settings: { enabled: true, dialogue_limit: 10000, image_limit: 0, vision_limit: 5000, review_limit: 5000, alert_percent: 80, version: 2, updated_at: "2026-12-08T10:00:00Z" },
      bound_capabilities: ["dialogue", "image", "vision", "review"],
      usage: [{ capability: "image", reserved_calls: 5, last_reserved_at: "2026-12-08T09:00:00Z" }],
      month: "2026-12",
      timezone: "Asia/Shanghai",
      checked_at: "2026-12-08T10:00:00Z",
    });

    render(<AiOperationsSettings canManage={false} />);
    expect(await screen.findByText("5 / 0 次")).toBeInTheDocument();
    expect(screen.getByText("已关闭此类新调用")).toBeInTheDocument();
    expect(screen.queryByText(/已达告警线/)).toBeNull();
  });

  it("gates AiManualTasks actions by state and displays Chinese medium priority", async () => {
    const openTask = {
      id: "task-open",
      title: "中优先级人工工单",
      status: "open",
      version: 1,
      priority: "medium",
      taskType: "safety_review",
      userRef: "11111111-1111-4111-8111-111111111111",
      reason: "待人工复核",
      assignedTo: null,
      generation: null,
    };
    mocks.apiRequest.mockImplementation(async (path: string) =>
      path.endsWith("/task-open") ? openTask : { items: path.includes("/events") ? [] : [openTask], next_cursor: null },
    );

    render(<AiManualTasks canManage />);
    expect(await screen.findByText("中")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "中优先级人工工单" }));
    expect(await screen.findByRole("button", { name: "领取任务" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "标记已解决" })).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭任务" })).toBeNull();
  });
});
