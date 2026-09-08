import { syntheticStorageIdentity } from "../fixtures/private-result-s3.ts";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultError, privateResultKey, privateResultPath, validatePrivateResult, type PrivateResultReader, type PrivateResultRecord, type PrivateResultRepository } from "../../server/context/ai-private-result.ts";
import { createPrivateResultService } from "../../server/orchestration/ai-private-result-service.ts";
import { createPrivateResultCandidateRoutes } from "../../server/api/routes/ai-private-result-candidate-routes.ts";

const id = randomUUID(), user = randomUUID(), bytes = Buffer.from("synthetic private image");
const descriptor = { storageIdentity: syntheticStorageIdentity, generationId: id, userId: user, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00.000Z" };
const record: PrivateResultRecord = { ...descriptor, objectKey: privateResultKey(descriptor) };
function setup() {
  const repository: PrivateResultRepository = { register: vi.fn(), authorize: vi.fn(async () => record), revoke: vi.fn(async () => {}) };
  const reader = { storageIdentity: syntheticStorageIdentity, read: vi.fn<PrivateResultReader["read"]>(async () => bytes) };
  return { repository, reader, service: createPrivateResultService(repository, reader, 100) };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
it.each([{ userId: "../escape" }, { generationId: "wrong" }, { sha256: "url" }, { byteLength: 0 }, { byteLength: 1.5 }, { byteLength: AI_PRIVATE_RESULT_MAX_BYTES + 1 }, { contentType: "image/svg+xml" }, { expiresAt: "invalid" }])("rejects unsafe result metadata %j", override => {
  expect(() => validatePrivateResult({ ...descriptor, ...override } as typeof descriptor)).toThrow();
});
it("derives only an owned opaque object key and a protected content route", () => {
  expect(privateResultKey(descriptor)).toBe(`ai-private-results/${user}/${id}/${descriptor.sha256}.png`);
  expect(privateResultPath(id)).toBe(`/api/ai/private-results/${id}/content`);
  expect(validatePrivateResult({ ...descriptor, objectKey: "https://public.test/leak" } as typeof descriptor)).not.toHaveProperty("objectKey");
});
it("checks authority before and after bounded object access and returns independent bytes", async () => {
  const s = setup(), result = await s.service.read(user, id);
  expect(s.repository.authorize).toHaveBeenCalledTimes(2); expect(s.reader.read).toHaveBeenCalledWith(record.objectKey, { signal: expect.any(AbortSignal), maxBytes: AI_PRIVATE_RESULT_MAX_BYTES, storageIdentity: syntheticStorageIdentity });
  expect(result.bytes).toEqual(bytes); expect(result.bytes).not.toBe(bytes); expect(Object.keys(result)).toEqual(["bytes", "contentType", "expiresAt"]); expect(result.expiresAt).toBe(descriptor.expiresAt);
});
it("does not access storage for an unauthorized owner", async () => {
  const s = setup(); vi.mocked(s.repository.authorize).mockRejectedValue(privateResultError());
  await expect(s.service.read(user, id)).rejects.toMatchObject({ statusCode: 404 }); expect(s.reader.read).not.toHaveBeenCalled();
});
it.each(["revoked", "expired"])("withholds bytes when the final authority check reports %s", async () => {
  const s = setup(); vi.mocked(s.repository.authorize).mockResolvedValueOnce(record).mockRejectedValueOnce(privateResultError());
  await expect(s.service.read(user, id)).rejects.toMatchObject({ statusCode: 404 }); expect(s.reader.read).toHaveBeenCalledOnce();
});
it.each([Buffer.from("wrong"), Buffer.alloc(bytes.length, 1), new Uint8Array(AI_PRIVATE_RESULT_MAX_BYTES + 1)])("rejects bytes that do not match immutable metadata (%#)", async value => {
  const s = setup(); s.reader.read.mockResolvedValue(Buffer.from(value));
  await expect(s.service.read(user, id)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_CONTENT_INVALID" }); expect(s.repository.authorize).toHaveBeenCalledOnce();
});
it("bounds a stalled storage read and aborts the reader", async () => {
  vi.useFakeTimers(); const s = setup(); s.reader.read.mockImplementation(() => new Promise(() => {}));
  const result = s.service.read(user, id), assertion = expect(result).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_TIMEOUT" });
  await vi.advanceTimersByTimeAsync(101); await assertion; expect(s.reader.read.mock.calls[0]![1].signal.aborted).toBe(true);
});
it("stops before authorization for an already aborted request", async () => {
  const s = setup(); await expect(s.service.read(user, id, AbortSignal.abort())).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STOPPED" }); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("cannot start storage after a timed-out authorization finishes late", async () => {
  vi.useFakeTimers(); const s = setup(); let finish!: (value: PrivateResultRecord) => void;
  vi.mocked(s.repository.authorize).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const result = s.service.read(user, id), assertion = expect(result).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_TIMEOUT" });
  await vi.advanceTimersByTimeAsync(101); await assertion; finish(record); await Promise.resolve(); expect(s.reader.read).not.toHaveBeenCalled();
});
it.each(["read", "revoke"] as const)("redacts storage failures from %s", async action => {
  const s = setup(); if (action === "read") s.reader.read.mockRejectedValue(new Error("private-bucket-and-credential")); else vi.mocked(s.repository.revoke).mockRejectedValue(new Error("private-database"));
  await expect(s.service[action](user, id)).rejects.toMatchObject({ statusCode: 503, message: "私有生成结果不可访问，请刷新后重试。" });
});
function routeSetup() {
  const s = setup(), headers = new Map<string, string | number>(), authenticate = vi.fn(async () => ({ accountId: user }));
  const req = Object.assign(new EventEmitter(), { method: "GET", aborted: false }) as unknown as IncomingMessage;
  const end = vi.fn(), res = Object.assign(new EventEmitter(), { setHeader: (name: string, value: string | number) => headers.set(name, value), end, statusCode: 0 }) as unknown as ServerResponse;
  const route = createPrivateResultCandidateRoutes({ service: s.service, authenticate });
  const call = (path = privateResultPath(id)) => route({ req, res, url: new URL(path, "https://candidate.test") });
  return { ...s, headers, authenticate, req, res, end, call };
}
it("serves protected binary content without a storage key, public URL or caching", async () => {
  const s = routeSetup(); expect(await s.call()).toBe(true); expect(s.res.statusCode).toBe(200); expect(s.end).toHaveBeenCalledWith(bytes);
  expect(s.headers.get("Cache-Control")).toBe("no-store, private"); expect(s.headers.get("X-Content-Type-Options")).toBe("nosniff"); expect(s.headers.get("Content-Type")).toBe("image/png");
  expect(s.req.listenerCount("aborted")).toBe(0); expect(s.res.listenerCount("close")).toBe(0);
});
it("deletes access through the current authenticated owner and returns no bytes", async () => {
  const s = routeSetup(); s.req.method = "DELETE"; await s.call(`/api/ai/private-results/${id}`);
  expect(s.repository.revoke).toHaveBeenCalledWith(user, id); expect(s.res.statusCode).toBe(204); expect(s.reader.read).not.toHaveBeenCalled();
});
it("rejects query credentials or an unverified identity before object access", async () => {
  const s = routeSetup(); await expect(s.call(`${privateResultPath(id)}?token=leak`)).rejects.toMatchObject({ statusCode: 400 });
  s.authenticate.mockRejectedValue(privateResultError("AUTH_REQUIRED", 401)); await expect(s.call()).rejects.toMatchObject({ statusCode: 401 }); expect(s.reader.read).not.toHaveBeenCalled();
});
it("leaves unrelated routes inert and closes a disconnected content read", async () => {
  const s = routeSetup(); expect(await s.call("/api/ai/generations")).toBe(false); expect(s.authenticate).not.toHaveBeenCalled();
  s.reader.read.mockImplementation(() => new Promise(() => {})); const pending = s.call();
  await vi.waitFor(() => expect(s.reader.read).toHaveBeenCalled()); s.res.emit("close");
  await expect(pending).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STOPPED" }); expect(s.end).not.toHaveBeenCalled();
});
