import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";

const serviceMocks = vi.hoisted(() => ({
  generateMerchantProductVariants:vi.fn(),
  listMerchantProductVariants:vi.fn(),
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
    { id:"attr-size", category_id:"category-root", key:"size", label:"销售尺码", layer:"sales" as const, value_type:"select" as const, required:true, unit:null, options:["S", "M"], applies_to_descendants:true, status:"active" as const, sort_order:1 },
    { id:"attr-color", category_id:"category-root", key:"color", label:"成品配色", layer:"sales" as const, value_type:"select" as const, required:true, unit:null, options:["石墨黑", "冰川白"], applies_to_descendants:true, status:"active" as const, sort_order:2 },
  ],
};

const product = {
  id:"product-jacket",
  store_id:"store-1",
  sku:"JACKET",
  name:"组合规格夹克",
  category:"服装",
  category_id:category.id,
  catalog_attributes:{ size:"M", color:"石墨黑" },
  resource_type:"product" as const,
  cover_url:"/products/jacket.webp",
  base_price:699,
  status:"draft" as const,
};

describe("merchant variant combination generator", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.listMerchantProducts.mockResolvedValue([product]);
    serviceMocks.listProductCategorySchemas.mockResolvedValue([category]);
    serviceMocks.listMerchantProductVariants.mockResolvedValue([]);
    serviceMocks.generateMerchantProductVariants.mockResolvedValue({ items:[{}, {}, {}, {}], skipped:0 });
  });

  it("generates a size and color matrix from platform sales attributes", async () => {
    const user = userEvent.setup();
    render(<StoreProductManagerPage store={{ id:"store-1", name:"测试店铺", slug:"test", store_type:"merchant", status:"active" }} onBack={vi.fn()} onChanged={vi.fn().mockResolvedValue(undefined)} />);

    await user.click(await screen.findByRole("button", { name:"规格" }));
    await user.click(await screen.findByRole("button", { name:"批量生成组合" }));

    expect(await screen.findByTestId("variant-combination-generator")).toBeInTheDocument();
    expect(screen.getByText("将生成 4 个规格")).toBeInTheDocument();
    await user.type(screen.getByLabelText("批量材料 *"), "三层防水面料");
    await user.type(screen.getByLabelText("批量工艺 *"), "压胶");
    await user.type(screen.getByLabelText("批量生产限制 *"), "不可改变版型");
    await user.type(screen.getByLabelText("批量质检要求 *"), "检查压胶线");
    await user.click(screen.getByRole("button", { name:"确认生成 4 个规格" }));

    await waitFor(() => expect(serviceMocks.generateMerchantProductVariants).toHaveBeenCalledWith(
      product.id,
      expect.objectContaining({
        axes:[
          { key:"size", label:"销售尺码", values:["S", "M"] },
          { key:"color", label:"成品配色", values:["石墨黑", "冰川白"] },
        ],
        sku_prefix:"JACKET",
        price:699,
        stock:0,
        image_url:"/products/jacket.webp",
        weight_grams:0,
        manufacturing_spec:{
          materials:["三层防水面料"],
          processes:["压胶"],
          limitations:["不可改变版型"],
          quality_checks:["检查压胶线"],
        },
      }),
    ));
    expect(await screen.findByRole("status")).toHaveTextContent("已生成 4 个规格组合");
  });
});
