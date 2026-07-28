import { describe, expect, it } from "vitest";

import {
  buildDisplayAnglePrompt,
  DISPLAY_VIEW_ANGLES,
  getDisplayAngleLabel,
  getNextDisplayAngle,
  type DisplayViewAngle,
} from "../../src/app/utils/displayRotation";

describe("display rotation", () => {
  it("defines one unique entry for every supported angle", () => {
    expect(DISPLAY_VIEW_ANGLES.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: "front", label: "正面" },
      { id: "side", label: "侧面" },
      { id: "back", label: "背面" },
    ]);
    expect(new Set(DISPLAY_VIEW_ANGLES.map(item => item.id)).size).toBe(3);
  });

  it.each([
    ["front", "正面"],
    ["side", "侧面"],
    ["back", "背面"],
  ] as const)("labels %s as %s", (angle, label) => {
    expect(getDisplayAngleLabel(angle)).toBe(label);
  });

  it("falls back to the front label for an invalid angle", () => {
    expect(getDisplayAngleLabel("diagonal" as DisplayViewAngle)).toBe("正面");
  });

  it("cycles front, side, back, then front again", () => {
    expect(getNextDisplayAngle("front")).toBe("side");
    expect(getNextDisplayAngle("side")).toBe("back");
    expect(getNextDisplayAngle("back")).toBe("front");
  });

  it("recovers from an invalid current angle by returning front", () => {
    expect(getNextDisplayAngle("diagonal" as DisplayViewAngle)).toBe("front");
  });

  it.each([
    ["front", "正对镜头"],
    ["side", "旋转约 90 度"],
    ["back", "背对镜头"],
  ] as const)("builds a stable prompt for the %s view", (angle, direction) => {
    const prompt = buildDisplayAnglePrompt({ basePrompt: "生成测试画面。", angle });

    expect(prompt).toMatch(/^生成测试画面。 /);
    expect(prompt).toContain(direction);
    expect(prompt).toContain("只改变主体朝向与相机观察角度");
    expect(prompt).toContain("不添加或删除任何产品");
  });

  it("uses the front camera direction for an invalid angle", () => {
    const prompt = buildDisplayAnglePrompt({
      basePrompt: "基础提示。",
      angle: "diagonal" as DisplayViewAngle,
    });

    expect(prompt).toContain("展示主体正对镜头");
  });
});
