import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  listAdminOrders: vi.fn(),
  listMerchantOrders: vi.fn(),
  listProductReviews: vi.fn(),
  getStoreGovernanceDetail: vi.fn(),
  listStoreGovernanceHistory: vi.fn(),
  listStoreGovernanceQueue: vi.fn(),
  reviewProduct: vi.fn(),
  reviewStoreApplication: vi.fn(),
  updateStoreQualification: vi.fn(),
  updateAdminOrder: vi.fn(),
  updateMerchantOrder: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => apiMocks);

import { PlatformOrderManagementPage } from "../../src/app/components/PlatformOrderManagementPage";
import { PlatformProductReviewPage } from "../../src/app/components/PlatformProductReviewPage";
import { PlatformStoreReviewPage } from "../../src/app/components/PlatformStoreReviewPage";
import { MerchantOrderManagementPage } from "../../src/app/components/MerchantOrderManagementPage";
import { ApiRequestError } from "../../src/app/services/api/errors";

afterEach(cleanup);

describe("platform admin list load states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.listStoreGovernanceHistory.mockResolvedValue({ items:[],has_more:false,next_cursor:null });
  });

  it("keeps a store review failure distinct from an empty queue and allows retry", async () => {
    apiMocks.listStoreGovernanceQueue
      .mockRejectedValueOnce(new ApiRequestError("店铺审核服务暂时不可用", 503, {
        retryable: true,
      }))
      .mockResolvedValueOnce({ items:[],has_more:false,next_cursor:null });
    const user = userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("店铺审核服务暂时不可用");
    expect(screen.queryByText("当前没有待审核申请")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listStoreGovernanceQueue).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有待审核申请")).toBeInTheDocument();
  });

  it("renders the merchant governance queue in bounded cursor pages",async () => {
    const stores=Array.from({ length:45 },(_,index) => ({
      id:`store-page-${index + 1}`,
      name:`治理店铺 ${String(index + 1).padStart(2,"0")}`,
      slug:`store-page-${index + 1}`,
      store_type:"merchant" as const,
      status:"pending" as const,
      description:"仅包含队列所需的公开店铺摘要",
      submitted_at:"2026-07-31T09:00:00.000Z",
      qualification_expires_at:"2027-07-31T09:00:00.000Z",
      qualification_state:"current" as const,
      updated_at:"2026-07-31T09:00:00.000Z",
    }));
    apiMocks.listStoreGovernanceQueue.mockImplementation(async (_status,_qualification,options) => {
      if (options?.cursor === "store-cursor-40") return { items:stores.slice(40),has_more:false,next_cursor:null };
      if (options?.cursor === "store-cursor-20") return { items:stores.slice(20,40),has_more:true,next_cursor:"store-cursor-40" };
      return { items:stores.slice(0,20),has_more:true,next_cursor:"store-cursor-20" };
    });
    const user=userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);

    await screen.findByRole("button",{ name:/治理店铺 01/ });
    expect(screen.getByRole("button",{ name:"加载更多商家（已显示 20）" })).toBeInTheDocument();
    expect(screen.queryByText("治理店铺 21")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button",{ name:"加载更多商家（已显示 20）" }));
    expect(await screen.findByText("治理店铺 40")).toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"加载更多商家（已显示 40）" }));
    expect(await screen.findByText("治理店铺 45")).toBeInTheDocument();
    expect(screen.queryByRole("button",{ name:/加载更多商家/ })).not.toBeInTheDocument();
  });

  it("loads application detail and governance history only after opening one store",async () => {
    const store={
      id:"store-detail-on-demand",name:"按需详情店铺",slug:"detail-on-demand",store_type:"merchant" as const,status:"pending" as const,
      description:"队列不携带申请人联系方式",submitted_at:"2026-07-31T09:00:00.000Z",qualification_expires_at:"2027-07-31T09:00:00.000Z",qualification_state:"current" as const,updated_at:"2026-07-31T09:00:00.000Z",
    };
    const detail={ ...store,application:{ entity_type:"company" as const,entity_name:"按需读取有限公司",contact_name:"林岚",contact_phone:"13800009999",product_categories:["服饰"] },qualification_type:"营业执照",qualification_number:"91310000DETAIL26" };
    const history=Array.from({ length:22 },(_,index) => ({ id:`history-${index + 1}`,store_id:store.id,action:"qualification_update" as const,from_status:"pending",to_status:"pending",reason:`资质复核记录 ${index + 1}`,created_at:new Date(Date.UTC(2026,6,31,8)-index * 60_000).toISOString() }));
    apiMocks.listStoreGovernanceQueue.mockResolvedValue({ items:[store],has_more:false,next_cursor:null });
    apiMocks.getStoreGovernanceDetail.mockResolvedValue(detail);
    apiMocks.listStoreGovernanceHistory.mockImplementation(async (_storeId,options) => options?.cursor
      ? { items:history.slice(20),has_more:false,next_cursor:null }
      : { items:history.slice(0,20),has_more:true,next_cursor:"history-cursor-20" });
    const user=userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);

    const storeButton=await screen.findByRole("button",{ name:/按需详情店铺/ });
    expect(apiMocks.getStoreGovernanceDetail).not.toHaveBeenCalled();
    expect(apiMocks.listStoreGovernanceHistory).not.toHaveBeenCalled();
    await user.click(storeButton);

    expect(await screen.findByText("按需读取有限公司")).toBeInTheDocument();
    expect(screen.getByText(/资质复核记录 20/)).toBeInTheDocument();
    await user.click(screen.getByRole("button",{ name:"加载更多治理历史（已显示 20）" }));
    expect(await screen.findByText(/资质复核记录 22/)).toBeInTheDocument();
    expect(apiMocks.listStoreGovernanceHistory).toHaveBeenLastCalledWith(store.id,{ cursor:"history-cursor-20",limit:20 });
  });

  it("keeps a product review failure distinct from an empty queue and allows retry", async () => {
    apiMocks.listProductReviews
      .mockRejectedValueOnce(new ApiRequestError("商品审核服务暂时不可用", 503, {
        retryable: true,
      }))
      .mockResolvedValueOnce({ items:[],has_more:false,next_cursor:null });
    const user = userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("商品审核服务暂时不可用");
    expect(screen.queryByText("当前没有待审核商品")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listProductReviews).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有待审核商品")).toBeInTheDocument();
  });

  it("renders product review queues in bounded batches", async () => {
    const products=Array.from({ length:45 }, (_, index) => ({
      id:`product-review-page-${index + 1}`,
      store_id:"store-review-page",
      name:`审核商品 ${String(index + 1).padStart(2, "0")}`,
      category:"服饰",
      resource_type:"product",
      base_price:399 + index,
      status:"pending_review",
      submitted_at:"2026-07-31T09:00:00.000Z",
      current_review_version_id:`review-version-page-${index + 1}`,
      stores:{ id:"store-review-page",name:"长列表测试店铺",status:"active" },
      review_version:{
        id:`review-version-page-${index + 1}`,
        product_id:`product-review-page-${index + 1}`,
        store_id:"store-review-page",
        version:1,
        status:"pending",
        snapshot:{ product:{},variants:[],template:null },
        submitted_at:"2026-07-31T09:00:00.000Z",
        changes:[],
      },
    }));
    apiMocks.listProductReviews.mockImplementation(async (_status, options) => {
      if (options?.cursor === "product-cursor-40") return { items:products.slice(40),has_more:false,next_cursor:null };
      if (options?.cursor === "product-cursor-20") return { items:products.slice(20,40),has_more:true,next_cursor:"product-cursor-40" };
      return { items:products.slice(0,20),has_more:true,next_cursor:"product-cursor-20" };
    });
    const user = userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn()} />);

    await screen.findByText("审核商品 01");
    expect(screen.getAllByTestId("platform-product-review-card")).toHaveLength(20);
    expect(screen.queryByText("审核商品 21")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:"加载更多商品审核（已显示 20）" }));
    expect(screen.getAllByTestId("platform-product-review-card")).toHaveLength(40);
    expect(screen.getByRole("button", { name:"加载更多商品审核（已显示 40）" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name:"加载更多商品审核（已显示 40）" }));
    expect(screen.getAllByTestId("platform-product-review-card")).toHaveLength(45);
    expect(screen.queryByRole("button", { name:/加载更多商品审核/ })).not.toBeInTheDocument();
  });

  it("drops the previous product cursor when the review status changes", async () => {
    const pending={
      id:"product-status-pending",store_id:"store-status",name:"待审核游标商品",category:"服饰",resource_type:"product",base_price:399,status:"pending_review",
      current_review_version_id:"review-status-pending",updated_at:"2026-07-31T09:00:00.000Z",
      review_version:{ id:"review-status-pending",product_id:"product-status-pending",store_id:"store-status",version:1,status:"pending",snapshot:{ product:{},variants:[],template:null },submitted_at:"2026-07-31T09:00:00.000Z",changes:[] },
    };
    const active={ ...pending,id:"product-status-active",name:"已通过状态商品",status:"active",current_review_version_id:"review-status-active",review_version:{ ...pending.review_version,id:"review-status-active",product_id:"product-status-active",status:"approved" } };
    apiMocks.listProductReviews.mockImplementation(async (status, options) => {
      if (status === "active") return { items:[active],has_more:false,next_cursor:null };
      return { items:[pending],has_more:true,next_cursor:options?.cursor ? null : "pending-only-cursor" };
    });
    const user=userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn()} />);

    await screen.findByText("待审核游标商品");
    await user.click(screen.getByRole("button", { name:"已通过" }));
    expect(await screen.findByText("已通过状态商品")).toBeInTheDocument();
    expect(apiMocks.listProductReviews).toHaveBeenLastCalledWith("active",{ limit:20 });
  });

  it("keeps an order failure distinct from an empty list and allows retry", async () => {
    apiMocks.listAdminOrders
      .mockRejectedValueOnce(new ApiRequestError("订单服务暂时不可用", 503, {
        retryable: true,
      }))
      .mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<PlatformOrderManagementPage onBack={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("订单服务暂时不可用");
    expect(screen.queryByText("当前没有匹配订单")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listAdminOrders).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有匹配订单")).toBeInTheDocument();
  });

  it("reuses the same action key after a lost platform response", async () => {
    const pendingOrder = {
      id: "order-action-retry",
      order_no: "OD-ACTION-RETRY",
      user_id: "buyer-1",
      address_id: null,
      status: "pending_payment",
      payment_status: "unpaid",
      currency: "CNY",
      subtotal: 399,
      shipping_fee: 0,
      discount: 0,
      total: 399,
      note: "",
      admin_note: "",
      tracking_carrier: null,
      tracking_no: null,
      created_at: "2026-07-26T00:00:00.000Z",
      updated_at: "2026-07-26T00:00:00.000Z",
      order_items: [],
      order_fulfillments: [],
      addresses: null,
    };
    apiMocks.listAdminOrders.mockResolvedValue([pendingOrder]);
    apiMocks.updateAdminOrder
      .mockRejectedValueOnce(new ApiRequestError(
        "服务暂时无法连接，请检查网络后重试",
        0,
        { code: "NETWORK_ERROR", retryable: true },
      ))
      .mockResolvedValueOnce({
        ...pendingOrder,
        status: "paid",
        payment_status: "paid",
      });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<PlatformOrderManagementPage onBack={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /OD-ACTION-RETRY/ }));
    const actionButton = screen.getByRole("button", { name: "确认线下收款" });
    await user.click(actionButton);
    await waitFor(() => expect(apiMocks.updateAdminOrder).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("服务暂时无法连接，请检查网络后重试")).toBeInTheDocument();

    await user.click(actionButton);
    await waitFor(() => expect(apiMocks.updateAdminOrder).toHaveBeenCalledTimes(2));
    const firstInput = apiMocks.updateAdminOrder.mock.calls[0][1];
    const retryInput = apiMocks.updateAdminOrder.mock.calls[1][1];
    expect(firstInput.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(retryInput.idempotencyKey).toBe(firstInput.idempotencyKey);
  });

  it("refreshes a stale store review after a 409 conflict", async () => {
    const application = {
      id: "store-review-conflict",
      name: "冲突测试店铺",
      slug: "conflict-store",
      store_type: "merchant",
      status: "pending",
      description: "测试申请",
      application: { entity_name: "测试主体" },
      submitted_at: "2026-07-27T00:00:00.000Z",
    };
    apiMocks.listStoreGovernanceQueue
      .mockResolvedValueOnce({ items:[application],has_more:false,next_cursor:null })
      .mockResolvedValueOnce({ items:[],has_more:false,next_cursor:null });
    apiMocks.getStoreGovernanceDetail.mockResolvedValueOnce(application);
    apiMocks.reviewStoreApplication.mockRejectedValueOnce(new ApiRequestError(
      "申请状态已变化，请刷新后重试",
      409,
      { code: "STORE_REVIEW_CONFLICT" },
    ));
    const user = userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /冲突测试店铺/ }));
    await user.click(screen.getByRole("button", { name: "审核通过" }));

    expect(await screen.findByText("申请状态已变化，请刷新后重试"))
      .toBeInTheDocument();
    await waitFor(() => expect(apiMocks.listStoreGovernanceQueue).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有待审核申请")).toBeInTheDocument();
  });

  it("requires a reason and confirmation before disabling an active store", async () => {
    const activeStore = {
      id:"store-governance-active",
      name:"治理测试店铺",
      slug:"governance-store",
      store_type:"merchant",
      status:"active",
      description:"用于验证平台商家治理操作",
      application:{ entity_name:"治理测试主体" },
      submitted_at:"2026-07-28T00:00:00.000Z",
      reviewed_at:"2026-07-28T01:00:00.000Z",
    };
    apiMocks.listStoreGovernanceQueue
      .mockResolvedValueOnce({ items:[],has_more:false,next_cursor:null })
      .mockResolvedValueOnce({ items:[activeStore],has_more:false,next_cursor:null });
    apiMocks.getStoreGovernanceDetail.mockResolvedValueOnce(activeStore);
    apiMocks.reviewStoreApplication.mockResolvedValueOnce({
      ...activeStore,
      status:"disabled",
      suspension_reason:"资质材料已过期",
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<PlatformStoreReviewPage onBack={vi.fn()} />);

    expect(await screen.findByText("当前没有待审核申请")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"营业中" }));
    await user.click(await screen.findByRole("button", { name:/治理测试店铺/ }));
    const action = screen.getByRole("button", { name:"停用店铺并记录原因" });
    expect(action).toBeDisabled();
    await user.type(screen.getByPlaceholderText("填写停用原因、违规事实或资质问题"), "资质材料已过期");
    await user.click(action);

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("治理测试店铺"));
    expect(apiMocks.reviewStoreApplication).toHaveBeenCalledWith(
      "store-governance-active",
      "disable",
      "资质材料已过期",
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
    expect(await screen.findByText("店铺已停用，治理记录已留痕")).toBeInTheDocument();
  });

  it("does not report a completed product review as failed when catalog refresh fails", async () => {
    const product = {
      id: "product-review-success",
      name: "审核成功商品",
      category: "服饰",
      resource_type: "product",
      base_price: 399,
      status: "pending_review",
      stores: { name: "测试店铺" },
      submitted_at: "2026-07-27T00:00:00.000Z",
      current_review_version_id:"review-version-2",
      review_version:{
        id:"review-version-2",
        product_id:"product-review-success",
        store_id:"store-1",
        version:2,
        base_version_id:"review-version-1",
        status:"pending",
        snapshot:{ product:{ base_price:399 }, variants:[], template:null },
        submitted_at:"2026-07-27T00:00:00.000Z",
        base_version:{ id:"review-version-1", version:1, status:"approved" },
        changes:[{ path:"product.base_price", label:"基础价格", kind:"modified", before:359, after:399 }],
      },
    };
    apiMocks.listProductReviews
      .mockResolvedValueOnce({ items:[product],has_more:false,next_cursor:null })
      .mockResolvedValueOnce({ items:[],has_more:false,next_cursor:null });
    apiMocks.reviewProduct.mockResolvedValueOnce(undefined);
    const onChanged = vi.fn().mockRejectedValue(new Error("catalog refresh failed"));
    const user = userEvent.setup();
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={onChanged} />);

    await user.click(await screen.findByRole("button", { name: /审核成功商品/ }));
    expect(screen.getByText("V2 对比 V1")).toBeInTheDocument();
    expect(screen.getByText("基础价格")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "审核并上架" }));

    expect(await screen.findByText("商品已审核通过并上架市场；市场列表暂时无法刷新"))
      .toBeInTheDocument();
    expect(screen.queryByText("审核操作失败")).not.toBeInTheDocument();
    expect(apiMocks.reviewProduct).toHaveBeenCalledWith("product-review-success", "review-version-2", "approve", "");
  });

  it("keeps merchant order load failures distinct from an empty order list", async () => {
    apiMocks.listMerchantOrders
      .mockRejectedValueOnce(new ApiRequestError("店铺订单服务暂时不可用", 503, {
        retryable: true,
      }))
      .mockResolvedValueOnce([]);
    const user = userEvent.setup();
    render(<MerchantOrderManagementPage
      store={{
        id: "store-1",
        name: "测试店铺",
        slug: "test-store",
        store_type: "merchant",
        status: "active",
      }}
      onBack={vi.fn()}
    />);

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("店铺订单服务暂时不可用");
    expect(screen.queryByText("当前没有匹配订单")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listMerchantOrders).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前没有匹配订单")).toBeInTheDocument();
  });
});
