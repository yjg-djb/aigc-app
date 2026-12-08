import { describe, expect, it } from "vitest";
import {
  MERCHANT_AUTO_REFUND_MAX_YUAN,
  assertAfterSaleAction,
  decideMerchantRefundRoute,
  publicAfterSaleRequest,
  resolveMerchantAutoRefundLimit,
} from "../../server/context/after-sales";
import {
  PRODUCT_EXEMPT_PRICE_CHANGE_RATIO,
  classifyProductEditReviewTier,
  stripVariantSaleControlKeys,
} from "../../server/context/product-governance";
import {
  normalizeOpenOrderConversation,
  normalizeStoreInboxListQuery,
  normalizeStoreInboxRead,
  normalizeStoreInboxReply,
} from "../../server/context/store-inbox";
import {
  normalizeMerchantOrderReviewListQuery,
  normalizeMerchantReviewReplyInput,
} from "../../server/context/order-reviews";
import {
  ORDER_TRACKING_UPDATE_WINDOW_HOURS,
  assertMerchantAction,
  normalizeOrderAction,
} from "../../server/context/commerce";
import {
  normalizeStoreProfile,
  normalizeStoreReturnAddress,
  type MerchantStore,
} from "../../server/context/merchant-catalog";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("Phase 2 Rule 1: merchant direct auto-refund routing and state machine", () => {
  it("defaults direct refund limit to ¥2,000 and clamps invalid env values safely", () => {
    expect(MERCHANT_AUTO_REFUND_MAX_YUAN).toBe(2000);
    expect(resolveMerchantAutoRefundLimit(undefined)).toBe(2000);
    expect(resolveMerchantAutoRefundLimit("")).toBe(2000);
    expect(resolveMerchantAutoRefundLimit("1500.5")).toBe(1500.5);
    expect(resolveMerchantAutoRefundLimit("0")).toBe(2000);
    expect(resolveMerchantAutoRefundLimit("999999")).toBe(2000);
    expect(resolveMerchantAutoRefundLimit("not-a-number")).toBe(2000);
  });

  it("routes unsettled refund_only and cancel_refund <= ¥2,000 directly to approved_pending_refund", () => {
    const r1 = decideMerchantRefundRoute({
      requestType: "refund_only",
      action: "accept",
      requestedAmount: 2000,
      isSettled: false,
    });
    expect(r1).toEqual({
      nextStatus: "approved_pending_refund",
      directRefund: true,
      routeReason: "merchant_direct_auto_refund",
    });

    const r2 = decideMerchantRefundRoute({
      requestType: "cancel_refund",
      action: "accept",
      requestedAmount: 0.1,
      isSettled: false,
    });
    expect(r2).toEqual({
      nextStatus: "approved_pending_refund",
      directRefund: true,
      routeReason: "merchant_direct_auto_refund",
    });
  });

  it("escalates to pending_platform when amount exceeds ¥2,000 or order is already settled", () => {
    expect(
      decideMerchantRefundRoute({
        requestType: "refund_only",
        action: "accept",
        requestedAmount: 2000.01,
        isSettled: false,
      }),
    ).toEqual({
      nextStatus: "pending_platform",
      directRefund: false,
      routeReason: "amount_exceeds_limit",
    });

    expect(
      decideMerchantRefundRoute({
        requestType: "refund_only",
        action: "accept",
        requestedAmount: 199,
        isSettled: true,
      }),
    ).toEqual({
      nextStatus: "pending_platform",
      directRefund: false,
      routeReason: "order_already_settled",
    });
  });

  it("sends return_refund accept directly to awaiting_consumer_return and approves inspection via Rule 1", () => {
    expect(
      decideMerchantRefundRoute({
        requestType: "return_refund",
        action: "accept",
        requestedAmount: 350,
        isSettled: false,
      }),
    ).toEqual({
      nextStatus: "awaiting_consumer_return",
      directRefund: false,
      routeReason: "return_required",
    });

    expect(
      decideMerchantRefundRoute({
        requestType: "return_refund",
        action: "approve_inspection",
        requestedAmount: 350,
        isSettled: false,
      }),
    ).toEqual({
      nextStatus: "approved_pending_refund",
      directRefund: true,
      routeReason: "merchant_direct_auto_refund",
    });

    expect(
      decideMerchantRefundRoute({
        requestType: "return_refund",
        action: "approve_inspection",
        requestedAmount: 2500,
        isSettled: false,
      }),
    ).toEqual({
      nextStatus: "pending_platform",
      directRefund: false,
      routeReason: "amount_exceeds_limit",
    });
  });

  it("preserves legacy 4-arg assertAfterSaleAction while supporting Rule 1 5th-arg options", () => {
    expect(assertAfterSaleAction("merchant", "pending_merchant", "refund_only", "accept")).toBe("pending_platform");
    expect(assertAfterSaleAction("merchant", "pending_merchant", "refund_only", "accept", { directRefundEligible: true })).toBe("approved_pending_refund");
    expect(assertAfterSaleAction("merchant", "pending_merchant", "return_refund", "accept", { directReturnAddress: true })).toBe("awaiting_consumer_return");
    expect(assertAfterSaleAction("merchant", "inspecting_return", "return_refund", "approve_inspection", { directRefundEligible: true })).toBe("approved_pending_refund");
    expect(assertAfterSaleAction("merchant", "inspecting_return", "return_refund", "approve_inspection", { directRefundEligible: false })).toBe("pending_platform");
  });

  it("projects direct_refund_eligible and enriched context in publicAfterSaleRequest", () => {
    const projected = publicAfterSaleRequest({
      id: UUID_1,
      request_no: "AS202612080001",
      order_id: UUID_2,
      fulfillment_id: UUID_3,
      request_type: "refund_only",
      status: "pending_merchant",
      requested_amount: 120,
      approved_amount: null,
      version: "1",
      created_at: "2026-12-08T00:00:00.000Z",
      updated_at: "2026-12-08T00:00:00.000Z",
      order_no: "OD202612080001",
      buyer_name: "测试买家",
      product_name: "230g重磅纯棉T恤",
      is_settled: false,
    });
    expect(projected.order_no).toBe("OD202612080001");
    expect(projected.buyer_name).toBe("测试买家");
    expect(projected.direct_refund_eligible).toBe(true);
    expect(projected.direct_refund_limit).toBe(2000);
  });
});

describe("Phase 2 Rule 2: product edit review tiering and SKU sale-pause exemption", () => {
  const baseProduct = {
    sku: "TEE-230-BLK",
    name: "230g重磅纯棉T恤",
    category: "T恤",
    category_id: UUID_1,
    brand_id: null,
    ip_license_id: null,
    catalog_attributes: { fabric: "cotton" },
    resource_type: "product" as const,
    description: "精梳棉高克重宽松短袖",
    cover_url: "https://cdn.example.test/tee.webp",
    gallery: ["https://cdn.example.test/tee-2.webp"],
    base_price: 100,
    currency: "CNY",
    delivery_min_days: 7,
    delivery_max_days: 14,
    after_sales_summary: "质量问题可申请售后复核",
    shipping_method: "标准可追踪配送",
    shipping_fee: 0,
    customizable: true,
    customization_schema: { printable_regions: ["front"] },
    metadata: {},
  };

  it("classifies ±20% price and shipping/delivery/after-sales edits as exempt", () => {
    expect(PRODUCT_EXEMPT_PRICE_CHANGE_RATIO).toBe(0.2);
    const decision = classifyProductEditReviewTier(baseProduct, {
      ...baseProduct,
      base_price: 120,
      shipping_fee: 8,
      delivery_min_days: 3,
      delivery_max_days: 5,
      after_sales_summary: "7天无理由退换",
    });
    expect(decision.tier).toBe("exempt");
    expect(decision.reviewRequiredFields).toEqual([]);
    expect(decision.changedFields).toEqual(
      expect.arrayContaining(["base_price", "shipping_fee", "delivery_min_days", "delivery_max_days", "after_sales_summary"]),
    );
    expect(decision.priceDeltaRatio).toBeCloseTo(0.2, 6);
  });

  it("requires review when price delta exceeds ±20% or compliance fields change", () => {
    const overLimit = classifyProductEditReviewTier(baseProduct, {
      ...baseProduct,
      base_price: 120.01,
    });
    expect(overLimit.tier).toBe("review_required");
    expect(overLimit.reviewRequiredFields).toEqual(["base_price"]);

    const titleChanged = classifyProductEditReviewTier(baseProduct, {
      ...baseProduct,
      name: "230g重磅纯棉T恤（新款）",
    });
    expect(titleChanged.tier).toBe("review_required");
    expect(titleChanged.reviewRequiredFields).toEqual(["name"]);
  });

  it("strips sale_paused and pre_pause_stock so pausing a SKU never resets AI templates", () => {
    const cleaned = stripVariantSaleControlKeys({
      material: "cotton",
      process: "dtg",
      sale_paused: true,
      pre_pause_stock: 42,
    });
    expect(cleaned).toEqual({ material: "cotton", process: "dtg" });
  });
});

describe("Phase 2 Store Inbox, Reviews Reply, 24h Tracking Update & Return Address", () => {
  it("normalizes store inbox query, reply, read, and open-order payloads", () => {
    expect(normalizeStoreInboxListQuery({ filter: "unread", q: "  OD123 ", limit: "25" })).toEqual({
      filter: "unread",
      q: "OD123",
      limit: 25,
    });
    expect(() => normalizeStoreInboxListQuery({ filter: "bad" })).toThrow();

    const reply = normalizeStoreInboxReply(UUID_1, { body: "您好，预计明天发出", idempotency_key: UUID_2 }, UUID_2);
    expect(reply.conversationId).toBe(UUID_1);
    expect(reply.text).toBe("您好，预计明天发出");
    expect(reply.key).toBe(UUID_2);
    expect(reply.fingerprint).toMatch(/^[a-f0-9]{64}$/u);

    expect(normalizeStoreInboxRead(UUID_1, { through_sequence: 12 })).toEqual({
      conversationId: UUID_1,
      throughSequence: 12,
    });

    const opened = normalizeOpenOrderConversation({ order_id: UUID_3, idempotency_key: UUID_2 }, UUID_2);
    expect(opened.orderId).toBe(UUID_3);
    expect(opened.key).toBe(UUID_2);
  });

  it("normalizes merchant review filters and reply input", () => {
    expect(normalizeMerchantOrderReviewListQuery({ filter: "unreplied", limit: 20 })).toEqual({
      filter: "unreplied",
      limit: 20,
    });
    expect(normalizeMerchantReviewReplyInput({ reply: "感谢支持，欢迎常来！" }, UUID_1)).toEqual({
      reply: "感谢支持，欢迎常来！",
      key: UUID_1,
    });
    expect(() => normalizeMerchantReviewReplyInput({ reply: "好" }, UUID_1)).toThrow();
  });

  it("validates 24h update_tracking action on shipped orders", () => {
    expect(ORDER_TRACKING_UPDATE_WINDOW_HOURS).toBe(24);
    expect(assertMerchantAction("shipped", "update_tracking")).toBe("shipped");
    expect(() => assertMerchantAction("processing", "update_tracking")).toThrow();

    const parsed = normalizeOrderAction(
      {
        action: "update_tracking",
        tracking_carrier: "顺丰速运",
        tracking_no: "SF1029384756",
        note: "纠偏物流单号",
        idempotency_key: UUID_1,
      },
      UUID_1,
    );
    expect(parsed.action).toBe("update_tracking");
    expect(parsed.trackingCarrier).toBe("顺丰速运");
    expect(parsed.trackingNo).toBe("SF1029384756");
    expect(() =>
      normalizeOrderAction(
        { action: "update_tracking", tracking_carrier: "顺丰", tracking_no: "123", idempotency_key: UUID_1 },
        UUID_1,
      ),
    ).toThrow();
  });

  it("validates, persists, and clears store default return_address in profile patch", () => {
    const validAddress = normalizeStoreReturnAddress({
      recipient: "售后仓张三",
      phone: "13800138000",
      province: "广东省",
      city: "深圳市",
      district: "南山区",
      detail: "科技园科苑路15号A座3楼售后仓",
    });
    expect(validAddress).toEqual({
      recipient: "售后仓张三",
      phone: "13800138000",
      province: "广东省",
      city: "深圳市",
      district: "南山区",
      detail: "科技园科苑路15号A座3楼售后仓",
    });
    expect(normalizeStoreReturnAddress(null)).toBeNull();

    const store: MerchantStore = {
      id: UUID_1,
      owner_id: UUID_2,
      name: "日常衣橱",
      slug: "daily-wardrobe",
      store_type: "brand",
      status: "active",
      logo_url: null,
      description: "原创高克重日常服饰店铺",
      application: {},
      return_address: null,
      rejection_reason: null,
      suspension_reason: null,
      submitted_at: "2026-01-01T00:00:00.000Z",
      reviewed_at: null,
      reviewed_by: null,
      qualification_type: "营业执照",
      qualification_number: "91440300000000000X",
      qualification_expires_at: "2027-09-16T00:00:00.000Z",
      qualification_verified_at: null,
      qualification_updated_by: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };
    const patch = normalizeStoreProfile({ return_address: validAddress }, store);
    expect(patch.return_address).toEqual(validAddress);
    expect(patch.name).toBe("日常衣橱");
  });
});
