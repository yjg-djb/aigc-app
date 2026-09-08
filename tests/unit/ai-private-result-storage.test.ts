import { syntheticStorageIdentity } from "../fixtures/private-result-s3.ts";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultKey } from "../../server/context/ai-private-result.ts";
import { createPrivateResultStorage } from "../../server/engines/ai-private-result-storage.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

const bytes = Buffer.from("synthetic bounded private image");
const value = { storageIdentity: syntheticStorageIdentity, userId: randomUUID(), generationId: randomUUID(), sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00.000Z" };
const key = privateResultKey(value), options = () => ({ storageIdentity: syntheticStorageIdentity, signal: new AbortController().signal });
const stores: ReturnType<typeof syntheticPrivateS3>[] = [];
function setup(timeoutMs = 1000) { const s = syntheticPrivateS3(timeoutMs); stores.push(s); return s; }
afterEach(() => { stores.splice(0).forEach(s => s.storage.close()); vi.useRealTimers(); });
it("signs actual SDK commands and writes immutable encrypted private content without exposing a URL", async () => {
  const s = setup(), result = await s.storage.write(value, bytes, options());
  expect(result).toEqual({ ...value, objectKey: key });
  const put = s.calls.find(call => call.operation === "put")!.request;
  expect(put.headers).toMatchObject({ "if-none-match": "*", "cache-control": "private, no-store", "x-amz-server-side-encryption": "AES256", "x-amz-checksum-sha256": Buffer.from(value.sha256, "hex").toString("base64") });
  expect(put.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /u); expect(put.headers["x-amz-acl"]).toBeUndefined();
  expect(s.calls.filter(call => call.operation !== "owner-challenge").every(call => call.request.headers["x-amz-expected-bucket-owner"] === s.config.expectedBucketOwner)).toBe(true);
  expect(await s.storage.read(key, { ...options(), maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity })).toEqual(bytes);
});
it("verifies the existing object's bytes on a repeated conditional write", async () => {
  const s = setup(); await s.storage.write(value, bytes, options()); await s.storage.write(value, bytes, options());
  expect(s.objects.size).toBe(1); expect(s.calls.filter(c => c.operation === "put")).toHaveLength(2);
});
it.each(["block", "ownership", "public"] as const)("blocks object IO when private bucket proof fails: %s", async field => {
  const s = setup(); if (field === "ownership") s.controls.ownership = "ObjectWriter"; else s.controls[field] = field === "public";
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" });
  expect(s.calls.some(c => c.operation === "put" || c.operation === "get")).toBe(false);
});
it.each([403, 404, 501])("fails closed when the provider cannot prove bucket privacy (%s)", async status => {
  const s = setup(); s.controls.status = status;
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE", message: "私有生成结果不可访问，请刷新后重试。" });
  expect(s.calls).toHaveLength(1);
});
it.each([409, 500, 503])("does not retry or claim write success on an uncertain PUT (%s)", async status => {
  const s = setup(); s.controls.putStatus = status;
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE" });
  expect(s.calls.filter(c => c.operation === "put")).toHaveLength(1); expect(s.calls.some(c => c.operation === "get")).toBe(false);
});
it("rejects a conflicting stored body instead of overwriting it", async () => {
  const s = setup(); await s.storage.write(value, bytes, options()); const original = [...s.objects.values()][0]!; original.bytes = Buffer.alloc(bytes.length, 1);
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_CONTENT_INVALID" }); expect(original.bytes).toEqual(Buffer.alloc(bytes.length, 1));
});
it.each(["length", "type", "cache", "encryption", "hash", "overflow", "truncated"])("bounds and validates stored content: %s", async fault => {
  const s = setup(); await s.storage.write(value, bytes, options()); const object = [...s.objects.values()][0]!;
  if (fault === "length") object.headers["content-length"] = String(AI_PRIVATE_RESULT_MAX_BYTES + 1);
  if (fault === "type") object.headers["content-type"] = "text/html";
  if (fault === "cache") object.headers["cache-control"] = "public";
  if (fault === "encryption") delete object.headers["x-amz-server-side-encryption"];
  if (fault === "hash") object.bytes = Buffer.alloc(bytes.length, 1);
  if (fault === "overflow") object.bytes = Buffer.alloc(bytes.length + 1);
  if (fault === "truncated") object.bytes = Buffer.alloc(bytes.length - 1);
  const body = Readable.from([object.bytes]); s.controls.body = body;
  await expect(s.storage.read(key, { ...options(), maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_CONTENT_INVALID" }); expect(body.destroyed).toBe(true);
});
it("stops a stalled response stream at the total deadline and destroys it", async () => {
  const s = setup(200); await s.storage.write(value, bytes, options()); const body = new Readable({ read() {} }); s.controls.body = body;
  await expect(s.storage.read(key, { ...options(), maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_TIMEOUT" }); expect(body.destroyed).toBe(true);
});
it("destroys a late response after cancellation and never starts a subsequent request", async () => {
  const s = setup(); await s.storage.write(value, bytes, options()); s.calls.length = 0;
  let release!: () => void, started!: () => void; const ready = new Promise<void>(resolve => { started = resolve; });
  s.controls.before = async op => { if (op === "get") { started(); await new Promise<void>(resolve => { release = resolve; }); } };
  const body = Readable.from([bytes]); s.controls.body = body; const controller = new AbortController();
  const pending = s.storage.read(key, { signal: controller.signal, maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity }); const assertion = expect(pending).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STOPPED" });
  await ready; controller.abort(); await assertion; release(); await new Promise(resolve => setTimeout(resolve, 20));
  expect(body.destroyed).toBe(true); expect(s.calls.map(c => c.operation)).toEqual(["block", "ownership", "policy", "owner-challenge", "versioning", "get"]);
});
it("rejects input mutation after the write begins by copying the validated buffer", async () => {
  const s = setup(), mutable = Buffer.from(bytes), pending = s.storage.write(value, mutable, options()); mutable.fill(1);
  await pending; expect([...s.objects.values()][0]!.bytes).toEqual(bytes);
});
it("withholds the receipt when bucket privacy changes after upload", async () => {
  const s = setup(); s.controls.before = async op => { if (op === "get") s.controls.public = true; };
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" }); expect(s.objects.size).toBe(1);
});
it("withholds downloaded bytes when the final bucket privacy proof fails", async () => {
  const s = setup(); await s.storage.write(value, bytes, options()); s.controls.before = async op => { if (op === "get") s.controls.block = false; };
  await expect(s.storage.read(key, { ...options(), maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" });
});
it("bounds even zero-byte response chunks", async () => {
  const s = setup(); await s.storage.write(value, bytes, options());
  const body = Readable.from(Array.from({ length: 1025 }, () => Buffer.alloc(0)), { objectMode: true }); s.controls.body = body;
  await expect(s.storage.read(key, { ...options(), maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_CONTENT_INVALID" }); expect(body.destroyed).toBe(true);
});
it("stops after a late privacy response without uploading", async () => {
  const s = setup(30); let release!: () => void;
  s.controls.before = async () => new Promise<void>(resolve => { release = resolve; });
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_TIMEOUT" });
  release(); await new Promise(resolve => setTimeout(resolve, 20)); expect(s.calls.map(c => c.operation)).toEqual(["block"]);
});
it("treats a lost PUT acknowledgement as unknown without retry or publication receipt", async () => {
  const s = setup(30); let release!: () => void;
  s.controls.before = async op => { if (op === "put") await new Promise<void>(resolve => { release = resolve; }); };
  await expect(s.storage.write(value, bytes, options())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_TIMEOUT" });
  release(); await new Promise(resolve => setTimeout(resolve, 20));
  expect(s.objects.size).toBe(1); expect(s.calls.map(c => c.operation)).toEqual(["block", "ownership", "policy", "owner-challenge", "versioning", "put"]);
});
it.each(["image/jpeg", "image/webp"] as const)("preserves the exact content type and owned key for %s", async contentType => {
  const s = setup(), other = { ...value, contentType }; const receipt = await s.storage.write(other, bytes, options());
  expect(receipt.objectKey).toBe(privateResultKey(other)); expect(await s.storage.read(receipt.objectKey, { ...options(), maxBytes: bytes.length, storageIdentity: syntheticStorageIdentity })).toEqual(bytes);
});
it.each(["https://public.test/image.png", "../escape", key.replace("ai-private-results/", "public/")])("rejects non-owned object key syntax: %s", async bad => {
  const s = setup(); await expect(s.storage.read(bad, { ...options(), maxBytes: 10 })).rejects.toThrow(); expect(s.calls).toEqual([]);
});
it.each([0, AI_PRIVATE_RESULT_MAX_BYTES + 1, NaN])("rejects an invalid read budget: %s", async maxBytes => {
  const s = setup(); await expect(s.storage.read(key, { ...options(), maxBytes })).rejects.toThrow(); expect(s.calls).toEqual([]);
});
it("rejects incorrect bytes and already cancelled writes before network IO", async () => {
  const s = setup(); await expect(s.storage.write(value, Buffer.alloc(bytes.length, 1), options())).rejects.toThrow();
  await expect(s.storage.write(value, bytes, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STOPPED" }); expect(s.calls).toEqual([]);
});
it.each(["http://private.test", "https://user:password@private.test", "https://private.test/path", "https://private.test?credential=x"])("rejects unsafe storage endpoints: %s", endpoint => {
  const s = setup(); expect(() => createPrivateResultStorage({ ...s.config, endpoint }, s.handler)).toThrow(); expect(s.calls).toEqual([]);
});
