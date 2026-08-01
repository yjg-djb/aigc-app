import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConsumerAfterSalesPanel } from "../../src/app/components/ConsumerAfterSalesPanel";
import { MerchantAfterSalesPage } from "../../src/app/components/MerchantAfterSalesPage";
import { PlatformAfterSalesPage } from "../../src/app/components/PlatformAfterSalesPage";
import type { ApiAfterSaleRequest, MerchantStore } from "../../src/app/services/api";

const api = vi.hoisted(() => ({
  createAfterSaleRequest:vi.fn(),
  listAdminAfterSales:vi.fn(),
  listAfterSales:vi.fn(),
  listMerchantAfterSales:vi.fn(),
  updateAdminAfterSale:vi.fn(),
  updateConsumerAfterSale:vi.fn(),
  updateMerchantAfterSale:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...api,
}));

const store: MerchantStore = {
  id:"11111111-1111-4111-8111-111111111111",
  name:"IDO LAB",
  slug:"ido-lab",
  store_type:"merchant",
  status:"active",
};

const request: ApiAfterSaleRequest = {
  id:"22222222-2222-4222-8222-222222222222",
  request_no:"AS202607280001",
  order_id:"33333333-3333-4333-8333-333333333333",
  fulfillment_id:"44444444-4444-4444-8444-444444444444",
  user_id:"55555555-5555-4555-8555-555555555555",
  store_id:store.id,
  request_type:"refund_only",
  status:"pending_merchant",
  reason_code:"other",
  reason:"商品制作信息与确认内容不一致",
  requested_amount:699,
  version:1,
  created_at:"2026-07-28T10:00:00.000Z",
  updated_at:"2026-07-28T10:00:00.000Z",
  orders:{ order_no:"OD202607280001", status:"processing" },
  order_fulfillments:{ store_name:"IDO LAB", status:"processing", subtotal:699 },
  after_sale_events:[{
    id:"66666666-6666-4666-8666-666666666666",
    request_id:"22222222-2222-4222-8222-222222222222",
    actor_role:"consumer",
    action:"create",
    to_status:"pending_merchant",
    note:"商品制作信息与确认内容不一致",
    created_at:"2026-07-28T10:00:00.000Z",
  }],
};

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("after-sale role pages", () => {
  it("lets a consumer create a store-scoped request from order detail", async () => {
    api.listAfterSales.mockResolvedValue([]);
    api.createAfterSaleRequest.mockResolvedValue(request);
    render(<ConsumerAfterSalesPanel order={{
      id:"#OD202607280001",
      remoteId:request.order_id,
      title:"解构短夹克",
      status:"制作中",
      step:2,
      date:"2026/7/28",
      delivery:"制作中",
      price:"¥699",
      material:"定制商品",
      size:"1 件",
      tracking:"待更新",
      itemIds:[],
      img:"/test.webp",
      fulfillments:[{
        id:request.fulfillment_id,
        storeId:store.id,
        storeName:store.name,
        status:"生产中",
        statusCode:"processing",
        subtotal:699,
      }],
    }} />);

    await screen.findByText("当前没有售后申请。申请后可在这里查看商家处理、平台复核与实际退款确认。");
    fireEvent.click(screen.getByRole("button", { name:"申请售后" }));
    fireEvent.change(screen.getByPlaceholderText("请说明问题、期望处理方式（至少 4 个字）"), { target:{ value:"商品制作信息不一致" } });
    fireEvent.click(screen.getByRole("button", { name:"提交申请" }));

    await waitFor(() => expect(api.createAfterSaleRequest).toHaveBeenCalledWith(expect.objectContaining({
      fulfillmentId:request.fulfillment_id,
      requestType:"cancel_refund",
      reason:"商品制作信息不一致",
      idempotencyKey:expect.any(String),
    })));
  });

  it("lets the merchant accept a monetary request but only sends it to platform review", async () => {
    api.listMerchantAfterSales.mockResolvedValue([request]);
    api.updateMerchantAfterSale.mockResolvedValue({ ...request, status:"pending_platform" });
    render(<MerchantAfterSalesPage store={store} onBack={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name:new RegExp(request.request_no) }));
    fireEvent.click(screen.getByRole("button", { name:"同意申请" }));

    await waitFor(() => expect(api.updateMerchantAfterSale).toHaveBeenCalledWith(request.id, expect.objectContaining({
      action:"accept",
      idempotencyKey:expect.any(String),
    })));
  });

  it("separates platform approval from actual refund confirmation", async () => {
    api.listAdminAfterSales.mockResolvedValue([{ ...request, status:"pending_platform", merchant_response:"同意退款" }]);
    api.updateAdminAfterSale.mockResolvedValue({ ...request, status:"approved_pending_refund", approved_amount:699 });
    render(<PlatformAfterSalesPage onBack={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name:new RegExp(request.request_no) }));
    fireEvent.change(screen.getByPlaceholderText("平台裁决依据（至少 4 个字）"), { target:{ value:"凭证完整同意退款" } });
    fireEvent.click(screen.getByRole("button", { name:"批准申请" }));

    await waitFor(() => expect(api.updateAdminAfterSale).toHaveBeenCalledWith(request.id, expect.objectContaining({
      action:"approve",
      approvedAmount:699,
      idempotencyKey:expect.any(String),
    })));
  });

  it("requires a new tracking number before a merchant ships an exchange", async () => {
    const replacement = { ...request, request_type:"exchange" as const, status:"replacement_pending" as const };
    api.listMerchantAfterSales.mockResolvedValue([replacement]);
    api.updateMerchantAfterSale.mockResolvedValue({ ...replacement, status:"replacement_shipped", replacement_tracking_carrier:"顺丰速运", replacement_tracking_no:"SF123456789" });
    render(<MerchantAfterSalesPage store={store} onBack={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name:new RegExp(request.request_no) }));
    fireEvent.change(screen.getByPlaceholderText("物流公司"), { target:{ value:"顺丰速运" } });
    fireEvent.change(screen.getByPlaceholderText("新运单号"), { target:{ value:"SF123456789" } });
    fireEvent.click(screen.getByRole("button", { name:"填写新运单并发货" }));

    await waitFor(() => expect(api.updateMerchantAfterSale).toHaveBeenCalledWith(request.id, expect.objectContaining({
      action:"ship_replacement",
      logistics:{ trackingCarrier:"顺丰速运", trackingNo:"SF123456789" },
      idempotencyKey:expect.any(String),
    })));
  });

  it("records refund processing before allowing a referenced success result", async () => {
    const processing = {
      ...request,
      status:"refund_processing" as const,
      approved_amount:699,
      platform_decision:"凭证完整，同意退款",
      payment_refunds:[{
        id:"77777777-7777-4777-8777-777777777777",
        refund_no:"RF202607290001",
        after_sale_id:request.id,
        order_id:request.order_id,
        provider:"manual",
        amount:699,
        currency:"CNY",
        status:"processing" as const,
        attempt_count:1,
        requested_at:"2026-07-29T10:00:00.000Z",
        updated_at:"2026-07-29T10:00:00.000Z",
      }],
    };
    api.listAdminAfterSales.mockResolvedValue([processing]);
    api.updateAdminAfterSale.mockResolvedValue({ ...processing, status:"refund_confirmed", refund_reference:"RF20260729001" });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<PlatformAfterSalesPage onBack={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name:new RegExp(request.request_no) }));
    expect(screen.getByText("RF202607290001")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("支付渠道流水或退款凭证号（确认成功时必填）"), { target:{ value:"RF20260729001" } });
    fireEvent.change(screen.getByPlaceholderText("渠道结果或失败原因（至少 4 个字）"), { target:{ value:"支付渠道结果已核对" } });
    fireEvent.click(screen.getByRole("button", { name:"凭证核对成功" }));

    await waitFor(() => expect(api.updateAdminAfterSale).toHaveBeenCalledWith(request.id, expect.objectContaining({
      action:"confirm_refund",
      refundReference:"RF20260729001",
      idempotencyKey:expect.any(String),
    })));
  });
});
