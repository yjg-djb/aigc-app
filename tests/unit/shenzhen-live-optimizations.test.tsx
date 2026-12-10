import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const adminApi = vi.hoisted(() => ({
  changePlatformRole: vi.fn(),
  changeTakeoverPlan: vi.fn(),
  createPolicyRule: vi.fn(),
  getPlatformAccess: vi.fn(),
  getPlatformOverview: vi.fn(),
  getPolicySummary: vi.fn(),
  listAuditEvents: vi.fn(),
  listPlatformRoles: vi.fn(),
  listPolicies: vi.fn(),
  listTakeoverPlans: vi.fn(),
  transitionPolicy: vi.fn(),
}));

const catalogApi = vi.hoisted(() => ({
  createMerchantProductVariant: vi.fn(),
  createProduct: vi.fn(),
  deleteMerchantProductVariant: vi.fn(),
  generateMerchantProductVariants: vi.fn(),
  importProducts: vi.fn(),
  listMerchantPolicyOptions: vi.fn(),
  listMerchantProductVariants: vi.fn(),
  listMerchantProducts: vi.fn(),
  listProductCategorySchemas: vi.fn(),
  updateMerchantProductVariant: vi.fn(),
  updateMerchantProduct: vi.fn(),
  uploadProductImage: vi.fn(),
}));

vi.mock("../../src/app/features/admin/api", () => adminApi);
vi.mock("../../src/app/features/admin/OperationsObservabilityPanel", () => ({ OperationsObservabilityPanel: () => null }));
vi.mock("../../src/app/features/admin/RefundReviewPanel", () => ({ RefundReviewPanel: () => null }));
vi.mock("../../src/app/features/admin/PrivateRecoveryPanel", () => ({ PrivateRecoveryPanel: () => null }));
vi.mock("../../src/app/features/catalog/api", () => catalogApi);
vi.mock("../../src/app/features/merchant/MerchantManufacturingPanel", () => ({ MerchantManufacturingPanel: () => null }));
vi.mock("../../src/app/features/merchant/MerchantInventoryCenter", () => ({ MerchantInventoryCenter: () => null }));

import { PlatformAdminCenterPage } from "../../src/app/features/admin/PlatformAdminCenterPage";
import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";
import { afterSaleStatusNotificationPayload } from "../../server/storage/postgres/after-sale-notifications.ts";
import { capPublicVariantStock, PUBLIC_STOCK_DISPLAY_CAP } from "../../server/storage/postgres/catalog-read-repository.ts";
import { notificationTradeMeta } from "../../server/context/message-center.ts";
import { resolveMessageContext } from "../../server/storage/postgres/message-center-context.ts";

const store = {
  id: "c1000000-0000-4000-8000-000000000001",
  name: "日常衣橱",
  slug: "daily-closet",
  store_type: "merchant" as const,
  status: "active" as const,
};

const category = {
  id: "ca000000-0000-4000-8000-000000000001",
  parent_id: null,
  name: "服装",
  slug: "apparel",
  allows_products: true,
  status: "active" as const,
  sort_order: 1,
  manufacturing_requirements: { allowed_materials: [] },
  attributes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  adminApi.getPlatformAccess.mockResolvedValue({
    actor_id: "10000000-0000-4000-8000-000000000001",
    roles: ["platform_admin"],
    permissions: ["*"],
  });
  adminApi.getPlatformOverview.mockResolvedValue({
    queues: { stores: 1, products: 2, crowdfunding: 0, publications: 0, order_reviews: 0, orders: 3, after_sales: 1, platform_after_sales: 0, content: 0, payments: 0, reports: 0 },
    roles: { total: 2, active: 2 },
    policies: { total: 4, active: 3 },
  });
  adminApi.listPlatformRoles.mockResolvedValue({ items: [] });
  adminApi.getPolicySummary.mockResolvedValue({ total: 4, active: 3, draft: 1, archived: 0, categories: [] });
  adminApi.listPolicies.mockResolvedValue({ items: [] });
  adminApi.listAuditEvents.mockResolvedValue({ items: [] });
  adminApi.listTakeoverPlans.mockRejectedValue(new Error("HTTP 403 takeover closed"));

  catalogApi.listProductCategorySchemas.mockResolvedValue({ items: [category], next_cursor: null, has_more: false });
  catalogApi.listMerchantPolicyOptions.mockResolvedValue({
    checked_at: "2026-12-09T01:00:00.000Z",
    store_id: store.id,
    collection: "all",
    brands: [],
    brand_has_more: false,
    brand_next_cursor: null,
    licenses: [],
    license_has_more: false,
    license_next_cursor: null,
  });
});

afterEach(() => {
  cleanup();
  delete process.env.WEB_CONSUMER_IDENTITY_SYNC;
});

describe("Shenzhen live review & messaging backend/web optimizations", () => {
  it("loads PlatformAdminCenterPage overview without calling closed takeover-plans, and degrades gracefully on takeover tab", async () => {
    render(<PlatformAdminCenterPage onBack={vi.fn()} layout="console" />);
    expect(await screen.findByText("待审商品")).toBeInTheDocument();
    expect(adminApi.listTakeoverPlans).not.toHaveBeenCalled();
    expect(screen.queryByText(/HTTP 403/u)).toBeNull();

    await userEvent.setup().click(screen.getByRole("button", { name: /应急接管/u }));
    await waitFor(() => expect(adminApi.listTakeoverPlans).toHaveBeenCalledOnce());
    expect(await screen.findByText(/当前部署环境已按安全基线关闭应急接管接口/u)).toBeInTheDocument();
  });

  it("renders approved product review_notes as 审核备注 instead of 修改未通过, while keeping rejected notes marked", async () => {
    catalogApi.listMerchantProducts.mockResolvedValue({
      items: [
        {
          id: "c2000000-0000-4000-8000-000000000010",
          store_id: store.id,
          name: "已通过商品",
          category: "服装",
          resource_type: "product",
          base_price: 0.1,
          status: "active",
          review_reason: "Live staging payment/refund smoke test product approved",
          latest_review_status: "approved",
          current_review_version_id: "c9000000-0000-4000-8000-000000000010",
          approved_review_version_id: "c9000000-0000-4000-8000-000000000010",
          updated_at: "2026-12-09T01:00:00.000Z",
        },
        {
          id: "c2000000-0000-4000-8000-000000000011",
          store_id: store.id,
          name: "被驳回修改商品",
          category: "服装",
          resource_type: "product",
          base_price: 99,
          status: "active",
          review_reason: "主图含水印",
          latest_review_status: "rejected",
          current_review_version_id: "c9000000-0000-4000-8000-000000000011",
          approved_review_version_id: "c9000000-0000-4000-8000-000000000011",
          updated_at: "2026-12-09T01:00:00.000Z",
        },
      ],
      next_cursor: null,
      has_more: false,
    });

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn(async () => undefined)} layout="console" />);
    const approvedRow = (await screen.findByText("已通过商品")).closest("tr") as HTMLElement;
    expect(within(approvedRow).queryByText(/修改未通过/u)).toBeNull();
    expect(within(approvedRow).getByText(/审核备注：Live staging payment\/refund smoke test product approved/u)).toBeInTheDocument();

    const rejectedRow = screen.getByText("被驳回修改商品").closest("tr") as HTMLElement;
    expect(within(rejectedRow).getByText("修改未通过：主图含水印")).toBeInTheDocument();
  });

  it("produces pure consumer-facing after-sale notification payloads and structured tradeMeta", () => {
    const confirmed = afterSaleStatusNotificationPayload({
      afterSaleId: "85000000-0000-4000-8000-000000000001",
      orderId: "80000000-0000-4000-8000-000000000001",
      orderNo: "OD202612090000000023",
      requestNo: "AS202612090000000001",
      status: "refund_confirmed",
      approvedAmount: 0.1,
    });
    expect(confirmed.title).toBe("退款已到账");
    expect(confirmed.body).toContain("原路退回");
    expect(confirmed.body).not.toContain("渠道");
    expect(confirmed.body).not.toContain("库存");

    const meta = notificationTradeMeta("after_sale", confirmed.data);
    expect(meta).toEqual({
      orderId: "80000000-0000-4000-8000-000000000001",
      orderNo: "OD202612090000000023",
      afterSaleId: "85000000-0000-4000-8000-000000000001",
      requestNo: "AS202612090000000001",
      status: "refund_confirmed",
      amount: 0.1,
    });
  });

  it("delegates order, after-sale, and generation message context lookups to ido_consumer_messages.context under restricted-v1", async () => {
    process.env.WEB_CONSUMER_IDENTITY_SYNC = "restricted-v1";
    const query = vi.fn().mockResolvedValue({
      rows: [{
        value: {
          title: "售后单 AS202612090001",
          imageUrl: null,
          contacts: [],
          orderId: "80000000-0000-4000-8000-000000000001",
        },
      }],
    });
    const ctx = await resolveMessageContext(
      { query } as never,
      "10000000-0000-4000-8000-000000000001",
      { kind: "after-sale", id: "85000000-0000-4000-8000-000000000001" },
      "90000000-0000-4000-8000-000000000001",
    );
    expect(query).toHaveBeenCalledWith(
      "select ido_consumer_messages.context($1,$2,$3,$4) value",
      ["after-sale", "85000000-0000-4000-8000-000000000001", null, "90000000-0000-4000-8000-000000000001"],
    );
    expect(ctx.orderId).toBe("80000000-0000-4000-8000-000000000001");
  });

  it("caps consumer-facing public variant stock at 100 while preserving exact counts under 100", () => {
    expect(PUBLIC_STOCK_DISPLAY_CAP).toBe(100);
    expect(capPublicVariantStock(-5)).toBe(0);
    expect(capPublicVariantStock(0)).toBe(0);
    expect(capPublicVariantStock(1)).toBe(1);
    expect(capPublicVariantStock(10)).toBe(10);
    expect(capPublicVariantStock(99)).toBe(99);
    expect(capPublicVariantStock(100)).toBe(100);
    expect(capPublicVariantStock(842)).toBe(100);
    expect(capPublicVariantStock(9999)).toBe(100);
  });
});
