import { expect, it } from "vitest";
import { assertPrivateStorageIdentity, ossPrivateStorageIdentity, privateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";

const config = { endpoint: "https://PRIVATE.invalid:443/", region: "us-east-1", bucket: "private-bucket", expectedBucketOwner: "123456789012" };
it("keeps OSS routing and credentials independent of the immutable native destination", () => {
  const native = { region: "cn-shenzhen", bucket: "private-oss", expectedBucketOwner: "1234567890123456", internal: true };
  const publicRouting = { ...native, internal: false };
  expect(ossPrivateStorageIdentity(native)).toBe(ossPrivateStorageIdentity(publicRouting));
  expect(() => assertPrivateStorageIdentity(ossPrivateStorageIdentity(native), privateStorageIdentity(config))).toThrow();
  for (const change of [{ bucket: "other-private" }, { expectedBucketOwner: "1234567890123457" }]) {
    expect(() => assertPrivateStorageIdentity(ossPrivateStorageIdentity(native), ossPrivateStorageIdentity({ ...native, ...change }))).toThrow();
  }
});
it("canonicalizes destination spelling and excludes rotating credentials", () => {
  const original = { ...config, credentials: { accessKeyId: "first", secretAccessKey: "first-secret" } };
  const rotated = { ...config, endpoint: "https://private.invalid", credentials: { accessKeyId: "second", secretAccessKey: "second-secret" } };
  expect(privateStorageIdentity(original)).toBe(privateStorageIdentity(rotated));
});
it.each([{ bucket: "other-bucket" }, { region: "us-west-1" }, { expectedBucketOwner: "123456789013" }, { endpoint: "https://other.invalid" }, { endpoint: "https://private.invalid:8443" }])("distinguishes destination changes %j", change => {
  expect(() => assertPrivateStorageIdentity(privateStorageIdentity(config), privateStorageIdentity({ ...config, ...change }))).toThrow(expect.objectContaining({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" }));
});
it.each([undefined, null, "", "s3-v2:" + "a".repeat(64)])("refuses legacy or unknown identities %j", identity => {
  expect(() => assertPrivateStorageIdentity(identity, privateStorageIdentity(config))).toThrow(expect.objectContaining({ code: "AI_PRIVATE_STORAGE_IDENTITY_REQUIRED" }));
});
it.each(["http://private.invalid", "https://private.invalid/path", "https://user:secret@private.invalid", "https://private.invalid/?secret=x"]) ("rejects unsupported or secret-bearing endpoint %s", endpoint => {
  expect(() => privateStorageIdentity({ ...config, endpoint })).toThrow();
});
