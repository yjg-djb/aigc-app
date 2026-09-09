import https, { Agent } from "node:https";
import { collectPrivateStorageMetadata } from "../server/engines/private-storage-metadata.ts";
export { collectPrivateStorageMetadata, PRIVATE_STORAGE_METADATA_MAX_BYTES } from "../server/engines/private-storage-metadata.ts";
import { GetPublicAccessBlockCommand, GetBucketOwnershipControlsCommand, GetBucketPolicyStatusCommand, GetBucketVersioningCommand, S3Client } from "@aws-sdk/client-s3";
import { privateStorageIdentity } from "../server/context/ai-private-storage-identity.ts";
import type { PrivateResultStorageConfig } from "../server/engines/ai-private-result-storage.ts";

type Check = Readonly<{ passed: boolean; httpStatus: number | null; vendorCode: string | null }>;
/** Read-only preflight. Never creates a bucket, changes policy, or writes/deletes objects.
 * Explicit RAM-only credentials; optional CA adds a private trust anchor without disabling TLS checks.
 * This reports observable checks, never certifies storage readiness or an object/PG lifecycle.
 */
export async function verifyPrivateStorageConnection(input: {
  readonly mode: "read-only"; readonly config: PrivateResultStorageConfig; readonly ca?: string;
}) {
  if (input.mode !== "read-only") throw Error("PRIVATE_STORAGE_CHECK_MODE_INVALID");
  const config = input.config, identity = privateStorageIdentity(config), timeoutMs = config.timeoutMs ?? 5000;
  if (!config.credentials.accessKeyId || !config.credentials.secretAccessKey || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000)
    throw Error("PRIVATE_STORAGE_CHECK_INPUT_INVALID");
  const agent = new Agent({ ca: input.ca, rejectUnauthorized: true, minVersion: "TLSv1.2", keepAlive: false });
  const client = new S3Client({ endpoint: config.endpoint, region: config.region, credentials: { ...config.credentials }, forcePathStyle: true,
    maxAttempts: 1, followRegionRedirects: false, requestHandler: { httpsAgent: agent }, streamCollector: collectPrivateStorageMetadata });
  const target = { Bucket: config.bucket, ExpectedBucketOwner: config.expectedBucketOwner };
  const errorCheck = (error: unknown): Check => {
    const e = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
    return { passed: false, httpStatus: typeof e?.$metadata?.httpStatusCode === "number" ? e.$metadata.httpStatusCode : null,
      vendorCode: typeof e?.name === "string" && /^(?:PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED|PRIVATE_STORAGE_METADATA_STREAM_INVALID|AccessDenied|NotImplemented|NoSuchBucket|NoSuchPublicAccessBlockConfiguration|NoSuchBucketPolicy|OwnershipControlsNotFoundError|InvalidAccessKeyId|SignatureDoesNotMatch|Forbidden|NotFound|TimeoutError|AbortError)$/u.test(e.name) ? e.name : "UNCLASSIFIED_ERROR" };
  };
  const check = async (run: (signal: AbortSignal) => Promise<{ $metadata: { httpStatusCode?: number } }>, valid: (value: object) => boolean): Promise<Check> => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
    try { const value = await run(controller.signal); return { passed: value.$metadata.httpStatusCode === 200 && valid(value), httpStatus: value.$metadata.httpStatusCode ?? null, vendorCode: null }; }
    catch (error) { return errorCheck(error); }
    finally { clearTimeout(timer); }
  };
  try {
    const publicAccessBlock = await check(signal => client.send(new GetPublicAccessBlockCommand(target), { abortSignal: signal }), value => {
      const flags = (value as { PublicAccessBlockConfiguration?: Record<string, boolean> }).PublicAccessBlockConfiguration;
      return Boolean(flags && ["BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"].every(key => flags[key] === true));
    });
    const ownership = await check(signal => client.send(new GetBucketOwnershipControlsCommand(target), { abortSignal: signal }), value => {
      const rules = (value as { OwnershipControls?: { Rules?: { ObjectOwnership?: string }[] } }).OwnershipControls?.Rules;
      return rules?.length === 1 && rules[0]?.ObjectOwnership === "BucketOwnerEnforced";
    });
    const privatePolicy = await check(signal => client.send(new GetBucketPolicyStatusCommand(target), { abortSignal: signal }), value => (value as { PolicyStatus?: { IsPublic?: boolean } }).PolicyStatus?.IsPublic === false);
    const unversioned = await check(signal => client.send(new GetBucketVersioningCommand(target), { abortSignal: signal }), value => {
      const version = value as { Status?: string; MFADelete?: string }; return version.Status === undefined && version.MFADelete === undefined;
    });
    // The target remains the exact same bucket: only the expected-owner assertion changes.
    const wrongOwner = config.expectedBucketOwner === "999999999999" ? "000000000000" : "999999999999";
    const ownerChallenge = await check(signal => client.send(new GetBucketOwnershipControlsCommand({ ...target, ExpectedBucketOwner: wrongOwner }), { abortSignal: signal }), () => false);
    const expectedOwnerEnforced = { ...ownerChallenge, passed: ownerChallenge.httpStatus === 403 && ownerChallenge.vendorCode === "AccessDenied" };
    const anonymousStatus = await new Promise<number | null>(resolve => {
      const req = https.request(new URL(`/${config.bucket}?ownershipControls`, config.endpoint), { agent, method: "GET", signal: AbortSignal.timeout(timeoutMs) }, res => {
        const status = res.statusCode ?? null; res.destroy(); resolve(status);
      });
      req.once("error", () => resolve(null)); req.end();
    });
    const anonymousDenied = { passed: anonymousStatus === 403, httpStatus: anonymousStatus };
    const checks = { publicAccessBlock, ownership, privatePolicy, unversioned, expectedOwnerEnforced, anonymousDenied };
    return Object.freeze({ mode: "read-only" as const, storageIdentity: identity, checks,
      observedReadChecksPassed: Object.values(checks).every(value => value.passed), objectLifecycleVerified: false, deploymentReady: false });
  } finally { client.destroy(); agent.destroy(); }
}
