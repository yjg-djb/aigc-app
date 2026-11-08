// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { loadTencentSafetyConfiguration as loadAgentSafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { loadAgentSafetyConfiguration as loadAnySafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { createAgentSafetyProvider } from "../../server/candidates/agent-safety-provider.ts";
import { aliyunSafetyEnvironment, aliyunSafetyTransport } from "../fixtures/aliyun-image-safety.ts";
import { createTencentImageSafetyProvider } from "../../server/integrations/tencent-image-safety.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { safetyHash } from "../../server/context/agent-safety-review.ts";
import { safetyEnvironment, safetyPng, safetyTransport } from "../fixtures/agent-safety-review.ts";
const url = process.env.AGENT_APP_TEST_DATABASE_URL, signal = () => new AbortController().signal;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
const metadata = () => ({ userId: randomUUID(), generationId: randomUUID(), projectId: randomUUID(), taskId: randomUUID(), idempotencyKey: randomUUID(),
  scopeHash: "c".repeat(64), requestFingerprint: "d".repeat(64), artifactId: randomUUID(), providerRequestId: randomUUID(),
  sha256: safetyHash(safetyPng), byteLength: safetyPng.byteLength, contentType: "image/png" as const, expiresAt: new Date(Date.now() + 3600000).toISOString() });

describe.skipIf(!url).sequential("Durable safety decisions and finite shared supplier allowance", () => {
  let database: Database, admin: Database;
  const dbName = `agent_safety_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const parsed = new URL(url!); parsed.pathname = `/${dbName}`;
    database = createPostgresDatabase({ connectionString: parsed.toString() }); await applyPostgresMigrations(database, agentAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  it("keeps Aliyun upload/review attempts within the same durable budget and never reuploads an uncertain review", async () => {
    const config = loadAnySafetyConfiguration({ ...aliyunSafetyEnvironment(), AGENT_APP_REVIEW_APPROVAL_REF: randomUUID(), AGENT_APP_REVIEW_MAX_CALLS: "3" });
    const transport = aliyunSafetyTransport(), provider = createAgentSafetyProvider(config, transport.fetcher);
    const create = (acceptanceId: string) => createAgentSafetyReviewService(createPostgresSafetyReviewJournal(database), provider, { maxCalls: 3, acceptanceId });
    const probe = await create(config.acceptanceId).probe(randomUUID(), safetyPng, "image/png", signal());
    const input = metadata(); transport.controls.loseReview = true;
    const results = await Promise.allSettled([create(probe.dataId).review(input, safetyPng, signal()), create(probe.dataId).review(input, safetyPng, signal())]);
    expect(results.every(result => result.status === "rejected")).toBe(true); expect(transport.moderations).toHaveBeenCalledTimes(2);
    const attempts = transport.calls.length; transport.controls.loseReview = false;
    await expect(create(probe.dataId).review(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    expect(transport.calls).toHaveLength(attempts);
    const next = metadata(), completed = await create(probe.dataId).review(next, safetyPng, signal());
    expect(await create(probe.dataId).review(next, safetyPng, signal())).toEqual(completed);
    await expect(create(probe.dataId).review(metadata(), safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_BUDGET_EXHAUSTED" });
    expect(transport.moderations).toHaveBeenCalledTimes(3);
    expect((await database.query("select state from ai_agent_safety_reviews where scope_hash=$1 order by state", [config.scopeHash])).rows).toEqual([{ state: "completed" }, { state: "completed" }, { state: "uncertain" }]);
  });
  async function setup(maxCalls = 100) {
    const config = loadAgentSafetyConfiguration({ ...safetyEnvironment(), AGENT_APP_REVIEW_APPROVAL_REF: randomUUID(), AGENT_APP_REVIEW_MAX_CALLS: String(maxCalls) });
    const transport = safetyTransport(), provider = createTencentImageSafetyProvider(config, transport.fetcher), journal = createPostgresSafetyReviewJournal(database);
    const create = (acceptanceId = config.acceptanceId) => createAgentSafetyReviewService(journal, provider, { ...config, acceptanceId });
    await expect(create().preflight(signal())).rejects.toMatchObject({ code: "AI_SAFETY_ACCEPTANCE_REQUIRED" }); expect(transport.fetcher).not.toHaveBeenCalled();
    const probeId = randomUUID(), probe = await create().probe(probeId, safetyPng, "image/png", signal());
    return { config, transport, provider, journal, create, probe, probeId, service: create(probe.dataId) };
  }
  it("requires a real adapter probe receipt, then reuses completed decisions across reconstruction and local retention changes", async () => {
    const h = await setup(), input = metadata(); await h.service.preflight(signal());
    const first = await h.service.review(input, safetyPng, signal());
    expect(await h.create(h.probe.dataId).review({ ...input, expiresAt: new Date(Date.now() + 7200000).toISOString() }, safetyPng, signal())).toEqual(first);
    expect(await h.service.probe(h.probeId, safetyPng, "image/png", signal())).toEqual(h.probe);
    expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
    const rows = await database.query("select * from ai_agent_safety_reviews where scope_hash=$1", [h.config.scopeHash]);
    expect(rows.rows).toHaveLength(2); expect(JSON.stringify(rows.rows)).not.toContain(safetyPng.toString("base64"));
    await expect(database.query("update ai_agent_safety_reviews set decision='allow' where scope_hash=$1", [h.config.scopeHash])).rejects.toThrow();
    await expect(database.query("delete from ai_agent_safety_reviews where scope_hash=$1", [h.config.scopeHash])).rejects.toThrow();
  });
  it.each(["Review", "Block"])("persists %s without converting it to allow or sending another POST", async suggestion => {
    const h = await setup(), input = metadata(); h.transport.controls.suggestion = suggestion;
    const result = await h.service.review(input, safetyPng, signal()); expect(result.decision).toBe(suggestion.toLowerCase());
    h.transport.controls.suggestion = "Pass";
    expect(await h.create(h.probe.dataId).review(input, safetyPng, signal())).toEqual(result); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("serializes concurrent claims and prevents automatic repost after an uncertain response", async () => {
    const h = await setup(), input = metadata(); h.transport.controls.loseResponse = true;
    const results = await Promise.allSettled([h.service.review(input, safetyPng, signal()), h.create(h.probe.dataId).review(input, safetyPng, signal())]);
    expect(results.every(result => result.status === "rejected")).toBe(true); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
    h.transport.controls.loseResponse = false;
    await expect(h.create(h.probe.dataId).review(input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" }); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
    expect((await database.query("select state from ai_agent_safety_reviews where scope_hash=$1 and purpose='asset'", [h.config.scopeHash])).rows).toEqual([{ state: "uncertain" }]);
  });
  it("keeps a crashed submission reserved and does not acquire a second dispatch after restart", async () => {
    const h = await setup(), input = { dataId: "a".repeat(64), scopeHash: h.config.scopeHash, inputSha256: "b".repeat(64), purpose: "asset" as const, sha256: safetyHash(safetyPng), policyVersion: h.config.policyVersion };
    const first = await h.journal.claim(input, 100), second = await createPostgresSafetyReviewJournal(database).claim(input, 100);
    expect(first.acquired).toBe(true); expect(second).toMatchObject({ acquired: false, result: null });
    await expect(h.journal.complete(input, randomUUID(), { decision: "allow", sha256: input.sha256, reviewId: randomUUID(), policyVersion: input.policyVersion })).rejects.toThrow();
  });
  it("shares one durable cap across probes, workers and restarts and refuses budget rewriting", async () => {
    const h = await setup(2);
    const results = await Promise.allSettled([h.service.review(metadata(), safetyPng, signal()), h.create(h.probe.dataId).review(metadata(), safetyPng, signal())]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
    await expect(h.create(h.probe.dataId).review(metadata(), safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_BUDGET_EXHAUSTED" });
    await expect(createAgentSafetyReviewService(h.journal, h.provider, { maxCalls: 3, acceptanceId: h.probe.dataId }).review(metadata(), safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_BUDGET_CONFLICT" });
  });
  it("rejects changed identity/content and invalid files before making a new supplier call", async () => {
    const h = await setup(), input = metadata(); await h.service.review(input, safetyPng, signal());
    await expect(h.service.review({ ...input, userId: randomUUID() }, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_BINDING_CONFLICT" });
    const changed = Buffer.from(safetyPng); changed[20] = changed[20]! ^ 1;
    await expect(h.service.review({ ...input, sha256: safetyHash(changed) }, changed, signal())).rejects.toMatchObject({ code: "AI_SAFETY_BINDING_CONFLICT" });
    await expect(h.service.review(input, Buffer.alloc(safetyPng.length), signal())).rejects.toMatchObject({ code: "AI_SAFETY_IMAGE_INVALID" });
    expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("never accepts an asset receipt or a probe from a different configured policy as startup evidence", async () => {
    const h = await setup(), input = metadata(); await h.service.review(input, safetyPng, signal());
    const assetId = safetyHash(JSON.stringify({ scopeHash: h.config.scopeHash, generationId: input.generationId, artifactId: input.artifactId }));
    await expect(h.create(assetId).preflight(signal())).rejects.toMatchObject({ code: "AI_SAFETY_ACCEPTANCE_REQUIRED" });
    await expect(h.journal.assertAcceptance(h.probe.dataId, "f".repeat(64))).rejects.toMatchObject({ code: "AI_SAFETY_ACCEPTANCE_REQUIRED" });
    // Evaluate the same read-only predicate at shifted database time; receipt timestamps remain immutable.
    for (const interval of ["25 hours", "-1 hour"]) {
      const shifted: Database = { ...database, query: <Row extends object = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]) =>
        database.query<Row>(statement.replaceAll("clock_timestamp()", `(clock_timestamp()+interval '${interval}')`), parameters) };
      await expect(createPostgresSafetyReviewJournal(shifted).assertAcceptance(h.probe.dataId, h.config.scopeHash)).rejects.toMatchObject({ code: "AI_SAFETY_ACCEPTANCE_REQUIRED" });
    }
  });
});
