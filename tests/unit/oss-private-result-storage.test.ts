// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { createOssPrivateResultStorage } from "../../server/engines/oss-private-result-storage.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { ossPrivateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";

function setup() {
  const f = ossStorageFixture(), store = createOssPrivateResultStorage(f.config, f.fetcher), bytes = Buffer.from("synthetic owned image bytes");
  const value = { userId: randomUUID(), generationId: randomUUID(), storageIdentity: store.storageIdentity!, byteLength: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), contentType: "image/png" as const, expiresAt: new Date(Date.now() + 3600000).toISOString() };
  const key = privateResultKey(value), options = { signal: new AbortController().signal, maxBytes: bytes.length, storageIdentity: value.storageIdentity };
  return { ...f, store, bytes, value, key, options };
}
describe("native OSS private storage", () => {
  it("writes encrypted private content, reads the exact hash after restart, and observes deletion", async () => {
    const s = setup(); await s.store.preflight(s.options.signal); expect(s.calls.every(call => call.method === "GET" && !call.key)).toBe(true);
    const result = await s.store.write(s.value, s.bytes, s.options); expect(result.objectKey).toBe(s.key);
    const put = s.calls.find(call => call.method === "PUT")!;
    expect(put.headers.get("x-oss-object-acl")).toBe("private"); expect(put.headers.get("x-oss-server-side-encryption")).toBe("AES256");
    expect(put.headers.get("cache-control")).toBe("private, no-store");
    s.store.close();
    const restarted = createOssPrivateResultStorage({ ...s.config, credentials: { accessKeyId: "rotatedSyntheticKey", secretAccessKey: "rotatedSyntheticSecret" } }, s.fetcher);
    expect(await restarted.read(s.key, s.options)).toEqual(s.bytes);
    expect(await restarted.remove(s.key, s.options.signal, s.value.storageIdentity)).toEqual({ objectKey: s.key, outcome: "absence_observed" });
    expect(s.objects.size).toBe(0); await expect(restarted.read(s.key, s.options)).rejects.toThrow();
    restarted.close();
  });
  it.each([
    { owner: "9999999999999999" }, { bucket: "other-private" }, { region: "oss-cn-beijing" }, { block: "false" }, { public: "true" }, { bucketAcl: "public-read" },
    { encryption: "KMS" }, { version: "Enabled" }, { version: "Suspended" }, { replication: "Enabled" },
  ])("refuses unsafe or mismatched metadata before writing %j", async changes => {
    const s = setup(); Object.assign(s.controls, changes);
    await expect(s.store.write(s.value, s.bytes, s.options)).rejects.toThrow();
    expect(s.calls.some(call => call.method !== "GET" || call.key)).toBe(false); s.store.close();
  });
  it("only resumes a named existing-object conflict by validating the already stored bytes", async () => {
    const s = setup(); await s.store.write(s.value, s.bytes, s.options);
    await s.store.write(s.value, s.bytes, s.options); expect(s.objects.size).toBe(1);
    s.controls.conflictCode = "OperationAborted"; const before = s.calls.length;
    await expect(s.store.write(s.value, s.bytes, s.options)).rejects.toThrow();
    expect(s.calls.slice(before).filter(call => call.key).map(call => call.method)).toEqual(["PUT"]); s.store.close();
  });
  it("never repeats an uncertain write, and permits restart recovery through a verified GET", async () => {
    const s = setup(); s.controls.losePutResponse = true;
    await expect(s.store.write(s.value, s.bytes, s.options)).rejects.toThrow();
    expect(s.calls.filter(call => call.method === "PUT")).toHaveLength(1); expect(s.objects.size).toBe(1);
    expect(await s.store.read(s.key, s.options)).toEqual(s.bytes); expect(s.calls.filter(call => call.method === "PUT")).toHaveLength(1); s.store.close();
  });
  it.each([{ objectAcl: "public-read" }, { corruptRead: true }, { versionHeader: true }])("does not expose unreadable or nonprivate results %j", async change => {
    const s = setup(); await s.store.write(s.value, s.bytes, s.options); Object.assign(s.controls, change);
    await expect(s.store.read(s.key, s.options)).rejects.toThrow(); s.store.close();
  });
  it.each([{ keepDeleted: true }, { deleteStatus: 200 }, { versionHeader: true }])("does not record false deletion success %j", async change => {
    const s = setup(); await s.store.write(s.value, s.bytes, s.options); Object.assign(s.controls, change);
    await expect(s.store.remove(s.key, s.options.signal, s.value.storageIdentity)).rejects.toThrow(); s.store.close();
  });
  it("blocks destination changes and malformed keys before network IO", async () => {
    const s = setup(), wrong = ossPrivateStorageIdentity({ ...s.config, bucket: "other-private" });
    await expect(s.store.write({ ...s.value, storageIdentity: wrong }, s.bytes, s.options)).rejects.toThrow();
    await expect(s.store.read(s.key, { ...s.options, storageIdentity: wrong })).rejects.toThrow();
    await expect(s.store.remove(s.key, s.options.signal, wrong)).rejects.toThrow();
    await expect(s.store.read("../../private", s.options)).rejects.toThrow(); expect(s.calls).toHaveLength(0); s.store.close();
  });
});
