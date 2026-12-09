import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeAfterSaleMessage } from "../../clients/after-sales/contract.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../../server/storage/postgres/alipay-refund-business-repository.ts";
import { assertAfterSaleAction, encodeAfterSaleMessageListCursor } from "../../server/context/after-sales.ts";
import {
  buildProductReviewChangeDiff,
  classifyProductEditReviewTier,
  classifyVariantEditReviewTier,
  normalizeVariant,
} from "../../server/context/product-governance.ts";
import {
  matchProductVariantByAttributes,
  resolveProductVariantSelection,
  type ProductVariantSpecRow,
} from "../../server/context/product-variant-matching.ts";
import { compileDesignerInput, type DesignerInputSource } from "../../server/storage/postgres/designer-continuation-input.ts";
import { createAlipayRefundCandidate } from "../../server/orchestration/alipay-refund-candidate.ts";
import { createPublicCatalogService } from "../../server/orchestration/public-catalog-service.ts";
import { handleAfterSaleCollab, managementAfterSaleCollab } from "../../server/candidates/management-after-sale-actions.ts";
import type { Database } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { AfterSalesOperationForm } from "../../src/app/features/after-sales/AfterSalesOperationForm.tsx";
import type { AfterSaleRequest } from "../../src/app/features/after-sales/types.ts";
import type { OperationsController } from "../../src/app/features/after-sales/operationsController.ts";
import type { ProductVariant } from "../../src/app/features/catalog/types.ts";

const variantControllerMock = vi.hoisted(() => ({
  items: [] as ProductVariant[],
  loading: false,
  loadingMore: false,
  busy: false,
  hasMore: false,
  notice: null as { tone: "success" | "error"; text: string } | null,
  clearNotice: vi.fn(),
  reportError: vi.fn(),
  reload: vi.fn(async () => {}),
  loadMore: vi.fn(async () => {}),
  create: vi.fn(async () => true),
  update: vi.fn(async () => true),
  remove: vi.fn(async () => true),
  generate: vi.fn(async () => true),
}));

vi.mock("../../src/app/features/catalog/useMerchantProductVariants", () => ({
  useMerchantProductVariants: () => variantControllerMock,
}));

const httpClientMocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
}));

vi.mock("../../src/app/services/httpClient", () => httpClientMocks);

import { MerchantProductVariantManager } from "../../src/app/features/catalog/MerchantProductVariantManager.tsx";
import {
  listAfterSaleCollabEvidence,
  listAfterSaleCollabMessagePage,
} from "../../src/app/features/after-sales/operationsCollabClient.ts";

const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const ID_3 = "33333333-3333-4333-8333-333333333333";

const ADMIN_PRINCIPAL: IdentityPrincipal = {
  accountId: ID_1,
  subject: "audit-admin",
  issuer: "synthetic",
  email: null,
  displayName: "Audit Admin",
  avatarUrl: null,
  role: "admin",
  assuranceLevel: "aal2",
  authenticationMethods: [],
  authenticatedAt: Date.now(),
};

const BASE_PRODUCT = {
  id: ID_1,
  store_id: ID_2,
  sku: "SKU-BASE" as string | null,
  name: "基础冲锋衣",
  category: "outerwear",
  category_id: ID_3 as string | null,
  brand_id: null as string | null,
  ip_license_id: null as string | null,
  resource_type: "product" as const,
  description: "防风防水冲锋衣" as string | null,
  cover_url: "https://cdn.example.test/cover.png" as string | null,
  gallery: ["https://cdn.example.test/g1.png"],
  base_price: 200,
  currency: "CNY",
  delivery_min_days: 3,
  delivery_max_days: 7,
  after_sales_summary: "7天无理由",
  shipping_method: "express",
  shipping_fee: 0,
  customizable: true,
  customization_schema: { zones: ["chest"] } as Record<string, unknown>,
  catalog_attributes: { season: "winter" } as Record<string, string | number | boolean>,
  metadata: { badge: "new" } as Record<string, unknown>,
  status: "active" as const,
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
};

beforeEach(() => {
  variantControllerMock.items = [];
  variantControllerMock.update.mockClear();
  httpClientMocks.apiRequest.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("Codex audit remediation regression suite", () => {
  it("P0-02: toggleSalePause never zeroes stock or fabricates stock=10 on 0-stock SKU", async () => {
    const zeroPaused: ProductVariant = {
      id: ID_1,
      product_id: ID_1,
      name: "零库存已停售",
      sku: "SKU-ZERO",
      barcode: null,
      image_url: null,
      attributes: { color: "黑", size: "M" },
      price: 199,
      stock: 0,
      low_stock_threshold: 5,
      weight_grams: null,
      manufacturing_spec: { sale_paused: true, pre_pause_stock: 10, fabric: "cotton" },
      updated_at: "2026-12-09T00:00:00.000Z",
    };
    const activeSeven: ProductVariant = {
      id: ID_2,
      product_id: ID_1,
      name: "在售七件",
      sku: "SKU-SEVEN",
      barcode: null,
      image_url: null,
      attributes: { color: "白", size: "L" },
      price: 199,
      stock: 7,
      low_stock_threshold: 5,
      weight_grams: null,
      manufacturing_spec: { fabric: "cotton" },
      updated_at: "2026-12-09T00:00:00.000Z",
    };
    variantControllerMock.items = [zeroPaused, activeSeven];

    render(<MerchantProductVariantManager product={BASE_PRODUCT} onChanged={async () => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "恢复售卖" }));
    await waitFor(() => expect(variantControllerMock.update).toHaveBeenCalledTimes(1));
    const [resumedTarget, resumedPayload] = variantControllerMock.update.mock.calls[0] as unknown as [ProductVariant, Record<string, unknown>];
    expect(resumedTarget.id).toBe(zeroPaused.id);
    expect(resumedPayload.stock).toBe(0);
    expect(resumedPayload.manufacturing_spec).toEqual({ fabric: "cotton", sale_paused: false });

    fireEvent.click(screen.getByRole("button", { name: "停用规格" }));
    await waitFor(() => expect(variantControllerMock.update).toHaveBeenCalledTimes(2));
    const [pausedTarget, pausedPayload] = variantControllerMock.update.mock.calls[1] as unknown as [ProductVariant, Record<string, unknown>];
    expect(pausedTarget.id).toBe(activeSeven.id);
    expect(pausedPayload.stock).toBe(7);
    expect(pausedPayload.manufacturing_spec).toEqual({ fabric: "cotton", sale_paused: true });
  });

  it("P1-02: platform approve on return_refund preserves received-return fact and enters approved_pending_refund", () => {
    expect(assertAfterSaleAction("platform", "pending_platform", "return_refund", "approve", { returnReceived: true }))
      .toBe("approved_pending_refund");
    expect(assertAfterSaleAction("platform", "pending_platform", "return_refund", "approve", { returnReceived: false }))
      .toBe("awaiting_consumer_return");
  });

  it("P1-03: Rule 1 banner states channel receipt verification instead of promising automatic arrival", () => {
    const row = {
      id: ID_1,
      request_no: "AS202612090001",
      order_id: ID_2,
      fulfillment_id: ID_3,
      request_type: "refund_only",
      status: "pending_merchant",
      reason_code: "not_needed",
      reason: "不想要了",
      requested_amount: 88,
      approved_amount: null,
      currency: "CNY",
      direct_refund_eligible: true,
      direct_refund_limit: 2000,
      is_settled: false,
      version: 1,
      created_at: "2026-12-09T00:00:00.000Z",
      updated_at: "2026-12-09T00:00:00.000Z",
    } as unknown as AfterSaleRequest;

    const controller = {
      submit: vi.fn(async () => {}),
      close: vi.fn(),
      getSnapshot: () => ({ detailError: "" }),
    } as unknown as OperationsController;

    render(<AfterSalesOperationForm row={row} action="accept" controller={controller} locked={false} error="" />);
    const banner = screen.getByText(/符合商家直退条件/);
    expect(banner.parentElement?.textContent).toContain("待退款");
    expect(banner.parentElement?.textContent).toContain("服务端支付通道回执");
    expect(banner.parentElement?.textContent).not.toContain("自动完成原路到账");
  });

  it("P1-04: Alipay refund scheduler isolates authorizeNextDirectMerchantRefund failures from claiming ready commands", async () => {
    const authorizeNextDirectMerchantRefund = vi.fn(async () => {
      throw new Error("bad candidate payload");
    });
    const claim = vi.fn(async () => ({
      refundId: ID_1,
      merchantKey: "2021000000000001:2088000000000001",
      token: "tok",
      revision: 1,
      attempt: 1,
    }));
    const applyLatest = vi.fn(async () => ({
      refundId: ID_1,
      status: "succeeded" as const,
      replayed: true,
      inventoryDecision: null,
    }));
    const finish = vi.fn(async () => {});

    const candidate = createAlipayRefundCandidate(
      {
        commands: { prepare: vi.fn(), claim: vi.fn(), save: vi.fn() },
        business: { authorize: vi.fn(), applyLatest, authorizeNextDirectMerchantRefund },
        operations: { list: vi.fn(async () => []), read: vi.fn(), recheck: vi.fn(), claim, finish },
      },
      {
        ...alipayVerifierOptions(),
        fetcher: vi.fn(async () => { throw new Error("no network expected"); }),
        timeoutMs: 1000,
        reason: "Audit test",
        workerId: "audit-worker",
      },
    );

    const outcome = await candidate.scheduler.runOnce();
    expect(authorizeNextDirectMerchantRefund).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ status: "completed", refundId: ID_1 });
    expect(finish).toHaveBeenCalledWith(expect.anything(), { status: "completed", errorCode: null });
  });

  it("P1-10: collab clients parse bare evidence arrays, pass message cursors, and handler maps P4303/P4304 + pagination", async () => {
    const ev1 = { id: ID_1, file_name: "a.png", content_type: "image/png", byte_length: 100, sha256: "abc", created_at: "2026-12-09T00:00:00Z" };
    const ev2 = { id: ID_2, file_name: "b.png", content_type: "image/png", byte_length: 200, sha256: "def", created_at: "2026-12-09T00:01:00Z" };
    httpClientMocks.apiRequest.mockResolvedValueOnce([ev1, ev2]).mockResolvedValueOnce({ items: [ev1] }).mockResolvedValueOnce({ unexpected: true });

    const merchantEv = await listAfterSaleCollabEvidence("merchant", ID_3);
    expect(merchantEv).toHaveLength(2);
    const adminEv = await listAfterSaleCollabEvidence("platform", ID_3);
    expect(adminEv).toHaveLength(1);
    await expect(listAfterSaleCollabEvidence("merchant", ID_3)).rejects.toThrow("售后凭证响应格式无效");

    httpClientMocks.apiRequest.mockResolvedValueOnce({ items: [{ id: ID_1 }], next_cursor: "cur-2" });
    const page = await listAfterSaleCollabMessagePage("platform", ID_3, { cursor: "cur-1", limit: 15 });
    expect(httpClientMocks.apiRequest).toHaveBeenLastCalledWith(`/api/admin/after-sales/${ID_3}/messages?cursor=cur-1&limit=15`);
    expect(page.nextCursor).toBe("cur-2");
    expect(page.items).toHaveLength(1);

    const cursor = encodeAfterSaleMessageListCursor("2026-12-09T01:00:00.123456Z", ID_1, ADMIN_PRINCIPAL.accountId, "platform", ID_3);
    const queries: Array<{ sql: string; params: readonly unknown[] }> = [];
    const fakeDb = {
      query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
        queries.push({ sql, params });
        return {
          rows: [
            { id: ID_1, body: "m1", created_at: "2026-12-09T01:00:00.000Z", cursor_created_at: "2026-12-09T01:00:00.000000Z", attachments: [] },
            { id: ID_2, body: "m2", created_at: "2026-12-09T00:59:00.000Z", cursor_created_at: "2026-12-09T00:59:00.000000Z", attachments: [] },
          ],
          rowCount: 2,
        };
      }),
    } as unknown as Database;

    let responseBody = "";
    const fakeRes = {
      statusCode: 0,
      setHeader: vi.fn(),
      writeHead: vi.fn(),
      end: vi.fn((chunk?: string) => { responseBody = String(chunk ?? ""); }),
    } as unknown as ServerResponse;

    const url = new URL(`https://admin.example.test/api/admin/after-sales/${ID_3}/messages?limit=1&cursor=${encodeURIComponent(cursor)}`);
    const target = managementAfterSaleCollab("GET", url.pathname)!;
    await handleAfterSaleCollab(fakeDb, ADMIN_PRINCIPAL, { method: "GET", headers: {} } as IncomingMessage, fakeRes, url, target);

    expect(queries[0]?.params).toEqual([ID_3, 2, "2026-12-09T01:00:00.123456Z", ID_1]);
    const parsed = JSON.parse(responseBody) as { items: Array<Record<string, unknown>>; next_cursor: string | null };
    expect(parsed.items).toHaveLength(1);
    expect("cursor_created_at" in parsed.items[0]!).toBe(false);
    expect(parsed.next_cursor).toBeTruthy();

    const forbiddenDb = { query: vi.fn(async () => { throw Object.assign(new Error("forbidden"), { code: "P4303" }); }) } as unknown as Database;
    const evTarget = managementAfterSaleCollab("GET", `/api/merchant/after-sales/${ID_3}/evidence`)!;
    await expect(
      handleAfterSaleCollab(forbiddenDb, ADMIN_PRINCIPAL, { method: "GET", headers: {} } as IncomingMessage, fakeRes, new URL(`https://s.test/api/merchant/after-sales/${ID_3}/evidence`), evTarget),
    ).rejects.toMatchObject({ statusCode: 403, code: "AFTER_SALE_ACTION_FORBIDDEN" });

    const missingDb = { query: vi.fn(async () => { throw Object.assign(new Error("missing"), { code: "P4304" }); }) } as unknown as Database;
    await expect(
      handleAfterSaleCollab(missingDb, ADMIN_PRINCIPAL, { method: "GET", headers: {} } as IncomingMessage, fakeRes, new URL(`https://s.test/api/merchant/after-sales/${ID_3}/evidence`), evTarget),
    ).rejects.toMatchObject({ statusCode: 404, code: "AFTER_SALE_NOT_FOUND" });
  });

  it("P1-11: public product detail exposes merchant_reply & merchant_replied_at while excluding internal merchant_replied_by", async () => {
    const repo = {
      readProductDetailSnapshot: vi.fn(async () => ({
        product: {
          id: ID_1,
          store_id: ID_2,
          name: "测试商品",
          category: "apparel",
          resource_type: "product",
          description: "desc",
          cover_url: null,
          gallery: [],
          base_price: 100,
          currency: "CNY",
          delivery_min_days: 2,
          delivery_max_days: 5,
          after_sales_summary: "7天无理由",
          shipping_method: "express",
          shipping_fee: 0,
          price_version: "v1",
          price_updated_at: "2026-12-09T00:00:00.000Z",
          customizable: true,
          metadata: {},
          store: null,
        },
        customization: null,
        variants: { total: 0, items: [], cursorSources: [] },
        reviews: {
          summary: { average: 5, total: 1 },
          items: [{
            id: ID_3,
            reviewer_name: "买家甲",
            rating: 5,
            body: "做工很好",
            published_at: "2026-12-09T00:00:00.000Z",
            merchant_reply: "感谢支持，欢迎再来定制！",
            merchant_replied_at: "2026-12-09T02:00:00.000Z",
            merchant_replied_by: "internal-staff-id",
          }],
        },
      })),
    };
    const service = createPublicCatalogService(repo as never, () => "2026-12-09T03:00:00.000Z");
    const detail = await service.productDetail(ID_1, null, null, null, null);
    expect(detail.reviews.items).toHaveLength(1);
    const review = detail.reviews.items[0]!;
    expect(review.merchant_reply).toBe("感谢支持，欢迎再来定制！");
    expect(review.merchant_replied_at).toBe("2026-12-09T02:00:00.000Z");
    expect("merchant_replied_by" in review).toBe(false);
  });

  it("P1-12 & P2-03: enforces baseline approved price ratio, active variant Rule 2, full review diff, and variant image origin allowlist", () => {
    // Cumulative price drift: approved baseline was 100, current live is 119 (+19%), proposing 125 (+5% vs live, +25% vs baseline -> review_required!)
    const cumulativeDecision = classifyProductEditReviewTier(
      { ...BASE_PRODUCT, base_price: 119 },
      { ...BASE_PRODUCT, base_price: 125 },
      100,
    );
    expect(cumulativeDecision.tier).toBe("review_required");
    expect(cumulativeDecision.reviewRequiredFields).toContain("base_price");
    expect(cumulativeDecision.priceDeltaRatio).toBeCloseTo(0.25, 5);

    const withinBaselineDecision = classifyProductEditReviewTier(
      { ...BASE_PRODUCT, base_price: 110 },
      { ...BASE_PRODUCT, base_price: 118 },
      100,
    );
    expect(withinBaselineDecision.tier).toBe("exempt");

    // Active variant Rule 2: stock, threshold, sale_paused, and <=20% price are exempt
    const currentVariant = {
      name: "极夜黑 / M",
      sku: "SKU-1",
      barcode: null,
      image_url: "https://cdn.example.test/v1.png",
      attributes: { color: "极夜黑", size: "M" },
      price: 100,
      stock: 5,
      low_stock_threshold: 2,
      weight_grams: 450,
      manufacturing_spec: { fabric: "nylon", sale_paused: false },
    };
    expect(classifyVariantEditReviewTier(currentVariant, {
      ...currentVariant,
      stock: 12,
      low_stock_threshold: 3,
      price: 115,
      manufacturing_spec: { fabric: "nylon", sale_paused: true },
    }, 100).tier).toBe("exempt");

    // Changing variant image, attributes, name, or >20% price vs baseline requires review
    expect(classifyVariantEditReviewTier(currentVariant, { ...currentVariant, image_url: "https://cdn.example.test/v2.png" }, 100))
      .toMatchObject({ tier: "review_required", reviewRequiredFields: ["image_url"] });
    expect(classifyVariantEditReviewTier(currentVariant, { ...currentVariant, attributes: { color: "冰川蓝", size: "M" } }, 100))
      .toMatchObject({ tier: "review_required", reviewRequiredFields: ["attributes"] });
    expect(classifyVariantEditReviewTier(currentVariant, { ...currentVariant, price: 125 }, 100))
      .toMatchObject({ tier: "review_required", reviewRequiredFields: ["price"] });

    // Complete review change diff covers gallery, brand_id, ip_license_id, customization_schema, catalog_attributes, metadata & price_delta_pct
    const diff = buildProductReviewChangeDiff(BASE_PRODUCT, {
      ...BASE_PRODUCT,
      base_price: 250,
      gallery: ["https://cdn.example.test/g2.png"],
      brand_id: ID_2,
      ip_license_id: ID_3,
      customization_schema: { zones: ["back"] },
      catalog_attributes: { season: "all" },
      metadata: { badge: "limited" },
    });
    const diffFields = diff.map(item => item.field);
    expect(diffFields).toEqual(expect.arrayContaining([
      "base_price", "gallery", "brand_id", "ip_license_id", "customization_schema", "catalog_attributes", "metadata",
    ]));
    expect(diff.find(item => item.field === "base_price")?.price_delta_pct).toBe(25);

    // Variant image origin allowlist alignment with AI_TRY_ON_IMAGE_ALLOWED_ORIGINS
    vi.stubEnv("AI_TRY_ON_IMAGE_ALLOWED_ORIGINS", "https://cdn.allowed.test");
    expect(() => normalizeVariant({
      name: "非法外链图",
      price: 100,
      stock: 1,
      image_url: "https://evil.example.test/x.png",
      attributes: { color: "黑" },
    })).toThrow();
    expect(normalizeVariant({
      name: "白名单图",
      price: 100,
      stock: 1,
      image_url: "https://cdn.allowed.test/ok.png",
      attributes: { color: "黑" },
    }).image_url).toBe("https://cdn.allowed.test/ok.png");
    expect(normalizeVariant({
      name: "站内相对图",
      price: 100,
      stock: 1,
      image_url: `/api/products/${ID_1}/photos/p.png`,
      attributes: { color: "黑" },
    }).image_url).toBe(`/api/products/${ID_1}/photos/p.png`);
  });

  it("P1-13 & P1-14: strict SKU matching rejects paused/0-stock/missing-key, throws VARIANT_UNAVAILABLE, persists variantId without image, and marks variantSwitched", () => {
    const variants: readonly ProductVariantSpecRow[] = [
      { id: ID_1, name: "停售黑M", image_url: "https://cdn.example.test/black.png", attributes: { color: "极夜黑", size: "M" }, stock: 5, sale_paused: true },
      { id: ID_2, name: "缺货红M", image_url: "https://cdn.example.test/red.png", attributes: { color: "火焰红", size: "M" }, stock: 0 },
      { id: ID_3, name: "仅颜色蓝", image_url: null, attributes: { color: "冰川蓝" }, stock: 4 },
    ];

    expect(resolveProductVariantSelection(variants, { color: "极夜黑", size: "M" }))
      .toEqual({ status: "unavailable", variant: null, reason: "sale_paused" });
    expect(resolveProductVariantSelection(variants, { color: "火焰红", size: "M" }))
      .toEqual({ status: "unavailable", variant: null, reason: "out_of_stock" });
    // Requesting nonexistent size XL must NOT match color-only SKU!
    expect(resolveProductVariantSelection(variants, { color: "冰川蓝", size: "XL" }))
      .toEqual({ status: "unavailable", variant: null, reason: "no_matching_sku" });
    expect(matchProductVariantByAttributes(variants, { color: "冰川蓝" })?.id).toBe(ID_3);

    const baseSource = (attributes: Record<string, string>, previous?: { taskId: string; variantId: string | null }): DesignerInputSource => ({
      id: ID_1,
      owner: ID_2,
      version: 3,
      template: {
        id: "tpl-1",
        title: "冲锋衣",
        productType: "冲锋衣",
        productId: ID_1,
        storeId: ID_2,
        storeName: "测试店铺",
      },
      attributes,
      design: {
        mode: "live",
        status: "ready_to_generate",
        reply: "ok",
        nextQuestion: "",
        missingFields: [],
        brief: { theme: "山脉", style: "极简", colors: [], personalization: [], useCase: "户外", constraints: [], designElements: ["山脉"] },
        concepts: [{ id: "c1", title: "方案1", summary: "s", keywords: [], palette: [], designMoves: [], generationPrompt: "左胸印山脉" }],
        generationPrompt: "左胸印山脉",
      },
      turn: {},
      catalog: {
        productId: ID_1,
        storeId: ID_2,
        address: "https://cdn.example.test/cover.png",
        productType: "冲锋衣",
        attributes: {},
        metadata: {},
        variants,
      },
      previous: previous ? { taskId: previous.taskId, brief: { theme: "旧山脉" }, productType: "冲锋衣", variantId: previous.variantId } : null,
      manufacturing: null,
      materials: [],
    });

    expect(() => compileDesignerInput(baseSource({ color: "极夜黑", size: "M" }), ID_2, {
      idempotencyKey: ID_3,
      expectedVersion: 3,
      expectedPriceVersion: "v1",
    })).toThrowError(expect.objectContaining({ code: "AI_DESIGNER_VARIANT_UNAVAILABLE", statusCode: 409 }));

    // SKU without dedicated image_url STILL persists variantId and marks variantSwitched on continuation change
    const compiled = compileDesignerInput(
      baseSource({ color: "冰川蓝" }, { taskId: ID_2, variantId: ID_1 }),
      ID_2,
      { idempotencyKey: ID_3, expectedVersion: 3, expectedPriceVersion: "v1" },
    );
    expect(compiled.kind).toBe("generate");
    if (compiled.kind !== "generate") throw new Error("expected generate");
    const refCatalog = compiled.snapshot.referenceCatalog as Record<string, unknown>;
    expect(refCatalog.variantId).toBe(ID_3);
    expect(refCatalog.variantSwitched).toBe(true);
    expect(refCatalog.address).toBe("https://cdn.example.test/cover.png");
  });

  it("Round-2 P1-13: rejects physical attributes when product SKU list is empty, while allowing no-attribute 0-SKU products", () => {
    expect(resolveProductVariantSelection([], { color: "极夜黑", size: "M" }))
      .toEqual({ status: "unavailable", variant: null, reason: "no_matching_sku" });
    expect(resolveProductVariantSelection([], {}))
      .toEqual({ status: "none", variant: null });
    expect(resolveProductVariantSelection([], { "刻字": "IDO" }))
      .toEqual({ status: "none", variant: null });

    const emptySkuSource: DesignerInputSource = {
      id: ID_1,
      owner: ID_2,
      version: 2,
      template: { id: "tpl-empty", title: "旧款外套", productType: "外套", productId: ID_1, storeId: ID_2, storeName: "测试店" },
      attributes: { color: "极夜黑", size: "M" },
      design: {
        mode: "live",
        status: "ready_to_generate",
        reply: "ok",
        nextQuestion: "",
        missingFields: [],
        brief: { theme: "星轨", style: "极简", colors: [], personalization: [], useCase: "通勤", constraints: [], designElements: ["星轨"] },
        concepts: [{ id: "c1", title: "方案1", summary: "s", keywords: [], palette: [], designMoves: [], generationPrompt: "印星轨" }],
        generationPrompt: "印星轨",
      },
      turn: {},
      catalog: {
        productId: ID_1,
        storeId: ID_2,
        address: "https://cdn.example.test/cover.png",
        productType: "外套",
        attributes: {},
        metadata: {},
        variants: [],
      },
      previous: null,
      manufacturing: null,
      materials: [],
    };
    expect(() => compileDesignerInput(emptySkuSource, ID_2, {
      idempotencyKey: ID_3,
      expectedVersion: 2,
      expectedPriceVersion: "v1",
    })).toThrowError(expect.objectContaining({ code: "AI_DESIGNER_VARIANT_UNAVAILABLE", statusCode: 409 }));
  });

  it("Round-2 P2-03 & P1-12: requires review on price change when approved baseline is missing and diffs staged variants", () => {
    // Missing approved baseline (null) blocks even a +10% price edit so sequential 100->110->121 cannot bypass ±20%
    const missingBaselineProduct = classifyProductEditReviewTier(
      { ...BASE_PRODUCT, base_price: 100 },
      { ...BASE_PRODUCT, base_price: 110 },
      null,
    );
    expect(missingBaselineProduct.tier).toBe("review_required");
    expect(missingBaselineProduct.reviewRequiredFields).toContain("base_price");

    // Operational shipping/delivery edit on legacy product WITHOUT price change stays exempt
    const legacyOpsEdit = classifyProductEditReviewTier(
      { ...BASE_PRODUCT, base_price: 100 },
      { ...BASE_PRODUCT, base_price: 100, shipping_fee: 8, delivery_max_days: 9 },
      null,
    );
    expect(legacyOpsEdit.tier).toBe("exempt");

    // Missing approved baseline on SKU blocks price change while still allowing stock/sale_paused updates
    const skuBase = {
      name: "黑M", sku: "SKU-1", barcode: null, image_url: null, attributes: { color: "黑" },
      price: 100, stock: 5, low_stock_threshold: 2, weight_grams: 300, manufacturing_spec: {},
    };
    expect(classifyVariantEditReviewTier(skuBase, { ...skuBase, price: 110 }, null).tier).toBe("review_required");
    expect(classifyVariantEditReviewTier(skuBase, { ...skuBase, stock: 12, manufacturing_spec: { sale_paused: true } }, null).tier).toBe("exempt");

    // Staged variant additions appear in buildProductReviewChangeDiff
    const variantDiff = buildProductReviewChangeDiff(
      { ...BASE_PRODUCT, variants: [{ id: ID_1, name: "极夜黑 / M", sku: "V1", price: 100 }] },
      { ...BASE_PRODUCT, variants: [{ id: ID_1, name: "极夜黑 / M", sku: "V1", price: 100 }, { id: ID_2, name: "冰川蓝 / L", sku: "V2", price: 110 }] },
    );
    const skuDiff = variantDiff.find(item => item.field === "variants");
    expect(skuDiff).toBeTruthy();
    expect(skuDiff?.after).toContain("新增 1 个");
    expect(skuDiff?.after).toContain("冰川蓝 / L");
  });

  it("Round-2 P1-10: consumer message decoder accepts both empty and historical non-empty attachments safely", () => {
    const plain = decodeAfterSaleMessage({
      id: ID_1,
      request_id: ID_2,
      sender_role: "merchant",
      audience: "participants",
      body: "已收到您的说明",
      attachments: [],
      created_at: "2026-12-09T01:00:00.000Z",
    }, ID_2);
    expect(plain).toEqual({
      id: ID_1,
      request_id: ID_2,
      sender_role: "merchant",
      body: "已收到您的说明",
      created_at: "2026-12-09T01:00:00.000Z",
    });

    const withAttachment = decodeAfterSaleMessage({
      id: ID_1,
      request_id: ID_2,
      sender_role: "consumer",
      audience: "participants",
      body: "历史带附图留言",
      attachments: [{ url: "https://cdn.example.test/proof.png", file_name: "proof.png" }],
      created_at: "2026-12-09T01:00:00.000Z",
    }, ID_2);
    expect(withAttachment.attachments).toEqual([{ url: "https://cdn.example.test/proof.png", file_name: "proof.png" }]);
  });

  it("Round-2 P1-04: direct-refund prepare activates fallback cooldown and skips poisoned candidate even when DB failure-log write fails", async () => {
    const poisonedId = ID_1;
    const seenExclusions: string[][] = [];
    let callIdx = 0;
    const fakeDb: Database = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      run: vi.fn(async work => {
        callIdx += 1;
        if (callIdx === 1) {
          // 1st attempt: selects poisoned candidate A, then fails on payment lookup
          return work({
            query: vi.fn(async (sql: string, params?: readonly unknown[]) => {
              if (sql.includes("from after_sale_requests a")) {
                seenExclusions.push([...((params?.[1] as string[]) ?? [])]);
                return { rows: [{ id: poisonedId, order_id: ID_2, approved_amount: 10, failed_attempts: 0 }], rowCount: 1 };
              }
              if (sql.includes("from payments")) {
                return { rows: [], rowCount: 0 }; // triggers ALIPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE
              }
              return { rows: [], rowCount: 0 };
            }),
          } as never);
        }
        if (callIdx === 2) {
          // Persisting auto_prepare_refund_failed FAILS!
          throw new Error("DB_WRITE_FAILED");
        }
        // 2nd poll: must pass poisonedId in $2::uuid[] exclusion list so next healthy candidate is not starved
        return work({
          query: vi.fn(async (sql: string, params?: readonly unknown[]) => {
            if (sql.includes("from after_sale_requests a")) {
              seenExclusions.push([...((params?.[1] as string[]) ?? [])]);
              return { rows: [], rowCount: 0 };
            }
            return { rows: [], rowCount: 0 };
          }),
        } as never);
      }),
      health: vi.fn(async () => ({ configured: true as const, reachable: true, database: "mock", latencyMs: 1 })),
      close: vi.fn(async () => {}),
    };

    const repo = createPostgresAlipayRefundBusinessRepository(fakeDb, false);
    const policy = {
      appId: "2021000000000001",
      sellerId: "2088000000000001",
      gatewayUrl: "https://openapi.alipay.test/gateway.do",
      reason: "test",
      signType: "RSA2" as const,
      charset: "utf-8" as const,
      version: "1.0" as const,
      keyMode: "public_key" as const,
      signatureKeySha256: "a".repeat(64),
      signingKeySha256: "b".repeat(64),
    };
    // Persistence error is surfaced (never silently swallowed)
    await expect(repo.authorizeNextDirectMerchantRefund!(policy, 2000)).rejects.toMatchObject({
      code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED",
    });
    // Next tick skips poisonedId via in-memory fallback cooldown!
    expect(await repo.authorizeNextDirectMerchantRefund!(policy, 2000)).toBeNull();
    expect(seenExclusions[0]).toEqual([]);
    expect(seenExclusions[1]).toEqual([poisonedId]);
  });

  it("P2-02: lockRefundApprovalAuthority allows verified Rule-1 direct merchant refund while rejecting over-limit or unverified revoked admin", async () => {
    const { lockRefundApprovalAuthority } = await import("../../server/storage/postgres/alipay-refund-actor.ts");
    const merchantId = "22222222-2222-4222-8222-222222222222";
    const refundId = "33333333-3333-4333-8333-333333333333";
    const saleId = "44444444-4444-4444-8444-444444444444";
    const fulfId = "55555555-5555-4555-8555-555555555555";

    const txAllowed = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("lock_active_finance_actor")) return { rows: [{ allowed: false }], rowCount: 1 };
        if (sql.includes("auto_prepare_refund")) return { rows: [{ allowed: true }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
    } as never;

    expect(await lockRefundApprovalAuthority(txAllowed, {
      refundId,
      afterSaleId: saleId,
      fulfillmentId: fulfId,
      requestType: "refund_only",
      refundMinor: 10,
      requestedBy: merchantId,
    }, true)).toBe(true);

    // Over-limit (> ¥2,000 = 200,000 fen) must reject even if SQL would not be called
    const txOverLimit = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("lock_active_finance_actor")) return { rows: [{ allowed: false }], rowCount: 1 };
        throw new Error("should not query direct refund events when over limit");
      }),
    } as never;
    expect(await lockRefundApprovalAuthority(txOverLimit, {
      refundId,
      afterSaleId: saleId,
      fulfillmentId: fulfId,
      requestType: "refund_only",
      refundMinor: 250_000,
      requestedBy: merchantId,
    }, true)).toBe(false);

    // Revoked platform admin without auto_prepare_refund event must reject
    const txRevoked = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("lock_active_finance_actor")) return { rows: [{ allowed: false }], rowCount: 1 };
        if (sql.includes("auto_prepare_refund")) return { rows: [{ allowed: false }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
    } as never;
    expect(await lockRefundApprovalAuthority(txRevoked, {
      refundId,
      afterSaleId: saleId,
      fulfillmentId: fulfId,
      requestType: "refund_only",
      refundMinor: 10,
      requestedBy: merchantId,
    }, true)).toBe(false);
  });

  it("P1-04 (Round-3): memory fallback cooldown preserves attempt count 1 -> 2 -> 3 across cooldown windows and pauses permanently on cycle 4", async () => {
    const poisonedId = "99999999-9999-4999-8999-999999999999";
    const orderId = "88888888-8888-4888-8888-888888888888";
    const seenExclusions: string[][] = [];
    let currentNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);
    try {
      const fakeDb: Database = {
        query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
        run: vi.fn(async work => {
          return work({
            query: vi.fn(async (sql: string, params?: readonly unknown[]) => {
              if (sql.includes("from after_sale_requests a")) {
                const excluded = [...((params?.[1] as string[]) ?? [])];
                seenExclusions.push(excluded);
                if (excluded.includes(poisonedId)) return { rows: [], rowCount: 0 };
                return {
                  rows: [{ id: poisonedId, order_id: orderId, approved_amount: "10.00", approved_actor_id: ID_1, failed_attempts: 0 }],
                  rowCount: 1,
                };
              }
              if (sql.includes("from payments where order_id=")) {
                return { rows: [], rowCount: 0 }; // trigger ALIPAY_REFUND_PAYMENT_SOURCE_UNAVAILABLE
              }
              if (sql.includes("auto_prepare_refund_failed")) {
                throw new Error("DB_PERSIST_STILL_DOWN");
              }
              return { rows: [], rowCount: 0 };
            }),
          } as never);
        }),
        health: vi.fn(async () => ({ configured: true as const, reachable: true, database: "mock", latencyMs: 1 })),
        close: vi.fn(async () => {}),
      };

      const repo = createPostgresAlipayRefundBusinessRepository(fakeDb, false);
      const policy = {
        appId: "2021000000000001",
        sellerId: "2088000000000001",
        gatewayUrl: "https://openapi.alipay.test/gateway.do",
        reason: "test",
        signType: "RSA2" as const,
        charset: "utf-8" as const,
        version: "1.0" as const,
        keyMode: "public_key" as const,
        signatureKeySha256: "a".repeat(64),
        signingKeySha256: "b".repeat(64),
      };

      // Cycle 1 -> attempt 1 (excluded within 15m)
      await expect(repo.authorizeNextDirectMerchantRefund!(policy, 2000)).rejects.toMatchObject({ code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED" });
      expect(await repo.authorizeNextDirectMerchantRefund!(policy, 2000)).toBeNull();

      // Advance +16 min -> Cycle 2 -> attempt 2
      currentNow += 16 * 60_000;
      await expect(repo.authorizeNextDirectMerchantRefund!(policy, 2000)).rejects.toMatchObject({ code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED" });

      // Advance +16 min -> Cycle 3 -> attempt 3 (permanent pause!)
      currentNow += 16 * 60_000;
      await expect(repo.authorizeNextDirectMerchantRefund!(policy, 2000)).rejects.toMatchObject({ code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED" });

      // Advance +16 min (Cycle 4) AND +24 hours -> STILL permanently excluded!
      currentNow += 16 * 60_000;
      expect(await repo.authorizeNextDirectMerchantRefund!(policy, 2000)).toBeNull();
      currentNow += 24 * 3600_000;
      expect(await repo.authorizeNextDirectMerchantRefund!(policy, 2000)).toBeNull();

      expect(seenExclusions).toEqual([
        [],            // cycle 1 attempt
        [poisonedId],  // within 15m cooldown
        [],            // cycle 2 attempt after 16m
        [],            // cycle 3 attempt after 16m -> hits 3 -> permanent
        [poisonedId],  // cycle 4 after 16m -> permanently excluded!
        [poisonedId],  // +24h -> still permanently excluded!
      ]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("P1-04 (Round-4): recovering DB log write on attempt 3 records source_event_key :3 and SQL ceiling excludes attempt 4+", async () => {
    const targetId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const orderId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    let currentNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => currentNow);
    const persistedKeys: string[] = [];
    let persistAttempts = 0;
    let sawMaxKeyCheckInSql = false;
    try {
      const fakeDb: Database = {
        query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
        run: vi.fn(async work => {
          return work({
            query: vi.fn(async (sql: string, params?: readonly unknown[]) => {
              if (sql.includes("from after_sale_requests a")) {
                if (sql.includes("split_part(fe.source_event_key, ':', 3)")) sawMaxKeyCheckInSql = true;
                const excluded = (params?.[1] as string[]) ?? [];
                const maxAttemptFromKeys = persistedKeys.reduce((acc, k) => Math.max(acc, Number(k.split(":")[2] ?? 0)), 0);
                if (excluded.includes(targetId) || maxAttemptFromKeys >= 3) return { rows: [], rowCount: 0 };
                return {
                  rows: [{ id: targetId, order_id: orderId, approved_amount: "10.00", approved_actor_id: ID_1, failed_attempts: maxAttemptFromKeys }],
                  rowCount: 1,
                };
              }
              if (sql.includes("from payments where order_id=")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("auto_prepare_refund_failed")) {
                persistAttempts += 1;
                if (persistAttempts <= 2) throw new Error("DB_TEMP_OUTAGE");
                persistedKeys.push(String(params?.[3] ?? ""));
                return { rows: [], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            }),
          } as never);
        }),
        health: vi.fn(async () => ({ configured: true as const, reachable: true, database: "mock", latencyMs: 1 })),
        close: vi.fn(async () => {}),
      };

      const repo = createPostgresAlipayRefundBusinessRepository(fakeDb, true);
      const policy = {
        appId: "2021000000000001",
        sellerId: "2088000000000001",
        gatewayUrl: "https://openapi.alipay.test/gateway.do",
        reason: "test",
        signType: "RSA2" as const,
        charset: "utf-8" as const,
        version: "1.0" as const,
        keyMode: "public_key" as const,
        signatureKeySha256: "a".repeat(64),
        signingKeySha256: "b".repeat(64),
      };

      // Attempts 1 & 2: DB persist fails
      await expect(repo.authorizeNextDirectMerchantRefund!(policy, 2000)).rejects.toMatchObject({ code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED" });
      currentNow += 16 * 60_000;
      await expect(repo.authorizeNextDirectMerchantRefund!(policy, 2000)).rejects.toMatchObject({ code: "ALIPAY_DIRECT_REFUND_BACKOFF_PERSIST_FAILED" });
      // Attempt 3: DB persist RECOVERS -> writes :3 (needs_manual_review=true) and returns null cleanly
      currentNow += 16 * 60_000;
      expect(await repo.authorizeNextDirectMerchantRefund!(policy, 2000)).toBeNull();
      expect(persistedKeys).toEqual([`alipay-direct-prep-fail:${targetId}:3`]);
      // Attempt 4+ after cooldown: SQL max(source_event_key attempt) >= 3 excludes permanently!
      currentNow += 16 * 60_000;
      expect(await repo.authorizeNextDirectMerchantRefund!(policy, 2000)).toBeNull();
      expect(sawMaxKeyCheckInSql).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("P1-10 (Round-3): admin AfterSalesQueueSection renders both {url,file_name} and legacy {image_url,name} message attachments", async () => {
    const { AfterSalesQueueSection } = await import("../../src/app/features/after-sales/AfterSalesQueueSection.tsx");
    const sale: AfterSaleRequest = {
      id: ID_1,
      request_no: "AS202612090001",
      order_id: ID_2,
      fulfillment_id: ID_3,
      request_type: "refund_only",
      status: "pending_platform",
      reason: "测试历史附图兼容",
      reason_code: "quality_issue",
      requested_amount: 50,
      approved_amount: null,
      version: 1,
      created_at: "2026-12-09T01:00:00.000Z",
      updated_at: "2026-12-09T01:00:00.000Z",
      response_due_at: null,
      return_due_at: null,
      refund_due_at: null,
      refund_confirmed_at: null,
      resolved_at: null,
      store_name: "测试店",
      fulfillment_status: "paid",
      is_settled: false,
      direct_refund_eligible: true,
      direct_refund_limit: 2000,
    };

    httpClientMocks.apiRequest.mockImplementation(async (path: string) => {
      if (path.endsWith("/evidence")) return { items: [] };
      if (path.includes("/messages")) {
        return {
          items: [{
            id: ID_2,
            request_id: ID_1,
            sender_role: "consumer",
            body: "历史留言附带两张旧格式与新格式图片",
            attachments: [
              { url: "https://cdn.example.test/modern.png", file_name: "modern-proof.png" },
              { image_url: "https://cdn.example.test/legacy.png", name: "legacy-proof.png" },
            ],
            created_at: "2026-12-09T01:05:00.000Z",
          }],
          next_cursor: null,
        };
      }
      return { items: [] };
    });

    const opsState = {
      queue: {
        items: [sale],
        reasonCode: "all",
        history: [],
        nextCursor: null,
        loading: false,
        pageBusy: false,
        error: "",
        selected: sale,
        detailBusy: false,
        detailError: "",
        action: null,
      },
      controller: {
        refresh: vi.fn(async () => {}),
        selectReason: vi.fn(async () => {}),
        next: vi.fn(async () => {}),
        previous: vi.fn(async () => {}),
        open: vi.fn(async () => {}),
        closeDetail: vi.fn(),
        start: vi.fn(),
        cancel: vi.fn(),
        submit: vi.fn(async () => {}),
      },
      queueLocked: false,
      reopenAuth: vi.fn(),
    } as never;

    render(<AfterSalesQueueSection role="platform" state={opsState} />);
    fireEvent.click(screen.getByRole("button", { name: /举证图片与售后工单留言/ }));
    await waitFor(() => {
      expect(screen.getByText("modern-proof.png")).toBeTruthy();
      expect(screen.getByText("legacy-proof.png")).toBeTruthy();
    });
    const imgs = screen.getAllByRole("img");
    expect(imgs.map(img => img.getAttribute("src"))).toEqual([
      "https://cdn.example.test/modern.png",
      "https://cdn.example.test/legacy.png",
    ]);
  });
});
