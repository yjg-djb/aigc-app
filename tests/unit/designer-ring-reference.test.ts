// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { DesignerReferenceGrant, DesignerReferenceRepository, DesignerReferenceSource } from "../../server/context/designer-reference.ts";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";

it("keeps one account's successive ring templates isolated in both reference channels", async () => {
  const owner = randomUUID(), signal = new AbortController().signal;
  const rings = [
    { id: randomUUID(), title: "交叠开口戒指", text: "帮我在戒指刻上zz&pp一生一世", address: "https://catalog.example/overlap-ring.png", bytes: Buffer.from("synthetic-overlap-ring-pixels") },
    { id: randomUUID(), title: "月弧素圈戒指", text: "帮我在戒指刻上pp&zz一生一世", address: "https://catalog.example/moon-band.png", bytes: Buffer.from("synthetic-moon-band-pixels") },
  ];
  const sources = new Map<string, DesignerReferenceSource>(rings.map(ring => [ring.id, {
    kind: "catalog", productId: randomUUID(), storeId: randomUUID(), address: ring.address,
  }]));
  const grants = new Map<string, DesignerReferenceGrant>();
  const repository: DesignerReferenceRepository = {
    async resolve(user, id) { if (user !== owner || !sources.has(id)) throw Error("SYNTHETIC_OWNER_MISMATCH"); return sources.get(id)!; },
    async save(key, grant) { grants.set(key, grant); },
    async find(key) { return grants.get(key) ?? null; },
    async prune() { return 0; },
  };
  const catalog = vi.fn(async (address: string) => {
    const ring = rings.find(item => item.address === address);
    if (!ring) throw Error("SYNTHETIC_CATALOG_MISMATCH");
    return { bytes: ring.bytes, sha256: createHash("sha256").update(ring.bytes).digest("hex"), contentType: "image/png" as const };
  });
  const storage = { storageIdentity: "synthetic", read: vi.fn(async () => { throw Error("UNEXPECTED_PREVIOUS_DESIGN"); }) };
  const service = createDesignerReferenceService({ repository, catalog, storage, origin: "https://app.example", ttlMs: 60000 });
  const prepared: Record<string, unknown>[] = [], tokens: string[] = [];
  for (const ring of rings) {
    const input = { project_id: randomUUID(), creative: { title: ring.title, text: ring.text }, skip_presentation: true };
    const next = await service.prepare(owner, ring.id, input, signal);
    prepared.push(next);
    const images = (next.image as { reference_images: string[] }).reference_images;
    expect(next.creative).toEqual({ ...input.creative, images });
    expect(images).toHaveLength(1);
    const token = new URL(images[0]!).searchParams.get("access_token")!;
    tokens.push(token);
    expect((await service.read(token, signal)).bytes).toEqual(ring.bytes);
    await service.assertPrepared(owner, ring.id, next, signal);
    expect(input.creative).toEqual({ title: ring.title, text: ring.text });
  }
  expect(new Set(tokens).size).toBe(2);
  expect(storage.read).not.toHaveBeenCalled();
  // Both images are valid for this account, but neither authorizes the other generation.
  await expect(service.assertPrepared(owner, rings[1]!.id, prepared[0]!, signal))
    .rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
  await expect(service.assertPrepared(owner, rings[0]!.id, prepared[1]!, signal))
    .rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
  expect((await service.read(tokens[0]!, signal)).bytes).toEqual(rings[0]!.bytes);
  expect((await service.read(tokens[1]!, signal)).bytes).toEqual(rings[1]!.bytes);
  expect(grants.size).toBe(2);
});
