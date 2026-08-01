import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreativeProductPreview } from "../../src/app/components/CreativeProductPreview";
import type { CreativeTemplate } from "../../src/app/data/createTemplates";

afterEach(cleanup);

const previewTemplate: CreativeTemplate = {
  id: "preview-test",
  category: "recommended",
  kind: "clothing",
  icon: "jacket",
  productType: "滑雪服",
  title: "实时预览测试滑雪服",
  source: "测试店铺",
  sourceType: "店铺模板",
  img: "/template.png",
  prompt: "测试实时预览",
  tags: [],
  attrs: {},
};

describe("CreativeProductPreview", () => {
  it("keeps both empty-state template entries connected to the parent", async () => {
    const user = userEvent.setup();
    const onSelectTemplate = vi.fn();

    render(
      <CreativeProductPreview
        template={null}
        generating={false}
        aiStage="idle"
        currentViewLabel="正面"
        canUndo={false}
        onSelectTemplate={onSelectTemplate}
        onComplete={vi.fn()}
        onCycleView={vi.fn()}
        onOpenAttributes={vi.fn()}
        onUndo={vi.fn()}
      />,
    );

    expect(screen.getByTestId("create-hero")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "选择产品模板" }));
    await user.click(screen.getByRole("button", { name: "选择模板" }));
    expect(onSelectTemplate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "完成创作" })).not.toBeInTheDocument();
  });

  it("renders the applied image and forwards every preview control", async () => {
    const user = userEvent.setup();
    const onSelectTemplate = vi.fn();
    const onComplete = vi.fn();
    const onCycleView = vi.fn();
    const onOpenAttributes = vi.fn();
    const onUndo = vi.fn();

    render(
      <CreativeProductPreview
        template={previewTemplate}
        generatedImageUrl="/generated.png"
        generating
        activePipelineStage={{
          id: "visual_generation",
          label: "生成效果",
          detail: "正在渲染可制造方案",
          status: "active",
        }}
        aiStage="generating"
        currentViewLabel="细节"
        canUndo
        onSelectTemplate={onSelectTemplate}
        onComplete={onComplete}
        onCycleView={onCycleView}
        onOpenAttributes={onOpenAttributes}
        onUndo={onUndo}
      />,
    );

    expect(screen.getByRole("img", { name: previewTemplate.title })).toHaveAttribute(
      "src",
      "/generated.png",
    );
    expect(screen.getByTestId("create-refresh-scan")).toBeInTheDocument();
    expect(screen.getByText("生成效果")).toBeInTheDocument();
    expect(screen.getByText("正在渲染可制造方案")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "切换模板" }));
    await user.click(screen.getByRole("button", { name: "完成创作" }));
    await user.click(screen.getByRole("button", { name: "切换产品视角，当前细节" }));
    await user.click(screen.getByRole("button", { name: "产品属性" }));
    await user.click(screen.getByRole("button", { name: "回到上一版" }));

    expect(onSelectTemplate).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onCycleView).toHaveBeenCalledOnce();
    expect(onOpenAttributes).toHaveBeenCalledOnce();
    expect(onUndo).toHaveBeenCalledOnce();
  });
});
