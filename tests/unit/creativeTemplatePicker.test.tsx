import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreativeTemplatePicker } from "../../src/app/components/CreativeTemplatePicker";
import { buildCreativeTemplateCatalog } from "../../src/app/data/createTemplates";

afterEach(cleanup);

describe("CreativeTemplatePicker", () => {
  it("owns category filtering and returns the selected template", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const templates = buildCreativeTemplateCatalog().templates;

    render(
      <CreativeTemplatePicker
        open
        templates={templates}
        onClose={onClose}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByRole("button", { name: "推荐" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("星爪纪念戒")).toBeInTheDocument();
    expect(screen.queryByText("星月故事项链")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "店铺" }));

    expect(screen.getByRole("button", { name: "店铺" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("星爪纪念戒")).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name:"搜索创作模板" }), "星月故事项链");
    await user.click(screen.getByRole("button", { name: /星月故事项链/ }));

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "necklace-moon" }),
    );

    await user.click(screen.getByRole("button", { name: "关闭模板选择" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders nothing while closed", () => {
    render(
      <CreativeTemplatePicker
        open={false}
        templates={buildCreativeTemplateCatalog().templates}
        onClose={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("creative-template-picker")).not.toBeInTheDocument();
  });

  it("searches and filters templates with a recoverable empty state", async () => {
    const user = userEvent.setup();
    render(
      <CreativeTemplatePicker
        open
        templates={buildCreativeTemplateCatalog().templates}
        onClose={vi.fn()}
        onSelect={vi.fn()}
      />,
    );

    await user.type(screen.getByRole("textbox", { name:"搜索创作模板" }), "完全不存在的模板");
    expect(screen.getByText("没有匹配的模板")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name:"查看当前来源全部模板" }));
    await user.click(screen.getByRole("button", { name:/^T恤$/ }));
    expect(screen.getByText("弧光解构短袖")).toBeInTheDocument();
    expect(screen.getByText(/个匹配模板/)).toBeInTheDocument();
  });

  it("shows account-scoped recent templates before category browsing", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const templates = buildCreativeTemplateCatalog().templates;
    const recentTemplate = templates[0];
    render(
      <CreativeTemplatePicker
        open
        templates={templates}
        recentTemplates={[{
          templateKey: recentTemplate.id,
          templateTitle: recentTemplate.title,
          productType: recentTemplate.productType,
          sourceType: recentTemplate.sourceType,
          previewUrl: recentTemplate.img,
          useCount: 3,
          lastUsedAt: "2026-07-31T00:00:00.000Z",
        }]}
        onClose={vi.fn()}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText("仅当前账号可见")).toBeInTheDocument();
    expect(screen.getByText("3 次使用")).toBeInTheDocument();
    await user.click(screen.getAllByText(recentTemplate.title)[0]);
    expect(onSelect).toHaveBeenCalledWith(recentTemplate);
  });
});
