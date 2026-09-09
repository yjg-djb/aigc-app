import { readFileSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { planAgentFirstExperience } from "../../server/candidates/agent-first-experience-plan.ts";

const path = "docs/parallel/2026-09-08/functional-next/first-experience-plan.json";
const fixture = () => JSON.parse(readFileSync(path, "utf8"));
const estimate = (value: unknown) => planAgentFirstExperience(value, "2026-09-09");
const rate = (subject: string, priceMicros: number, perUnits = 1) => ({ subject, currency: "CNY", priceMicros, perUnits, sourceUrl: "https://quote.synthetic.invalid/pricing", checkedOn: "2026-09-09" });
function fullyPriced() {
  const plan = fixture(); plan.services.visionModel = "synthetic-vision";
  plan.quotes.image = rate(`volcengine:${plan.services.imageModel}`, 250000);
  plan.quotes.vision_input = rate("volcengine:synthetic-vision", 3200000, 1000000);
  plan.quotes.vision_output = rate("volcengine:synthetic-vision", 16000000, 1000000); return plan;
}
it("counts two complete device flows and both possible quality refinements without assuming missing prices are zero", () => {
  const result = estimate(fixture());
  expect(result.workload).toEqual({ creativeTasks: 2, displayTasks: 2, deliveredImages: 6, refinementAllowancePerOutput: 2, plannedImageCalls: 18, plannedVisionCalls: 18, requiredModerationCalls: 8, moderationAllowance: 10 });
  expect(result.knownEstimateMicros).toBe(1031755); expect(result.coveredEstimateMicros).toBeNull(); expect(result.coveredEstimateWithinBudget).toBeNull();
  expect(result.unresolvedQuotes).toEqual(["image", "vision_input", "vision_output"]);
  expect(result.liveExecutionAuthorized).toBe(false); expect(result.runtimeBudgetEnforced).toBe(false);
});
it("calculates token rates, per-thousand requests and partial storage months using integer money", () => {
  const result = estimate(fullyPriced()), values = Object.fromEntries(result.lines.map(line => [line.item, line.estimatedMicros]));
  expect(values).toEqual({ image: 4500000, vision_input: 1843200, vision_output: 1152000, moderation: 25000, storage_month: 5850, storage_put: 405, storage_get: 67500, storage_egress: 933000 });
  expect(result.coveredEstimateMicros).toBe(8526955); expect(result.coveredEstimateWithinBudget).toBe(true);
  expect(result.liveExecutionAuthorized).toBe(false); expect(result.implementationGaps).toEqual(["mobile_agent_task_routes"]);
  expect(result.acceptanceNeeded).toContain("model_allowance_provisioning"); expect(result.runtimeBudgetEnforced).toBe(false);
});
it("reports an exceeded proposal without treating a cheaper estimate as authorization", () => {
  const plan = fullyPriced(); plan.proposedBudgetMicros = 8000000;
  expect(estimate(plan).coveredEstimateWithinBudget).toBe(false); expect(estimate(plan).liveExecutionAuthorized).toBe(false);
});
it.each(["2026-08-01", "2026-09-10"])("does not include a stale or future quote checked on %s", checkedOn => {
  const plan = fullyPriced(); plan.quotes.image.checkedOn = checkedOn;
  const result = estimate(plan); expect(result.lines[0]?.state).toBe("quote_outdated"); expect(result.coveredEstimateMicros).toBeNull();
});
it("rounds a fractional micro-yuan upward and rejects unsafe arithmetic inputs", () => {
  const plan = fullyPriced(); plan.storage.putRequests = 7;
  expect(estimate(plan).lines.find(line => line.item === "storage_put")?.estimatedMicros).toBe(29);
  for (const bad of [NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
    plan.quotes.image.priceMicros = bad; expect(() => estimate(plan)).toThrow("AGENT_EXPERIENCE_PLAN_INVALID");
  }
});
it("binds rate subjects to exact models and regions and refuses unconverted currencies", () => {
  for (const change of [
    (plan: ReturnType<typeof fixture>) => { plan.services.imageModel = "another-model"; },
    (plan: ReturnType<typeof fixture>) => { plan.services.visionModel = null; },
    (plan: ReturnType<typeof fixture>) => { plan.services.storageRegion = "us-east-1"; },
    (plan: ReturnType<typeof fixture>) => { plan.quotes.image.currency = "USD"; },
  ]) { const plan = fullyPriced(); change(plan); expect(() => estimate(plan)).toThrow(); }
});
it("refuses under-counted moderation, duplicate outputs and storage allowances smaller than the delivery", () => {
  for (const change of [
    (plan: ReturnType<typeof fixture>) => { plan.reviewAllowance = 7; },
    (plan: ReturnType<typeof fixture>) => { plan.outputs = ["scene", "scene"]; },
    (plan: ReturnType<typeof fixture>) => { plan.outputs = ["three_views"]; },
    (plan: ReturnType<typeof fixture>) => { plan.storage.storedBytes = 100; },
    (plan: ReturnType<typeof fixture>) => { plan.storage.putRequests = 1; },
  ]) { const plan = fixture(); change(plan); expect(() => estimate(plan)).toThrow(); }
});
it("rejects unknown secret fields, authenticated pricing URLs and impossible dates", () => {
  const plan = fullyPriced();
  expect(() => estimate({ ...plan, apiKey: "secret-sentinel" })).toThrow();
  for (const sourceUrl of ["https://user:secret@quote.synthetic.invalid/pricing", "https://quote.synthetic.invalid/pricing?token=secret", "http://quote.synthetic.invalid/pricing"]) {
    plan.quotes.image.sourceUrl = sourceUrl; expect(() => estimate(plan)).toThrow();
  }
  plan.quotes.image.sourceUrl = "https://quote.synthetic.invalid/pricing"; plan.quotes.image.checkedOn = "2026-02-30";
  expect(() => estimate(plan)).toThrow();
});
it("hashes an immutable captured plan independently of key/output order and review date", () => {
  const plan = fixture(), first = estimate(plan); plan.outputs.reverse();
  const reordered = Object.fromEntries(Object.entries(plan).reverse());
  expect(estimate(reordered).planSha256).toBe(first.planSha256);
  expect(planAgentFirstExperience(plan, "2026-09-10").planSha256).toBe(first.planSha256);
  plan.quotes.moderation.priceMicros++; expect(estimate(plan).planSha256).not.toBe(first.planSha256);
  expect(first.lines.find(line => line.item === "moderation")?.quote?.priceMicros).toBe(25000000);
});
it("runs the actual offline CLI without echoing environment credentials or adding an execution option", () => {
  const result = spawnSync(process.execPath, ["scripts/plan-agent-first-experience.mjs", "--plan", path], { cwd: process.cwd(), encoding: "utf8", timeout: 10000,
    env: { ...process.env, AGENT_APP_REVIEW_SECRET_KEY: "private-test-sentinel" } });
  expect(result.status).toBe(0); expect(result.stderr).toBe("");
  expect(JSON.parse(result.stdout)).toMatchObject({ networkRequests: 0, liveExecutionAuthorized: false });
  expect(result.stdout).not.toContain("private-test-sentinel");
  const execute = spawnSync(process.execPath, ["scripts/plan-agent-first-experience.mjs", "--execute", path], { cwd: process.cwd(), encoding: "utf8", timeout: 10000 });
  expect(execute.status).toBe(1); expect(execute.stdout).toBe("");
});
it("bounds CLI file input and emits only a fixed error for invalid private content", () => {
  const folder = mkdtempSync(join(process.cwd(), ".tmp", "agent-experience-plan-")), file = join(folder, "input.json");
  try {
    for (const bytes of [JSON.stringify({ secret: "private-file-sentinel" }), "{".repeat(65537)]) {
      writeFileSync(file, bytes);
      const result = spawnSync(process.execPath, ["scripts/plan-agent-first-experience.mjs", "--plan", file], { cwd: process.cwd(), encoding: "utf8", timeout: 10000 });
      expect(result.status).toBe(1); expect(result.stdout).toBe(""); expect(result.stderr.trim()).toBe("AGENT_EXPERIENCE_INPUT_INVALID");
    }
  } finally { unlinkSync(file); rmdirSync(folder); }
});
