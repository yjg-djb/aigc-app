import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { captureWearableIntent, wearableSnapshotSha256 } from "../../server/context/wearable-display.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { createWearablePreparationService, type WearablePreparationSources, type WearableResolvedSource } from "../../server/orchestration/wearable-preparation-service.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = Date.parse("2026-11-06T00:00:00Z"), expiresAt = "2026-11-06T01:00:00.000Z";
const raw = (view: "overall" | "hand", parent: string | null) => ({ mode: "wearable_v1", projectId: id(1), modelId: id(2),
  items: [{ source: "favorite", id: id(3), slot: "top" }, { source: "favorite", id: id(4), slot: "hand" }], scene: "自然光", view, overallGenerationId: parent });
function setup(detail = false) {
  const userId = id(10), parentId = id(11), intent = captureWearableIntent(raw(detail ? "hand" : "overall", detail ? parentId : null));
  const items: WearableResolvedSource[] = intent.items.map((item, index) => Object.freeze({ ...item, garmentKey: id(index + 30),
    productId: item.id, variantId: null, title: `item ${index}`, unavailableReason: null, contentPath: "/private",
    snapshotJson: `source-${index}`, asset: { kind: "catalog" as const, url: `https://assets.example/${index}` } }));
  const sha = (index: number) => (index ? "d" : "c").repeat(64);
  const snapshot = wearableSnapshotSha256(intent, "b".repeat(64), items.map((item, index) => ({
    source: item.source, id: item.id, slot: item.slot, productKey: item.garmentKey, contentSha256: sha(index),
    snapshotSha256: createHash("sha256").update(item.snapshotJson).digest("hex"),
  })));
  const descriptor = { userId, generationId: parentId, sha256: "a".repeat(64), byteLength: 50,
    contentType: "image/png" as const, expiresAt };
  const parent = { record: { userId, generationId: parentId, status: "completed" as const, reviewPassed: true,
    resultSha256: descriptor.sha256, sourceSnapshotSha256: snapshot, intent: captureWearableIntent(raw("overall", null)) },
    asset: { ...descriptor, objectKey: privateResultKey(descriptor) } };
  const sources = {
    admitted: vi.fn(async () => items),
    resolve: vi.fn(async (_user: string, item: WearableIntentItem) => items.find(value => value.id === item.id)!),
    overall: vi.fn(async () => parent),
  } satisfies WearablePreparationSources;
  const ref = (name: string, digest: string) => ({ url: `https://assets.example/${name}`, sha256: digest, contentType: "image/png" as const, expiresAt });
  const media = { model: vi.fn(async () => ref("person", "b".repeat(64))),
    source: vi.fn(async (_user: string, item: WearableResolvedSource) => ref(item.id, sha(items.indexOf(item)))),
    overall: vi.fn(async () => ref("overall", "a".repeat(64))) };
  return { userId, intent, items, parent, sources, media, snapshot, service: createWearablePreparationService(sources, media, () => at) };
}
type WearableIntentItem = ReturnType<typeof captureWearableIntent>["items"][number];

describe("wearable preparation", () => {
  it("freezes selected bytes and rechecks sources and person before dispatch", async () => {
    const x = setup();
    const output = await x.service.prepare(x.userId, id(20), x.intent);
    expect(output.sourceSnapshotSha256).toBe(x.snapshot);
    expect(JSON.parse(output.body).wearable).toMatchObject({ contract_version: "wearable_display_v1", view: "overall",
      items: [{ item_id: id(30), slot: "top" }, { item_id: id(31), slot: "hand" }] });
    expect(x.sources.admitted).toHaveBeenCalledTimes(2);
    expect(x.media.model).toHaveBeenCalledTimes(2);
    expect(x.media.overall).not.toHaveBeenCalled();
  });
  it("only accepts a detail bound to an owned and unchanged overall output", async () => {
    const x = setup(true);
    expect(JSON.parse((await x.service.prepare(x.userId, id(20), x.intent)).body).wearable.overall_anchor.content_sha256)
      .toBe("a".repeat(64));
    x.sources.overall.mockResolvedValue({ ...x.parent, record: { ...x.parent.record, sourceSnapshotSha256: "e".repeat(64) } });
    await expect(x.service.prepare(x.userId, id(20), x.intent)).rejects.toMatchObject({ code: "AI_WEARABLE_ANCHOR_CHANGED" });
  });
  it("rejects changed sources and model before any dispatch", async () => {
    const x = setup();
    x.sources.resolve.mockResolvedValueOnce({ ...x.items[0]!, snapshotJson: "changed" });
    await expect(x.service.prepare(x.userId, id(20), x.intent)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    const y = setup();
    y.media.model.mockResolvedValueOnce({ url: "https://assets.example/p", sha256: "b".repeat(64), contentType: "image/png", expiresAt })
      .mockResolvedValueOnce({ url: "https://assets.example/p2", sha256: "f".repeat(64), contentType: "image/png", expiresAt });
    await expect(y.service.prepare(y.userId, id(20), y.intent)).rejects.toMatchObject({ code: "AI_TRY_ON_MODEL_CHANGED" });
  });
  it("rejects revoked admissions and changed overall bytes", async () => {
    const x = setup();
    x.sources.admitted.mockResolvedValueOnce(x.items).mockResolvedValueOnce([]);
    await expect(x.service.prepare(x.userId, id(20), x.intent)).rejects.toMatchObject({ code: "AI_WEARABLE_ADMISSION_REQUIRED" });
    const y = setup(true);
    y.media.overall.mockResolvedValueOnce({ url: "https://assets.example/changed", sha256: "f".repeat(64), contentType: "image/png", expiresAt });
    await expect(y.service.prepare(y.userId, id(20), y.intent)).rejects.toMatchObject({ code: "AI_WEARABLE_ANCHOR_CHANGED" });
  });
  it("carries the authorized work's design brief into the engine request", async () => {
    const x = setup(), brief = { title: "锁定作品", user_request: "保留图案" };
    x.items[0] = { ...x.items[0]!, designBrief: brief };
    const output = await x.service.prepare(x.userId, id(20), x.intent);
    expect(JSON.parse(output.body).wearable.items[0].design_brief).toEqual(brief);
  });
});
