import type { UnusedDesignerCopyCleaner } from "../context/account-purchase-erasure.ts";
import { captureDesignerDeliveryCopy, type DesignerDeliveryCopyStore } from "../context/designer-delivery-copy.ts";
import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { captureCompanyAsset, type CompanyAssetStore } from "../context/agent-company-asset.ts";
import { capturePersonPhotoSource, personPhotoBytes, type PersonPhotoStorage, type PersonPhotoSource } from "../context/try-on-person-media.ts";
import { assertPrivateCleanupKey, type PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultError, privateResultId, privateResultKey, privateResultTypes, validatePrivateResult, type PrivateResultStore } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity, ossPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createOssTransport, ossXml, xmlRecord, type OssCredentials, type OssTarget } from "./oss-private-transport.ts";

export interface OssPrivateResultStorageConfig extends OssTarget {
  readonly provider: "aliyun-oss";
  readonly expectedBucketOwner: string;
  readonly credentials: OssCredentials;
  readonly timeoutMs: number;
}
const invalid = () => privateResultError("AI_PRIVATE_RESULT_STORAGE_POLICY_INVALID", 500);
const corrupt = () => privateResultError("AI_PRIVATE_RESULT_CONTENT_INVALID", 502);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
type Wire = Awaited<ReturnType<ReturnType<typeof createOssTransport>>>;
function unversioned(response: Wire) {
  if (response.headers.has("x-oss-version-id") || response.headers.has("x-oss-delete-marker")) throw invalid();
}
function document(response: Wire, root: string) {
  if (response.status !== 200) throw invalid();
  unversioned(response); return ossXml(response.bytes)[root];
}

/** Native OSS checks are explicit; AWS-compatible success is never used as privacy evidence. */
export function createOssPrivateResultStorage(config: OssPrivateResultStorageConfig, fetcher?: typeof fetch): PrivateResultStore & DesignerDeliveryCopyStore & CompanyAssetStore & PersonPhotoStorage & PrivateObjectCleaner & UnusedDesignerCopyCleaner & { preflight(signal: AbortSignal): Promise<void>; close(): void } {
  const input = Object.freeze({ ...config, credentials: Object.freeze({ ...config.credentials }) });
  const storageIdentity = ossPrivateStorageIdentity(input), request = createOssTransport(input, fetcher);
  let closed = false;
  const deadline = (signal: AbortSignal) => { if (closed) throw invalid(); signal.throwIfAborted(); return AbortSignal.any([signal, AbortSignal.timeout(input.timeoutMs)]); };
  async function privacy(signal: AbortSignal) {
    const info = xmlRecord(xmlRecord(document(await request({ method: "GET", query: "bucketInfo", maxBytes: 65536, signal }), "BucketInfo")).Bucket);
    if (info.Name !== input.bucket || info.Location !== `oss-${input.region}` || xmlRecord(info.Owner).ID !== input.expectedBucketOwner ||
      xmlRecord(info.AccessControlList).Grant !== "private" || info.BlockPublicAccess !== "true" || info.StorageClass !== "Standard" ||
      xmlRecord(info.ServerSideEncryptionRule).SSEAlgorithm !== "AES256" || info.Versioning !== undefined && info.Versioning !== "" ||
      info.CrossRegionReplication !== "Disabled") throw invalid();
    const policy = xmlRecord(document(await request({ method: "GET", query: "policyStatus", maxBytes: 65536, signal }), "PolicyStatus"));
    if (policy.IsPublic !== "false") throw invalid();
    const version = document(await request({ method: "GET", query: "versioning", maxBytes: 65536, signal }), "VersioningConfiguration");
    if (version !== "" && (version === undefined || Object.keys(xmlRecord(version)).some(key => key !== "xmlns"))) throw invalid();
    signal.throwIfAborted();
  }
  function metadata(key: string) {
    const match = /^(?:ai-private-results|designer-delivery-copies|company-private-assets|personal-models|personal-model-quarantine)\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/([a-f0-9]{64})\.(png|jpg|webp)$/u.exec(key);
    if (!match) throw invalid(); privateResultId(match[1]); privateResultId(match[2]);
    return { sha256: match[3]!, contentType: Object.entries(privateResultTypes).find(([, extension]) => extension === match[4])![0] };
  }
  async function readObject(key: string, maxBytes: number, signal: AbortSignal) {
    const meta = metadata(key);
    const acl = xmlRecord(document(await request({ method: "GET", key, query: "acl", maxBytes: 65536, signal }), "AccessControlPolicy"));
    if (xmlRecord(acl.Owner).ID !== input.expectedBucketOwner || xmlRecord(acl.AccessControlList).Grant !== "private") throw invalid();
    const object = await request({ method: "GET", key, maxBytes, signal });
    unversioned(object);
    if (object.status !== 200 || object.bytes.length < 1 || object.headers.get("content-type") !== meta.contentType ||
      object.headers.get("content-length") !== String(object.bytes.length) || object.headers.get("cache-control") !== "private, no-store" ||
      object.headers.get("x-oss-server-side-encryption") !== "AES256" || hash(object.bytes) !== meta.sha256) throw corrupt();
    return object.bytes;
  }
  async function writeObject(value: { readonly storageIdentity?: string; readonly byteLength: number; readonly sha256: string; readonly contentType: string }, key: string, received: Uint8Array, external: AbortSignal) {
    assertPrivateStorageIdentity(value.storageIdentity, storageIdentity); metadata(key);
    if (!isUint8Array(received) || received.byteLength !== value.byteLength) throw corrupt();
    const bytes = Buffer.from(received); if (hash(bytes) !== value.sha256) throw corrupt();
    const signal = deadline(external); await privacy(signal);
    const put = await request({ method: "PUT", key, body: bytes, maxBytes: 65536, signal, headers: {
      "content-length": String(bytes.length), "content-type": value.contentType, "content-md5": createHash("md5").update(bytes).digest("base64"),
      "cache-control": "private, no-store", "x-oss-object-acl": "private", "x-oss-server-side-encryption": "AES256", "x-oss-forbid-overwrite": "true",
    } });
    unversioned(put);
    // Only a named existing-object conflict permits GET verification. Unknown outcomes never retry PUT.
    if (put.status === 409) {
      if (xmlRecord(ossXml(put.bytes).Error).Code !== "FileAlreadyExists") throw corrupt();
    } else if (put.status !== 200 || put.headers.get("x-oss-server-side-encryption") !== "AES256") throw corrupt();
    if ((await readObject(key, value.byteLength, signal)).length !== value.byteLength) throw corrupt();
    await privacy(signal);
  }
  return Object.freeze({
    storageIdentity, close() { closed = true; },
    preflight(signal: AbortSignal) { return privacy(deadline(signal)); },
    async writeQuarantine(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal) {
      const value = capturePersonPhotoSource(source);
      await writeObject(value, value.quarantineKey, personPhotoBytes(value, bytes), signal);
    },
    async writeApproved(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal) {
      const value = capturePersonPhotoSource(source);
      await writeObject(value, value.objectKey, personPhotoBytes(value, bytes), signal);
    },
    async write(input: Parameters<PrivateResultStore["write"]>[0], bytes: Uint8Array, options: Parameters<PrivateResultStore["write"]>[2]) {
      const value = validatePrivateResult(input), objectKey = privateResultKey(value);
      await writeObject(value, objectKey, bytes, options.signal); return { ...value, objectKey };
    },
    async writeDesignerDeliveryCopy(input: Parameters<DesignerDeliveryCopyStore["writeDesignerDeliveryCopy"]>[0], bytes: Uint8Array, options: { readonly signal: AbortSignal }) {
      const value = captureDesignerDeliveryCopy(input);
      if (input.objectKey !== value.objectKey) throw invalid();
      await writeObject(value, value.objectKey, bytes, options.signal); return value;
    },
    async writeCompanyAsset(input: Parameters<CompanyAssetStore["writeCompanyAsset"]>[0], bytes: Uint8Array, options: Parameters<CompanyAssetStore["writeCompanyAsset"]>[2]) {
      const value = captureCompanyAsset(input); await writeObject(value, value.objectKey, bytes, options.signal); return value;
    },
    async read(key: string, options: Parameters<PrivateResultStore["read"]>[1]) {
      assertPrivateStorageIdentity(options.storageIdentity, storageIdentity); metadata(key);
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1 || options.maxBytes > AI_PRIVATE_RESULT_MAX_BYTES) throw invalid();
      const signal = deadline(options.signal); await privacy(signal); const bytes = await readObject(key, options.maxBytes, signal); await privacy(signal); return bytes;
    },
    async removeUnusedDesignerCopy(inputCopy: Parameters<UnusedDesignerCopyCleaner["removeUnusedDesignerCopy"]>[0], external: AbortSignal) {
      const copy = captureDesignerDeliveryCopy(inputCopy);
      if (copy.objectKey !== inputCopy.objectKey) throw invalid();
      assertPrivateStorageIdentity(copy.storageIdentity, storageIdentity); metadata(copy.objectKey);
      const signal = deadline(external); await privacy(signal);
      const removed = await request({ method: "DELETE", key: copy.objectKey, maxBytes: 65536, signal }); unversioned(removed);
      if (removed.status !== 204) throw invalid();
      const head = await request({ method: "HEAD", key: copy.objectKey, maxBytes: 65536, signal }); unversioned(head);
      if (head.status !== 404) throw privateResultError("AI_PRIVATE_CLEANUP_OBJECT_STILL_PRESENT", 503);
      await privacy(signal); return { objectKey: copy.objectKey, outcome: "absence_observed" as const };
    },
    async remove(key: string, external: AbortSignal, originalIdentity?: string) {
      assertPrivateStorageIdentity(originalIdentity, storageIdentity); metadata(key);
      assertPrivateCleanupKey(key);
      const signal = deadline(external); await privacy(signal);
      const removed = await request({ method: "DELETE", key, maxBytes: 65536, signal }); unversioned(removed);
      if (removed.status !== 204) throw invalid();
      const head = await request({ method: "HEAD", key, maxBytes: 65536, signal }); unversioned(head);
      if (head.status !== 404) throw privateResultError("AI_PRIVATE_CLEANUP_OBJECT_STILL_PRESENT", 503);
      await privacy(signal); return { objectKey: key, outcome: "absence_observed" as const };
    },
  });
}
