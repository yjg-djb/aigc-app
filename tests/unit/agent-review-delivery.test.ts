// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { agentReviewDeliverable } from "../../server/context/agent-review-delivery.ts";
import { captureAgentPrivateBinding } from "../../server/context/creative-agent-private-result.ts";
import { captureReviewedDesignSource } from "../../server/context/creative-agent-reviewed-design.ts";
import { captureAgentSubmission, type AgentSubmission } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentArtifactAdapter } from "../../server/integrations/creative-agent-artifact-adapter.ts";
import { reviewedDesignWire } from "../fixtures/creative-agent-reviewed-design.ts";

const PLACED = { format: "ido-composition-v1", option: "正面居中" };
/** What the engine records for a placed design whose review did not pass (2026-10-20). */
function deviating(changes: Record<string, unknown> = {}) {
  return { delivery: "accepted_with_deviations", deviations: ["翅膀缺少蓝色和黄色"], quality: { passed: true },
    visual_review: { reviewed: true, passed: false, product_structure_valid: true, manufacturing_plausible: true, user_intent_score: 0.75,
      missing_requirements: ["翅膀缺少蓝色和黄色"], violations: [], ...changes } };
}

describe("which creative reviews let their bytes be delivered", () => {
  const output = { quality: { passed: true }, composition: PLACED };
  it("delivers a passed review, and a placed design accepted with its deviations", () => {
    expect(agentReviewDeliverable({ quality: { passed: true }, visual_review: { reviewed: true, passed: true } }, { quality: { passed: true } })).toBe(true);
    expect(agentReviewDeliverable(deviating(), output)).toBe(true);
  });
  it("re-checks everything that must still block a deviation", () => {
    const refused: [string, Record<string, unknown>, Record<string, unknown>][] = [
      ["not placed", deviating(), { quality: { passed: true } }],
      ["broken product", deviating({ product_structure_valid: false }), output],
      ["not producible", deviating({ manufacturing_plausible: false }), output],
      ["far off", deviating({ user_intent_score: 0.4 }), output],
      ["wrong engraving", deviating({ violations: ["刻字顺序错误"] }), output],
      ["wrong lettering", deviating({ missing_requirements: ["lettering reads PP"] }), output],
      ["unreviewed", deviating({ reviewed: false }), output],
      ["passed and deviating", deviating({ passed: true }), output],
      ["output quality", deviating(), { ...output, quality: { passed: false } }],
      ["asset quality", { ...deviating(), quality: { passed: false } }, output],
      ["other decision", { ...deviating(), delivery: "accepted" }, output],
      ["too many notes", { ...deviating(), deviations: ["a", "b", "c", "d"] }, output],
      ["notes without decision", { ...deviating(), delivery: undefined }, output],
    ];
    for (const [label, review, out] of refused) expect(agentReviewDeliverable(review, out), label).toBe(false);
  });
});

function setup(review: Record<string, unknown>, placed = true) {
  const bytes = Buffer.from("synthetic-composed-jpeg");
  const userId = randomUUID(), projectId = randomUUID(), generationId = randomUUID(), scope = "a".repeat(64);
  const submission: AgentSubmission = { ...captureAgentSubmission(scope, userId, { project_id: projectId, idempotency_key: randomUUID(), creative: { text: "彩虹大蝴蝶" } }),
    userId, projectId, generationId, state: "bound", taskId: randomUUID(), dispatchToken: randomUUID(), createdAt: "2026-10-20T00:00:00Z", updatedAt: "2026-10-20T00:00:00Z" };
  const receipt = { ...captureAgentPrivateBinding(submission), artifactId: randomUUID(), providerRequestId: "provider-request", reviewId: "content-safety-review",
    reviewPolicy: "synthetic-safety-v1", sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/jpeg" as const,
    expiresAt: "2027-01-01T00:00:00Z" };
  const wire = reviewedDesignWire(receipt);
  const output = wire.result.image_agent as Record<string, unknown> & { images: Record<string, unknown>[]; asset_reviews: Record<string, unknown>[] };
  output.images[0]!.url = "data:image/jpeg;base64," + bytes.toString("base64");
  output.asset_reviews[0] = { ...output.asset_reviews[0]!, ...review,
    reference_sha256: createHash("sha256").update(String(output.images[0]!.url)).digest("hex") };
  if (placed) output.composition = PLACED;
  const task: CreativeAgentTask = { taskId: submission.taskId!, taskVersion: 2, status: "completed", providerStatus: "completed", result: wire.result,
    error: null, createdAt: null, updatedAt: new Date().toISOString() };
  const port = createCreativeAgentArtifactAdapter({ scopeHash: submission.scopeHash, allowedOrigins: ["https://synthetic.invalid"], retentionMs: 3600000,
    fetcher: vi.fn(async () => new Response(bytes)) });
  return { port, submission, task, receipt, bytes };
}

describe("a placed design accepted with deviations reaches the user and can be confirmed", () => {
  it("imports its exact bytes and becomes a confirmable reviewed design source", async () => {
    const h = setup(deviating());
    expect((await h.port.read(h.submission, h.task, new AbortController().signal)).bytes).toEqual(h.bytes);
    expect(captureReviewedDesignSource(h.submission, h.task, h.receipt)).toMatchObject({ assetSha256: h.receipt.sha256 });
  });
  it("is refused on both paths when something blocks it", async () => {
    for (const h of [setup(deviating({ product_structure_valid: false })), setup(deviating({ user_intent_score: 0.3 }))]) {
      await expect(h.port.read(h.submission, h.task, new AbortController().signal)).rejects.toThrow();
      expect(() => captureReviewedDesignSource(h.submission, h.task, h.receipt)).toThrow();
    }
    const unplaced = setup(deviating(), false);
    expect(() => captureReviewedDesignSource(unplaced.submission, unplaced.task, unplaced.receipt)).toThrow();
  });
});

// Synthetic review payloads: exercise the actual API import/confirmation paths without a model.
describe("quality advice preserves delivery and byte verification", () => {
  const advice = {
    score: 0.3,
    aesthetic_coherence: 0.2,
    strengths: ["[配色] 保留了用户要求的彩虹颜色"],
    recommendations: [
      "[构图] 可微调区域内留白，保持原尺寸和位置",
      "[焦点] 保留重复主体，只调整非必要装饰",
      "[配色] 保留全部指定颜色",
      "[细节密度] 保留用户要求的繁复风格",
      "[产品适配] 文字 text 与字母保持原样，仅优化对比",
    ],
    rationale: "质量建议不表示生产打样通过。\n[delivery_policy_audit: raw_model_passed=false]",
  };

  it.each([true, false])("imports and confirms faithful bytes with advisory scores (passed=%s)", async passed => {
    const withAdvice = deviating(advice);
    const review = passed
      ? { quality: withAdvice.quality, visual_review: { ...withAdvice.visual_review, passed: true, missing_requirements: [] } }
      : withAdvice;
    const h = setup(review);
    expect((await h.port.read(h.submission, h.task, new AbortController().signal)).bytes).toEqual(h.bytes);
    expect(captureReviewedDesignSource(h.submission, h.task, h.receipt)).toMatchObject({ assetSha256: h.receipt.sha256 });
  });

  it.each([
    { product_structure_valid: false },
    { manufacturing_plausible: false },
    { reviewed: false },
    { user_intent_score: 0.4 },
    { missing_requirements: ["文字应为 PP，实际为 QQ"] },
    { violations: ["lettering was reordered"] },
  ])("keeps a hard blocker despite positive quality advice: %j", async blocker => {
    const h = setup(deviating({ ...advice, score: 1, aesthetic_coherence: 1, ...blocker }));
    await expect(h.port.read(h.submission, h.task, new AbortController().signal)).rejects.toThrow();
    expect(() => captureReviewedDesignSource(h.submission, h.task, h.receipt)).toThrow();
  });

  it.each(["content_sha256", "reference_sha256"])("still rejects a changed %s with quality advice", async digestField => {
    const h = setup(deviating(advice));
    const output = (h.task.result as { image_agent: { asset_reviews: Record<string, unknown>[] } }).image_agent;
    output.asset_reviews[0]![digestField] = "0".repeat(64);
    await expect(h.port.read(h.submission, h.task, new AbortController().signal)).rejects.toThrow();
    expect(() => captureReviewedDesignSource(h.submission, h.task, h.receipt)).toThrow();
  });
});
