import { describe, expect, it } from "vitest";
import {
  buildDisplayAnglePrompt,
  getDisplayAngleLabel,
  getNextDisplayAngle,
  shouldShowDisplayRefreshScan,
} from "../../src/app/utils/displayRotation";

describe("display rotation", () => {
  it("cycles through front, side and back views", () => {
    expect(getNextDisplayAngle("front")).toBe("side");
    expect(getNextDisplayAngle("side")).toBe("back");
    expect(getNextDisplayAngle("back")).toBe("front");
  });

  it("keeps the base prompt and adds the selected camera direction", () => {
    const prompt = buildDisplayAnglePrompt({ basePrompt: "保留服装细节", angle: "side" });

    expect(prompt).toContain("保留服装细节");
    expect(prompt).toContain(getDisplayAngleLabel("side"));
  });

  it("shows the refresh scan only while the front view is generating", () => {
    expect(shouldShowDisplayRefreshScan(["front"])).toBe(true);
    expect(shouldShowDisplayRefreshScan(["side"])).toBe(false);
    expect(shouldShowDisplayRefreshScan(["back"])).toBe(false);
    expect(shouldShowDisplayRefreshScan([])).toBe(false);
  });
});
