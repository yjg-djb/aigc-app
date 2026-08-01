import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";

const serviceMocks = vi.hoisted(() => ({
  createProduct:vi.fn(),
  listMerchantProducts:vi.fn(),
  listProductCategorySchemas:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...serviceMocks,
}));

const category = {
  id:"category-clothing",
  parent_id:"category-root",
  name:"服装",
  slug:"clothing",
  allows_products:true,
  status:"active" as const,
  sort_order:1,
  attributes:[
    { id:"attr-size", category_id:"category-root", key:"size", label:"销售尺码", layer:"sales" as const, value_type:"select" as const, required:true, options:["S", "M"], applies_to_descendants:true, status:"active" as const, sort_order:1 },
    { id:"attr-material", category_id:"category-root", key:"material", label:"面料与材质", layer:"display" as const, value_type:"text" as const, required:true, options:[], applies_to_descendants:true, status:"active" as const, sort_order:2 },
    { id:"attr-process", category_id:"category-root", key:"production_process", label:"生产工艺", layer:"manufacturing" as const, value_type:"text" as const, required:true, options:[], applies_to_descendants:true, status:"active" as const, sort_order:3 },
    { id:"attr-color", category_id:"category-root", key:"design_color", label:"可编辑配色", layer:"ai_editable" as const, value_type:"text" as const, required:false, options:[], applies_to_descendants:true, status:"active" as const, sort_order:4 },
  ],
};

describe("merchant layered category attributes", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.listMerchantProducts.mockResolvedValue([]);
    serviceMocks.listProductCategorySchemas.mockResolvedValue([category]);
    serviceMocks.createProduct.mockImplementation(async input => ({ id:"created-product", ...input }));
  });

  it("renders all four attribute layers and persists category-bound values", async () => {
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id:"store-1", name:"测试店铺", slug:"test", store_type:"merchant", status:"active" }} onBack={vi.fn()} onChanged={vi.fn().mockResolvedValue(undefined)} />);

    await user.click(await screen.findByRole("button", { name:"新增商品" }));
    expect(await screen.findByTestId("layered-category-attributes")).toBeInTheDocument();
    expect(screen.getByText("销售属性")).toBeInTheDocument();
    expect(screen.getByText("展示属性")).toBeInTheDocument();
    expect(screen.getByText("制造属性")).toBeInTheDocument();
    expect(screen.getByText("AI 可编辑属性")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("商品名称 *"), "分层属性测试夹克");
    await user.type(screen.getByPlaceholderText("也可以粘贴已有图片 URL"), "https://example.com/jacket.webp");
    await user.type(screen.getByPlaceholderText("价格 *"), "699");
    await user.selectOptions(screen.getByLabelText("销售尺码"), "M");
    await user.type(screen.getByLabelText("面料与材质"), "三层防水面料");
    await user.type(screen.getByLabelText("生产工艺"), "压胶与反光热贴");
    await user.type(screen.getByLabelText("可编辑配色"), "钴蓝与石墨灰");
    expect(screen.getByRole("button", { name:"提交平台审核" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name:"保存草稿" }));

    expect(serviceMocks.createProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        category:"服装",
        category_id:"category-clothing",
        catalog_attributes:{ size:"M", material:"三层防水面料", production_process:"压胶与反光热贴", design_color:"钴蓝与石墨灰" },
        customization_schema:{ attributes:[expect.objectContaining({ key:"design_color" })] },
      }),
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
  });

  it("submits only a complete category-bound product into the locked review lifecycle", async () => {
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id:"store-1", name:"测试店铺", slug:"test", store_type:"merchant", status:"active" }} onBack={vi.fn()} onChanged={onChanged} />);

    await user.click(await screen.findByRole("button", { name:"新增商品" }));
    const submitButton = await screen.findByRole("button", { name:"提交平台审核" });
    expect(submitButton).toBeDisabled();

    await user.type(screen.getByLabelText("商品名称"), "生命周期测试夹克");
    await user.type(screen.getByLabelText("商品价格"), "799");
    await user.type(screen.getByPlaceholderText("也可以粘贴已有图片 URL"), "https://example.com/lifecycle-jacket.webp");
    await user.selectOptions(screen.getByLabelText("销售尺码"), "M");
    await user.type(screen.getByLabelText("面料与材质"), "再生防水面料");
    await user.type(screen.getByLabelText("生产工艺"), "压胶车缝");

    expect(submitButton).toBeEnabled();
    await user.click(submitButton);

    expect(serviceMocks.createProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        status:"pending_review",
        category:"服装",
        category_id:"category-clothing",
        cover_url:"https://example.com/lifecycle-jacket.webp",
        base_price:799,
        catalog_attributes:expect.objectContaining({
          size:"M",
          material:"再生防水面料",
          production_process:"压胶车缝",
        }),
      }),
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
    expect(onChanged).toHaveBeenCalledOnce();
    expect(await screen.findByRole("status")).toHaveTextContent("商品已提交平台审核");
  });
});
