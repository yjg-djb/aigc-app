import { createHash } from "node:crypto";

const items = ["image", "vision_input", "vision_output", "moderation", "storage_month", "storage_put", "storage_get", "storage_egress"] as const;
type Item = typeof items[number];
type Quote = { readonly subject: string; readonly currency: "CNY"; readonly priceMicros: number; readonly perUnits: number; readonly sourceUrl: string; readonly checkedOn: string };
const invalid = () => Error("AGENT_EXPERIENCE_PLAN_INVALID");
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key))) throw invalid();
  return value as Record<string, unknown>;
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw invalid(); return value;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u.test(value)) throw invalid(); return value;
}
function day(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw invalid();
  const milliseconds = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 10) !== value) throw invalid(); return milliseconds;
}
function quote(value: unknown): Quote | null {
  if (value === null) return null;
  const raw = object(value, ["subject", "currency", "priceMicros", "perUnits", "sourceUrl", "checkedOn"]);
  if (raw.currency !== "CNY") throw invalid(); const subject = identifier(raw.subject);
  const priceMicros = integer(raw.priceMicros, 1, 1_000_000_000), perUnits = integer(raw.perUnits, 1, 1_000_000);
  if (typeof raw.sourceUrl !== "string" || raw.sourceUrl.length > 1024 || raw.sourceUrl !== raw.sourceUrl.trim()) throw invalid();
  const url = new URL(raw.sourceUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw invalid();
  day(raw.checkedOn); return Object.freeze({ subject, currency: "CNY", priceMicros, perUnits, sourceUrl: url.href, checkedOn: raw.checkedOn as string });
}

/** Offline planning only. Does not load environment files, authorize spend, call a provider or claim a runtime cost ceiling. */
export function planAgentFirstExperience(input: unknown, checkedOn: string) {
  const now = day(checkedOn), raw = object(input, ["version", "planId", "runs", "companyModels", "reviewProbes", "reviewAllowance", "outputs", "proposedBudgetMicros", "services", "vision", "storage", "quotes"]);
  if (raw.version !== 1) throw invalid();
  const planId = identifier(raw.planId), runs = integer(raw.runs, 1, 10), companyModels = integer(raw.companyModels, 1, 10);
  const reviewProbes = integer(raw.reviewProbes, 1, 10), reviewAllowance = integer(raw.reviewAllowance, 1, 1000), proposedBudgetMicros = integer(raw.proposedBudgetMicros, 1, 1_000_000_000);
  if (!Array.isArray(raw.outputs) || !raw.outputs.length || raw.outputs.length > 3 || raw.outputs.some(item => !["model_display", "scene", "poster"].includes(String(item)))
    || new Set(raw.outputs).size !== raw.outputs.length) throw invalid();
  const outputs = Object.freeze([...raw.outputs as string[]].sort());
  const service = object(raw.services, ["imageProvider", "imageModel", "visionProvider", "visionModel", "storageRegion"]);
  const services = Object.freeze({ imageProvider: identifier(service.imageProvider), imageModel: identifier(service.imageModel),
    visionProvider: identifier(service.visionProvider), visionModel: service.visionModel === null ? null : identifier(service.visionModel), storageRegion: identifier(service.storageRegion) });
  const v = object(raw.vision, ["inputTokensPerCall", "outputTokensPerCall"]);
  const vision = Object.freeze({ inputTokensPerCall: integer(v.inputTokensPerCall, 1, 256000), outputTokensPerCall: integer(v.outputTokensPerCall, 1, 32000) });
  const s = object(raw.storage, ["storedBytes", "retentionDays", "billingMonthDays", "putRequests", "otherRequests", "egressBytes"]);
  const storage = Object.freeze({ storedBytes: integer(s.storedBytes, 1, 10 * 2 ** 30), retentionDays: integer(s.retentionDays, 1, 30), billingMonthDays: integer(s.billingMonthDays, 28, 31),
    putRequests: integer(s.putRequests, 1, 1000000), otherRequests: integer(s.otherRequests, 1, 1000000), egressBytes: integer(s.egressBytes, 1, 10 * 2 ** 30) });
  const rates = object(raw.quotes, items), quotes = Object.fromEntries(items.map(item => [item, quote(rates[item])])) as Record<Item, Quote | null>;
  if (!services.visionModel && (quotes.vision_input || quotes.vision_output)) throw invalid();
  for (const item of items) {
    const expected = item === "image" ? `${services.imageProvider}:${services.imageModel}` : item.startsWith("vision_") ? `${services.visionProvider}:${services.visionModel}`
      : item === "moderation" ? "tencent-ims:ImageModeration" : `aws-s3:${services.storageRegion}:standard`;
    if (quotes[item] && quotes[item]!.subject !== expected) throw invalid();
  }
  // Current original workflows can refine twice. Each run requests one design and the chosen display kinds.
  const deliveredImages = runs * (1 + outputs.length), imageCalls = deliveredImages * 3, visionCalls = imageCalls;
  const requiredReviews = deliveredImages + companyModels + reviewProbes;
  if (reviewAllowance < requiredReviews || storage.storedBytes < (deliveredImages + companyModels) * 7_000_000 || storage.putRequests < deliveredImages + companyModels) throw invalid();
  const quantities: Record<Item, readonly [bigint, bigint]> = {
    image: [BigInt(imageCalls), 1n], vision_input: [BigInt(visionCalls * vision.inputTokensPerCall), 1n], vision_output: [BigInt(visionCalls * vision.outputTokensPerCall), 1n],
    moderation: [BigInt(reviewAllowance), 1n], storage_month: [BigInt(storage.storedBytes) * BigInt(storage.retentionDays), BigInt(2 ** 30 * storage.billingMonthDays)],
    storage_put: [BigInt(storage.putRequests), 1n], storage_get: [BigInt(storage.otherRequests), 1n], storage_egress: [BigInt(storage.egressBytes), BigInt(2 ** 30)],
  };
  const lines = items.map(item => {
    const rate = quotes[item], age = rate ? now - day(rate.checkedOn) : 0;
    const state = rate === null ? "quote_missing" : age < 0 || age > 30 * 86400000 ? "quote_outdated" : "estimated";
    const [numerator, denominator] = quantities[item];
    const divisor = denominator * BigInt(rate?.perUnits ?? 1);
    const estimatedMicros = state === "estimated" ? Number((numerator * BigInt(rate!.priceMicros) + divisor - 1n) / divisor) : null;
    return Object.freeze({ item, state, quantityNumerator: String(numerator), quantityDenominator: String(denominator), estimatedMicros, quote: rate });
  });
  const unresolved = lines.filter(line => line.estimatedMicros === null).map(line => line.item);
  const knownEstimateMicros = lines.reduce((total, line) => total + (line.estimatedMicros ?? 0), 0);
  if (!Number.isSafeInteger(knownEstimateMicros)) throw invalid();
  const plan = { version: 1, planId, runs, companyModels, reviewProbes, reviewAllowance, outputs, proposedBudgetMicros, services, vision, storage, quotes };
  return Object.freeze({ kind: "offline-experience-estimate", planId, checkedOn, planSha256: createHash("sha256").update(JSON.stringify(plan)).digest("hex"),
    networkRequests: 0, liveExecutionAuthorized: false, runtimeBudgetEnforced: false, currency: "CNY", proposedBudgetMicros,
    workload: Object.freeze({ creativeTasks: runs, displayTasks: runs, deliveredImages, refinementAllowancePerOutput: 2, plannedImageCalls: imageCalls, plannedVisionCalls: visionCalls,
      requiredModerationCalls: requiredReviews, moderationAllowance: reviewAllowance }),
    lines: Object.freeze(lines), knownEstimateMicros, coveredEstimateMicros: unresolved.length ? null : knownEstimateMicros,
    coveredEstimateWithinBudget: unresolved.length ? null : knownEstimateMicros <= proposedBudgetMicros, unresolvedQuotes: Object.freeze(unresolved),
    exclusions: Object.freeze(["compute_database_gateway", "provider_tools_or_extra_outputs", "traffic_outside_plan", "cleanup_after_retention_window", "tax_or_account_specific_terms"]),
    implementationGaps: Object.freeze(["agent_provider_bridge", "durable_model_call_allowance", "mobile_agent_task_routes"]),
    acceptanceNeeded: Object.freeze(["company_sample_rights", "private_storage_lifecycle", "provider_model_and_visual_quality", "current_android_and_ios_flow"]),
  });
}
