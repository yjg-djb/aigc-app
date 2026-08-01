import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformCategoryManagementPage } from "../../src/app/components/PlatformCategoryManagementPage";

const serviceMocks = vi.hoisted(() => ({
  createProductCategorySchema:vi.fn(),
  listAdminProductCategorySchemas:vi.fn(),
  updateProductCategorySchema:vi.fn(),
}));

vi.mock("../../src/app/services/api", async importOriginal => ({
  ...(await importOriginal<typeof import("../../src/app/services/api")>()),
  ...serviceMocks,
}));

const rootCategory = {
  id:"category-root",
  parent_id:null,
  name:"服装与运动",
  slug:"apparel-sports",
  allows_products:false,
  status:"active" as const,
  sort_order:10,
  manufacturing_requirements:{
    allowed_materials:["三层防水面料"],
    allowed_processes:["压胶"],
    required_limitations:["不可改变整体版型"],
    required_quality_checks:["图案避开压胶线"],
  },
  attributes:[{
    id:"attribute-size",
    category_id:"category-root",
    key:"size",
    label:"销售尺码",
    layer:"sales" as const,
    value_type:"select" as const,
    required:true,
    options:["S", "M"],
    applies_to_descendants:true,
    status:"active" as const,
    sort_order:10,
  }],
};

describe("platform category management", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.listAdminProductCategorySchemas.mockResolvedValue([rootCategory]);
    serviceMocks.updateProductCategorySchema.mockResolvedValue(rootCategory);
  });

  it("lets an administrator edit a category and its layered attributes", async () => {
    const user = userEvent.setup();
    render(<PlatformCategoryManagementPage onBack={vi.fn()} />);

    expect(await screen.findByRole("heading", { name:"类目与属性中心" })).toBeInTheDocument();
    expect(await screen.findByDisplayValue("服装与运动")).toBeInTheDocument();
    expect(screen.getByDisplayValue("销售尺码")).toBeInTheDocument();

    await user.clear(screen.getByDisplayValue("服装与运动"));
    await user.type(screen.getByLabelText("类目名称"), "服装及运动");
    await user.clear(screen.getByLabelText("允许工艺"));
    await user.type(screen.getByLabelText("允许工艺"), "压胶,车缝");
    await user.click(screen.getByRole("button", { name:"保存类目、制造要求与属性" }));

    expect(serviceMocks.updateProductCategorySchema).toHaveBeenCalledWith("category-root", expect.objectContaining({
      name:"服装及运动",
      attributes:[expect.objectContaining({ key:"size", layer:"sales", required:true })],
      manufacturing_requirements:expect.objectContaining({ allowed_processes:["压胶", "车缝"] }),
    }));
    expect(await screen.findByText("类目与属性模板已更新。")).toBeInTheDocument();
  });
});
