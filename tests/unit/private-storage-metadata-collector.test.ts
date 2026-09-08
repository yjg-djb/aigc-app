import { Readable, PassThrough } from "node:stream";
import { GetPublicAccessBlockCommand, S3Client } from "@aws-sdk/client-s3";
import { expect, it } from "vitest";
import { collectPrivateStorageMetadata, PRIVATE_STORAGE_METADATA_MAX_BYTES as limit } from "../../scripts/verify-private-storage-connection.ts";

it("collects exactly 64 KiB across small binary chunks and closes the stream", async () => {
  const stream = Readable.from(Array.from({ length: 1024 }, () => Buffer.alloc(64, 7)));
  const bytes = await collectPrivateStorageMetadata(stream);
  expect(bytes).toEqual(Buffer.alloc(limit, 7)); expect(stream.destroyed).toBe(true);
});
it("rejects a single oversized response without copying it to the collector buffer", async () => {
  const stream = Readable.from([Buffer.alloc(limit + 1)]);
  await expect(collectPrivateStorageMetadata(stream)).rejects.toMatchObject({ name: "PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED", message: "PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED" });
  expect(stream.destroyed).toBe(true);
});
it("destroys an unfinished chunked stream as soon as its cumulative bytes exceed the limit", async () => {
  const stream = new PassThrough(), result = collectPrivateStorageMetadata(stream);
  const rejection = expect(result).rejects.toMatchObject({ name: "PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED" });
  for (let i = 0; i < 65; i++) { stream.write(Buffer.alloc(1024)); await new Promise(resolve => setImmediate(resolve)); }
  // Deliberately no end(): rejection cannot depend on EOF or the outer request deadline.
  await rejection; expect(stream.destroyed).toBe(true); expect(stream.readableEnded).toBe(false);
});
it("sanitizes source stream failures and destroys the stream", async () => {
  const stream = new Readable({ read() { this.destroy(Error("synthetic confidential response")); } });
  await expect(collectPrivateStorageMetadata(stream)).rejects.toMatchObject({ message: "PRIVATE_STORAGE_METADATA_STREAM_INVALID" });
  expect(stream.destroyed).toBe(true);
});
it.each([200, 501])("real SDK response deserialization uses the limit for HTTP %s without network", async statusCode => {
  const body = Readable.from([Buffer.alloc(limit, 32), Buffer.from("x")]);
  const client = new S3Client({ region: "us-east-1", endpoint: "https://synthetic.invalid", credentials: { accessKeyId: "synthetic", secretAccessKey: "synthetic" },
    maxAttempts: 1, streamCollector: collectPrivateStorageMetadata,
    requestHandler: { handle: async () => ({ response: { statusCode, headers: { "content-type": "application/xml" }, body } }) } });
  try { await expect(client.send(new GetPublicAccessBlockCommand({ Bucket: "synthetic-private" }))).rejects.toMatchObject({ name: "PRIVATE_STORAGE_METADATA_LIMIT_EXCEEDED" }); }
  finally { client.destroy(); }
  expect(body.destroyed).toBe(true);
});
