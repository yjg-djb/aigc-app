import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MerchantWorkbenchPage } from "../../src/app/components/MerchantWorkbenchPage";
import type { MerchantStore } from "../../src/app/services/api";

const serviceMocks = vi.hoisted(() => ({
  getStoreApplication:vi.fn(),
  getMerchantSettlementReport:vi.fn(),
  listMerchantOrders:vi.fn(),
  listMerchantProducts:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...serviceMocks,
}));

const store: MerchantStore = {
  id:"merchant-workbench-test",
  name:"经营测试店",
  slug:"merchant-workbench-test",
  store_type:"merchant",
  status:"active",
};

const baseProps = {
  onBack:vi.fn(),
  onRefreshCatalog:vi.fn().mockResolvedValue(undefined),
  onRetryStore:vi.fn().mockResolvedValue(undefined),
  onSectionChange:vi.fn(),
  onStoreChanged:vi.fn().mockResolvedValue(undefined),
};

describe("merchant workbench", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.getStoreApplication.mockResolvedValue(null);
    serviceMocks.listMerchantOrders.mockResolvedValue([]);
    serviceMocks.listMerchantProducts.mockResolvedValue([]);
    serviceMocks.getMerchantSettlementReport.mockResolvedValue({
      summary:{ currency:"CNY", gross_sales:1000, commission_fees:80, refunds:0, commission_refunds:0, net_total:920, available_balance:920, pending_balance:0, in_batch_balance:0, paid_total:0, entry_count:2, batch_count:0 },
      refund_provider:{ provider:"manual", mode:"manual", configured:false, message:"尚未接入自动退款渠道" },
      batches:[],
      items:[],
    });
  });

  it("keeps accounts without an approved store behind an explicit boundary", async () => {
    const user = userEvent.setup();
    render(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="ready" presentationDemo />);

    expect(screen.getByRole("heading", { name:"商家工作台" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name:"申请开通店铺" })).toBeInTheDocument();
    expect(screen.queryByTestId("merchant-workbench")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:"查看演示经营台" }));
    expect(screen.getByTestId("merchant-workbench")).toBeInTheDocument();
    expect(screen.getAllByText("IDO LAB 演示店").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("近 7 天")).toBeInTheDocument();
    expect(screen.getByText("¥12,680")).toBeInTheDocument();
  });

  it("loads store-scoped metrics for an active merchant", async () => {
    serviceMocks.listMerchantProducts.mockResolvedValue([
      { id:"product-active", name:"在售商品", category:"服装", resource_type:"product", base_price:100, status:"active", product_variants:[{ id:"variant-low", product_id:"product-active", name:"M", attributes:{}, price:100, stock:3 }] },
      { id:"product-review", name:"审核商品", category:"服装", resource_type:"product", base_price:100, status:"pending_review" },
    ]);
    serviceMocks.listMerchantOrders.mockResolvedValue([]);
    render(<MerchantWorkbenchPage {...baseProps} section="overview" store={store} storeStatus="ready" />);

    expect((await screen.findAllByText("经营测试店")).length).toBeGreaterThanOrEqual(1);
    expect(serviceMocks.listMerchantProducts).toHaveBeenCalledOnce();
    expect(serviceMocks.listMerchantOrders).toHaveBeenCalledOnce();
    expect((await screen.findAllByText("低库存")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("1").length).toBeGreaterThanOrEqual(3);
  });

  it("opens a store-scoped settlement center from the workbench", async () => {
    render(<MerchantWorkbenchPage {...baseProps} section="finance" store={store} storeStatus="ready" />);
    expect(await screen.findByRole("heading", { name:"结算与对账" })).toBeInTheDocument();
    expect(serviceMocks.getMerchantSettlementReport).toHaveBeenCalledOnce();
    expect(screen.getAllByText("¥920.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("退款渠道适配边界")).toBeInTheDocument();
  });

  it("does not expose a stale workbench when store identity is unavailable", async () => {
    const user = userEvent.setup();
    render(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="unavailable" />);

    expect(screen.getByText("店铺身份暂时无法确认")).toBeInTheDocument();
    expect(screen.queryByTestId("merchant-workbench")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"重新确认" }));
    expect(baseProps.onRetryStore).toHaveBeenCalledOnce();
  });

  it("shows pending, rejected and disabled store application boundaries", async () => {
    const application = {
      id:"store-application",
      name:"待审核店铺",
      slug:"pending-store",
      store_type:"merchant" as const,
      status:"pending" as const,
    };
    serviceMocks.getStoreApplication.mockResolvedValue(application);
    const { rerender } = render(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="ready" />);
    expect(await screen.findByRole("heading", { name:"店铺申请审核中" })).toBeInTheDocument();

    serviceMocks.getStoreApplication.mockResolvedValue({ ...application, status:"rejected", rejection_reason:"请补充经营主体资质" });
    rerender(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="loading" />);
    rerender(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="ready" />);
    expect(await screen.findByRole("heading", { name:"店铺资料需要修改" })).toBeInTheDocument();
    expect(screen.getByText(/请补充经营主体资质/)).toBeInTheDocument();

    serviceMocks.getStoreApplication.mockResolvedValue({ ...application, status:"disabled" });
    rerender(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="loading" />);
    rerender(<MerchantWorkbenchPage {...baseProps} section="overview" store={null} storeStatus="ready" />);
    expect(await screen.findByRole("heading", { name:"店铺已暂停经营" })).toBeInTheDocument();
  });

  it("protects unsaved store profile changes when switching modules", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<MerchantWorkbenchPage {...baseProps} section="store" store={{
      ...store,
      description:"用于测试商家工作台店铺资料编辑和离开保护。",
      application:{
        contact_name:"测试联系人",
        contact_phone:"13800000000",
        product_categories:["服装鞋帽"],
      },
    }} storeStatus="ready" />);

    const nameInput = await screen.findByLabelText("店铺名称", undefined, { timeout:3000 });
    await user.clear(nameInput);
    await user.type(nameInput, "新的测试店名");
    await user.click(screen.getAllByRole("button", { name:"商品管理" })[0]);

    expect(confirm).toHaveBeenCalledOnce();
    expect(baseProps.onSectionChange).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
