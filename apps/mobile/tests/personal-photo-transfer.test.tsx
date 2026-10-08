import { expect, it, vi } from "vitest";
import { createPersonalPhotoTransfer, type PersonalPhotoApi } from "../src/shared/ai/personalPhotoTransfer.ts";
import type { PersonalPhoto } from "../src/shared/ai/agentClient/personPhotos.ts";
const id = "00000000-0000-4000-8000-000000000001", key = "00000000-0000-4000-8000-000000000002";
const photo = (state: PersonalPhoto["state"]): PersonalPhoto => ({ id, state, contentType: "image/png", byteLength: 20,
  expiresAt: new Date(Date.now() + 86400000).toISOString(), uploadExpiresAt: new Date(Date.now() + 60000).toISOString(),
  consentVersion: "personal-try-on-v1", purpose: "personal_try_on", deletionPending: false });
function fixture() {
  const bytes = new Uint8Array(20).fill(8);
  const api = { begin: vi.fn(async () => photo("uploading")), status: vi.fn(async () => photo("uploading")),
    upload: vi.fn(async () => photo("uploading")), complete: vi.fn(async () => photo("available")),
    revoke: vi.fn(async () => photo("revoked")), image: vi.fn() } satisfies PersonalPhotoApi;
  const transfer = createPersonalPhotoTransfer({ bytes, sha256: "a".repeat(64), contentType: "image/png", byteLength: 20 }, key);
  const run = () => transfer.run(api, new AbortController().signal, vi.fn());
  return { bytes, api, transfer, run };
}
it("retries an unconfirmed begin with the same key and never copies bytes into JSON", async () => {
  const f = fixture(); f.api.begin.mockRejectedValueOnce(Error("lost response"));
  await expect(f.run()).rejects.toThrow(); await f.run();
  expect(f.api.begin.mock.calls).toHaveLength(2);
  const input = f.api.begin.mock.calls[0]![0];
  expect(input).toEqual(f.api.begin.mock.calls[1]![0]);
  expect(JSON.stringify(input)).not.toContain("bytes");
  expect(f.bytes.every(b => b === 0)).toBe(true);
});
it("reconciles lost upload/complete replies without a new photo or a second successful binary upload", async () => {
  const f = fixture(); f.api.upload.mockRejectedValueOnce(Error("upload reply lost"));
  await expect(f.run()).rejects.toThrow(); expect(f.bytes[0]).toBe(8);
  f.api.complete.mockRejectedValueOnce(Error("complete reply lost"));
  await expect(f.run()).rejects.toThrow(); expect(f.bytes[0]).toBe(0);
  f.api.status.mockResolvedValueOnce(photo("available")); await f.run();
  expect(f.api.begin).toHaveBeenCalledTimes(1); expect(f.api.upload).toHaveBeenCalledTimes(2);
  expect(f.api.complete).toHaveBeenCalledTimes(1);
});
it.each(["review_unknown", "rejected", "revoked", "expired"] as const)("does not redispatch review from %s", async state => {
  const f = fixture(); f.api.begin.mockResolvedValueOnce(photo(state));
  expect((await f.run()).state).toBe(state);
  expect(f.api.upload).not.toHaveBeenCalled(); expect(f.api.complete).not.toHaveBeenCalled();
  f.transfer.dispose(); expect(f.bytes.every(b => b === 0)).toBe(true);
});
it("discards a late reply after disposal and erases retained bytes", async () => {
  const f = fixture(); let resolve!: (value: PersonalPhoto) => void;
  f.api.begin.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const pending = f.run(); f.transfer.dispose(); resolve(photo("uploading"));
  await expect(pending).rejects.toThrow("PERSONAL_PHOTO_DISPOSED");
  expect(f.api.upload).not.toHaveBeenCalled(); expect(f.bytes.every(b => b === 0)).toBe(true);
});
