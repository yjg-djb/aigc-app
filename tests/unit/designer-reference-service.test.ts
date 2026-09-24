// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesignerReferenceGrant, DesignerReferenceRepository, DesignerReferenceSource } from "../../server/context/designer-reference.ts";
import { createDesignerReferenceService } from "../../server/orchestration/designer-reference-service.ts";

function fixture() {
  const owner = randomUUID(), id = randomUUID(), bytes = Buffer.from("test-image-reference-content"), hash = createHash("sha256").update(bytes).digest("hex");
  let source: DesignerReferenceSource | null = { kind: "catalog", productId: randomUUID(), storeId: randomUUID(), address: "https://catalog.example/template.png" };
  const grants = new Map<string, DesignerReferenceGrant>();
  const repository: DesignerReferenceRepository = { resolve: vi.fn(async (user, generation) => {
    if (user !== owner || generation !== id) throw Error("owner"); return source;
  }), save: vi.fn(async (key, value) => { grants.set(key, value); }),
  find: vi.fn(async key => grants.get(key) ?? null), prune: vi.fn(async () => 0) };
  const catalog = vi.fn(async () => ({ bytes, sha256: hash, contentType: "image/png" as const }));
  const storage = { storageIdentity: "synthetic", read: vi.fn(async () => bytes) };
  const service = createDesignerReferenceService({ repository, catalog, storage, origin: "https://app.example",
    pathPrefix: "/mobile-candidate/app-api", ttlMs: 60000 });
  const input = { project_id: randomUUID(), creative: { text: "change the color" }, skip_presentation: true };
  const signal = new AbortController().signal;
  const prepare = () => service.prepare(owner, id, input, signal);
  const token = (prepared: Record<string, unknown>) => new URL((prepared.image as { reference_images: string[] }).reference_images[0]!).searchParams.get("access_token")!;
  return { owner, id, bytes, hash, grants, source: () => source, setSource: (next: DesignerReferenceSource | null) => { source = next; },
    repository, catalog, storage, service, input, signal, prepare, token };
}
afterEach(() => vi.useRealTimers());
describe("server-owned designer image references", () => {
  it("binds the actual template to both creative interpretation and image generation, without mutating the admitted job", async () => {
    const t = fixture(), prepared = await t.prepare(), token = t.token(prepared);
    expect((prepared.creative as { images: string[] }).images).toEqual((prepared.image as { reference_images: string[] }).reference_images);
    expect(t.input.creative).toEqual({ text: "change the color" });
    expect(t.catalog).toHaveBeenCalledWith("https://catalog.example/template.png", t.signal);
    expect([...t.grants.keys()]).not.toContain(token);
    const result = await t.service.read(token, t.signal);
    expect(result.bytes).toEqual(t.bytes); expect(result.sha256).toBe(t.hash);
  });
  it("does not fabricate an image for an explicit text-only local template", async () => {
    const t = fixture(); t.setSource(null);
    expect(await t.prepare()).toBe(t.input); expect(t.catalog).not.toHaveBeenCalled(); expect(t.repository.save).not.toHaveBeenCalled();
  });
  it("rejects changed catalog image bytes at the same URL", async () => {
    const t = fixture(), token = t.token(await t.prepare());
    t.catalog.mockResolvedValueOnce({ bytes: Buffer.from("another image"), sha256: "f".repeat(64), contentType: "image/png" });
    await expect(t.service.read(token, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
  });
  it("rechecks product and account authority before and after download", async () => {
    const t = fixture(), token = t.token(await t.prepare());
    t.catalog.mockImplementationOnce(async () => { t.setSource(null); return { bytes: t.bytes, sha256: t.hash, contentType: "image/png" }; });
    await expect(t.service.read(token, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
  });
  it("does not mint a reference if its source changes during initial preparation", async () => {
    const t = fixture(); t.catalog.mockImplementationOnce(async () => { t.setSource(null); return { bytes: t.bytes, sha256: t.hash, contentType: "image/png" }; });
    await expect(t.prepare()).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.repository.save).not.toHaveBeenCalled();
  });
  it("rejects unknown, malformed and expired capabilities without returning bytes", async () => {
    vi.useFakeTimers(); const t = fixture(), token = t.token(await t.prepare());
    await expect(t.service.read("x", t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    await expect(t.service.read("a".repeat(43), t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    vi.advanceTimersByTime(60001);
    await expect(t.service.read(token, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
  });
  it("preserves the previous confirmed design as the next visual reference", async () => {
    const t = fixture();
    t.setSource({ kind: "design", record: { userId: t.owner, generationId: randomUUID(), objectKey: "reference.png", sha256: t.hash,
      storageIdentity: "synthetic", byteLength: t.bytes.length, contentType: "image/png", expiresAt: new Date(Date.now() + 30000).toISOString() } });
    // Production storage identities are structured; identity matching is tested in private-result tests.
    t.storage.storageIdentity = "s3-v1:" + "1".repeat(64);
    const source = t.source(); if (source?.kind !== "design") throw Error("fixture");
    t.setSource({ ...source, record: { ...source.record, storageIdentity: t.storage.storageIdentity } });
    const token = t.token(await t.prepare());
    expect(t.catalog).not.toHaveBeenCalled();
    expect((await t.service.read(token, t.signal)).bytes).toEqual(t.bytes);
  });
  it("reauthorizes the exact prepared reference without minting or changing its request", async () => {
    const t = fixture(), prepared = await t.prepare(), before = JSON.stringify(prepared);
    await t.service.assertPrepared(t.owner, t.id, prepared, t.signal);
    expect(JSON.stringify(prepared)).toBe(before);
    expect(t.repository.save).toHaveBeenCalledTimes(1);
    expect(t.catalog).toHaveBeenCalledTimes(2);
  });
  it("refuses an expired prepared reference before downloading or dispatching it", async () => {
    vi.useFakeTimers(); const t = fixture(), prepared = await t.prepare();
    vi.advanceTimersByTime(60001);
    await expect(t.service.assertPrepared(t.owner, t.id, prepared, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.repository.save).toHaveBeenCalledTimes(1);
    expect(t.catalog).toHaveBeenCalledTimes(1);
  });
  it("rejects changed prepared reference pixels instead of silently reminting a grant", async () => {
    const t = fixture(), prepared = await t.prepare();
    t.catalog.mockResolvedValueOnce({ bytes: Buffer.from("another image"), sha256: "f".repeat(64), contentType: "image/png" });
    await expect(t.service.assertPrepared(t.owner, t.id, prepared, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.repository.save).toHaveBeenCalledTimes(1);
  });
  it("binds recovered capabilities to the original generation and owner", async () => {
    const t = fixture(), prepared = await t.prepare();
    for (const [key, grant] of t.grants) t.grants.set(key, { ...grant, generationId: randomUUID() });
    await expect(t.service.assertPrepared(t.owner, t.id, prepared, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.catalog).toHaveBeenCalledTimes(1);
  });
  it("does not dispatch a historical text-only request when its catalog image is now required", async () => {
    const t = fixture();
    await expect(t.service.assertPrepared(t.owner, t.id, t.input, t.signal)).rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.repository.save).not.toHaveBeenCalled();
  });
  it("accepts an explicit text-only local template but rejects fabricated image capabilities", async () => {
    const t = fixture(); t.setSource(null);
    await expect(t.service.assertPrepared(t.owner, t.id, t.input, t.signal)).resolves.toBeUndefined();
    await expect(t.service.assertPrepared(t.owner, t.id, { ...t.input, image: { reference_images: ["https://foreign.example/image.png"] } }, t.signal))
      .rejects.toMatchObject({ code: "AI_DESIGNER_REFERENCE_UNAVAILABLE" });
    expect(t.catalog).not.toHaveBeenCalled();
  });
});
