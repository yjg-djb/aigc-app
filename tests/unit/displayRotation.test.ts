import { describe, expect, it } from "vitest";
import {
  buildDisplayAnglePrompt,
  getDisplayAngleLabel,
  getNextDisplayAngle,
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
});
