import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ listManagedCategories: vi.fn(), createManagedCategory: vi.fn(), updateManagedCategory: vi.fn() }));
vi.mock("../../src/app/features/admin/categoryApi", () => api);

import { PlatformCategoryManager } from "../../src/app/features/management/PlatformCategoryManager";
import { ApiRequestError } from "../../src/app/services/httpClient";

const used = { id: "ca000000-0000-4000-8000-000000000001", name: "项链", slug: "necklace", allows_products: true, status: "active" as const, sort_order: 1, product_count: 5, live_product_count: 3, updated_at: "2026-10-14T00:00:00.000Z" };

describe("platform category manager", () => {
  beforeEach(() => { for (const mock of Object.values(api)) mock.mockReset(); api.listManagedCategories.mockResolvedValue([used]); });

  it("locks the name of a used category and confirms before hiding its live products", async () => {
    const user = userEvent.setup();
    api.updateManagedCategory.mockRejectedValueOnce(new ApiRequestError("该操作会让 3 件在售商品从 APP 下架", 409, "CATEGORY_HIDES_LIVE_PRODUCTS", null)).mockResolvedValueOnce({ ...used, status: "disabled" });
    render(<PlatformCategoryManager canManage />);
    const row = (await screen.findByText("项链")).closest("tr") as HTMLElement;
    expect(within(row).getByText("3 / 5")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "编辑" }));
    const panel = screen.getByRole("complementary", { name: "分类详情" });
    expect(within(panel).getByLabelText("分类名称")).toBeDisabled();
    await user.click(within(panel).getByLabelText("启用此分类"));
    const save = within(panel).getByRole("button", { name: "保存修改" });
    expect(save).toBeDisabled(); // Reason required.
    await user.type(within(panel).getByRole("textbox", { name: /操作说明/u }), "停用旧分类");
    await user.click(save);
    expect(await within(panel).findByRole("alert")).toHaveTextContent("3 件在售商品会从 APP 下架");
    await user.click(within(panel).getByRole("button", { name: "确认并保存" }));
    expect(api.updateManagedCategory).toHaveBeenLastCalledWith(used, { status: "disabled", reason: "停用旧分类", confirm_hides_live_products: true }, expect.any(String));
    expect(await screen.findByText("已停用")).toBeInTheDocument();
  });

  it("creates a category with an audited reason; read-only operators cannot change anything", async () => {
    const user = userEvent.setup();
    api.createManagedCategory.mockResolvedValue({ ...used, id: "ca000000-0000-4000-8000-000000000002", name: "帽子", slug: "category-1", product_count: 0, live_product_count: 0 });
    const { unmount } = render(<PlatformCategoryManager canManage />);
    await user.click(await screen.findByRole("button", { name: "新增分类" }));
    const panel = screen.getByRole("complementary", { name: "新增分类" });
    await user.type(within(panel).getByLabelText("新分类名称"), "帽子");
    await user.type(within(panel).getByRole("textbox", { name: /操作说明/u }), "新增帽子分类");
    await user.click(within(panel).getByRole("button", { name: "新增分类" }));
    expect(api.createManagedCategory).toHaveBeenCalledWith({ name: "帽子", allows_products: true, sort_order: 0, reason: "新增帽子分类" }, expect.any(String));
    expect(await screen.findByText(/已新增分类“帽子”/u)).toBeInTheDocument();
    unmount();
    render(<PlatformCategoryManager canManage={false} />);
    expect(await screen.findByText("项链")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "新增分类" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "查看" }));
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();
  });
});
