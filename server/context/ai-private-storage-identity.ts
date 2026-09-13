import { createHash } from "node:crypto";
import { privateResultError } from "./ai-private-result.ts";

/** Non-secret, versioned destination identity. Credential rotation is not a destination change. */
export function privateStorageIdentity(config: { readonly endpoint: string; readonly region: string; readonly bucket: string; readonly expectedBucketOwner: string }): string {
  const invalid = () => privateResultError("AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID", 500);
  let endpoint: URL;
  try { endpoint = new URL(config.endpoint); } catch { throw invalid(); }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/" ||
    !/^[a-z0-9-]{1,64}$/u.test(config.region) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(config.bucket) || !/^\d{12}$/u.test(config.expectedBucketOwner)) throw invalid();
  // Explicit tuple and namespace: changing addressing or key layout requires a new identity version.
  const canonical = JSON.stringify(["ai-private-s3-v1", endpoint.origin, config.region, config.bucket, config.expectedBucketOwner, "path-style", "ai-private-results/{userId}/{generationId}/{sha256}.{extension}"]);
  return `s3-v1:${createHash("sha256").update(canonical).digest("hex")}`;
}
export function requirePrivateStorageIdentity(value: unknown): string {
  if (typeof value !== "string" || !/^(?:s3|oss)-v1:[a-f0-9]{64}$/u.test(value)) throw privateResultError("AI_PRIVATE_STORAGE_IDENTITY_REQUIRED", 409);
  return value;
}
/** Native Aliyun namespace. Internal/public routing and rotated credentials identify the same bucket. */
export function ossPrivateStorageIdentity(config: { readonly region: string; readonly bucket: string; readonly expectedBucketOwner: string }): string {
  if (config.region !== "cn-shenzhen" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(config.bucket) || !/^[0-9]{8,32}$/u.test(config.expectedBucketOwner))
    throw privateResultError("AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID", 500);
  const canonical = JSON.stringify(["ai-private-oss-v1", "aliyuncs.com", config.region, config.bucket, config.expectedBucketOwner, "virtual-host", "ai-private-results/{userId}/{generationId}/{sha256}.{extension}"]);
  return `oss-v1:${createHash("sha256").update(canonical).digest("hex")}`;
}
export function assertPrivateStorageIdentity(original: unknown, current: unknown): void {
  if (requirePrivateStorageIdentity(original) !== requirePrivateStorageIdentity(current)) throw privateResultError("AI_PRIVATE_STORAGE_IDENTITY_MISMATCH", 409);
}
