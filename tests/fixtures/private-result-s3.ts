import { privateStorageIdentity } from "../../server/context/ai-private-storage-identity.ts";
import { Readable } from "node:stream";
import { createPrivateResultStorage } from "../../server/engines/ai-private-result-storage.ts";

export const syntheticStorageIdentity = privateStorageIdentity({ endpoint: "https://private-storage.invalid", region: "us-east-1", bucket: "synthetic-ai-private", expectedBucketOwner: "123456789012" });

export interface SyntheticS3Request { method: string; path: string; query?: Record<string, unknown>; headers: Record<string, string>; body?: unknown; }
export function syntheticPrivateS3(timeoutMs = 100) {
  const objects = new Map<string, { bytes: Buffer; headers: Record<string, string> }>();
  const calls: { operation: string; request: SyntheticS3Request; signal?: AbortSignal }[] = [];
  const controls = {
    block: true, ownership: "BucketOwnerEnforced", public: false, status: 200, putStatus: 200,
    versioning: "", deleteStatus: 204, retainOnDelete: false, deleteMarker: false, headStatus: 0, losePutResponse: false,
    ignoreOwner: false, ownerChallengeStatus: 403, ownerChallengeCode: "AccessDenied",
    before: (async () => {}) as (operation: string) => Promise<void>,
    body: undefined as Readable | undefined,
  };
  const handler = { handle: async (request: SyntheticS3Request, options?: { abortSignal?: AbortSignal }) => {
    const operation = Object.hasOwn(request.query ?? {}, "publicAccessBlock") ? "block" : Object.hasOwn(request.query ?? {}, "ownershipControls") ?
      (request.headers["x-amz-expected-bucket-owner"] === "123456789012" ? "ownership" : "owner-challenge") :
      Object.hasOwn(request.query ?? {}, "policyStatus") ? "policy" : Object.hasOwn(request.query ?? {}, "versioning") ? "versioning" : request.method === "DELETE" ? "delete" : request.method === "HEAD" ? "head" : request.method === "PUT" ? "put" : "get";
    calls.push({ operation, request, signal: options?.abortSignal }); await controls.before(operation);
    const response = (statusCode: number, body: string | Readable, headers: Record<string, string> = {}) => ({ response: {
      statusCode, headers: { "content-type": "application/xml", ...headers }, body: typeof body === "string" ? Readable.from([Buffer.from(body)]) : body,
    } });
    if (controls.status !== 200) return response(controls.status, "<Error><Code>AccessDenied</Code><Message>synthetic</Message></Error>");
    if (operation === "owner-challenge" && !controls.ignoreOwner) return response(controls.ownerChallengeStatus, `<Error><Code>${controls.ownerChallengeCode}</Code></Error>`);
    if (operation === "block") return response(200, `<PublicAccessBlockConfiguration><BlockPublicAcls>${controls.block}</BlockPublicAcls><IgnorePublicAcls>true</IgnorePublicAcls><BlockPublicPolicy>true</BlockPublicPolicy><RestrictPublicBuckets>true</RestrictPublicBuckets></PublicAccessBlockConfiguration>`);
    if (operation === "ownership" || operation === "owner-challenge") return response(200, `<OwnershipControls><Rule><ObjectOwnership>${controls.ownership}</ObjectOwnership></Rule></OwnershipControls>`);
    if (operation === "policy") return response(200, `<PolicyStatus><IsPublic>${controls.public}</IsPublic></PolicyStatus>`);
    if (operation === "versioning") return response(200, `<VersioningConfiguration>${controls.versioning ? `<Status>${controls.versioning}</Status>` : ""}</VersioningConfiguration>`);
    const key = decodeURIComponent(request.path);
    if (operation === "delete") {
      if (controls.deleteStatus !== 204) return response(controls.deleteStatus, "<Error><Code>AccessDenied</Code></Error>");
      if (!controls.retainOnDelete) objects.delete(key);
      return response(204, "", controls.deleteMarker ? { "x-amz-delete-marker": "true", "x-amz-version-id": "synthetic-version" } : {});
    }
    if (operation === "head") return response(controls.headStatus || (objects.has(key) ? 200 : 404), "");
    if (operation === "put") {
      if (controls.putStatus !== 200 || objects.has(key)) return response(controls.putStatus === 200 ? 412 : controls.putStatus, "<Error><Code>PreconditionFailed</Code><Message>synthetic</Message></Error>");
      if (!Buffer.isBuffer(request.body) && !(request.body instanceof Uint8Array)) throw new Error("SYNTHETIC_BODY_INVALID");
      objects.set(key, { bytes: Buffer.from(request.body), headers: { "content-length": request.headers["content-length"]!, "content-type": request.headers["content-type"]!,
        "cache-control": request.headers["cache-control"]!, "x-amz-server-side-encryption": request.headers["x-amz-server-side-encryption"]! } });
      if (controls.losePutResponse) throw Error("SYNTHETIC_UNCERTAIN_WRITE");
      return response(200, "", { etag: '"synthetic"' });
    }
    const object = objects.get(key);
    if (!object) return response(404, "<Error><Code>NoSuchKey</Code><Message>synthetic</Message></Error>");
    return response(200, controls.body ?? Readable.from([object.bytes]), object.headers);
  } };
  const config = { endpoint: "https://private-storage.invalid", region: "us-east-1", bucket: "synthetic-ai-private", expectedBucketOwner: "123456789012",
    credentials: { accessKeyId: "synthetic-access", secretAccessKey: "synthetic-secret" }, timeoutMs };
  const storage = createPrivateResultStorage(config, handler);
  return { storage, config, handler, objects, calls, controls };
}
