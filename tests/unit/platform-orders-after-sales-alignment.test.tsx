import React from "react";
import { createHash, webcrypto } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildOrderItemCustomizationSummary } from "../../server/storage/postgres/commerce-repository";
import { createDesignerMerchantDeliveryService } from "../../server/candidates/designer-merchant-delivery-service";
import { createDesignerMerchantDeliveryRoutes } from "../../server/api/routes/designer-merchant-delivery-routes";
import { managementAccountId } from "../../server/context/management-account";
import { captureDesignerDeliveryCopy } from "../../server/context/designer-delivery-copy";
import { publicAfterSaleRequest } from "../../server/context/after-sales";
import type { IdentityPrincipal } from "../../server/context/account";
import type { Database } from "../../server/core/database";

const identityMocks = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  reauthenticate: vi.fn(),
  requestMfa: vi.fn(),
}));
const orderApiMocks = vi.hoisted(() => ({
  listAdminOrders: vi.fn(),
  getAdminOrder: vi.fn(),
  updateAdminOrder: vi.fn(),
}));

vi.mock("../../src/app/services/identity", () => ({
  getCurrentSession: identityMocks.getCurrentSession,
  onAuthStateChange: identityMocks.onAuthStateChange,
  reauthenticate: identityMocks.reauthenticate,
  requestMfa: identityMocks.requestMfa,
}));
vi.mock("../../src/app/features/orders/api", () => ({
  listAdminOrders: orderApiMocks.listAdminOrders,
  getAdminOrder: orderApiMocks.getAdminOrder,
  updateAdminOrder: orderApiMocks.updateAdminOrder,
}));

import { OrderCustomizationSummary } from "../../src/app/features/orders/OrderCustomizationSummary";
import { PlatformOrderManagementPage } from "../../src/app/components/PlatformOrderManagementPage";
import { AfterSalesOperationsPage } from "../../src/app/features/after-sales/AfterSalesOperationsPage";
import {
  AfterSalesQueueSection,
  resolveAfterSalePaymentChannel,
} from "../../src/app/features/after-sales/AfterSalesQueueSection";
import { RefundInventoryOperationsSection } from "../../src/app/features/after-sales/AfterSalesOperationsSections";
import { normalizeOperationCommand } from "../../src/app/features/after-sales/operationsContract";
import type { AfterSaleRequest, RefundInventoryEffectDetail } from "../../src/app/features/after-sales/types";
import type { ApiOrder } from "../../src/app/features/orders/types";
import type { AuthSession } from "../../src/app/services/identity";

const ORDER_ID = "d1000000-0000-4000-8000-000000000001";
const ITEM_ID = "d1000000-0000-4000-8000-000000000002";
const USER_ID = "d1000000-0000-4000-8000-000000000003";
const STORE_ID = "d1000000-0000-4000-8000-000000000004";
const VERSION_ID = "d1000000-0000-4000-8000-000000000005";
const FULFILLMENT_ID = "d1000000-0000-4000-8000-000000000006";
const AFTER_SALE_ID = "d1000000-0000-4000-8000-000000000007";
const AFTER_SALE_ID_2 = "d1000000-0000-4000-8000-000000000008";
const REFUND_ID = "d1000000-0000-4000-8000-000000000009";
const ADMIN_USER_ID = "d1000000-0000-4000-8000-000000000077";
const MERCHANT_USER_ID = "d1000000-0000-4000-8000-000000000088";
const STORAGE_ID = `s3-v1:${"b".repeat(64)}`;
const IMAGE_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const IMAGE_SHA = createHash("sha256").update(IMAGE_BYTES).digest("hex");

function makePlatformPrincipal(overrides: Partial<IdentityPrincipal> = {}): IdentityPrincipal {
  const issuer = "https://platform.example.invalid";
  const subject = "platform-ops-sub-1";
  return {
    accountDomain: "platform",
    accountId: managementAccountId("platform", issuer, subject),
    subject,
    issuer,
    email: "ops@juxiang.invalid",
    displayName: "平台订单运营",
    avatarUrl: null,
    role: "admin",
    assuranceLevel: "aal2",
    authenticationMethods: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }],
    ...overrides,
  };
}

function makeDeliveryFixture() {
  const sourceSha256 = "a".repeat(64);
  const copy = captureDesignerDeliveryCopy({
    userId: USER_ID,
    designVersionId: VERSION_ID,
    sourceSha256,
    storageIdentity: STORAGE_ID,
    sha256: IMAGE_SHA,
    byteLength: IMAGE_BYTES.byteLength,
    contentType: "image/png",
  });
  const snapshotJson = JSON.stringify({
    orderId: ORDER_ID,
    orderItemId: ITEM_ID,
    copy,
    quote: {
      storeId: STORE_ID,
      designVersionId: VERSION_ID,
      sourceSha256,
      basePriceMinor: 19900,
      customizationFeeMinor: 5000,
      rules: { mode: "realtime" },
      realtimeBreakdown: [
        { label: "烫金工艺", amountMinor: 3000 },
        { label: "图案尺寸（中）", amountMinor: 2000 },
      ],
    },
    source: {
      generationId: "d1000000-0000-4000-8000-000000000010",
      briefJson: JSON.stringify({
        style: "极简国潮",
        colors: ["深海蓝", "暖金"],
      }),
    },
  });
  const snapshotSha256 = createHash("sha256").update(snapshotJson).digest("hex");
  return {
    row: {
      order_id: ORDER_ID,
      order_item_id: ITEM_ID,
      user_id: USER_ID,
      design_version_id: VERSION_ID,
      store_id: STORE_ID,
      snapshot_json: snapshotJson,
      snapshot_sha256: snapshotSha256,
    },
    snapshotJson,
  };
}

function makeAfterSale(overrides: Partial<AfterSaleRequest> = {}): AfterSaleRequest {
  return {
    id: AFTER_SALE_ID,
    request_no: "AS202612310001",
    order_id: ORDER_ID,
    order_no: "OD202612310001",
    fulfillment_id: FULFILLMENT_ID,
    request_type: "return_refund",
    status: "pending_platform",
    reason: "图案尺寸与预期略有差异",
    reason_code: "not_as_described",
    requested_amount: 249,
    approved_amount: null,
    version: 1,
    created_at: "2026-12-31T01:00:00.000Z",
    updated_at: "2026-12-31T01:00:00.000Z",
    response_due_at: null,
    store_name: "星光定制工坊",
    fulfillment_status: "shipped",
    buyer_name: "买家林夕",
    product_name: "重磅纯棉定制卫衣",
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  identityMocks.getCurrentSession.mockReset();
  identityMocks.onAuthStateChange.mockReset();
  identityMocks.onAuthStateChange.mockReturnValue(() => undefined);
  orderApiMocks.listAdminOrders.mockReset();
  orderApiMocks.getAdminOrder.mockReset();
  orderApiMocks.updateAdminOrder.mockReset();
  window.history.replaceState({}, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Backend alignment: customization summary, platform design preview, and refund_provider", () => {
  it("projects locked real craft, plain-Chinese brief summary, and pricing breakdown without raw UUIDs/JSON", () => {
    const fixture = makeDeliveryFixture();
    const summary = buildOrderItemCustomizationSummary({
      deliverySnapshot: fixture.snapshotJson,
      generationSnapshot: {
        command: {
          input: {
            designer_origin: {
              resolved_process: "手工烫金压印",
              brief: {
                style: "新中式极简",
                colors: ["墨黑", "鎏金", VERSION_ID],
                personalization: ["刻字：JUXIANG 2026"],
                designElements: [
                  "工艺：普通印刷",
                  "图案：山海纹样 12×12cm",
                  "位置：前胸居中",
                  "字体：宋体",
                ],
              },
            },
          },
        },
      },
      hasConfirmedDesign: true,
    });

    expect(summary).toEqual({
      resolved_process: "手工烫金压印",
      brief_summary: {
        motif: "山海纹样 12×12cm",
        lettering: "JUXIANG 2026",
        font: "宋体",
        position: "前胸居中",
        style: "新中式极简",
        colors: "墨黑、鎏金",
      },
      pricing_breakdown: {
        base_price_minor: 19900,
        customization_fee_minor: 5000,
        mode: "realtime",
        realtime_breakdown: [
          { label: "烫金工艺", amount_minor: 3000 },
          { label: "图案尺寸（中）", amount_minor: 2000 },
        ],
      },
      has_confirmed_design: true,
    });
    expect(JSON.stringify(summary)).not.toContain(VERSION_ID);
  });

  it("requires a bound AAL2 principal and rechecks the restricted permission after reading", async () => {
    const fixture = makeDeliveryFixture();
    const read = vi.fn(async () => IMAGE_BYTES);
    const db: Database = { query: vi.fn(), run: vi.fn(), health: vi.fn(), close: vi.fn() };
    const service = createDesignerMerchantDeliveryService(db, { storageIdentity: STORAGE_ID, read });
    const lookup = vi.fn(async () => fixture.row);
    const signal = new AbortController().signal;
    await expect(service.readPlatform(makePlatformPrincipal({ assuranceLevel: "aal1" }), ITEM_ID, signal, lookup))
      .rejects.toMatchObject({ code: "AAL2_REQUIRED" });
    await expect(service.readPlatform(makePlatformPrincipal({ accountDomain: "store" }), ITEM_ID, signal, lookup)).rejects.toThrow();
    await expect(service.readPlatform(makePlatformPrincipal({ subject: "different" }), ITEM_ID, signal, lookup)).rejects.toThrow();
    expect(lookup).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    lookup.mockResolvedValueOnce(fixture.row).mockRejectedValueOnce(new Error("revoked"));
    await expect(service.readPlatform(makePlatformPrincipal(), ITEM_ID, signal, lookup)).rejects.toThrow("revoked");
    expect(read).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(2);
    await expect(service.readPlatform(makePlatformPrincipal(), ITEM_ID, signal, lookup)).resolves.toMatchObject({bytes:IMAGE_BYTES});
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(db.query).not.toHaveBeenCalled();
  });

  it("serves GET /api/admin/order-items/:id/design-content only to AAL2 platform admins with orders/after_sales read permission", async () => {
    const fixture = makeDeliveryFixture();
    let roles: string[] = ["order_operator"];
    const database = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("platform_admin_role_assignments")) {
          return { rows: roles.map(role => ({ role })), rowCount: roles.length };
        }
        if (sql.includes("from designer_order_deliveries")) {
          return { rows: [fixture.row], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      run: vi.fn(),
      health: vi.fn(),
      close: vi.fn(),
    } as unknown as Database;

    const readBytes = vi.fn(async () => IMAGE_BYTES);
    const service = createDesignerMerchantDeliveryService(database, {
      storageIdentity: STORAGE_ID,
      read: readBytes,
    });

    let activePrincipal: IdentityPrincipal = makePlatformPrincipal();
    const route = createDesignerMerchantDeliveryRoutes({
      authenticate: async () => activePrincipal,
      read: (principal, itemId, signal) => service.read(principal, itemId, signal),
    });

    const server = createServer((req, res) => {
      void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => {
        if (!handled) {
          res.statusCode = 404;
          res.end();
        }
      });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // 1. Authorized AAL2 order_operator -> 200 private binary image
      const ok = await fetch(`${origin}/api/admin/order-items/${ITEM_ID}/design-content`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("cache-control")).toBe("private, no-store");
      expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
      expect(ok.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await ok.arrayBuffer())).toEqual(IMAGE_BYTES);

      // 2. Platform admin cannot access merchant route -> 404
      const wrongRoute = await fetch(`${origin}/api/merchant/order-items/${ITEM_ID}/design-content`);
      expect(wrongRoute.status).toBe(404);

      // 3. Platform admin without orders/after_sales read permission (finance_operator) -> 403
      roles = ["finance_operator"];
      const noPerm = await fetch(`${origin}/api/admin/order-items/${ITEM_ID}/design-content`);
      expect(noPerm.status).toBe(403);
      expect(await noPerm.json()).toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });

      // 4. Platform admin with AAL1 -> 403 AAL2_REQUIRED
      roles = ["auditor"];
      activePrincipal = makePlatformPrincipal({ assuranceLevel: "aal1" });
      const weakAal = await fetch(`${origin}/api/admin/order-items/${ITEM_ID}/design-content`);
      expect(weakAal.status).toBe(403);
      expect(await weakAal.json()).toMatchObject({ code: "AAL2_REQUIRED" });

      // 5. Store account hitting admin route -> 403
      activePrincipal = {
        ...makePlatformPrincipal(),
        accountDomain: "store",
        role: "merchant",
      };
      const storeDenied = await fetch(`${origin}/api/admin/order-items/${ITEM_ID}/design-content`);
      expect(storeDenied.status).toBe(403);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
    }
  });

  it("exposes refund_provider on publicAfterSaleRequest from payment_refunds or payment_provider", () => {
    const base = {
      id: AFTER_SALE_ID,
      request_no: "AS202612310010",
      order_id: ORDER_ID,
      fulfillment_id: FULFILLMENT_ID,
      request_type: "refund_only" as const,
      status: "refund_failed" as const,
      requested_amount: 88,
      approved_amount: 88,
      version: "2",
      created_at: "2026-12-31T00:00:00.000Z",
      updated_at: "2026-12-31T00:01:00.000Z",
    };

    expect(publicAfterSaleRequest({ ...base, payment_refunds: [{ provider: "wechatpay" }] }).refund_provider).toBe("wechatpay");
    expect(publicAfterSaleRequest({ ...base, payment_provider: "alipay" }).refund_provider).toBe("alipay");
    expect(publicAfterSaleRequest({ ...base, payment_refunds: [], payment_provider: "wxpay" }).refund_provider).toBe("wechatpay");
    expect(publicAfterSaleRequest(base).refund_provider).toBeNull();
  });
});

describe("Frontend alignment: OrderCustomizationSummary & PlatformOrderManagementPage", () => {
  it("renders locked craft, brief summary, pricing split, and platform design preview via /api/admin/order-items/:id/design-content", async () => {
    window.history.replaceState({}, "", "/manage/platform/orders");
    const adminSession: AuthSession = {
      access_token: "synthetic-platform-token",
      assuranceLevel: "aal2",
      authenticationMethods: ["otp"],
      user: { id: ADMIN_USER_ID, app_metadata: { role: "admin" }, user_metadata: {} },
    };
    identityMocks.getCurrentSession.mockResolvedValue(adminSession);
    vi.stubGlobal("URL", Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:platform-design-preview"),
      revokeObjectURL: vi.fn(),
    }));
    const fetcher = vi.fn().mockResolvedValue(
      new Response(IMAGE_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/png", "Content-Length": String(IMAGE_BYTES.byteLength) },
      }),
    );
    vi.stubGlobal("fetch", fetcher);

    render(
      <OrderCustomizationSummary
        role="platform"
        eligible
        item={{
          id: ITEM_ID,
          product_name: "重磅纯棉卫衣",
          variant_name: "极夜黑 / L",
          customization: { designer_purchase: { designVersionId: VERSION_ID } },
          customization_summary: {
            resolved_process: "手工烫金压印",
            brief_summary: {
              motif: "山海纹样 12×12cm",
              lettering: "JUXIANG",
              position: "前胸居中",
              style: "新中式",
              colors: "墨黑、鎏金",
            },
            pricing_breakdown: {
              base_price_minor: 19900,
              customization_fee_minor: 5000,
              mode: "realtime",
              realtime_breakdown: [
                { label: "烫金工艺", amount_minor: 3000 },
                { label: "图案尺寸（中）", amount_minor: 2000 },
              ],
            },
            has_confirmed_design: true,
          },
        }}
      />,
    );

    expect(screen.getByText("锁定工艺：手工烫金压印")).toBeInTheDocument();
    expect(screen.getByText("山海纹样 12×12cm")).toBeInTheDocument();
    expect(screen.getByText("JUXIANG")).toBeInTheDocument();
    expect(screen.getByText("前胸居中")).toBeInTheDocument();
    expect(screen.getByText("基础价 ¥199.00")).toBeInTheDocument();
    expect(screen.getByText("定制费 ¥50.00")).toBeInTheDocument();
    expect(screen.getByText(/烫金工艺 \+¥30\.00/)).toBeInTheDocument();

    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledWith(
        expect.stringContaining(`/api/admin/order-items/${ITEM_ID}/design-content`),
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({
            Authorization: "Bearer synthetic-platform-token",
            "X-IDO-Identity-Scope": "platform",
          }),
        }),
      );
    });
    expect(await screen.findByRole("button", { name: /放大预览重磅纯棉卫衣定制确认图/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /下载重磅纯棉卫衣的生产图/ })).toBeNull();
  });

  it("reads ?order= URL deep-link, renders OrderCustomizationSummary & cross-links, and uses juxiang CSV filename", async () => {
    window.history.replaceState({}, "", "/manage/platform/orders?order=OD202612310001");
    identityMocks.getCurrentSession.mockResolvedValue({
      access_token: "synthetic-platform-token",
      assuranceLevel: "aal2",
      authenticationMethods: ["otp"],
      user: { id: ADMIN_USER_ID, app_metadata: { role: "admin" }, user_metadata: {} },
    });
    vi.stubGlobal("URL", Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:platform-preview"),
      revokeObjectURL: vi.fn(),
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(IMAGE_BYTES, {
          status: 200,
          headers: { "Content-Type": "image/png", "Content-Length": String(IMAGE_BYTES.byteLength) },
        }),
      ),
    );

    const detailOrder: ApiOrder & { order_items: Array<ApiOrder["order_items"][number] & { customization_summary?: unknown }> } = {
      id: ORDER_ID,
      order_no: "OD202612310001",
      status: "paid",
      payment_status: "paid",
      subtotal: 249,
      shipping_fee: 0,
      discount: 0,
      total: 249,
      currency: "CNY",
      created_at: "2026-12-31T01:00:00.000Z",
      order_items: [
        {
          id: ITEM_ID,
          product_name: "重磅纯棉定制卫衣",
          variant_name: "极夜黑 / L",
          unit_price: 249,
          quantity: 1,
          line_total: 249,
          customization: { designer_purchase: { designVersionId: VERSION_ID } },
          customization_summary: {
            resolved_process: "刺绣精工",
            brief_summary: { motif: "飞鹤纹", position: "左胸" },
            pricing_breakdown: { base_price_minor: 19900, customization_fee_minor: 5000, mode: "fixed" },
            has_confirmed_design: true,
          },
        },
      ],
      order_fulfillments: [
        {
          id: FULFILLMENT_ID,
          order_id: ORDER_ID,
          store_id: STORE_ID,
          store_name: "星光定制工坊",
          status: "paid",
          subtotal: 249,
          created_at: "2026-12-31T01:00:00.000Z",
        },
      ],
    };

    orderApiMocks.listAdminOrders.mockResolvedValue({
      items: [
        {
          id: ORDER_ID,
          order_no: "OD202612310001",
          status: "paid",
          payment_status: "paid",
          total: 249,
          currency: "CNY",
          item_count: 1,
          fulfillment_count: 1,
          first_item_name: "重磅纯棉定制卫衣",
          store_names: "星光定制工坊",
          buyer_name: "买家林夕",
          has_customization: true,
          open_after_sale_status: "pending_platform",
          created_at: "2026-12-31T01:00:00.000Z",
          updated_at: "2026-12-31T01:00:00.000Z",
        },
      ],
      next_cursor: null,
      has_more: false,
      counts: { all: 1, paid: 1 },
    });
    orderApiMocks.getAdminOrder.mockResolvedValue(detailOrder);

    render(
      <MemoryRouter initialEntries={["/manage/platform/orders?order=OD202612310001"]}>
        <PlatformOrderManagementPage onBack={() => undefined} layout="console" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(orderApiMocks.listAdminOrders).toHaveBeenCalledWith("all", expect.objectContaining({ q: "OD202612310001" }));
    });
    expect(await screen.findByText("锁定工艺：刺绣精工")).toBeInTheDocument();
    expect(screen.getByText("飞鹤纹")).toBeInTheDocument();
    expect(screen.getByText("基础价 ¥199.00")).toBeInTheDocument();

    const storeLinks = screen.getAllByRole("link", { name: "星光定制工坊" });
    expect(storeLinks.length).toBeGreaterThanOrEqual(2);
    expect(storeLinks[0]).toHaveAttribute("href", `/manage/platform/stores?q=${encodeURIComponent("星光定制工坊")}`);

    expect(screen.getByRole("link", { name: "售后中" })).toHaveAttribute(
      "href",
      "/manage/platform/after-sales?order=OD202612310001",
    );
    expect(screen.getByRole("button", { name: "查看平台订单筛选说明" })).toBeInTheDocument();

    let downloadedName = "";
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download;
    });
    fireEvent.click(screen.getByRole("button", { name: /导出当前页/ }));
    expect(clickSpy).toHaveBeenCalledOnce();
    expect(downloadedName).toMatch(/^juxiang-platform-orders-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

describe("Frontend alignment: After-Sales P0 privacy fix, P1 forms, refund channel, deep-links, and labels", () => {
  it("P0: auto-selects merchant_platform when latest thread message is merchant_platform and sends merchant reply privately", async () => {
    const merchantSession: AuthSession = {
      access_token: "synthetic-store-token",
      assuranceLevel: "aal1",
      authenticationMethods: ["pwd"],
      user: { id: MERCHANT_USER_ID, app_metadata: { role: "merchant" }, user_metadata: {} },
    };
    identityMocks.getCurrentSession.mockResolvedValue(merchantSession);

    const item = makeAfterSale({ status: "pending_merchant" });
    const postedBodies: Record<string, unknown>[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, "https://example.test").pathname;
      if (path.endsWith("/after-sales")) {
        return new Response(JSON.stringify({ items: [item], next_cursor: null }));
      }
      if (path.endsWith(`/after-sales/${item.id}`)) {
        return new Response(JSON.stringify(item));
      }
      if (path.endsWith("/evidence")) {
        return new Response(JSON.stringify([]));
      }
      if (path.endsWith("/messages") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        postedBodies.push(body);
        return new Response(
          JSON.stringify({
            id: "d1000000-0000-4000-8000-000000000099",
            request_id: item.id,
            sender_role: "merchant",
            audience: body.audience,
            body: body.body,
            attachments: [],
            created_at: "2026-12-31T02:00:00.000Z",
          }),
          { status: 201 },
        );
      }
      if (path.endsWith("/messages")) {
        // The buyer joined after the merchant started composing a private note.
        if (postedBodies.length === 0 && fetcher.mock.calls.filter(([url]) => String(url).includes("/messages")).length > 1) {
          return new Response(JSON.stringify({items:[], next_cursor:null}));
        }
        // Backend returns newest-first: latest message is platform -> merchant_platform
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "d1000000-0000-4000-8000-000000000022",
                request_id: item.id,
                sender_role: "platform",
                audience: "merchant_platform",
                body: "请核对出厂质检单，先内部同步给我",
                attachments: [],
                created_at: "2026-12-31T01:30:00.000Z",
              },
              {
                id: "d1000000-0000-4000-8000-000000000021",
                request_id: item.id,
                sender_role: "consumer",
                audience: "participants",
                body: "希望尽快处理",
                attachments: [],
                created_at: "2026-12-31T01:10:00.000Z",
              },
            ],
            next_cursor: null,
          }),
        );
      }
      return new Response(JSON.stringify({}));
    });
    vi.stubGlobal("fetch", fetcher);

    render(<AfterSalesOperationsPage role="merchant" onBack={() => undefined} layout="console" />);
    fireEvent.click(await screen.findByRole("button", { name: "查看当前详情" }));
    fireEvent.click(await screen.findByRole("button", { name: /举证图片与售后工单留言/ }));

    expect(await screen.findByText("请核对出厂质检单，先内部同步给我")).toBeInTheDocument();
    // Both message badges render unmistakably
    expect(screen.getAllByText("仅商平可见").length).toBeGreaterThanOrEqual(2); // message + composer badge
    expect(screen.getByText("买家可见")).toBeInTheDocument();
    // Merchant sees exactly 2 audience options and merchant_platform is auto-selected
    const privateBtn = screen.getByRole("button", { name: "仅商平协同（买家不可见）" });
    const publicBtn = screen.getByRole("button", { name: "发送给买家与平台" });
    expect(privateBtn).toHaveAttribute("aria-pressed", "true");
    expect(publicBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "平台内部备注" })).toBeNull();

    // Sending without touching selector keeps it strictly merchant_platform (never leaks to buyer!)
    fireEvent.change(screen.getByRole("textbox", { name: "工单留言内容" }), {
      target: { value: "已核对工厂出货照片，仅商平同步" },
    });
    fireEvent.click(publicBtn);
    expect(screen.getByRole("textbox", { name: "工单留言内容" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    fireEvent.click(privateBtn);
    fireEvent.click(screen.getByRole("button", { name: /举证图片与售后工单留言/ }));
    fireEvent.click(screen.getByRole("button", { name: /举证图片与售后工单留言/ }));
    expect(await screen.findByRole("textbox", {name:"工单留言内容"})).toHaveValue("已核对工厂出货照片，仅商平同步");
    expect(screen.getByRole("button", {name:"仅商平协同（买家不可见）"})).toHaveAttribute("aria-pressed","true");
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => expect(postedBodies).toHaveLength(1));
    expect(postedBodies[0]).toMatchObject({
      audience: "merchant_platform",
      body: "已核对工厂出货照片，仅商平同步",
    });

    // The reopened drawer has new DOM nodes.
    const reopenedPublic = screen.getByRole("button", { name: "发送给买家与平台" });
    fireEvent.click(reopenedPublic);
    expect(reopenedPublic).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByRole("textbox", { name: "工单留言内容" }), {
      target: { value: "您好，我们正在核实中" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => expect(postedBodies).toHaveLength(2));
    expect(postedBodies[1]).toMatchObject({
      audience: "participants",
      body: "您好，我们正在核实中",
    });
  });

  it("P1: supports returnAddress on platform approve of return_refund, and omits refund amount on exchange/reship", async () => {
    // 1. Contract check for exchange & reship
    const exchangeRow = makeAfterSale({ request_type: "exchange", status: "pending_platform" });
    const reshipRow = makeAfterSale({ request_type: "reship", status: "pending_platform" });
    expect(
      normalizeOperationCommand("platform", exchangeRow, {
        action: "approve",
        note: "同意买家换货申请",
        approvedAmount: "",
        carrier: "",
        trackingNo: "",
      }),
    ).toEqual({
      action: "approve",
      note: "同意买家换货申请",
      approvedAmount: null,
      evidence: {},
      logistics: {},
    });
    expect(
      normalizeOperationCommand("platform", reshipRow, {
        action: "approve",
        note: "同意商家补发配件",
        approvedAmount: "",
        carrier: "",
        trackingNo: "",
      }).approvedAmount,
    ).toBeNull();

    // 2. UI check for platform approve on exchange (no refund amount input)
    const submitExchange = vi.fn().mockResolvedValue(undefined);
    const exchangeState = {
      queue: {
        items: [exchangeRow],
        nextCursor: null,
        cursor: null,
        history: [],
        loading: false,
        pageBusy: false,
        error: "",
        pageError: "",
        selected: exchangeRow,
        action: "approve" as const,
        detailBusy: false,
        detailError: "",
        busy: false,
        intent: null,
        notice: "",
        revision: 1,
        reasonCode: null,
        reauthRequired: false,
      },
      controller: {
        submit: submitExchange,
        getSnapshot: () => ({ detailError: "" }),
        close: vi.fn(),
        review: vi.fn(),
        refresh: vi.fn(),
        next: vi.fn(),
        previous: vi.fn(),
        filterReason: vi.fn(),
        retry: vi.fn(),
        subscribe: vi.fn(),
      },
      queueLocked: false,
    };

    const { unmount } = render(
      <AfterSalesQueueSection role="platform" state={exchangeState as never} />,
    );
    expect(screen.getByText(/换货 \/ 补发不产生退款金额/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /核准金额/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: /处理说明/ }), {
      target: { value: "核实质量问题，批准换货" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "售后处理确认" }));
    await waitFor(() => expect(submitExchange).toHaveBeenCalledOnce());
    expect(submitExchange).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "approve",
        note: "核实质量问题，批准换货",
        approvedAmount: "",
      }),
    );
    unmount();

    // 3. UI check for platform approve on return_refund without return_address
    const returnRefundRow = makeAfterSale({
      request_type: "return_refund",
      status: "pending_platform",
      return_address: null,
    });
    const submitReturn = vi.fn().mockResolvedValue(undefined);
    const returnState = {
      ...exchangeState,
      queue: {
        ...exchangeState.queue,
        items: [returnRefundRow],
        selected: returnRefundRow,
        action: "approve" as const,
      },
      controller: { ...exchangeState.controller, submit: submitReturn },
    };

    render(<AfterSalesQueueSection role="platform" state={returnState as never} />);
    expect(screen.getByText(/退货收件地址/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "收件人" }), { target: { value: "仓库张师傅" } });
    fireEvent.change(screen.getByRole("textbox", { name: "联系电话" }), { target: { value: "13800138000" } });
    fireEvent.change(screen.getByRole("textbox", { name: "详细退货地址" }), {
      target: { value: "深圳市南山区科技园 B 座 808" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /处理说明/ }), {
      target: { value: "平台裁决支持退货退款" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /核准金额/ }), { target: { value: "249" } });
    fireEvent.submit(screen.getByRole("form", { name: "售后处理确认" }));

    await waitFor(() => expect(submitReturn).toHaveBeenCalledOnce());
    expect(submitReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "approve",
        approvedAmount: "249",
        returnAddress: expect.objectContaining({
          recipient: "仓库张师傅",
          phone: "13800138000",
          detail: "深圳市南山区科技园 B 座 808",
        }),
      }),
    );
  });

  it("P1: supports ?bucket=pending and ?order= deep-links, clickable order/store links, refund channel routing, and Chinese inventory labels", () => {
    const failedWechat = makeAfterSale({
      id: AFTER_SALE_ID,
      request_no: "AS202612310011",
      order_no: "OD202612310011",
      status: "refund_failed",
      refund_provider: "wechatpay",
    });
    const resolvedOther = makeAfterSale({
      id: AFTER_SALE_ID_2,
      request_no: "AS202612310012",
      order_no: "OD202612310012",
      status: "resolved",
      store_name: "另一家工坊",
    });
    expect(resolveAfterSalePaymentChannel(failedWechat)).toBe("wechatpay");

    const openRefundChannel = vi.fn();
    const queueState = {
      queue: {
        items: [failedWechat, resolvedOther],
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
        revision: 1,
        reasonCode: null,
        reauthRequired: false,
      },
      controller: {
        review: vi.fn(),
        refresh: vi.fn(),
        next: vi.fn(),
        previous: vi.fn(),
        filterReason: vi.fn(),
        close: vi.fn(),
        submit: vi.fn(),
        retry: vi.fn(),
        subscribe: vi.fn(),
        getSnapshot: vi.fn(),
      },
      queueLocked: false,
    };

    const { unmount } = render(
      <MemoryRouter initialEntries={["/manage/platform/after-sales?bucket=pending&order=OD202612310011"]}>
        <AfterSalesQueueSection
          role="platform"
          state={queueState as never}
          onOpenRefundChannel={openRefundChannel}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("AS202612310011")).toBeInTheDocument();
    expect(screen.queryByText("AS202612310012")).toBeNull();
    expect(screen.getByText("订单筛选：OD202612310011")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /待平台介入/ })).toHaveAttribute("aria-selected", "true");

    expect(screen.getByRole("link", { name: "OD202612310011" })).toHaveAttribute(
      "href",
      "/manage/platform/orders?q=OD202612310011",
    );
    expect(screen.getByRole("link", { name: "星光定制工坊" })).toHaveAttribute(
      "href",
      `/manage/platform/stores?q=${encodeURIComponent("星光定制工坊")}`,
    );

    const wxBtn = screen.getByRole("button", { name: "前往微信退款核查 →" });
    fireEvent.click(wxBtn);
    expect(openRefundChannel).toHaveBeenCalledWith("wechatpay", failedWechat);
    unmount();

    // Verify AfterSalesOperationsSections Chinese translations (no raw English refundStatus / fulfillmentStatus / Provider 事件)
    const detail: RefundInventoryEffectDetail = {
      refundId: REFUND_ID,
      afterSaleId: AFTER_SALE_ID,
      requestNo: "AS202612310011",
      orderId: ORDER_ID,
      orderNo: "OD202612310011",
      fulfillmentId: FULFILLMENT_ID,
      storeId: STORE_ID,
      storeName: "星光定制工坊",
      orderItemId: null,
      requestType: "return_refund",
      inventoryAction: "restore_returned",
      decisionReason: "inventory_restored",
      outcome: "restored",
      remediationStatus: "not_applicable",
      compensationAttemptCount: 0,
      latestCompensationId: null,
      latestCompensationStatus: null,
      latestRemediationAt: null,
      pendingAgeMinutes: null,
      expectedItemCount: 1,
      targetItemCount: 1,
      restoredItemCount: 1,
      restoredQuantity: 1,
      movementCount: 1,
      providerEventId: "evt_wx_20261231",
      createdAt: "2026-12-31T01:00:00.000Z",
      refundStatus: "succeeded",
      refundAmount: 249,
      currency: "CNY",
      paymentStatus: "refunded",
      afterSaleStatus: "refund_confirmed",
      fulfillmentStatus: "shipped",
      orderStatus: "refunded",
      itemAuthorityBound: false,
      inventoryScopeFingerprint: null,
      inventoryScopeItems: [],
      inventoryCompensations: [],
    };
    const invState = {
      inventoryLoading: false,
      inventoryError: "",
      summary: {
        windowDays: 30,
        pendingSlaMinutes: 60,
        windowStartedAt: "2026-12-01T00:00:00.000Z",
        asOf: "2026-12-31T01:00:00.000Z",
        totalEffects: 1,
        restoredEffects: 1,
        noActionEffects: 0,
        reconciliationEffects: 0,
        remediationUnrequestedEffects: 0,
        remediationPendingEffects: 0,
        remediationApprovedEffects: 0,
        remediationRetryableEffects: 0,
        remediationBlockedEffects: 0,
        overduePendingEffects: 0,
        restoredQuantity: 1,
        oldestReconciliationAt: null,
        oldestPendingAt: null,
      },
      effects: [detail],
      effectPage: 1,
      effectCursor: null,
      canLoadPreviousEffects: false,
      outcome: "restored" as const,
      remediation: "all" as const,
      pendingSlaMinutes: 60,
      inventoryPageBusy: false,
      inventoryPageError: "",
      inventoryLocked: false,
      refreshInventory: vi.fn(),
      selectOutcome: vi.fn(),
      selectRemediation: vi.fn(),
      selectPendingSlaMinutes: vi.fn(),
      loadMoreEffects: vi.fn(),
      loadPreviousEffects: vi.fn(),
      detail,
      detailBusy: false,
      detailError: "",
      openDetail: vi.fn(),
      closeDetail: vi.fn(),
      compensationIntent: null,
      compensationNotice: "",
      compensationBusy: false,
      compensationError: "",
      inventoryCanManage: false,
      inventoryActorId: "admin-1",
      inventoryController: { retry: vi.fn() },
      createCompensation: vi.fn(),
      reviewCompensation: vi.fn(),
    };

    render(
      <MemoryRouter>
        <RefundInventoryOperationsSection state={invState as never} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/退款成功 · CNY 249\.00/)).toBeInTheDocument();
    expect(screen.getByText("已发货")).toBeInTheDocument();
    expect(screen.getByText(/渠道事件编号：/)).toBeInTheDocument();
    expect(screen.queryByText(/Provider 事件：/)).toBeNull();
  });
});
