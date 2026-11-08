import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { QueryExecutor } from "../../server/core/database.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { captureWearableIntent, wearableSnapshotSha256 } from "../../server/context/wearable-display.ts";
import { readWearableOverall } from "../../server/storage/postgres/wearable-overall-repository.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const image = (name: string, content_sha256: string) => ({ url: `https://assets.example/${name}`, mime_type: "image/png", content_sha256 });
function fixture() {
  const user = id(10), generation = id(11), productId = id(12), itemId = id(13), modelHash = "b".repeat(64), itemHash = "c".repeat(64);
  const intent = captureWearableIntent({ mode: "wearable_v1", projectId: id(1), modelId: id(2), scene: "自然光", view: "overall",
    overallGenerationId: null, items: [{ source: "favorite", id: productId, slot: "top" }] });
  const snapshot = JSON.stringify({ source: "favorite", id: productId, slot: "top", garmentKey: itemId, asset: { kind: "catalog" } });
  const body = JSON.stringify({ user_id: user, project_id: intent.projectId, wearable: { contract_version: "wearable_display_v1",
    person: image("person", modelHash), items: [{ item_id: itemId, slot: "top", image: image("top", itemHash) }],
    scene: intent.scene, view: intent.view } });
  const descriptor = { userId: user, generationId: generation, sha256: "a".repeat(64), byteLength: 50,
    contentType: "image/png" as const, expiresAt: "2026-11-07T00:00:00.000Z", storageIdentity: "oss-v1:synthetic" };
  const row = { user_id: user, generation_id: generation, scope_hash: "d".repeat(64), idempotency_key: generation,
    intent_json: JSON.stringify(intent), request_body: body, request_fingerprint: createHash("sha256").update(body).digest("hex"),
    design_reference_expires_at: new Date("2026-11-06T00:00:00Z"), sha256: descriptor.sha256, byte_length: descriptor.byteLength,
    content_type: descriptor.contentType, expires_at: new Date(descriptor.expiresAt), storage_identity: descriptor.storageIdentity,
    object_key: privateResultKey(descriptor) };
  const item = { source: "favorite" as const, source_id: productId, slot: "top" as const, garment_key: itemId, snapshot_json: snapshot };
  const sourceHash = wearableSnapshotSha256(intent, modelHash, [{ source: item.source, id: item.source_id, slot: item.slot,
    productKey: item.garment_key, contentSha256: itemHash, snapshotSha256: createHash("sha256").update(snapshot).digest("hex") }]);
  const tx = (selectedRow: object | null = row, selectedItems: readonly object[] = [item]) => ({
    async query(statement: string) { const rows = statement.includes("from ai_display_agent_submissions") ? (selectedRow ? [selectedRow] : []) : selectedItems;
      return { rows, rowCount: rows.length }; },
  }) as unknown as QueryExecutor;
  return { user, generation, row, item, tx, sourceHash };
}
describe("owned overall result lookup", () => {
  it("reconstructs the exact authorized source digest from immutable dispatch and item snapshots", async () => {
    const x = fixture(), result = await readWearableOverall(x.tx(), x.user, x.generation);
    expect(result.record).toMatchObject({ userId: x.user, generationId: x.generation, status: "completed", reviewPassed: true,
      sourceSnapshotSha256: x.sourceHash });
    expect(result.asset.objectKey).toBe(x.row.object_key);
  });
  it("rejects missing ownership, tampered dispatch and mismatched item snapshots", async () => {
    const x = fixture();
    await expect(readWearableOverall(x.tx(null), x.user, x.generation)).rejects.toThrow();
    await expect(readWearableOverall(x.tx({ ...x.row, request_fingerprint: "f".repeat(64) }), x.user, x.generation)).rejects.toThrow();
    await expect(readWearableOverall(x.tx(x.row, [{ ...x.item, garment_key: id(20) }]), x.user, x.generation)).rejects.toThrow();
  });
});
