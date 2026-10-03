import { describe, expect, it } from "vitest";
import { buildGenerationPrompt } from "../../server/context/ai-generation.ts";

describe("product text and scene typography boundaries", () => {
  it("keeps a requested inscription in the design prompt without a blanket text ban", () => {
    const request = "在银色戒指内侧刻 A&B，保留开口结构";
    const prompt = buildGenerationPrompt({ title: "纪念戒指", productType: "戒指", prompt: request }, "product");
    expect(prompt).toContain(request);
    expect(prompt).toContain("Honor requested on-product lettering, engraving and original graphics.");
    expect(prompt).toContain("Do not add unrequested captions, labels or graphic marks outside the product.");
    expect(prompt).not.toMatch(/No text|No logo|No watermark/iu);
  });

  it("preserves text from the saved design in its scene while keeping scene overlays unrequested", () => {
    const prompt = buildGenerationPrompt({ title: "纪念戒指", productType: "戒指", prompt: "放在浅色展台上" }, "scene");
    expect(prompt).toContain("Preserve the exact product design.");
    expect(prompt).toContain("Preserve existing on-product lettering, engraving and graphics from the supplied design.");
    expect(prompt).toContain("Do not add unrequested captions, labels or graphic marks outside the product.");
    expect(prompt).not.toMatch(/No text|No logo|No watermark/iu);
  });
});
