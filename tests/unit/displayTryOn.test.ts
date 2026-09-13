import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { captureTryOnIntent, tryOnGarmentKey, tryOnSlot, tryOnSlotFromClues, type TryOnResolvedSource, type TryOnSourceRepository } from "../../server/context/display-try-on.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { displayRequestFingerprint, validateDisplaySubmission, type DisplaySubmission } from "../../server/context/display-agent-submission.ts";
import { createTryOnPreparationService } from "../../server/orchestration/display-try-on-preparation-service.ts";
import { createDisplayAgentArtifactAdapter } from "../../server/integrations/display-agent-artifact-adapter.ts";
import { displayResultWire } from "../fixtures/display-agent-result.ts";

function input() { return { projectId: randomUUID(), mode: "try_on" as const, modelId: randomUUID(), scene: "自然光灰色摄影棚",
  items: [{ source: "favorite" as const, id: randomUUID(), slot: "top" as const }, { source: "cart" as const, id: randomUUID(), slot: "bottom" as const }] }; }
async function preparation(v2 = false) {
  const original = input();
  const intent = captureTryOnIntent(v2 ? { ...original, items: [{ ...original.items[0]!, slot: "outerwear_bottom" }] } : original), userId = randomUUID(), generationId = randomUUID(), expiresAt = new Date(Date.now() + 60000).toISOString();
  const values = intent.items.map((item): TryOnResolvedSource => ({ ...item, title: item.slot, garmentKey: tryOnGarmentKey(item.id), productId: item.id, variantId: null,
    unavailableReason: null, contentPath: "/authorized", snapshotJson: JSON.stringify(item), asset: { kind: "catalog", url: `https://catalog.synthetic.invalid/${item.id}` } }));
  const sources: TryOnSourceRepository = { list: vi.fn(), inspect: vi.fn(), resolve: vi.fn(async (_user, item) => values.find(source => source.id === item.id)!), admitted: vi.fn(async () => values) };
  const media = { materialize: vi.fn(async (_user: string, source: TryOnResolvedSource) => ({ url: `https://media.synthetic.invalid/${source.id}`, sha256: "a".repeat(64), contentType: "image/png" as const, expiresAt })),
    resolveModel: vi.fn(async () => ({ url: "https://media.synthetic.invalid/person", sha256: "b".repeat(64), contentType: "image/png" as const, expiresAt })) };
  const service = createTryOnPreparationService(sources, media, v2), command = await service.prepare(userId, generationId, intent);
  const submission: DisplaySubmission = { ...command, requestBody: command.body, requestFingerprint: displayRequestFingerprint(command.body), scopeHash: "c".repeat(64),
    idempotencyKey: generationId, intentJson: JSON.stringify(intent), userId, generationId, projectId: intent.projectId, state: "bound", dispatchToken: randomUUID(), taskId: randomUUID() };
  return { intent, userId, generationId, sources, media, service, submission };
}
describe("multi garment display command", () => {
  it("normalizes order without changing one-job identity, and preserves single output/refine budget", async () => {
    const h = await preparation(), a = captureAgentAppCommand("display", { idempotencyKey: h.generationId, expectedPriceVersion: "one-outfit-v1", input: h.intent });
    const b = captureAgentAppCommand("display", { idempotencyKey: h.generationId, expectedPriceVersion: "one-outfit-v1", input: { ...h.intent, items: [...h.intent.items].reverse() } });
    expect(a.fingerprint).toBe(b.fingerprint); expect(validateDisplaySubmission(h.submission, h.userId)).toEqual(h.intent);
    const body = JSON.parse(h.submission.requestBody); expect(body).not.toHaveProperty("design_asset"); expect(body).not.toHaveProperty("design_brief");
    expect(body.options).toMatchObject({ generate_model_display: true, generate_scene: false, generate_poster: false, max_auto_refine: 1 });
    expect(body.try_on.garments).toHaveLength(2); expect(h.media.materialize).toHaveBeenCalledTimes(2); expect(h.sources.admitted).toHaveBeenCalledTimes(2);
  });
  it.each(["empty", "many", "duplicate-slot", "one-piece", "foreign-url", "spoofed-price", "invalid-id"])("rejects %s before any backend operation", fault => {
    const value: Record<string, unknown> = input(); const items = value.items as Record<string, unknown>[];
    if (fault === "empty") value.items = [];
    if (fault === "many") value.items = [...items, ...items];
    if (fault === "duplicate-slot") items[1]!.slot = "top";
    if (fault === "one-piece") items[0]!.slot = "one_piece";
    if (fault === "foreign-url") items[0]!.url = "https://attacker.invalid/private";
    if (fault === "spoofed-price") value.credits = 0;
    if (fault === "invalid-id") items[0]!.id = "not-uuid";
    expect(() => captureTryOnIntent(value)).toThrow();
  });
  it("recognizes governed exact garment types and refuses ambiguous outfits", () => {
    expect(tryOnSlot(undefined, "T-shirt")).toBe("top"); expect(tryOnSlot(undefined, "裤子")).toBe("bottom");
    expect(tryOnSlot(undefined, "滑雪服套装")).toBeNull(); expect(tryOnSlot("invented", "shirt")).toBeNull();
    expect(tryOnSlotFromClues(undefined, "apparel", "oversized T-shirt")).toBe("top");
    expect(tryOnSlotFromClues(undefined, "服装", "宽松长裤")).toBe("bottom");
    expect(tryOnSlotFromClues(undefined, "内搭")).toBe("top");
    expect(tryOnSlotFromClues(undefined, "硬壳外套")).toBe("outerwear");
    expect(tryOnSlotFromClues(undefined, "滑雪服")).toBeNull();
    expect(tryOnSlotFromClues(undefined, "shirt", "trousers")).toBeNull();
    expect(tryOnSlotFromClues("top", "trousers")).toBeNull();
    expect(tryOnSlotFromClues("top", "衬衫＋裤子")).toBeNull();
  });
  it("rejects changed source/person before committing a command", async () => {
    const h = await preparation(); vi.mocked(h.sources.resolve).mockImplementation(async (_u, item) => ({ ...(await h.sources.admitted(h.userId, h.generationId))[0]!, id: item.id, snapshotJson: "changed" }));
    await expect(h.service.prepare(h.userId, h.generationId, h.intent)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
  });
  it.each(["hash", "additional-output", "wrong-slot", "legacy-design"])("rejects stored %s before network", async fault => {
    const h = await preparation(), body = JSON.parse(h.submission.requestBody);
    if (fault === "hash") body.try_on.person.content_sha256 += "00";
    if (fault === "additional-output") body.options.generate_scene = true;
    if (fault === "wrong-slot") body.try_on.garments[1].slot = "outerwear";
    if (fault === "legacy-design") body.design_asset = body.try_on.garments[0].asset;
    const requestBody = JSON.stringify(body);
    expect(() => validateDisplaySubmission({ ...h.submission, requestBody, requestFingerprint: displayRequestFingerprint(requestBody) }, h.userId)).toThrow();
  });
});
describe("try-on result completeness", () => {
  it.each(["valid", "downgrade", "unknown-version", "missing-head", "missing-feet", "missing-component", "duplicate-component", "wrong-component", "low-component", "hidden-component", "changed-source"])("v2 %s retains exact references and independent two-piece evidence", async fault => {
    const h = await preparation(true), wire = displayResultWire(h.submission), references = JSON.parse(h.submission.requestBody).try_on;
    const components = ["outerwear", "bottom"].map(slot => ({ slot, present: true, correct_slot: true, sufficiently_visible: true, design_preserved: true, fidelity_score: 0.96 }));
    const verdict = { person_count: 1, same_person: true, person_reference_sufficient: true, person_consistency_score: 0.97, head_fully_visible: true, feet_fully_visible: true,
      garments: [{ item_id: references.garments[0].item_id, slot: "outerwear_bottom", present: true, correct_slot: true, sufficiently_visible: true, design_preserved: true, fidelity_score: 0.96, components }] };
    const result = { ...wire.result, try_on: references, reviews: wire.result.reviews.map(review => ({ ...review, try_on: verdict })) };
    if (fault === "downgrade") result.try_on.contract_version = "try_on_v1";
    if (fault === "unknown-version") result.try_on.contract_version = "try_on_v3";
    if (fault === "missing-head") verdict.head_fully_visible = false;
    if (fault === "missing-feet") verdict.feet_fully_visible = false;
    if (fault === "missing-component") components.pop();
    if (fault === "duplicate-component") components[1]!.slot = "outerwear";
    if (fault === "wrong-component") components[1]!.slot = "top";
    if (fault === "low-component") components[1]!.fidelity_score = 0.79;
    if (fault === "hidden-component") components[1]!.sufficiently_visible = false;
    if (fault === "changed-source") result.try_on.garments[0].content_sha256 = "f".repeat(64);
    const adapter = createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: wire.fetcher });
    const call = adapter.read(h.submission, { ...wire.snapshot, result }, new AbortController().signal);
    if (fault === "valid") { expect((await call).assets).toHaveLength(1); expect(wire.fetcher).toHaveBeenCalledTimes(1); }
    else { await expect(call).rejects.toThrow(); expect(wire.fetcher).not.toHaveBeenCalled(); }
  });
  it.each(["valid", "missing-verdict", "wrong-person", "low-person", "missing-item", "wrong-slot", "hidden-item", "wrong-reference"])("handles %s without publishing incomplete outfits", async fault => {
    const h = await preparation(), wire = displayResultWire(h.submission), request = JSON.parse(h.submission.requestBody), references = request.try_on;
    const verdict = { person_count: 1, same_person: true, person_reference_sufficient: true, person_consistency_score: 0.95,
      garments: references.garments.map((item: { item_id: string; slot: string }) => ({ item_id: item.item_id, slot: item.slot, present: true, correct_slot: true, sufficiently_visible: true, design_preserved: true, fidelity_score: 0.95 })) };
    const result = { ...wire.result, try_on: { ...references, contract_version: "try_on_v1" }, reviews: wire.result.reviews.map(review => ({ ...review, try_on: verdict })) };
    if (fault === "missing-verdict") delete (result.reviews[0] as { try_on?: unknown }).try_on;
    if (fault === "wrong-person") verdict.same_person = false;
    if (fault === "low-person") verdict.person_consistency_score = 0.5;
    if (fault === "missing-item") verdict.garments.pop();
    if (fault === "wrong-slot") verdict.garments[0].slot = "outerwear";
    if (fault === "hidden-item") verdict.garments[0].sufficiently_visible = false;
    if (fault === "wrong-reference") result.try_on.person.content_sha256 = createHash("sha256").update("different").digest("hex");
    const adapter = createDisplayAgentArtifactAdapter({ allowedOrigins: ["https://assets.example"], retentionMs: 60000, fetcher: (address, options) => wire.fetcher(String(address), options) });
    const call = adapter.read(h.submission, { ...wire.snapshot, result }, new AbortController().signal);
    if (fault === "valid") expect((await call).assets).toHaveLength(1);
    else { await expect(call).rejects.toThrow(); expect(wire.fetcher).not.toHaveBeenCalled(); }
  });
});
