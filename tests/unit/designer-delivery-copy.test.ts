// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { createOssPrivateResultStorage } from "../../server/engines/oss-private-result-storage.ts";
import { captureDesignerDeliveryCopy, type DesignerDeliveryCopyStore, type DesignerDeliveryCopyVersions } from "../../server/context/designer-delivery-copy.ts";
import { createDesignerDeliveryCopyService } from "../../server/orchestration/designer-delivery-copy-service.ts";

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach(close => close()));
describe.each(["s3", "oss"] as const)("private staging copy with synthetic %s transport", provider => {
  async function setup() {
    const fixture = provider === "s3" ? syntheticPrivateS3(5000) : ossStorageFixture();
    const storage = "storage" in fixture ? fixture.storage : createOssPrivateResultStorage(fixture.config, fixture.fetcher);
    closers.push(() => storage.close());
    const bytes = Buffer.from("synthetic confirmed design image"), userId = randomUUID(), designVersionId = randomUUID();
    const asset = await storage.write({ userId, generationId: randomUUID(), sha256: createHash("sha256").update(bytes).digest("hex"),
      storageIdentity: storage.storageIdentity!, byteLength: bytes.length, contentType: "image/png", expiresAt: new Date(Date.now() + 3600000).toISOString() }, bytes, { signal: new AbortController().signal });
    const state = { active: true, reads: 0, sourceSha256: "a".repeat(64) };
    const versions: DesignerDeliveryCopyVersions = { async resolve(user, version) {
      state.reads++;
      if (!state.active || user !== userId || version !== designVersionId) throw Error("SOURCE_UNAVAILABLE");
      return { designVersionId, sourceSha256: state.sourceSha256, source: { userId, asset } };
    } };
    const copy = captureDesignerDeliveryCopy({ userId, designVersionId, sourceSha256: state.sourceSha256, storageIdentity: storage.storageIdentity!,
      sha256: asset.sha256, byteLength: bytes.length, contentType: asset.contentType });
    const stage = (port: DesignerDeliveryCopyStore = storage, signal = new AbortController().signal) => createDesignerDeliveryCopyService(versions, port).stage(userId, designVersionId, signal);
    return { fixture, storage, asset, bytes, userId, designVersionId, state, versions, copy, stage };
  }
  it.each([false, true])("refuses ordinary cleanup of a delivery copy before IO (persisted: %s)", async persisted => {
    const t = await setup();
    if (persisted) await t.stage();
    const before = t.fixture.calls.length;
    await expect(t.storage.remove(t.copy.objectKey, new AbortController().signal, t.copy.storageIdentity)).rejects.toMatchObject({ code: "AI_PRIVATE_CLEANUP_RETAINED_OBJECT" });
    expect(t.fixture.calls).toHaveLength(before);
    expect(t.fixture.objects.size).toBe(persisted ? 2 : 1);
    if (persisted) expect(await t.storage.read(t.copy.objectKey, { signal: new AbortController().signal, maxBytes: t.bytes.length, storageIdentity: t.copy.storageIdentity })).toEqual(t.bytes);
  });
  it("creates an independent private copy with concurrent repeat attempts and preserves it after source removal", async () => {
    const t = await setup(), receipts = await Promise.all(Array.from({ length: 4 }, () => t.stage()));
    expect(receipts.every(value => JSON.stringify(value) === JSON.stringify(receipts[0]))).toBe(true);
    expect(receipts[0]).toEqual({ ...t.copy, state: "staged" });
    expect(t.fixture.objects.size).toBe(2);
    await t.storage.remove(t.asset.objectKey, new AbortController().signal, t.asset.storageIdentity);
    expect(await t.storage.read(t.copy.objectKey, { signal: new AbortController().signal, maxBytes: t.bytes.length, storageIdentity: t.copy.storageIdentity })).toEqual(t.bytes);
    await expect(t.stage()).rejects.toThrow(); // Existing destination cannot bypass an unavailable source.
    expect(t.fixture.objects.size).toBe(1);
  });
  it("recovers an actually written copy after a lost receipt only through an explicitly reauthorized attempt", async () => {
    const t = await setup();
    await expect(t.stage({ ...t.storage, async writeDesignerDeliveryCopy(...args) {
      await t.storage.writeDesignerDeliveryCopy(...args); throw Error("SYNTHETIC_LOST_RECEIPT");
    } })).rejects.toThrow("SYNTHETIC_LOST_RECEIPT");
    expect(t.fixture.objects.size).toBe(2);
    expect(await t.stage()).toEqual({ ...t.copy, state: "staged" });
    expect(t.state.reads).toBe(5); expect(t.fixture.objects.size).toBe(2);
  });
  it.each(["before-read", "after-read", "after-write"])("withholds a receipt when the source is revoked %s", async point => {
    const t = await setup();
    if (point === "before-read") t.state.active = false;
    await expect(t.stage({ ...t.storage,
      async read(...args) { const bytes = await t.storage.read(...args); if (point === "after-read") t.state.active = false; return bytes; },
      async writeDesignerDeliveryCopy(...args) { const result = await t.storage.writeDesignerDeliveryCopy(...args); if (point === "after-write") t.state.active = false; return result; },
    })).rejects.toThrow("SOURCE_UNAVAILABLE");
    expect(t.fixture.objects.size).toBe(point === "after-write" ? 2 : 1);
    await expect(t.stage()).rejects.toThrow("SOURCE_UNAVAILABLE");
  });
  it("does not automatically retry a transport failure after PUT has actually persisted bytes", async () => {
    const t = await setup(); t.fixture.controls.losePutResponse = true;
    await expect(t.stage()).rejects.toThrow();
    expect(t.fixture.objects.size).toBe(2);
    const puts = () => t.fixture.calls.filter(call => "operation" in call ? call.operation === "put" : call.method === "PUT").length;
    expect(puts()).toBe(2); // One source write and exactly one destination write.
    t.fixture.controls.losePutResponse = false;
    expect(await t.stage()).toEqual({ ...t.copy, state: "staged" });
    expect(puts()).toBe(3); expect(t.fixture.objects.size).toBe(2);
  });
  it("rejects changed version content after reading and before destination IO", async () => {
    const t = await setup();
    await expect(t.stage({ ...t.storage, async read(...args) { const bytes = await t.storage.read(...args); t.state.sourceSha256 = "b".repeat(64); return bytes; } })).rejects.toMatchObject({ code: "DESIGNER_DELIVERY_COPY_CONFLICT" });
    expect(t.fixture.objects.size).toBe(1);
  });
  it("rejects a different storage destination before IO", async () => {
    const t = await setup(), before = t.fixture.calls.length;
    await expect(t.stage({ ...t.storage, storageIdentity: `s3-v1:${"0".repeat(64)}` })).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" });
    expect(t.fixture.calls).toHaveLength(before);
  });
  it("rejects corrupt source bytes without writing a destination", async () => {
    const t = await setup();
    await expect(t.stage({ ...t.storage, read: async () => Buffer.alloc(t.bytes.length) })).rejects.toMatchObject({ code: "DESIGNER_DELIVERY_COPY_CONFLICT" });
    expect(t.fixture.objects.size).toBe(1);
  });
  it("rejects an adapter receipt with a substituted key", async () => {
    const t = await setup();
    await expect(t.stage({ ...t.storage, async writeDesignerDeliveryCopy(...args) {
      return { ...await t.storage.writeDesignerDeliveryCopy(...args), objectKey: t.asset.objectKey };
    } })).rejects.toMatchObject({ code: "DESIGNER_DELIVERY_COPY_CONFLICT" });
  });
  it("does not overwrite a conflicting destination body during explicit retry", async () => {
    const t = await setup(); await t.stage();
    const key = [...t.fixture.objects.keys()].find(key => key.includes("designer-delivery-copies/"))!;
    const object = t.fixture.objects.get(key)!; object.bytes = Buffer.alloc(t.bytes.length);
    await expect(t.stage()).rejects.toThrow();
    expect(object.bytes).toEqual(Buffer.alloc(t.bytes.length)); expect(t.fixture.objects.size).toBe(2);
  });
  it("rejects a caller-supplied source key as a destination", async () => {
    const t = await setup(), before = t.fixture.calls.length;
    await expect(t.storage.writeDesignerDeliveryCopy({ ...t.copy, objectKey: t.asset.objectKey }, t.bytes, { signal: new AbortController().signal })).rejects.toThrow();
    expect(t.fixture.calls).toHaveLength(before);
  });
  it("withholds receipts after cancellation without deleting the possibly completed object", async () => {
    const t = await setup(), controller = new AbortController();
    await expect(t.stage({ ...t.storage, async writeDesignerDeliveryCopy(...args) {
      const copy = await t.storage.writeDesignerDeliveryCopy(...args); controller.abort(); return copy;
    } }, controller.signal)).rejects.toThrow();
    expect(t.fixture.objects.size).toBe(2);
    expect(await t.stage()).toEqual({ ...t.copy, state: "staged" });
  });
});
