import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  StoreProductEditor,
  type ProductForm,
} from "../../src/app/components/StoreProductEditor";

const form: ProductForm = {
  sku:"",
  name:"测试夹克",
  category:"服装",
  categoryId:"",
  brandId:"",
  licenseId:"",
  catalogAttributes:{},
  customizable:true,
  status:"draft",
  price:"",
  coverUrl:"https://images.example.com/jacket.webp",
  material:"",
  size:"",
  description:"",
};

afterEach(cleanup);

describe("StoreProductEditor", () => {
  it("protects external image privacy and exposes review blockers", () => {
    render(
      <StoreProductEditor
        brandOptions={[]}
        busy={false}
        categoryLoadError=""
        categorySchemas={[]}
        editing={null}
        form={form}
        licenseOptions={[]}
        publishIssues={["价格"]}
        selectedCategorySchema={undefined}
        uploading={false}
        onBrandChange={vi.fn()}
        onCatalogAttributeChange={vi.fn()}
        onCategoryChange={vi.fn()}
        onFieldChange={vi.fn()}
        onSave={vi.fn()}
        onUploadCover={vi.fn()}
      />,
    );

    expect(screen.getByAltText("商品主图预览")).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(screen.getByAltText("商品主图预览")).toHaveAttribute("loading", "lazy");
    expect(screen.getByRole("button", { name:"提交平台审核" })).toBeDisabled();
    expect(screen.getByRole("button", { name:"提交平台审核" })).toHaveAccessibleDescription(
      "提交审核前还需补充：价格。当前内容仍可保存为草稿。",
    );
  });

  it("keeps image selection presentational and delegates the file to the parent", () => {
    const onUploadCover = vi.fn();
    render(
      <StoreProductEditor
        brandOptions={[]}
        busy={false}
        categoryLoadError=""
        categorySchemas={[]}
        editing={null}
        form={{ ...form,coverUrl:"" }}
        licenseOptions={[]}
        publishIssues={["价格", "主图"]}
        selectedCategorySchema={undefined}
        uploading={false}
        onBrandChange={vi.fn()}
        onCatalogAttributeChange={vi.fn()}
        onCategoryChange={vi.fn()}
        onFieldChange={vi.fn()}
        onSave={vi.fn()}
        onUploadCover={onUploadCover}
      />,
    );

    const file = new File(["image"], "jacket.webp", { type:"image/webp" });
    fireEvent.change(screen.getByLabelText("选择 JPG / PNG / WebP（最大 6 MB）"), {
      target:{ files:[file] },
    });

    expect(onUploadCover).toHaveBeenCalledWith(file);
  });
});
