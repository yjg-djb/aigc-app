import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { expect, it } from "vitest";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { createPrivateResultStorage } from "../../server/engines/ai-private-result-storage.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

const bytes = Buffer.from("synthetic capability check");
const signal = () => new AbortController().signal;
const descriptor = (storageIdentity: string) => ({ storageIdentity, userId: randomUUID(), generationId: randomUUID(),
  sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00Z" });

it.each(["write", "read", "remove"] as const)("refuses %s when a service ignores expected owner despite reporting private configuration", async operation => {
  const s = syntheticPrivateS3(5000), value = descriptor(s.storage.storageIdentity!);
  try {
    s.controls.ignoreOwner = true;
    const pending = operation === "write" ? s.storage.write(value, bytes, { signal: signal() }) : operation === "read" ?
      s.storage.read(privateResultKey(value), { signal: signal(), storageIdentity: value.storageIdentity, maxBytes: bytes.length }) :
      s.storage.remove(privateResultKey(value), signal(), value.storageIdentity);
    await expect(pending).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" });
    expect(s.calls.some(c => ["put", "get", "head", "delete"].includes(c.operation))).toBe(false);
    const challenge = s.calls.find(c => c.operation === "owner-challenge")!.request;
    expect(challenge.path).toBe(`/` + s.config.bucket + `/`);
    expect(challenge.headers["x-amz-expected-bucket-owner"]).not.toBe(s.config.expectedBucketOwner);
    expect(challenge.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /u);
  } finally { s.storage.close(); }
});

it.each([[501, "NotImplemented"], [404, "NoSuchBucket"], [403, "SignatureDoesNotMatch"], [500, "AccessDenied"]] as const)(
  "does not accept owner challenge failure %s/%s as proof", async (status, code) => {
    const s = syntheticPrivateS3(5000);
    try {
      s.controls.ownerChallengeStatus = status; s.controls.ownerChallengeCode = code;
      await expect(s.storage.write(descriptor(s.storage.storageIdentity!), bytes, { signal: signal() })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE" });
      expect(s.objects.size).toBe(0);
    } finally { s.storage.close(); }
  });

it.each(["Enabled", "Suspended"])("rejects %s versioning before the first upload", async versioning => {
  const s = syntheticPrivateS3(5000);
  try {
    s.controls.versioning = versioning;
    await expect(s.storage.write(descriptor(s.storage.storageIdentity!), bytes, { signal: signal() })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" });
    expect(s.objects.size).toBe(0); expect(s.calls.some(c => c.operation === "put")).toBe(false);
  } finally { s.storage.close(); }
});

it("withholds publication when versioning changes during upload", async () => {
  const s = syntheticPrivateS3(5000);
  try {
    s.controls.before = async operation => { if (operation === "put") s.controls.versioning = "Enabled"; };
    await expect(s.storage.write(descriptor(s.storage.storageIdentity!), bytes, { signal: signal() })).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID" });
    expect(s.objects.size).toBe(1);
  } finally { s.storage.close(); }
});

it.each([200, 501])("bounds actual SDK metadata deserialization at HTTP %s before object IO", async statusCode => {
  const s = syntheticPrivateS3(5000), body = Readable.from([Buffer.alloc(65537, 120)]);
  let calls = 0;
  const store = createPrivateResultStorage(s.config, { handle: async () => {
    calls++; return { response: { statusCode, headers: { "content-type": "application/xml" }, body } };
  } });
  try {
    await expect(store.write(descriptor(store.storageIdentity!), bytes, { signal: signal() })).rejects.toMatchObject({
      code: "AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE", cause: { name: "PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED" },
    });
    expect(calls).toBe(1); expect(body.destroyed).toBe(true);
  } finally { store.close(); s.storage.close(); }
});
