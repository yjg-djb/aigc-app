import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformProductReviewPage } from "../../src/app/components/PlatformProductReviewPage";
import { StoreProductManagerPage } from "../../src/app/components/StoreProductManagerPage";

const apiMocks = vi.hoisted(() => ({
  createProduct:vi.fn(),
  listMerchantProducts:vi.fn(),
  listProductCategorySchemas:vi.fn(),
  listProductReviews:vi.fn(),
  reviewProduct:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...apiMocks,
}));

const store = {
  id:"store-lifecycle",
  name:"生命周期店铺",
  slug:"lifecycle-store",
  store_type:"merchant" as const,
  status:"active" as const,
};

const category = {
  id:"category-lifecycle",
  parent_id:null,
  name:"服装",
  slug:"clothing-lifecycle",
  allows_products:true,
  status:"active" as const,
  sort_order:1,
  attributes:[
    { id:"attr-size", category_id:"category-lifecycle", key:"size", label:"销售尺码", layer:"sales" as const, value_type:"select" as const, required:true, unit:null, options:["M"], applies_to_descendants:false, status:"active" as const, sort_order:1 },
    { id:"attr-material", category_id:"category-lifecycle", key:"material", label:"面料与材质", layer:"display" as const, value_type:"text" as const, required:true, unit:null, options:[], applies_to_descendants:false, status:"active" as const, sort_order:2 },
    { id:"attr-process", category_id:"category-lifecycle", key:"production_process", label:"生产工艺", layer:"manufacturing" as const, value_type:"text" as const, required:true, unit:null, options:[], applies_to_descendants:false, status:"active" as const, sort_order:3 },
  ],
};

afterEach(cleanup);

describe("merchant to platform product review lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("carries the merchant submission into the exact platform review version", async () => {
    let merchantProducts: Array<Record<string, unknown>> = [];
    apiMocks.listProductCategorySchemas.mockResolvedValue([category]);
    apiMocks.listMerchantProducts.mockImplementation(async () => merchantProducts);
    apiMocks.createProduct.mockImplementation(async input => {
      const reviewVersion = {
        id:"review-version-lifecycle-1",
        product_id:"product-lifecycle-1",
        store_id:store.id,
        version:1,
        status:"pending",
        snapshot:{ product:input,variants:[],template:null },
        submitted_at:"2026-07-31T09:00:00.000Z",
        changes:[],
      };
      const product = {
        id:"product-lifecycle-1",
        store_id:store.id,
        ...input,
        stores:store,
        current_review_version_id:reviewVersion.id,
        review_version:reviewVersion,
        created_at:"2026-07-31T09:00:00.000Z",
        updated_at:"2026-07-31T09:00:00.000Z",
      };
      merchantProducts = [product];
      return product;
    });
    const user = userEvent.setup();

    render(<StoreProductManagerPage store={store} onBack={vi.fn()} onChanged={vi.fn().mockResolvedValue(undefined)} />);
    await user.click(await screen.findByRole("button", { name:"新增商品" }));
    await screen.findByTestId("store-product-editor");
    await user.type(screen.getByLabelText("商品名称"), "生命周期城市夹克");
    await user.type(screen.getByLabelText("商品价格"), "899");
    await user.type(screen.getByLabelText("商品主图 URL"), "https://example.com/lifecycle.webp");
    await user.selectOptions(screen.getByLabelText("销售尺码"), "M");
    await user.type(screen.getByLabelText("面料与材质"), "再生防水面料");
    await user.type(screen.getByLabelText("生产工艺"), "压胶车缝");
    await user.click(screen.getByRole("button", { name:"提交平台审核" }));

    expect(await screen.findByText("商品已提交平台审核")).toBeInTheDocument();
    expect(screen.getByText("审核版本 V1 · 商品/规格/模板已锁定")).toBeInTheDocument();
    cleanup();

    const submitted = merchantProducts[0];
    apiMocks.listProductReviews
      .mockResolvedValueOnce({ items:[submitted],has_more:false,next_cursor:null })
      .mockResolvedValueOnce({ items:[],has_more:false,next_cursor:null });
    apiMocks.reviewProduct.mockResolvedValue({ ...submitted,status:"active" });
    render(<PlatformProductReviewPage onBack={vi.fn()} onChanged={vi.fn().mockResolvedValue(undefined)} />);

    await user.click(await screen.findByRole("button", { name:"查看生命周期城市夹克" }));
    expect(screen.getByTestId("product-review-version-evidence")).toHaveTextContent("V1 · 首次提交");
    await user.click(screen.getByRole("button", { name:"审核并上架" }));

    await waitFor(() => expect(apiMocks.reviewProduct).toHaveBeenCalledWith(
      "product-lifecycle-1",
      "review-version-lifecycle-1",
      "approve",
      "",
    ));
    expect(await screen.findByText("商品已审核通过并上架市场")).toBeInTheDocument();
  });
});
