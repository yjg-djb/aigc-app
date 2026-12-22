import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostgresProductGovernanceRepository } from "../../server/storage/postgres/product-governance-repository.ts";
import { normalizeProductReviewQueueQuery } from "../../server/context/product-governance.ts";
import {
  applyQuickRejectionTag,
  describeAppDisplayMode,
  detectProductReviewWarnings,
  REVIEW_REASON_MAX_LENGTH,
} from "../../src/app/features/catalog/productReviewInspection";
import { ProductReviewDetail } from "../../src/app/features/catalog/ProductReviewQueueSections";
import type { ProductReviewQueueItem } from "../../src/app/features/catalog/types";
import { formatQualificationExpiryDisplay, isLongTermExpiryDisplay } from "../../src/app/features/management/storeQualification";
import { canOpenPlatformPanel } from "../../src/app/features/admin/platformPermissions";
import { PlatformFinance, resolvePlatformFinanceTab } from "../../src/app/features/management/PlatformFinance";
import {
  AfterSalesQueueSection,
  resolveAfterSalePaymentChannel,
} from "../../src/app/features/after-sales/AfterSalesQueueSection";
import { TrustAiQuotaPanel } from "../../src/app/features/management/TrustAiQuotaPanel";
import { RefundReviewPanel } from "../../src/app/features/admin/RefundReviewPanel";
import { PrivateRecoveryPanel } from "../../src/app/features/admin/PrivateRecoveryPanel";
import { RefundAllocationPanel } from "../../src/app/features/admin/refund-allocation/RefundAllocationPanel";
import type { AuthSession } from "../../src/app/services/identity";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types";

const identityMocks = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  onAuthStateChange: vi.fn(() => () => {}),
  reauthenticate: vi.fn(async () => {}),
  requestMfa: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
}));
const transportMocks = vi.hoisted(() => ({
  sendApiRequest: vi.fn(),
}));
const httpMocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
}));
const trustMocks = vi.hoisted(() => ({
  getTrustAiQuota: vi.fn(),
  updateTrustAiQuota: vi.fn(),
  listTrustAiQuotaAlerts: vi.fn(),
  handleTrustAiQuotaAlert: vi.fn(),
}));

vi.mock("../../src/app/services/identity", () => identityMocks);
vi.mock("../../src/app/services/httpTransport", () => transportMocks);
vi.mock("../../src/app/services/httpClient", () => ({
  apiRequest: httpMocks.apiRequest,
  ApiRequestError: class extends Error {
    constructor(message: string, readonly status: number, readonly code: string | null = null, readonly details: unknown = null) {
      super(message);
    }
  },
}));
vi.mock("../../src/app/features/management/trustApi", () => trustMocks);

const scopedSession: AuthSession = {
  access_token: "scoped-token",
  assuranceLevel: "aal2",
  authenticationMethods: ["otp"],
  user: {
    id: "11111111-1111-4111-8111-111111111111",
    app_metadata: { role: "consumer" },
    user_metadata: {},
  },
};

function makeProductReviewItem(overrides: Partial<ProductReviewQueueItem> = {}): ProductReviewQueueItem {
  return {
    id: "c2000000-0000-4000-8000-000000000001",
    store_id: "c1000000-0000-4000-8000-000000000001",
    store_name: "极简工坊",
    sku: "RING-001",
    name: "银质定制指环",
    category: "首饰配饰",
    description: "纯银打造，支持内壁刻字与表面纹理定制",
    cover_url: null,
    base_price: 299,
    customizable: true,
    status: "pending_review",
    submitted_at: "2026-12-20T08:00:00.000Z",
    reviewed_at: null,
    review_reason: null,
    current_review_version_id: "c9000000-0000-4000-8000-000000000001",
    updated_at: "2026-12-20T08:00:00.000Z",
    delivery_min_days: 3,
    delivery_max_days: 7,
    shipping_fee: 0,
    shipping_method: "express",
    variants: [
      { id: "v-1", sku: "RING-001-S", name: "银色 / 12号", price: 299, stock: 20, attributes: { 颜色: "银色", 尺码: "12号" } },
    ],
    customization_schema: {
      allowed_processes: ["激光刻字", "激光雕刻", "拉丝工艺"],
    },
    catalog_attributes: {
      display_mode: "wearable_hand",
      product_type: "戒指",
    },
    product_template: {
      id: "t1000000-0000-4000-8000-000000000001",
      status: "active",
      fixed_attributes: [{ label: "品牌钢印", value: "固定保留" }],
      editable_attributes: [
        { label: "颜色", options: ["银色", "浅金"] },
        { label: "刻字内容", options: ["支持8字内"] },
      ],
      manufacturing_rules: {
        allowed_processes: ["激光刻字", "激光雕刻"],
        required_materials: ["925纯银"],
        forbidden_changes: [],
        quality_checks: ["表面平整度检查"],
      },
      design_zones: [{ id: "z1", name: "戒壁正面", width_mm: 18, height_mm: 6 }],
    },
    brand_id: "b1000000-0000-4000-8000-000000000001",
    brand_info: { id: "b1000000-0000-4000-8000-000000000001", name: "IDO 银饰", status: "active", owner_entity_name: "深圳极简科技有限公司" },
    ip_license_id: "l1000000-0000-4000-8000-000000000001",
    ip_license_info: {
      id: "l1000000-0000-4000-8000-000000000001",
      ip_name: "星辰联名系列",
      status: "active",
      licensor_name: "星辰工作室",
      license_reference: "LIC-2026-001",
      expires_at: "9999-12-31T15:59:59.999Z",
    },
    store_qualification: {
      status: "active",
      qualification_type: "企业营业执照",
      qualification_expires_at: "9999-12-31T23:59:59.000Z",
    },
    ...overrides,
  };
}

function makeAfterSale(overrides: Partial<AfterSaleRequest> = {}): AfterSaleRequest {
  return {
    id: "a1000000-0000-4000-8000-000000000001",
    request_no: "AS202612220001",
    order_id: "o1000000-0000-4000-8000-000000000001",
    fulfillment_id: "f1000000-0000-4000-8000-000000000001",
    request_type: "refund_only",
    status: "refund_failed",
    reason: "买家协商取消定制订单",
    requested_amount: 120,
    approved_amount: 120,
    version: 2,
    created_at: "2026-12-22T01:00:00.000Z",
    updated_at: "2026-12-22T02:00:00.000Z",
    response_due_at: null,
    store_name: "极简工坊",
    fulfillment_status: "paid",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  identityMocks.getCurrentSession.mockResolvedValue(scopedSession);
  identityMocks.onAuthStateChange.mockImplementation(() => () => {});
  transportMocks.sendApiRequest.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
  httpMocks.apiRequest.mockResolvedValue({ items: [], next_cursor: null });
  trustMocks.getTrustAiQuota.mockResolvedValue({
    version: 3,
    unverified_daily_limit: 5,
    verified_daily_limit: 15,
    buyer_daily_limit: 40,
    vip_daily_limit: 100,
    zero_order_window_days: 30,
    unverified_zero_order_real_name_threshold: 10,
    verified_zero_order_risk_alert_threshold: 50,
    auto_degrade_zero_order_risk: false,
    risk_degraded_daily_limit: 3,
    buyer_alert_usage_percent: 80,
  });
  trustMocks.listTrustAiQuotaAlerts.mockResolvedValue({
    items: [],
    counts: { open_buyer_boost: 0, open_zero_order_risk: 0, open_total: 0 },
  });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("Batch 1: Product review queue repository DTO enrichment", () => {
  it("projects customization_schema, catalog_attributes, brand/IP, store qualification, and joined product_template in one query", async () => {
    const queries: string[] = [];
    const fakeDb = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return {
          rows: [{
            items: [{
              id: "c2000000-0000-4000-8000-000000000001",
              store_id: "c1000000-0000-4000-8000-000000000001",
              store_name: "极简工坊",
              sku: "RING-001",
              name: "银质定制指环",
              category: "首饰配饰",
              description: "描述",
              cover_url: null,
              base_price: 299,
              customizable: true,
              status: "pending_review",
              submitted_at: "2026-12-20T08:00:00.000Z",
              reviewed_at: null,
              review_reason: null,
              current_review_version_id: "c9000000-0000-4000-8000-000000000001",
              updated_at: "2026-12-20T08:00:00.000Z",
              delivery_min_days: 3,
              delivery_max_days: 7,
              shipping_fee: 0,
              shipping_method: "express",
              brand_id: "b1000000-0000-4000-8000-000000000001",
              ip_license_id: "l1000000-0000-4000-8000-000000000001",
              customization_schema: { allowed_processes: ["激光刻字"] },
              catalog_attributes: { product_type: "戒指" },
              product_template: {
                id: "t1000000-0000-4000-8000-000000000001",
                status: "active",
                fixed_attributes: [{ label: "材质", value: "925纯银" }],
                editable_attributes: [{ label: "刻字", options: ["8字内"] }],
                manufacturing_rules: { allowed_processes: ["激光刻字"], required_materials: ["925纯银"] },
                design_zones: [{ name: "正面" }],
              },
              brand_name: "IDO 银饰",
              brand_status: "active",
              brand_owner_entity_name: "深圳极简科技有限公司",
              ip_license_name: "星辰联名",
              ip_license_status: "active",
              ip_licensor_name: "星辰工作室",
              ip_license_reference: "LIC-001",
              ip_license_expires_at: "9999-12-31T15:59:59.999Z",
              store_status: "active",
              store_qualification_type: "企业营业执照",
              store_qualification_expires_at: "9999-12-31T15:59:59.999Z",
              proposed_variants: [],
              live_variants: [],
              change_request: false,
            }],
            counts: { pending_review: 1, active: 0, rejected: 0, suspended: 0 },
          }],
        };
      }),
      run: vi.fn(),
    };
    const repo = createPostgresProductGovernanceRepository(fakeDb as never);
    const actorId = "11111111-1111-4111-8111-111111111111";
    const page = await repo.listReviewQueue(
      actorId,
      normalizeProductReviewQueueQuery({ status: "pending_review", cursor: undefined, limit: 20 }, actorId),
    );

    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("left join product_templates t");
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      brand_id: "b1000000-0000-4000-8000-000000000001",
      ip_license_id: "l1000000-0000-4000-8000-000000000001",
      customization_schema: { allowed_processes: ["激光刻字"] },
      catalog_attributes: { product_type: "戒指" },
      product_template: {
        id: "t1000000-0000-4000-8000-000000000001",
        status: "active",
        manufacturing_rules: { allowed_processes: ["激光刻字"], required_materials: ["925纯银"] },
        design_zones: [{ name: "正面" }],
      },
      brand_info: { name: "IDO 银饰", status: "active", owner_entity_name: "深圳极简科技有限公司" },
      ip_license_info: { ip_name: "星辰联名", expires_at: "9999-12-31T15:59:59.999Z" },
      store_qualification: { status: "active", qualification_expires_at: "9999-12-31T15:59:59.999Z" },
    });
  });
});

describe("Batch 1: 360° Product Review inspection & UI", () => {
  it("maps catalog_attributes into plain Chinese APP display modes", () => {
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "戒指" } })).toMatchObject({ label: "人物穿戴 · 手部试戴", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "项链" } })).toMatchObject({ label: "人物穿戴 · 颈部试戴", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: { display_mode: "object", product_type: "单物展示" } })).toMatchObject({ label: "单物展示", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: { product_type: "车身改色膜" } })).toMatchObject({ label: "车身展示", configured: true });
    expect(describeAppDisplayMode({ catalog_attributes: {} })).toMatchObject({ label: "未选择", configured: false });
  });

  it("flags duplicate/synonym crafts and spec/editable overlaps, supports 1-click reason fill, formats 9999-12-31 as 长期有效, and caps reason at 50 chars", () => {
    const item = makeProductReviewItem();
    const warnings = detectProductReviewWarnings(item);
    expect(warnings.some(w => w.code === "DUPLICATE_OR_SYNONYM_CRAFTS")).toBe(true);
    expect(warnings.some(w => w.code === "SPEC_EDITABLE_OVERLAP")).toBe(true);

    const onReasonChange = vi.fn();
    render(
      <ProductReviewDetail
        item={item}
        reason=""
        busy={false}
        canReview
        onReasonChange={onReasonChange}
        onReview={vi.fn()}
      />,
    );

    expect(screen.getByText("人物穿戴 · 手部试戴")).toBeInTheDocument();
    expect(screen.getByText("IDO 银饰")).toBeInTheDocument();
    expect(screen.getByText("星辰联名系列")).toBeInTheDocument();
    expect(screen.getAllByText(/长期有效/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/9999-12-31/)).not.toBeInTheDocument();

    const fillButtons = screen.getAllByRole("button", { name: "带入退回原因" });
    expect(fillButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(fillButtons[0]!);
    expect(onReasonChange).toHaveBeenCalledTimes(1);
    expect(String(onReasonChange.mock.calls[0]?.[0]).length).toBeLessThanOrEqual(REVIEW_REASON_MAX_LENGTH);

    const combined = applyQuickRejectionTag("工艺描述存在重复，请合并精简；主图清晰度不足请重新上传", "主图不清晰或含水印");
    expect(combined.length).toBeLessThanOrEqual(REVIEW_REASON_MAX_LENGTH);
  });
});

describe("Batch 1: Unified platform RBAC permissions across panels", () => {
  it("allows DB-backed scoped RBAC roles with aal2 even when app_metadata.role !== admin, and denies unauthorized roles", async () => {
    expect(
      canOpenPlatformPanel(scopedSession, {
        permissions: ["platform.finance.read"],
        requiredPermissions: ["platform.finance.read", "platform.finance.manage"],
      }),
    ).toEqual({ allowed: true });
    expect(
      canOpenPlatformPanel(scopedSession, {
        permissions: ["platform.content.read"],
        requiredPermissions: ["platform.finance.read", "platform.finance.manage"],
      }),
    ).toEqual({ allowed: false, reason: "permission_denied" });

    // RefundReviewPanel opens for finance_operator (non-admin IdP role)
    render(<RefundReviewPanel provider="wechatpay" permissions={["platform.finance.read"]} />);
    expect(await screen.findByRole("heading", { name: "微信退款核对" })).toBeInTheDocument();
    cleanup();

    // PrivateRecoveryPanel denies finance_operator without platform.ai.read
    render(<PrivateRecoveryPanel permissions={["platform.finance.read"]} />);
    expect(await screen.findByText(/当前平台角色无 AI 任务复核权限/)).toBeInTheDocument();
    cleanup();

    // RefundAllocationPanel opens for finance_operator with platform.finance.read
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ userId: scopedSession.user.id, source: "postgres", aal: "aal2", permissions: ["platform.finance.read"] }))),
    );
    render(<RefundAllocationPanel permissions={["platform.finance.read"]} />);
    expect(await screen.findByRole("region", { name: "退款金额分配" })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe("Batch 1: Dual-channel refunds & after-sales channel routing", () => {
  it("mounts both Alipay and WeChat Pay refund tabs in PlatformFinance and respects URL tab selection", async () => {
    expect(resolvePlatformFinanceTab("?tab=wechatpay-refunds")).toBe("wechatpay-refunds");
    expect(resolvePlatformFinanceTab("?tab=refunds&channel=wechatpay")).toBe("wechatpay-refunds");
    expect(resolvePlatformFinanceTab("?tab=alipay-refunds")).toBe("alipay-refunds");

    window.history.replaceState({}, "", "/manage/platform/finance?tab=wechatpay-refunds");
    render(<PlatformFinance canManage={false} permissions={["platform.finance.read"]} />);
    expect(screen.getByRole("button", { name: "支付宝退款" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "微信退款" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("heading", { name: "微信退款核对" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "支付宝退款" }));
    expect(await screen.findByRole("heading", { name: "支付宝退款核对" })).toBeInTheDocument();
  });

  it("routes after-sales refund_failed items to the matching payment channel and wires requestMfa on platform reauth", () => {
    const wechatItem = makeAfterSale({ id: "a1000000-0000-4000-8000-000000000001", request_no: "AS-WX", payment_provider: "wechatpay" });
    const alipayItem = makeAfterSale({ id: "a1000000-0000-4000-8000-000000000002", request_no: "AS-ALI", payment_provider: "alipay" });
    const unknownItem = makeAfterSale({ id: "a1000000-0000-4000-8000-000000000003", request_no: "AS-UNK" });

    expect(resolveAfterSalePaymentChannel(wechatItem)).toBe("wechatpay");
    expect(resolveAfterSalePaymentChannel(alipayItem)).toBe("alipay");
    expect(resolveAfterSalePaymentChannel(unknownItem)).toBeNull();

    const onOpenRefundChannel = vi.fn();
    const fakeState = {
      queue: {
        items: [wechatItem, alipayItem, unknownItem],
        nextCursor: null,
        cursor: null,
        history: [],
        loading: false,
        pageBusy: false,
        error: "",
        pageError: "",
        selected: null,
        action: null,
        detailBusy: false,
        detailError: "",
        busy: false,
        intent: null,
        notice: "",
        revision: 0,
        reasonCode: null,
        reauthRequired: true,
      },
      controller: {
        refresh: vi.fn(),
        next: vi.fn(),
        previous: vi.fn(),
        review: vi.fn(),
        filterReason: vi.fn(),
        close: vi.fn(),
        submit: vi.fn(),
        retry: vi.fn(),
        getSnapshot: vi.fn(),
        subscribe: vi.fn(),
      },
      queueLocked: false,
    };

    render(
      <AfterSalesQueueSection
        role="platform"
        state={fakeState as never}
        onOpenRefundChannel={onOpenRefundChannel}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "前往微信退款核查 →" }));
    expect(onOpenRefundChannel).toHaveBeenCalledWith("wechatpay", wechatItem);

    fireEvent.click(screen.getByRole("button", { name: "前往支付宝退款核查 →" }));
    expect(onOpenRefundChannel).toHaveBeenCalledWith("alipay", alipayItem);

    // Unknown channel offers both choices instead of forcing Alipay
    expect(screen.getByRole("button", { name: "支付宝退款核查 →" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "微信退款核查 →" })).toBeInTheDocument();

    // Platform reauth calls requestMfa(), not password-only reauthenticate()
    fireEvent.click(screen.getByRole("button", { name: "完成二次验证" }));
    expect(identityMocks.requestMfa).toHaveBeenCalledTimes(1);
    expect(identityMocks.reauthenticate).not.toHaveBeenCalled();
  });
});

describe("Batch 1: AI quota plain-Chinese tiers & 9999-12-31 display fix", () => {
  it("renders TrustAiQuotaPanel with #daily-quota anchor and plain Chinese user groups (no L1–L4)", async () => {
    const { container } = render(
      <MemoryRouter>
        <TrustAiQuotaPanel canManage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("新注册用户")).toBeInTheDocument();
    expect(screen.getByText("已实名用户")).toBeInTheDocument();
    expect(screen.getByText("已下单买家")).toBeInTheDocument();
    expect(screen.getByText("认证创作者")).toBeInTheDocument();
    expect(container.querySelector("#daily-quota")).not.toBeNull();
    expect(container.textContent).not.toMatch(/\bL[1-4]\b/);
  });

  it("formats canonical and legacy 9999-12-31 timestamps as 长期有效", () => {
    expect(isLongTermExpiryDisplay("9999-12-31T15:59:59.999Z")).toBe(true);
    expect(isLongTermExpiryDisplay("9999-12-31T23:59:59.000Z")).toBe(true);
    expect(isLongTermExpiryDisplay("9999-12-31")).toBe(true);
    expect(formatQualificationExpiryDisplay("9999-12-31T23:59:59+08:00")).toBe("长期有效");
    expect(formatQualificationExpiryDisplay("2028-06-15T15:59:59.000Z")).toBe("2028-06-15");
    expect(formatQualificationExpiryDisplay(null)).toBe("未登记");
  });
});
