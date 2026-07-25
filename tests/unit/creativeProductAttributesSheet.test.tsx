import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreativeProductAttributesSheet } from "../../src/app/components/CreativeProductAttributesSheet";
import type { CreativeTemplate } from "../../src/app/data/createTemplates";

afterEach(cleanup);

const clothingTemplate: CreativeTemplate = {
  id: "attributes-test",
  category: "recommended",
  kind: "clothing",
  icon: "jacket",
  productType: "服装",
  title: "属性测试服装",
  source: "测试店铺",
  sourceType: "店铺模板",
  img: "/test.png",
  prompt: "测试属性",
  tags: [],
  attrs: {
    materials: ["棉", "涤纶"],
    sizes: ["M", "L"],
    mainColors: [["白色", "#ffffff"], ["黑色", "#111111"]],
    accentColors: [["蓝色", "#0ea5e9"], ["橙色", "#f97316"]],
    positions: ["胸前", "背面"],
    engraveLabel: "名字",
  },
};

describe("CreativeProductAttributesSheet", () => {
  it("keeps attribute controls connected to the parent-owned values", async () => {
    const user = userEvent.setup();
    const onMaterialChange = vi.fn();
    const onToneChange = vi.fn();
    const onAccentChange = vi.fn();
    const onSizeChange = vi.fn();
    const onPositionChange = vi.fn();
    const onEngravingChange = vi.fn();
    const onClose = vi.fn();

    render(
      <CreativeProductAttributesSheet
        open
        template={clothingTemplate}
        materialOptions={clothingTemplate.attrs.materials ?? []}
        colorOptions={clothingTemplate.attrs.mainColors ?? []}
        sizeOptions={clothingTemplate.attrs.sizes ?? []}
        positionOptions={clothingTemplate.attrs.positions ?? []}
        activeMaterial="棉"
        activeTone={["白色", "#ffffff"]}
        activeAccent={["蓝色", "#0ea5e9"]}
        activeSize="M"
        activePosition="胸前"
        engraving=""
        onMaterialChange={onMaterialChange}
        onToneChange={onToneChange}
        onAccentChange={onAccentChange}
        onSizeChange={onSizeChange}
        onPositionChange={onPositionChange}
        onEngravingChange={onEngravingChange}
        onClose={onClose}
      />,
    );

    expect(screen.getByText("属性测试服装")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "棉" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "涤纶" }));
    await user.click(screen.getByRole("button", { name: "黑色" }));
    await user.click(screen.getByRole("button", { name: "橙色" }));
    await user.click(screen.getByRole("button", { name: "L" }));
    await user.click(screen.getByRole("button", { name: "背面" }));
    fireEvent.change(screen.getByPlaceholderText("名字 / 日期 / 暗号"), {
      target: { value: "12345678901234567890" },
    });
    await user.click(screen.getByRole("button", { name: "应用属性" }));

    expect(onMaterialChange).toHaveBeenCalledWith("涤纶");
    expect(onToneChange).toHaveBeenCalledWith("黑色");
    expect(onAccentChange).toHaveBeenCalledWith("橙色");
    expect(onSizeChange).toHaveBeenCalledWith("L");
    expect(onPositionChange).toHaveBeenCalledWith("背面");
    expect(onEngravingChange).toHaveBeenCalledWith("1234567890123456");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not render without an open template", () => {
    render(
      <CreativeProductAttributesSheet
        open={false}
        template={null}
        materialOptions={[]}
        colorOptions={[]}
        sizeOptions={[]}
        positionOptions={[]}
        engraving=""
        onMaterialChange={vi.fn()}
        onToneChange={vi.fn()}
        onAccentChange={vi.fn()}
        onSizeChange={vi.fn()}
        onPositionChange={vi.fn()}
        onEngravingChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("creative-product-attributes")).not.toBeInTheDocument();
  });
});
