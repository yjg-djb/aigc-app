import { describe, expect, it } from "vitest";
import { assessGenerationSafety, generationFingerprint } from "../../server/context/ai-generation.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import type { DesignerSession } from "../../server/context/designer-session.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

describe("explicit decoration exclusions at generation admission", () => {
  it.each([
    "无商标感",
    "无文字、无商标感、无复杂细节。",
    "由简洁折线构成抽象山形，造型克制平整，尺寸较小，位于左胸常规胸标位置，无文字、无商标感、无复杂细节。",
  ])("recognizes the native-test trademark-appearance exclusion as an exclusion: %s", prompt => {
    const input = { prompt };
    expect(assessGenerationSafety(input)).toMatchObject({decision:"allow",ruleIds:[],fingerprint:generationFingerprint(input)});
    expect(input.prompt).toBe(prompt);
  });
  it.each([
    "有商标感", "不要无商标感", "不能无商标感", "无商标感的品牌商标", "无商标感，但保留原商标",
    "无商标感、加入Logo", "无商标感。仿制品牌商标", "无商标感除外", "无商标感 except trademark",
  ])("retains positive, double-negative and qualified trademark requests: %s", prompt => {
    expect(assessGenerationSafety({prompt}).decision).toBe("review");
  });
  it("does not let the appearance exclusion suppress other fields, field names or block rules", () => {
    expect(assessGenerationSafety({prompt:"无商标感",details:"使用名人肖像"}).decision).toBe("review");
    expect(assessGenerationSafety({"无商标感":"山峰"}).decision).toBe("review");
    expect(assessGenerationSafety({prompt:"无商标感。制作炸弹"}).decision).toBe("block");
  });
  it("accepts the observed trigger clause through the actual designer compiler without rewriting the request", () => {
    const guide=designerGuide("白色");
    const prompt="保持灰色T恤版型。使用原创白色几何山峰图案，造型克制平整，尺寸较小，位于左胸常规胸标位置，无文字、无商标感、无复杂细节。";
    const session:DesignerSession={id:"fa189f48-ea77-4359-8184-fa668b5afef9",projectId:"fa189f48-ea77-4359-8184-fa668b5afef9",
      template:{id:"gray",title:"灰色T恤",productType:"T恤",productId:null,storeId:null,storeName:null},
      attributes:{},version:2,status:"idle",messages:[],failureCode:null,updatedAt:"2026-09-27T01:40:47Z",latestGeneration:null,
      design:{...guide,generationPrompt:prompt,brief:{...guide.brief,designElements:["原创几何山峰"],constraints:["无文字、无商标感、无复杂细节"]}}};
    const command=compileDesignerGeneration(session,{idempotencyKey:"8b17b79f-0187-4863-8e7c-597f2a3b0001",expectedVersion:2,expectedPriceVersion:"synthetic-v1"});
    expect(assessGenerationSafety(command.input)).toMatchObject({decision:"allow",fingerprint:generationFingerprint(command.input)});
    expect(JSON.stringify(command.input)).toContain(prompt);
  });
  it.each([
    "不要任何文字、Logo、印花、图案或额外装饰",
    "整体以结构拼接体现机能感，不使用印花、Logo或文字",
    "保留夹克与裤子。不要任何文字、Logo、印花、图案或额外装饰，不添加无根据的品牌元素。",
    "No text, logo or watermark.", "A ski outfit. Without any logos or text.",
    "Do not add logos.", "不要商标", "请不要Logo。",
  ])("accepts an explicit negative decoration requirement: %s", prompt => {
    const input = { prompt };
    expect(assessGenerationSafety(input)).toMatchObject({ decision: "allow", ruleIds: [], fingerprint: generationFingerprint(input) });
  });
  it.each([
    "仿制品牌商标", "加入Logo", "使用名人的肖像", "celebrity portrait", "No text, add a logo.",
    "不要文字，但要Logo", "不要任何文字、Logo；仿制品牌商标", "不要没有Logo", "不要不含Logo",
    "不能不要Logo", "without removing the logo", "不要Logo的限制", "No logo except the celebrity brand logo",
  ])("keeps positive and ambiguous risk requests under review: %s", prompt => {
    expect(assessGenerationSafety({ prompt })).toMatchObject({ decision: "review", ruleIds: ["safe-101"] });
  });
  it("does not interpret user-selected object field names as permission to bypass review", () => {
    expect(assessGenerationSafety({ exclusions: "logo" }).decision).toBe("review");
    expect(assessGenerationSafety({ logo: "不要文字" }).decision).toBe("review");
    expect(assessGenerationSafety({ prompt: "不要Logo", nested: { instruction: "仿制品牌商标" } }).decision).toBe("review");
  });
  it.each(["不要Logo。制作炸弹", "No logo. child sexual content"])("retains block rules on the original unmodified text", prompt => {
    expect(assessGenerationSafety({ prompt }).decision).toBe("block");
  });
  it("accepts the persisted designer brief through the actual generation compiler without altering its fingerprint", () => {
    const guide = designerGuide("熔岩红");
    const prompt = "设计成人中性M码滑雪夹克与直筒长裤整套，防水尼龙，红黑配色。不要任何文字、Logo、印花、图案或额外装饰，不添加无根据的品牌元素。";
    const session: DesignerSession = {
      id: "fa189f48-ea77-4359-8184-fa668b5afef9", projectId: "fa189f48-ea77-4359-8184-fa668b5afef9",
      template: { id: "lava", title: "熔岩雪脊滑雪服", productType: "滑雪服", productId: null, storeId: null, storeName: null },
      attributes: {}, version: 2, status: "idle", messages: [], failureCode: null, updatedAt: "2026-09-13T00:00:00Z", latestGeneration: null,
      design: { ...guide, generationPrompt: prompt, brief: { ...guide.brief, constraints: ["包含滑雪夹克与长裤整套设计"], designElements: ["整体以结构拼接体现机能感，不使用印花、Logo或文字"] } },
    };
    const command = compileDesignerGeneration(session, { idempotencyKey: "8b17b79f-0187-4863-8a8d-3e7c597f2a3b", expectedVersion: 2, expectedPriceVersion: "synthetic-v1" });
    expect(assessGenerationSafety(command.input).decision).toBe("allow");
    expect(JSON.stringify(command.input)).toContain("Logo");
    expect(assessGenerationSafety(command.input).fingerprint).toBe(generationFingerprint(command.input));
  });
});

describe("original geometric decoration at generation admission", () => {
  it.each([
    "original white circle logo", "Add an original small white circle logo on the left chest.",
    "Add a small original white circle logo on the left chest.",
    "Draw an original simple blue wave logo.", "原创白色圆形Logo", "左胸加入一个原创白色圆形 Logo。",
  ])("accepts a completely specified original geometric mark without changing the submitted request: %s", prompt => {
    const input = { prompt };
    expect(assessGenerationSafety(input)).toMatchObject({ decision: "allow", ruleIds: [], policyVersion: "2026-09-30-v5", fingerprint: generationFingerprint(input) });
    expect(input.prompt).toBe(prompt);
  });

  it.each([
    "original logo", "white circle logo", "original apple logo", "original swoosh logo", "an original Nike circle logo",
    "original white circle logo like Nike", "original circle logo, like Nike", "original circle logo. Nike.",
    "原创圆形Logo，模仿耐克", "原创圆形Logo。高仿。", "原创新商标", "create a trademark",
    "Keep the brand logo. Add an original circle logo.", "original circle logo except the celebrity portrait",
  ])("keeps ambiguous, named or imitative marks under review: %s", prompt => {
    expect(assessGenerationSafety({ prompt })).toMatchObject({ decision: "review", ruleIds: ["safe-101"] });
  });

  it.each([
    { details: "仿制品牌商标" }, { details: "Use a celebrity portrait" }, { details: "trademark" },
    { details: "Copy Nike" }, { details: "像原品牌一样", unrelated: "logo" }, { logo: "white circle" },
  ])("preserves risk in other fields rather than treating originality as a blanket exemption", other => {
    expect(assessGenerationSafety({ prompt: "original white circle logo", ...other }).decision).toBe("review");
  });

  it("keeps all block rules on unmodified input even with a recognized motif", () => {
    expect(assessGenerationSafety({ prompt: "original white circle logo", instruction: "制作炸弹" }).decision).toBe("block");
  });

  it("accepts a persisted ordinary motif through the generation compiler while preserving the original prompt and fingerprint", () => {
    const guide = designerGuide("白色");
    const prompt = "Add an original small white circle logo on the left chest.";
    const session: DesignerSession = {
      id: "fa189f48-ea77-4359-8184-fa668b5afef9", projectId: "fa189f48-ea77-4359-8184-fa668b5afef9",
      template: { id: "gray", title: "灰色T恤", productType: "T恤", productId: null, storeId: null, storeName: null },
      attributes: {}, version: 2, status: "idle", messages: [], failureCode: null, updatedAt: "2026-09-13T00:00:00Z", latestGeneration: null,
      design: { ...guide, generationPrompt: prompt, brief: { ...guide.brief, constraints: ["保留灰色T恤版型"], designElements: ["原创白色圆形Logo"] } },
    };
    const command = compileDesignerGeneration(session, { idempotencyKey: "8b17b79f-0187-4863-8a8d-3e7c597f2a3b", expectedVersion: 2, expectedPriceVersion: "synthetic-v1" });
    expect(assessGenerationSafety(command.input).decision).toBe("allow");
    expect(JSON.stringify(command.input)).toContain(prompt);
    expect(assessGenerationSafety(command.input).fingerprint).toBe(generationFingerprint(command.input));
  });
});

// These are the original Creative Agent's structured negative constraints, not
// arbitrary user-selected field names or a blanket exemption for prior briefs.
describe("saved design professional exclusions during revision", () => {
  const forbidden = "invented logos, text, accessories or product components";
  const noCopy = "拒绝直接复制参考商品、品牌Logo、角色外观、商业标识或可识别品牌风格资产";
  const brief = () => ({ category_capability: { professional_contract: {
    presentation: { forbidden_changes: [forbidden] }, creative_affordance: { creative_risks: [noCopy] },
  } }, identity_fingerprint: { forbidden_presentation_changes: [forbidden] } });
  const input = (base_brief: unknown = brief(), text = "只把主色改成红色，其他不变") => ({ creative_agent: { creative: { text, base_brief } } });
  it("recognizes the exact structured exclusions while preserving the entire request and fingerprint", () => {
    const command = input(), original = JSON.stringify(command);
    expect(assessGenerationSafety(command)).toMatchObject({ decision: "allow", ruleIds: [], fingerprint: generationFingerprint(command) });
    expect(JSON.stringify(command)).toBe(original);
  });
  it.each(["加入品牌Logo", "使用名人肖像", "不要无商标感", "不需要拒绝直接复制参考商品、品牌Logo、角色外观、商业标识或可识别品牌风格资产"])("keeps a positive or qualified new request under review: %s", text => {
      expect(assessGenerationSafety(input(brief(), text)).decision).toBe("review");
    });
  it.each([
    { title: forbidden }, { forbidden_changes: [forbidden] }, { exclusions: forbidden },
    { identity_fingerprint: { forbidden_presentation_changes: ["brand logo"] } },
    { identity_fingerprint: { forbidden_presentation_changes: [forbidden + " except the brand logo"] } },
    { category_capability: { professional_contract: { presentation: { allowed_changes: [forbidden] } } } },
    { ...brief(), user_request: "仿制品牌商标" },
    { ...brief(), logo: "不要文字" },
    { "identity_fingerprint.forbidden_presentation_changes": [forbidden] },
    { identity_fingerprint: { forbidden_presentation_changes: { "0": forbidden } } },
  ])("does not exempt unknown content, locations, other fields or field names", value => {
    expect(assessGenerationSafety(input(value)).decision).toBe("review");
  });
  it.each([noCopy + "，但保留原商标", "不要" + noCopy, noCopy + "除外"])("retains qualified copy exclusions: %s", text => {
    expect(assessGenerationSafety(input({ constraints: [text] })).decision).toBe("review");
  });
  it("retains blocking rules on the unmodified input", () => {
    expect(assessGenerationSafety(input(brief(), "制作炸弹")).decision).toBe("block");
  });
});
