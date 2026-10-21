// @vitest-environment node
import { describe, expect, it } from "vitest";
import { chooseComposition, designZones } from "../../server/context/design-zones.ts";

const COLORS = ["红色", "橙色", "黄色", "绿色", "蓝色", "靛色", "紫色"];
const MOTIF = "复杂密集重复的彩虹渐变星星，保留两处视觉焦点和七种颜色";
const PHOTO = { url: "https://staging.fcztcx.com/offline-eval-synthetic/phone-case.png", sha256: "a".repeat(64) };

function decide(process: string, style?: string) {
  const zones = designZones([{
    kind: "area", option: "背面净面", view: "back", center_x: 400, center_y: 400,
    max_width_cm: 6, max_height_cm: 8, px_per_cm: 40, max_colors: 3,
    processes: [process], photo: PHOTO,
  }]);
  return chooseComposition({
    zones, allowedProcesses: [process],
    editableAttributes: [{ label: "图案位置", options: ["背面净面"] }],
    attributes: { "定制·工艺": process, "定制·图案位置": "背面净面" },
    brief: {
      designElements: ["图案：" + MOTIF + "，宽4厘米", "位置：背面净面", ...(style ? ["风格：" + style] : [])],
      colors: COLORS,
    },
    generationPrompt: MOTIF, productType: "手机壳", briefSawAttributes: true,
  });
}

describe("design quality guidance preserves explicit visual intent", () => {
  it.each([
    { process: "UV 打印", style: undefined },
    { process: "热升华", style: undefined },
    { process: "UV 打印", style: "街头涂鸦" },
    { process: "热升华", style: "街头涂鸦" },
  ])("keeps a complex seven-colour gradient for $process with style $style", ({ process, style }) => {
    const decision = decide(process, style);
    if (!("command" in decision)) throw new Error("Expected composition command, got " + decision.fallback);
    const { command } = decision;
    if (!command.artwork) throw new Error("Expected artwork composition");
    expect(command.process).toBe(process);
    expect(command.artwork.prompt).toContain(MOTIF);
    expect(command.artwork.prompt).toContain("配色：" + COLORS.join("、") + "。");
    expect(command.artwork.width_cm).toBe(4);
    expect(command.artwork.prompt).toContain("优先保留用户指定的复杂细节、多彩、重复元素和多焦点");
    expect(command.artwork.prompt).toContain("仅在用户未指定之处安排视觉秩序、元素层次、配色关系和留白");
    expect(command.artwork.prompt).not.toMatch(/最多 \d+ 种颜色/u);
    // A plain keyable background remains required; it does not prohibit gradients in the motif.
    expect(command.artwork.negative_prompt).not.toMatch(/(?:^|，)(?:彩虹渐变|渐变)(?:，|$)/u);
    expect(command.artwork.negative_prompt).toContain("渐变背景");
  });

  it.each(["丝网印刷", "烫金", "激光雕刻图案"])("retains the hard colour limit for %s", process => {
    expect(decide(process)).toEqual({ fallback: "COLORS_EXCEED_PROCESS_LIMIT" });
  });
});
