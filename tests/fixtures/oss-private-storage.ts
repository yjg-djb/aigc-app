import { createHash } from "node:crypto";
import type { OssPrivateResultStorageConfig } from "../../server/engines/oss-private-result-storage.ts";

export function ossStorageEnvironment(config: OssPrivateResultStorageConfig): Record<string, string> {
  return { AGENT_APP_STORAGE_PROVIDER: "aliyun-oss", AGENT_APP_OSS_REGION: config.region, AGENT_APP_OSS_BUCKET: config.bucket, AGENT_APP_OSS_EXPECTED_OWNER: config.expectedBucketOwner,
    AGENT_APP_OSS_INTERNAL: String(config.internal), AGENT_APP_OSS_TIMEOUT_MS: String(config.timeoutMs), AGENT_APP_OSS_ACCESS_KEY_ID: config.credentials.accessKeyId, AGENT_APP_OSS_SECRET_ACCESS_KEY: config.credentials.secretAccessKey };
}

/** Synthetic OSS HTTP only. No credentials, cloud requests or paid provider calls. */
export function ossStorageFixture() {
  const config: OssPrivateResultStorageConfig = { provider: "aliyun-oss", region: "cn-shenzhen", bucket: "synthetic-ai-private", expectedBucketOwner: "1234567890123456", internal: true,
    timeoutMs: 5000, credentials: { accessKeyId: "syntheticAccessKey", secretAccessKey: "syntheticSecretAccessKey" } };
  const calls: { method: string; key: string; query: string; headers: Headers }[] = [];
  const objects = new Map<string, { bytes: Buffer; headers: Headers }>();
  const controls = { owner: config.expectedBucketOwner, bucket: config.bucket, region: "oss-cn-shenzhen", block: "true", public: "false", bucketAcl: "private", objectAcl: "private", encryption: "AES256", version: "", replication: "Disabled",
    putStatus: 200, conflictCode: "FileAlreadyExists", losePutResponse: false, keepDeleted: false, deleteStatus: 204, versionHeader: false, corruptRead: false };
  const xml = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/xml", "content-length": String(Buffer.byteLength(body)) } });
  const fetcher: typeof fetch = async (address, init) => {
    const url = new URL(String(address)), method = init?.method ?? "GET", key = url.pathname.slice(1), query = url.search;
    const headers = new Headers(init?.headers); calls.push({ method, key, query, headers });
    if (url.origin !== `https://${config.bucket}.oss-cn-shenzhen-internal.aliyuncs.com` || init?.redirect !== "error" || !headers.get("authorization")?.startsWith("OSS4-HMAC-SHA256 ")) throw Error("UNEXPECTED_OSS_REQUEST");
    if (!key && query === "?bucketInfo") return xml(`<BucketInfo><Bucket><Name>${controls.bucket}</Name><Location>${controls.region}</Location><Owner><ID>${controls.owner}</ID></Owner><AccessControlList><Grant>${controls.bucketAcl}</Grant></AccessControlList><StorageClass>Standard</StorageClass><BlockPublicAccess>${controls.block}</BlockPublicAccess><ServerSideEncryptionRule><SSEAlgorithm>${controls.encryption}</SSEAlgorithm></ServerSideEncryptionRule><CrossRegionReplication>${controls.replication}</CrossRegionReplication></Bucket></BucketInfo>`);
    if (!key && query === "?policyStatus") return xml(`<PolicyStatus><IsPublic>${controls.public}</IsPublic></PolicyStatus>`);
    if (!key && query === "?versioning") return xml(`<VersioningConfiguration xmlns="http://doc.oss-cn-hangzhou.aliyuncs.com">${controls.version ? `<Status>${controls.version}</Status>` : ""}</VersioningConfiguration>`);
    if (method === "PUT") {
      if (!Buffer.isBuffer(init?.body)) throw Error("INVALID_TEST_BODY");
      if (headers.get("x-oss-forbid-overwrite") !== "true" || headers.get("content-md5") !== createHash("md5").update(init.body).digest("base64")) throw Error("UNGUARDED_WRITE");
      if (objects.has(key) || controls.putStatus === 409) return xml(`<Error><Code>${controls.conflictCode}</Code></Error>`, 409);
      if (controls.putStatus !== 200) return xml("<Error><Code>InternalError</Code></Error>", controls.putStatus);
      const stored = new Headers(headers); stored.set("x-oss-server-side-encryption", controls.encryption);
      objects.set(key, { bytes: Buffer.from(init.body), headers: stored });
      if (controls.losePutResponse) throw Error("SYNTHETIC_UNCERTAIN_WRITE");
      return new Response(null, { status: 200, headers: { "x-oss-server-side-encryption": controls.encryption } });
    }
    const object = objects.get(key);
    if (method === "GET" && query === "?acl") return object ? xml(`<AccessControlPolicy><Owner><ID>${controls.owner}</ID></Owner><AccessControlList><Grant>${controls.objectAcl}</Grant></AccessControlList></AccessControlPolicy>`) : xml("<Error><Code>NoSuchKey</Code></Error>", 404);
    if (method === "DELETE") {
      if (!controls.keepDeleted) objects.delete(key);
      return new Response(null, { status: controls.deleteStatus, headers: controls.versionHeader ? { "x-oss-delete-marker": "true" } : {} });
    }
    if (!object) return method === "HEAD" ? new Response(null, { status: 404 }) : xml("<Error><Code>NoSuchKey</Code></Error>", 404);
    const resultHeaders = new Headers(object.headers); if (controls.versionHeader) resultHeaders.set("x-oss-version-id", "synthetic-version");
    return new Response(method === "HEAD" ? null : controls.corruptRead ? new Uint8Array(object.bytes.length) : new Uint8Array(object.bytes), { status: 200, headers: resultHeaders });
  };
  return { config, fetcher, calls, controls, objects };
}
