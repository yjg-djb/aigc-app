import type { UnusedDesignerCopyCleaner } from "../context/account-purchase-erasure.ts";
import { captureDesignerDeliveryCopy, type DesignerDeliveryCopyStore } from "../context/designer-delivery-copy.ts";
import { privateStorageIdentity, assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { captureCompanyAsset, type CompanyAssetStore } from "../context/agent-company-asset.ts";
import { capturePersonPhotoSource, personPhotoBytes, type PersonPhotoStorage, type PersonPhotoSource } from "../context/try-on-person-media.ts";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { isUint8Array } from "node:util/types";
import { collectPrivateStorageMetadata } from "./private-storage-metadata.ts";
import { DeleteObjectCommand, GetBucketVersioningCommand, HeadObjectCommand, GetBucketOwnershipControlsCommand, GetBucketPolicyStatusCommand, GetObjectCommand, GetPublicAccessBlockCommand, PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { assertPrivateCleanupKey, type PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, PrivateResultError, privateResultError, privateResultId, privateResultKey, privateResultTypes, validatePrivateResult, type PrivateResultStore } from "../context/ai-private-result.ts";

export interface PrivateResultStorageConfig {
  readonly endpoint: string; readonly region: string; readonly bucket: string; readonly expectedBucketOwner: string;
  readonly credentials: { readonly accessKeyId: string; readonly secretAccessKey: string; readonly sessionToken?: string };
  readonly timeoutMs?: number;
}
const invalid = () => privateResultError("AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID", 500);
const corrupt = () => privateResultError("AI_PRIVATE_RESULT_CONTENT_INVALID", 502);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Explicit server-only assembly. No ambient credentials, public URL, automatic retries or default bucket. */
export function createPrivateResultStorage(config: PrivateResultStorageConfig, requestHandler?: S3ClientConfig["requestHandler"]): PrivateResultStore & DesignerDeliveryCopyStore & CompanyAssetStore & PersonPhotoStorage & PrivateObjectCleaner & UnusedDesignerCopyCleaner & { preflight(signal: AbortSignal): Promise<void>; close(): void } {
  const storageIdentity = privateStorageIdentity(config);
  let endpoint: URL;
  try { endpoint = new URL(config.endpoint); } catch { throw invalid(); }
  const timeoutMs = config.timeoutMs ?? 5000;
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/" ||
    !/^[a-z0-9-]{1,64}$/u.test(config.region) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(config.bucket) ||
    !/^\d{12}$/u.test(config.expectedBucketOwner) || !config.credentials.accessKeyId || !config.credentials.secretAccessKey ||
    !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw invalid();
  const client = new S3Client({ endpoint: endpoint.origin, region: config.region, credentials: { ...config.credentials },
    forcePathStyle: true, maxAttempts: 1, followRegionRedirects: false, requestHandler, streamCollector: collectPrivateStorageMetadata });
  const target = { Bucket: config.bucket, ExpectedBucketOwner: config.expectedBucketOwner };
  const wrongOwner = target.ExpectedBucketOwner === "999999999999" ? "000000000000" : "999999999999";

  async function bounded<T>(external: AbortSignal, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let error = privateResultError("AI_PRIVATE_RESULT_STOPPED", 499), rejectStop!: (reason: Error) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectStop = reject; });
    const stop = () => { controller.abort(); rejectStop(error); };
    external.addEventListener("abort", stop, { once: true }); if (external.aborted) stop();
    const timer = setTimeout(() => { error = privateResultError("AI_PRIVATE_RESULT_TIMEOUT", 504); stop(); }, timeoutMs);
    try {
      return await Promise.race([cancelled, (async () => { controller.signal.throwIfAborted(); return operation(controller.signal); })()]);
    } catch (cause) {
      if (controller.signal.aborted) throw error;
      if (cause instanceof PrivateResultError) throw cause;
      throw Object.assign(privateResultError("AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE", 503), { cause });
    } finally { clearTimeout(timer); external.removeEventListener("abort", stop); }
  }
  async function privacy(signal: AbortSignal) {
    const block = await client.send(new GetPublicAccessBlockCommand(target), { abortSignal: signal }); signal.throwIfAborted();
    const flags = block.PublicAccessBlockConfiguration;
    if (block.$metadata.httpStatusCode !== 200 || !flags || ![flags.BlockPublicAcls, flags.IgnorePublicAcls, flags.BlockPublicPolicy, flags.RestrictPublicBuckets].every(value => value === true)) throw invalid();
    const ownership = await client.send(new GetBucketOwnershipControlsCommand(target), { abortSignal: signal }); signal.throwIfAborted();
    if (ownership.$metadata.httpStatusCode !== 200 || ownership.OwnershipControls?.Rules?.length !== 1 || ownership.OwnershipControls.Rules[0]?.ObjectOwnership !== "BucketOwnerEnforced") throw invalid();
    const policy = await client.send(new GetBucketPolicyStatusCommand(target), { abortSignal: signal }); signal.throwIfAborted();
    if (policy.$metadata.httpStatusCode !== 200 || policy.PolicyStatus?.IsPublic !== false) throw invalid();
    // A compatible response alone does not prove the service implements owner assertions.
    // Challenge the same bucket after successful authorized reads; never accept a generic failure.
    let ownerDenied = false;
    try {
      await client.send(new GetBucketOwnershipControlsCommand({ ...target, ExpectedBucketOwner: wrongOwner }), { abortSignal: signal });
    } catch (cause) {
      if (cause && typeof cause === "object" && "name" in cause && cause.name === "AccessDenied" &&
        "$metadata" in cause && (cause.$metadata as { httpStatusCode?: number }).httpStatusCode === 403) ownerDenied = true;
      else throw cause;
    }
    signal.throwIfAborted();
    if (!ownerDenied) throw invalid();
    const version = await client.send(new GetBucketVersioningCommand(target), { abortSignal: signal }); signal.throwIfAborted();
    if (version.$metadata.httpStatusCode !== 200 || version.Status !== undefined || version.MFADelete !== undefined) throw invalid();
  }
  function keyMetadata(key: string) {
    const match = /^(?:ai-private-results|designer-delivery-copies|company-private-assets|personal-models|personal-model-quarantine)\/([0-9a-f-]+)\/([0-9a-f-]+)\/([0-9a-f]{64})\.(png|jpg|webp)$/u.exec(key);
    if (!match) throw invalid();
    const contentType = Object.entries(privateResultTypes).find(([, extension]) => extension === match[4])![0] as keyof typeof privateResultTypes;
    privateResultId(match[1]); privateResultId(match[2]);
    return { sha256: match[3]!, contentType };
  }
  async function readObject(key: string, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
    const meta = keyMetadata(key);
    const object = await client.send(new GetObjectCommand({ ...target, Key: key }), { abortSignal: signal });
    // SDK is assembled for Node; never call the unbounded transformToByteArray helper.
    const body = object.Body;
    if (!(body instanceof Readable)) throw corrupt();
    const stop = () => body.destroy();
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      if (!Number.isSafeInteger(object.ContentLength) || object.ContentLength! < 1 || object.ContentLength! > maxBytes || object.ContentType !== meta.contentType ||
        object.CacheControl !== "private, no-store" || object.ServerSideEncryption !== "AES256") throw corrupt();
      const chunks: Buffer[] = []; let size = 0, count = 0;
      for await (const chunk of body) {
        signal.throwIfAborted();
        if (!isUint8Array(chunk) || ++count > 1024 || chunk.byteLength > maxBytes - size) throw corrupt();
        size += chunk.byteLength; chunks.push(Buffer.from(chunk));
      }
      signal.throwIfAborted();
      const bytes = Buffer.concat(chunks, size);
      if (size !== object.ContentLength || hash(bytes) !== meta.sha256) throw corrupt();
      return bytes;
    } finally { signal.removeEventListener("abort", stop); body.destroy(); }
  }
  async function writeObject(value: { readonly byteLength: number; readonly sha256: string; readonly contentType: string; readonly storageIdentity?: string }, key: string, received: Uint8Array, external: AbortSignal) {
    assertPrivateStorageIdentity(value.storageIdentity, storageIdentity); keyMetadata(key);
    if (!isUint8Array(received) || received.byteLength !== value.byteLength) throw corrupt();
    const bytes = Buffer.from(received);
    if (hash(bytes) !== value.sha256) throw corrupt();
    await bounded(external, async signal => {
      await privacy(signal);
      try {
        await client.send(new PutObjectCommand({ ...target, Key: key, Body: bytes, ContentLength: bytes.length, ContentType: value.contentType,
          CacheControl: "private, no-store", ServerSideEncryption: "AES256", IfNoneMatch: "*", ChecksumSHA256: Buffer.from(value.sha256, "hex").toString("base64") }), { abortSignal: signal });
      } catch (cause) {
        // Only an authenticated 412 permits checking the existing object. Unknown/409 outcomes never trigger another PUT.
        if (!(cause && typeof cause === "object" && "$metadata" in cause && (cause.$metadata as { httpStatusCode?: number })?.httpStatusCode === 412)) throw cause;
      }
      signal.throwIfAborted();
      const stored = await readObject(key, value.byteLength, signal);
      if (stored.length !== value.byteLength) throw corrupt();
      await privacy(signal);
    });
  }
  return Object.freeze({
    storageIdentity,
    close: () => client.destroy(),
    preflight: (signal: AbortSignal) => bounded(signal, privacy),
    async writeQuarantine(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal) {
      const value = capturePersonPhotoSource(source);
      await writeObject(value, value.quarantineKey, personPhotoBytes(value, bytes), signal);
    },
    async writeApproved(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal) {
      const value = capturePersonPhotoSource(source);
      await writeObject(value, value.objectKey, personPhotoBytes(value, bytes), signal);
    },
    async removeUnusedDesignerCopy(inputCopy: Parameters<UnusedDesignerCopyCleaner["removeUnusedDesignerCopy"]>[0], external: AbortSignal) {
      const copy = captureDesignerDeliveryCopy(inputCopy), key = copy.objectKey;
      if (key !== inputCopy.objectKey) throw invalid();
      assertPrivateStorageIdentity(copy.storageIdentity, storageIdentity); keyMetadata(key);
      return bounded(external, async signal => {
        await privacy(signal);
        const removed = await client.send(new DeleteObjectCommand({ ...target, Key: key }), { abortSignal: signal }); signal.throwIfAborted();
        if (removed.$metadata.httpStatusCode !== 204 || removed.DeleteMarker || removed.VersionId !== undefined) throw invalid();
        let absent = false;
        try { await client.send(new HeadObjectCommand({ ...target, Key: key }), { abortSignal: signal }); }
        catch (cause) {
          const headers = cause && typeof cause === "object" && "$response" in cause ? (cause.$response as { headers?: Record<string, string> })?.headers : undefined;
          if (cause && typeof cause === "object" && "name" in cause && cause.name === "NotFound" && "$metadata" in cause && (cause.$metadata as { httpStatusCode?: number }).httpStatusCode === 404
            && headers && !headers["x-amz-delete-marker"] && !headers["x-amz-version-id"]) absent = true;
          else throw cause;
        }
        signal.throwIfAborted();
        if (!absent) throw privateResultError("AI_PRIVATE_CLEANUP_OBJECT_STILL_PRESENT", 503);
        await privacy(signal);
        return { objectKey: key, outcome: "absence_observed" as const };
      });
    },
    async remove(key: string, external: AbortSignal, originalIdentity?: string) {
      assertPrivateStorageIdentity(originalIdentity, storageIdentity);
      keyMetadata(key);
      assertPrivateCleanupKey(key);
      return bounded(external, async signal => {
        await privacy(signal);
        const removed = await client.send(new DeleteObjectCommand({ ...target, Key: key }), { abortSignal: signal }); signal.throwIfAborted();
        if (removed.$metadata.httpStatusCode !== 204 || removed.DeleteMarker || removed.VersionId !== undefined) throw invalid();
        let absent = false;
        try { await client.send(new HeadObjectCommand({ ...target, Key: key }), { abortSignal: signal }); }
        catch (cause) {
          const headers = cause && typeof cause === "object" && "$response" in cause ? (cause.$response as { headers?: Record<string, string> })?.headers : undefined;
          if (cause && typeof cause === "object" && "name" in cause && cause.name === "NotFound" && "$metadata" in cause && (cause.$metadata as { httpStatusCode?: number }).httpStatusCode === 404
            && headers && !headers["x-amz-delete-marker"] && !headers["x-amz-version-id"]) absent = true;
          else throw cause;
        }
        signal.throwIfAborted();
        if (!absent) throw privateResultError("AI_PRIVATE_CLEANUP_OBJECT_STILL_PRESENT", 503);
        await privacy(signal);
        return { objectKey: key, outcome: "absence_observed" as const };
      });
    },
    async read(key: string, options: Parameters<PrivateResultStore["read"]>[1]) {
      assertPrivateStorageIdentity(options.storageIdentity, storageIdentity);
      keyMetadata(key);
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1 || options.maxBytes > AI_PRIVATE_RESULT_MAX_BYTES) throw invalid();
      return bounded(options.signal, async signal => { await privacy(signal); const bytes = await readObject(key, options.maxBytes, signal); await privacy(signal); return bytes; });
    },
    async write(input: Parameters<PrivateResultStore["write"]>[0], received: Uint8Array, options: Parameters<PrivateResultStore["write"]>[2]) {
      const value = validatePrivateResult(input), key = privateResultKey(value);
      await writeObject(value, key, received, options.signal);
      return { ...value, objectKey: key };
    },
    async writeDesignerDeliveryCopy(input: Parameters<DesignerDeliveryCopyStore["writeDesignerDeliveryCopy"]>[0], bytes: Uint8Array, options: { readonly signal: AbortSignal }) {
      const value = captureDesignerDeliveryCopy(input);
      if (input.objectKey !== value.objectKey) throw invalid();
      await writeObject(value, value.objectKey, bytes, options.signal); return value;
    },
    async writeCompanyAsset(input: Parameters<CompanyAssetStore["writeCompanyAsset"]>[0], received: Uint8Array, options: Parameters<CompanyAssetStore["writeCompanyAsset"]>[2]) {
      const value = captureCompanyAsset(input);
      await writeObject(value, value.objectKey, received, options.signal); return value;
    },
  });
}
