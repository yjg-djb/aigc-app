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
});
