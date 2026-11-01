import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOssPrivateResultStorage } from "../../server/engines/oss-private-result-storage.ts";
import { captureDesignerDeliveryCopy } from "../../server/context/designer-delivery-copy.ts";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

const signal = () => new AbortController().signal;
describe("separate delivery-copy erasure capability", () => {
  for (const kind of ["oss", "s3"] as const) {
    const setup = () => {
      const fixture = kind === "oss" ? ossStorageFixture() : syntheticPrivateS3();
      const store = "storage" in fixture ? fixture.storage : createOssPrivateResultStorage(fixture.config, fixture.fetcher);
      const bytes = Buffer.from("synthetic unused order copy");
      const copy = captureDesignerDeliveryCopy({ userId: randomUUID(), designVersionId: randomUUID(), sourceSha256: "a".repeat(64),
        storageIdentity: store.storageIdentity!, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" });
      return { fixture, store, bytes, copy, key: kind === "s3" ? `/synthetic-ai-private/${copy.objectKey}` : copy.objectKey };
    };
    it(`${kind}: deletes exactly its bound copy while ordinary cleanup still rejects this prefix`, async () => {
      const s = setup();
      try {
        await s.store.writeDesignerDeliveryCopy(s.copy, s.bytes, { signal: signal() });
        await expect(s.store.remove(s.copy.objectKey, signal(), s.copy.storageIdentity)).rejects.toThrow();
        expect(s.fixture.objects.has(s.key)).toBe(true);
        expect(await s.store.removeUnusedDesignerCopy(s.copy, signal())).toEqual({ objectKey: s.copy.objectKey, outcome: "absence_observed" });
        expect(s.fixture.objects.has(s.key)).toBe(false);
      } finally { s.store.close(); }
    });
    it(`${kind}: rejects a wrong original storage identity or altered object key`, async () => {
      const s = setup();
      try {
        await s.store.writeDesignerDeliveryCopy(s.copy, s.bytes, { signal: signal() });
        await expect(s.store.removeUnusedDesignerCopy({ ...s.copy, storageIdentity: `${kind}-v1:${"f".repeat(64)}` }, signal())).rejects.toThrow();
        await expect(s.store.removeUnusedDesignerCopy({ ...s.copy, objectKey: s.copy.objectKey.replace("designer-delivery-copies/", "ai-private-results/") }, signal())).rejects.toThrow();
        expect(s.fixture.objects.has(s.key)).toBe(true);
      } finally { s.store.close(); }
    });
    it(`${kind}: does not turn an unremoved object into an absence receipt`, async () => {
      const s = setup();
      try {
        await s.store.writeDesignerDeliveryCopy(s.copy, s.bytes, { signal: signal() });
        if ("keepDeleted" in s.fixture.controls) s.fixture.controls.keepDeleted = true;
        else s.fixture.controls.retainOnDelete = true;
        await expect(s.store.removeUnusedDesignerCopy(s.copy, signal())).rejects.toThrow();
        expect(s.fixture.objects.has(s.key)).toBe(true);
      } finally { s.store.close(); }
    });
  }
});
