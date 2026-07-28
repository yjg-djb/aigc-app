import { describe, expect, it } from "vitest";

import {
  areDisplayProductsCompatible,
  buildDisplayGenerationPrompt,
  getDisplayModeLabel,
  getDisplayScenes,
  getDisplaySlot,
  getDisplaySubjectKind,
  getDisplaySubjectLabel,
  type DisplaySubjectKind,
} from "../../src/app/utils/displayCompatibility";

describe("display compatibility", () => {
  it.each([
    ["连帽滑雪服", "person"],
    ["汽车配饰-座椅套", "vehicle"],
    ["透明手机壳", "device"],
    ["定制滑雪板", "sport"],
    ["家居摆件", "scene"],
    ["", "scene"],
  ] as const)("classifies %j as %s", (productType, expected) => {
    expect(getDisplaySubjectKind(productType)).toBe(expected);
  });

  it("uses the first matching subject category for an ambiguous product type", () => {
    expect(getDisplaySubjectKind("汽车配饰手机壳")).toBe("vehicle");
  });

  it.each([
    ["T恤", "虚拟试衣"],
    ["车载香薰", "汽车搭配"],
    ["耳机", "数码搭配"],
    ["运动装备", "运动装备展示"],
    ["马克杯", "场景展示"],
  ] as const)("maps %j to its display mode", (productType, expected) => {
    expect(getDisplayModeLabel(productType)).toBe(expected);
  });

  it.each([
    ["person", "数字模特"],
    ["vehicle", "汽车主体"],
    ["device", "设备主体"],
    ["sport", "运动场景"],
    ["scene", "展示场景"],
  ] as const)("maps %s to its subject label", (kind, expected) => {
    expect(getDisplaySubjectLabel(kind)).toBe(expected);
  });

  it("falls back to the scene label for an invalid subject kind", () => {
    expect(getDisplaySubjectLabel("unknown" as DisplaySubjectKind)).toBe("展示场景");
  });

  it.each([
    ["真丝睡衣", "套装"],
    ["滑雪服", "上装"],
    ["半身裙", "下装"],
    ["滑雪头盔", "头部"],
    ["滑雪板", "滑雪板"],
    ["对戒", "手指"],
    ["手链", "手腕"],
    ["吊坠", "颈部"],
    ["耳饰", "耳部"],
    ["运动鞋", "鞋履"],
    ["箱包", "箱包"],
    ["手机壳", "手机"],
    ["耳机", "耳机"],
    ["未知品类", "未知品类"],
    ["", ""],
  ] as const)("maps %j to slot %j", (productType, expected) => {
    expect(getDisplaySlot(productType)).toBe(expected);
  });

  it("compares products by their subject category", () => {
    expect(areDisplayProductsCompatible("T恤", "项链")).toBe(true);
    expect(areDisplayProductsCompatible("T恤", "手机壳")).toBe(false);
    expect(areDisplayProductsCompatible("未知甲", "未知乙")).toBe(true);
  });

  it.each([
    ["person", false, ["上身效果", "通勤搭配", "生活方式", "户外穿搭"]],
    ["person", true, ["雪场穿搭", "滑行动态", "装备特写", "雪山合影"]],
    ["vehicle", false, ["车内搭配", "城市出行", "露营场景", "细节特写"]],
    ["device", false, ["桌面搭配", "通勤使用", "礼物展示", "细节特写"]],
    ["sport", false, ["雪场动态", "装备全景", "雪山合影", "细节特写"]],
    ["scene", false, ["生活方式", "礼物展示", "户外场景", "细节特写"]],
  ] as const)("returns scenes for %s (ski=%s)", (kind, hasSkiProduct, expected) => {
    expect(getDisplayScenes(kind, hasSkiProduct)).toEqual(expected);
  });

  it("uses scene defaults for an invalid subject kind", () => {
    expect(getDisplayScenes("unknown" as DisplaySubjectKind, true)).toEqual([
      "生活方式",
      "礼物展示",
      "户外场景",
      "细节特写",
    ]);
  });

  it.each([
    ["person", "执行专业虚拟试衣", "不新增未选择的服装或饰品"],
    ["vehicle", "执行汽车配饰搭配", "不加入人物服装或无关产品"],
    ["device", "执行数码配件搭配", "保持设备型号和结构可信"],
    ["sport", "作为真实运动装备", "运动环境必须真实"],
    ["scene", "生成真实、高级、完整可见", "使用关系合理"],
  ] as const)("builds the %s generation prompt", (kind, opening, requirement) => {
    const prompt = buildDisplayGenerationPrompt({
      kind,
      titles: "作品甲、作品乙",
      subjectName: "测试主体",
      scene: "测试场景",
    });

    expect(prompt).toContain(opening);
    expect(prompt).toContain("作品甲、作品乙");
    expect(prompt).toContain("测试场景");
    expect(prompt).toContain(requirement);
    if (kind !== "scene") expect(prompt).toContain("测试主体");
  });

  it("falls back to a scene prompt for an invalid subject kind", () => {
    expect(buildDisplayGenerationPrompt({
      kind: "unknown" as DisplaySubjectKind,
      titles: "作品",
      subjectName: "主体",
      scene: "展厅",
    })).toBe("为作品生成真实、高级、完整可见的展厅场景。保留每件作品的造型、颜色、材质和定制细节，并确保物品之间的比例与使用关系合理。");
  });
});
