import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  createMerchantProductVariant: vi.fn(),
  createProduct: vi.fn(),
  deleteMerchantProductVariant: vi.fn(),
  getMerchantManufacturingProfile: vi.fn(),
  getMerchantProductTemplate: vi.fn(),
  importProducts: vi.fn(),
  listMerchantProductVariants: vi.fn(),
  listMerchantProducts: vi.fn(),
  listProductCategorySchemas: vi.fn(),
  preflightProductImport: vi.fn(),
  saveMerchantManufacturingProfile: vi.fn(),
  saveMerchantProductTemplate: vi.fn(),
  updateMerchantProduct: vi.fn(),
  updateMerchantProductVariant: vi.fn(),
  uploadProductImage: vi.fn(),
}));

vi.mock("../../src/app/services/api", () => apiMocks);

import { ProductTemplateEditor } from "../../src/app/components/ProductTemplateEditor";
import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";
import { ApiRequestError } from "../../src/app/services/api/errors";

const store = {
  id: "store-recovery",
  name: "恢复测试店铺",
  slug: "recovery-store",
  store_type: "merchant" as const,
  status: "active" as const,
};

const activeProduct = {
  id: "product-recovery",
  store_id: store.id,
  sku: "RECOVERY-001",
  name: "恢复测试商品",
  category: "服装",
  resource_type: "product" as const,
  description: "用于验证店铺商品恢复状态",
  cover_url: "https://example.com/product.jpg",
  gallery: [],
  base_price: 399,
  currency: "CNY",
  customizable: true,
  customization_schema: {},
  status: "active" as const,
  metadata: {},
  created_at: "2026-07-27T00:00:00.000Z",
  updated_at: "2026-07-27T00:00:00.000Z",
};

afterEach(cleanup);

describe("store product management recovery states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.listProductCategorySchemas.mockResolvedValue([]);
  });

  it("keeps a product load failure distinct from an empty store and allows retry", async () => {
    apiMocks.listMerchantProducts
      .mockRejectedValueOnce(new ApiRequestError("店铺商品服务暂时不可用", 503, {
        retryable: true,
      }))
      .mockResolvedValueOnce([]);
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("店铺商品服务暂时不可用");
    expect(screen.queryByText("当前分类还没有商品")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(apiMocks.listMerchantProducts).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前分类还没有商品")).toBeInTheDocument();
  });

  it("does not report a saved product as failed when the market refresh fails", async () => {
    apiMocks.listMerchantProducts.mockResolvedValue([]);
    apiMocks.createProduct.mockResolvedValue({ id: "created-product" });
    const onChanged = vi.fn().mockRejectedValue(new Error("catalog refresh failed"));
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={onChanged} />);

    await screen.findByText("当前分类还没有商品");
    await user.click(screen.getByRole("button", { name: "新增商品" }));
    await screen.findByTestId("store-product-editor");
    await user.type(screen.getByPlaceholderText("商品名称 *"), "新建恢复商品");
    await user.click(screen.getByRole("button", { name: "保存草稿" }));

    expect(await screen.findByText("商品草稿已保存；市场列表暂时无法刷新"))
      .toBeInTheDocument();
    expect(screen.getByText("当前分类还没有商品")).toBeInTheDocument();
    expect(apiMocks.createProduct).toHaveBeenCalledOnce();
  });

  it("reuses the same product key after an ambiguous network failure", async () => {
    apiMocks.listMerchantProducts.mockResolvedValue([]);
    apiMocks.createProduct
      .mockRejectedValueOnce(new ApiRequestError(
        "服务暂时无法连接，请检查网络后重试",
        0,
        { retryable:true, code:"NETWORK_ERROR" },
      ))
      .mockResolvedValueOnce({ id:"created-on-retry" });
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn()} />);

    await screen.findByText("当前分类还没有商品");
    await user.click(screen.getByRole("button", { name:"新增商品" }));
    await screen.findByTestId("store-product-editor");
    await user.type(screen.getByPlaceholderText("商品名称 *"), "网络恢复商品");
    await user.click(screen.getByRole("button", { name:"保存草稿" }));

    expect(await screen.findByText(/结果可能已经提交/)).toHaveTextContent("不会重复创建或提审");
    expect(screen.getByTestId("store-product-editor")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"保存草稿" }));

    await waitFor(() => expect(apiMocks.createProduct).toHaveBeenCalledTimes(2));
    expect(apiMocks.createProduct.mock.calls[0][1]).toBe(apiMocks.createProduct.mock.calls[1][1]);
    expect(apiMocks.createProduct.mock.calls[0][1]).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("refreshes the product list after a stale status conflict", async () => {
    apiMocks.listMerchantProducts
      .mockResolvedValueOnce([activeProduct])
      .mockResolvedValueOnce([]);
    apiMocks.updateMerchantProduct.mockRejectedValueOnce(new ApiRequestError(
      "商品状态已变化，请刷新后重试",
      409,
      { code: "PRODUCT_STATUS_CONFLICT" },
    ));
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "下架" }));

    expect(await screen.findByText("商品状态已变化，请刷新后重试"))
      .toBeInTheDocument();
    await waitFor(() => expect(apiMocks.listMerchantProducts).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("当前分类还没有商品")).toBeInTheDocument();
  });

  it("bounds the initial long product list and lazy-loads product images", async () => {
    apiMocks.listMerchantProducts.mockResolvedValue(
      Array.from({ length:45 }, (_, index) => ({
        ...activeProduct,
        id:`product-long-${index}`,
        sku:`LONG-${index}`,
        name:`长列表商品 ${index + 1}`,
        cover_url:`https://example.com/long-${index}.webp`,
      })),
    );
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getAllByTestId("merchant-product-card")).toHaveLength(20));
    const firstImage = screen.getByRole("img", { name:"长列表商品 1" });
    expect(firstImage).toHaveAttribute("loading", "lazy");
    expect(firstImage).toHaveAttribute("referrerpolicy", "no-referrer");

    await user.click(screen.getByRole("button", { name:/加载更多/ }));
    expect(screen.getAllByTestId("merchant-product-card")).toHaveLength(40);
    expect(screen.getByRole("button", { name:"加载更多（已显示 40/45）" })).toBeInTheDocument();
  });

  it("does not show an editable capability form when the profile load fails", async () => {
    apiMocks.listMerchantProducts.mockResolvedValue([]);
    apiMocks.getMerchantManufacturingProfile.mockRejectedValueOnce(new ApiRequestError(
      "制造能力档案暂时不可用",
      503,
      { retryable: true },
    ));
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn()} />);

    await screen.findByText("当前分类还没有商品");
    await user.click(screen.getByRole("button", { name: "维护制造能力与生产限制" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("制造能力档案暂时不可用");
    expect(screen.queryByText("店铺生产边界")).not.toBeInTheDocument();
  });

  it("keeps a template load failure distinct from a new template", async () => {
    apiMocks.getMerchantProductTemplate.mockRejectedValueOnce(new ApiRequestError(
      "商品模板暂时不可用",
      503,
      { retryable: true },
    ));

    render(
      <ProductTemplateEditor
        product={activeProduct}
        onOpenManufacturingProfile={vi.fn()}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("商品模板暂时不可用");
    expect(screen.queryByText("产品设计边界")).not.toBeInTheDocument();
  });

  it("shows the unified manufacturing binding report for a product template", async () => {
    apiMocks.getMerchantProductTemplate.mockResolvedValueOnce({
      product:activeProduct,
      template:null,
      manufacturingProfile:null,
      variants:[],
      category:null,
      manufacturingBinding:{
        status:"blocked",
        issues:[{ code:"VARIANT_MISSING", scope:"variant", message:"商品至少需要一个已绑定制造规格的 SKU" }],
        category_requirements:{ allowed_materials:[], allowed_processes:[], required_limitations:[], required_quality_checks:[] },
        required:{ materials:[], processes:[], limitations:[], quality_checks:[] },
        variants:[],
      },
    });

    render(<ProductTemplateEditor product={activeProduct} onOpenManufacturingProfile={vi.fn()} />);

    expect(await screen.findByTestId("manufacturing-binding-report")).toHaveTextContent("制造一致性检查");
    expect(screen.getByTestId("manufacturing-binding-report")).toHaveTextContent("商品至少需要一个已绑定制造规格的 SKU");
  });

  it("preflights product imports row by row before executing eligible rows", async () => {
    apiMocks.listMerchantProducts.mockResolvedValue([]);
    apiMocks.preflightProductImport.mockResolvedValue({
      input:{ task_type:"product_import", source_format:"csv", row_count:2 },
      total_items:2,
      eligible_items:1,
      failed_items:1,
      rows:[
        { source_row:2, label:"合格短袖", status:"eligible", message:null },
        { source_row:3, label:"重复短袖", status:"failed", message:"文件内 SKU “TEE-001”重复" },
      ],
    });
    apiMocks.importProducts.mockResolvedValue({
      id:"import-task-1",
      store_id:store.id,
      task_type:"product_import",
      status:"queued",
      input:{ task_type:"product_import", source_format:"csv", row_count:2 },
      total_items:2,
      processed_items:1,
      succeeded_items:0,
      failed_items:1,
      rollback_supported:false,
      rollback_deadline:null,
      created_at:"2026-07-28T00:00:00.000Z",
      updated_at:"2026-07-28T00:00:00.000Z",
      items:[
        { id:"row-2", task_id:"import-task-1", target_type:"product", source_row:2, label:"合格短袖", status:"pending", before_value:{}, after_value:{}, created_at:"2026-07-28T00:00:00.000Z", updated_at:"2026-07-28T00:00:00.000Z" },
        { id:"row-3", task_id:"import-task-1", target_type:"product", source_row:3, label:"重复短袖", status:"failed", before_value:{}, after_value:{}, error_message:"文件内 SKU “TEE-001”重复", created_at:"2026-07-28T00:00:00.000Z", updated_at:"2026-07-28T00:00:00.000Z" },
      ],
    });
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText("当前分类还没有商品");
    await user.click(screen.getByRole("button", { name:"批量导入" }));
    await screen.findByTestId("product-import-center");
    const csv = "sku,name,category,base_price\nTEE-001,合格短袖,服装,399\nTEE-001,重复短袖,服装,429";
    fireEvent.change(screen.getByRole("textbox", { name:"商品导入内容" }), { target:{ value:csv } });
    await user.click(screen.getByRole("button", { name:"预检导入" }));

    const preflightStatus = await screen.findByTestId("product-import-preflight");
    expect(preflightStatus).toHaveAttribute("role", "status");
    expect(preflightStatus).toHaveTextContent("预检：可导入 1 行，失败 1 行");
    expect(screen.getByText("文件内 SKU “TEE-001”重复")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"确认导入合格行" }));

    expect(await screen.findByText("后台分片执行 · 共 2 行")).toBeInTheDocument();
    expect(apiMocks.preflightProductImport).toHaveBeenCalledWith(expect.any(Array), "csv");
    expect(apiMocks.importProducts).toHaveBeenCalledWith(
      expect.any(Array),
      "csv",
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
  });
});
