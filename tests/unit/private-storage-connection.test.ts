import { afterEach, expect, it, vi } from "vitest";
import { GetPublicAccessBlockCommand, GetBucketOwnershipControlsCommand, GetBucketPolicyStatusCommand, GetBucketVersioningCommand } from "@aws-sdk/client-s3";
const mocks = vi.hoisted(() => ({ send: vi.fn(), destroy: vi.fn(), client: vi.fn(), request: vi.fn() }));
vi.mock("@aws-sdk/client-s3", async original => {
  const actual = await original<typeof import("@aws-sdk/client-s3")>();
  return { ...actual, S3Client: class { constructor(options: unknown) { mocks.client(options); } send = mocks.send; destroy = mocks.destroy; } };
});
vi.mock("node:https", async original => { const actual = await original<typeof import("node:https")>(); return { ...actual, default: { ...actual, request: mocks.request } }; });
import { collectPrivateStorageMetadata, verifyPrivateStorageConnection } from "../../scripts/verify-private-storage-connection.ts";

const config = { endpoint: "https://storage.synthetic.invalid", region: "us-east-1", bucket: "synthetic-private", expectedBucketOwner: "123456789012",
  credentials: { accessKeyId: "synthetic-key", secretAccessKey: "synthetic-secret-never-report" }, timeoutMs: 100 };
function setup() {
  mocks.request.mockImplementation((_url, _options, callback) => ({ once() {}, end() { callback({ statusCode: 403, destroy() {} }); } }));
  mocks.send.mockImplementation(async command => {
    if (command.input.ExpectedBucketOwner === "999999999999") throw Object.assign(Error("private response"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
    const data = command instanceof GetPublicAccessBlockCommand ? { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }
      : command instanceof GetBucketOwnershipControlsCommand ? { OwnershipControls: { Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }] } }
        : command instanceof GetBucketPolicyStatusCommand ? { PolicyStatus: { IsPublic: false } } : {};
    return { $metadata: { httpStatusCode: 200 }, ...data };
  });
}
afterEach(() => vi.resetAllMocks());
it("only sends bounded read commands to the explicit destination and never declares lifecycle readiness", async () => {
  setup(); const report = await verifyPrivateStorageConnection({ mode: "read-only", config });
  expect(report).toMatchObject({ observedReadChecksPassed: true, objectLifecycleVerified: false, deploymentReady: false });
  [GetPublicAccessBlockCommand, GetBucketOwnershipControlsCommand, GetBucketPolicyStatusCommand, GetBucketVersioningCommand, GetBucketOwnershipControlsCommand].forEach((command, index) => expect(mocks.send.mock.calls[index][0]).toBeInstanceOf(command));
  expect(mocks.send.mock.calls.every(([command, options]) => command.input.Bucket === config.bucket && options.abortSignal instanceof AbortSignal)).toBe(true);
  expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({ endpoint: config.endpoint, maxAttempts: 1, forcePathStyle: true, followRegionRedirects: false, credentials: config.credentials, streamCollector: collectPrivateStorageMetadata }));
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(JSON.stringify(report)).not.toContain(config.credentials.secretAccessKey);
});
it("reports a real-provider-shaped 501 and ignored expected owner as separate blockers", async () => {
  setup(); const original = mocks.send.getMockImplementation()!;
  mocks.send.mockImplementation(async command => {
    if (command instanceof GetPublicAccessBlockCommand) throw Object.assign(Error("do not expose response"), { name: "NotImplemented", $metadata: { httpStatusCode: 501 } });
    if (command.input.ExpectedBucketOwner === "999999999999") return { $metadata: { httpStatusCode: 200 } };
    return original(command);
  });
  const report = await verifyPrivateStorageConnection({ mode: "read-only", config });
  expect(report.checks.publicAccessBlock).toEqual({ passed: false, httpStatus: 501, vendorCode: "NotImplemented" });
  expect(report.checks.expectedOwnerEnforced.passed).toBe(false); expect(report.observedReadChecksPassed).toBe(false);
});
it("rejects mutation modes and insecure endpoints before assembling any client", async () => {
  await expect(verifyPrivateStorageConnection({ mode: "write" as "read-only", config })).rejects.toThrow("PRIVATE_STORAGE_CHECK_MODE_INVALID");
  await expect(verifyPrivateStorageConnection({ mode: "read-only", config: { ...config, endpoint: "http://storage.synthetic.invalid" } })).rejects.toThrow();
  expect(mocks.client).not.toHaveBeenCalled(); expect(mocks.request).not.toHaveBeenCalled();
});
it("never copies raw exception messages or arbitrary vendor names into a report", async () => {
  setup(); mocks.send.mockRejectedValue(Object.assign(Error(config.credentials.secretAccessKey), { name: config.credentials.secretAccessKey }));
  const report = await verifyPrivateStorageConnection({ mode: "read-only", config });
  expect(report.checks.publicAccessBlock.vendorCode).toBe("UNCLASSIFIED_ERROR");
  expect(JSON.stringify(report)).not.toContain(config.credentials.secretAccessKey); expect(mocks.destroy).toHaveBeenCalledOnce();
});
