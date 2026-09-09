import https, { Agent } from "node:https";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPrivateResultStorage, type PrivateResultStorageConfig } from "../../server/engines/ai-private-result-storage.ts";
import { collectPrivateStorageMetadata } from "../../server/engines/private-storage-metadata.ts";
import { verifyPrivateStorageConnection } from "../../scripts/verify-private-storage-connection.ts";
import { privateStorageLifecycle } from "./ai-private-storage-lifecycle.ts";

/** Explicitly invoked Vitest rehearsal, never collected automatically or configured from ambient secrets.
 * Caller supplies an owned empty migrated PG and an authorized private rehearsal bucket.
 * Real TLS/S3 SDK and PG; only the image, Agent and review evidence are synthetic.
 * No policy writes, bucket creation, provider traffic, migration or database cleanup here.
 */
export async function realPrivateStorageLifecycle(input: {
  mode: "authorized-isolated-lifecycle"; database: Database; config: PrivateResultStorageConfig; ca?: string;
}) {
  if (input.mode !== "authorized-isolated-lifecycle") throw Error("C6_LIFECYCLE_MODE_INVALID");
  // Capture the destination and credentials before the first asynchronous boundary.
  const config = { ...input.config, credentials: { ...input.config.credentials } }, ca = input.ca;
  const preflight = await verifyPrivateStorageConnection({ mode: "read-only", config, ca });
  if (!preflight.observedReadChecksPassed) return { preflight, objectLifecycleVerified: false, deploymentReady: false };
  const agent = new Agent({ ca, rejectUnauthorized: true, minVersion: "TLSv1.2", keepAlive: false });
  const storage = createPrivateResultStorage(config, { httpsAgent: agent });
  const client = new S3Client({ endpoint: config.endpoint, region: config.region, credentials: config.credentials,
    forcePathStyle: true, maxAttempts: 1, followRegionRedirects: false, requestHandler: { httpsAgent: agent }, streamCollector: collectPrivateStorageMetadata });
  let fixture: Awaited<ReturnType<typeof privateStorageLifecycle>> | undefined;
  let phase = "empty-database";
  try {
    // Prevent the fixture scheduler from claiming another task's jobs. The caller must also ensure exclusive ownership.
    expect((await input.database.query("select id from ai_generation_jobs limit 1")).rows).toHaveLength(0);
    phase = "publication";
    fixture = await privateStorageLifecycle(input.database, storage);
    const candidate = fixture.fresh();
    await fixture.expire(); await candidate.scheduler.runOnce();
    expect(fixture.object.calls).toHaveLength(0); // No synthetic S3 path may be used.
    const record = (await input.database.query<{ object_key: string; storage_identity: string }>(
      "select object_key,storage_identity from ai_private_results where generation_id=$1", [fixture.generationId])).rows[0]!;
    expect(record.storage_identity).toBe(storage.storageIdentity);
    const target = { Bucket: config.bucket, Key: record.object_key, ExpectedBucketOwner: config.expectedBucketOwner };
    const deadline = () => AbortSignal.timeout(config.timeoutMs ?? 5000);
    phase = "conditional-write";
    await expect(client.send(new PutObjectCommand({ ...target, Body: fixture.bytes, ContentLength: fixture.bytes.length,
      ContentType: fixture.artifact.contentType, CacheControl: "private, no-store", ServerSideEncryption: "AES256", IfNoneMatch: "*" }),
    { abortSignal: deadline() })).rejects.toMatchObject({ name: "PreconditionFailed", $metadata: { httpStatusCode: 412 } });
    phase = "object-owner-challenge";
    // Destroy a wrongly accepted body before reporting the failed assertion.
    let ownerDenied = false;
    try {
      const response = await client.send(new GetObjectCommand({ ...target,
        ExpectedBucketOwner: config.expectedBucketOwner === "999999999999" ? "000000000000" : "999999999999" }), { abortSignal: deadline() });
      if (response.Body && "destroy" in response.Body) response.Body.destroy();
    } catch (error) {
      const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      ownerDenied = e.name === "AccessDenied" && e.$metadata?.httpStatusCode === 403;
    }
    expect(ownerDenied).toBe(true);
    phase = "anonymous-object";
    const anonymousStatus = await new Promise<number | undefined>(resolve => {
      const request = https.request(new URL(`/${config.bucket}/${record.object_key}`, config.endpoint), { agent, signal: deadline() }, response => {
        response.destroy(); resolve(response.statusCode);
      });
      request.once("error", () => resolve(undefined)); request.end();
    });
    expect(anonymousStatus).toBe(403);
    phase = "account-isolation";
    expect((await candidate.results.read(fixture.userId, fixture.generationId)).bytes).toEqual(fixture.bytes);
    await expect(candidate.results.read(fixture.foreignUserId, fixture.generationId)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_UNAVAILABLE" });
    phase = "revocation";
    await candidate.results.revoke(fixture.userId, fixture.generationId);
    await expect(candidate.results.read(fixture.userId, fixture.generationId)).rejects.toMatchObject({ code: "AI_PRIVATE_RESULT_UNAVAILABLE" });
    expect((await candidate.scheduler.runOnce()).cleanup.status).toBe("idle");
    // The actual retained object remains readable by the storage role, never by the revoked user.
    expect(await storage.read(record.object_key, { signal: deadline(), maxBytes: fixture.bytes.length, storageIdentity: record.storage_identity })).toEqual(fixture.bytes);
    phase = "retention-cleanup";
    await fixture.waitDue("ai_private_cleanup_sources");
    expect((await fixture.fresh().scheduler.runOnce()).cleanup.status).toBe("absence_observed");
    expect((await input.database.query("select state from ai_private_cleanup_jobs where generation_id=$1", [fixture.generationId])).rows[0]).toMatchObject({ state: "absence_observed" });
    expect((await fixture.state()).credits).toMatchObject({ lifetime_charged_credits: 1, reserved_credits: 0 });
    return { preflight, storageIdentity: record.storage_identity, generationId: fixture.generationId,
      objectLifecycleVerified: true, syntheticUpstream: true, deploymentReady: false };
  } catch {
    // Preserve the PG publication/cleanup evidence for deliberate recovery; never wipe or bypass retention on failure.
    throw Error(`C6_LIFECYCLE_FAILED:${phase}`);
  } finally { await fixture?.close(); storage.close(); client.destroy(); agent.destroy(); }
}
