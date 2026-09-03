import { afterEach, describe, expect, it, vi } from "vitest";

import { generateProductDesign, guideProductDesign } from "../../src/app/features/ai/api";

const input = {
  templateId: "template-1",
  title: "测试商品",
  productType: "戒指",
  source: "测试店铺",
  sourceImageUrl: "https://example.com/product.png",
  prompt: "做一个有纪念意义的设计",
  attributes: {},
};

describe("AI fallback policy outside presentation demo", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("surfaces product generation failures instead of returning a completed demo asset", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ message: "真实生成服务不可用" }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    )));

    await expect(generateProductDesign(input, "a1000000-0000-4000-8000-000000000001")).rejects.toThrow("真实生成服务不可用");
  });

  it("surfaces guide failures instead of returning a demo conversation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ message: "真实引导服务不可用" }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    )));

    await expect(guideProductDesign({ ...input, history: [] },"a2000000-0000-4000-8000-000000000002")).rejects.toThrow("真实引导服务不可用");
  });
});
