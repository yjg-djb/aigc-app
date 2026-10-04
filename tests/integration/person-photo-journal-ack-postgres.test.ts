// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { SafetyDecision, SafetyReviewInput } from "../../server/context/agent-safety-review.ts";
import { personPhotoHash, personPhotoReviewInput } from "../../server/context/try-on-person-media.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { loadTencentSafetyConfiguration } from "../../server/candidates/agent-safety-configuration.ts";
import { createTencentImageSafetyProvider } from "../../server/integrations/tencent-image-safety.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { createTryOnPersonMediaService } from "../../server/orchestration/try-on-person-media-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createPostgresTryOnPersonMediaRepository } from "../../server/storage/postgres/try-on-person-media-repository.ts";
import { createTryOnRoutes } from "../../server/api/routes/try-on-routes.ts";
import { sendError } from "../../server/api/http.mjs";
import { safetyEnvironment, safetyPng, safetyTransport } from "../fixtures/agent-safety-review.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";
import { syntheticPersonPhotoImageValidator } from "../fixtures/person-photo-image-validator.ts";

const url = process.env.PERSON_PHOTO_ACK_TEST_DATABASE_URL;
const name = process.env.PERSON_PHOTO_ACK_TEST_DATABASE_NAME;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/postgres") throw Error("ISOLATED_ACK_DATABASE_REQUIRED");
if (url && (!name || !/^phase37_[0-9a-f]{32}$/u.test(name))) throw Error("ISOLATED_ACK_DATABASE_NAME_REQUIRED");
const signal = () => new AbortController().signal;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(yes => { resolve = yes; }); return { promise, resolve }; };

describe.skipIf(!url).sequential("completed safety journal acknowledgement recovery", () => {
  let database: Database, admin: Database;
  const cleanups: (() => void | Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
    console.log(JSON.stringify({ isolatedDatabaseCreated: name }));
  }, 30000);
  afterAll(async () => {
    try { for (const close of cleanups) await close(); }
    finally {
      await database?.close();
      if (admin) { try { await admin.query(`drop database if exists ${name}`); } finally { await admin.close(); } }
      console.log(JSON.stringify({ isolatedDatabaseDropped: name }));
    }
  });

  function faultDatabase(target: string, options: {
    commit?: boolean; failRead?: boolean; clockShift?: boolean; afterUpdate?: () => void | Promise<void>;
  } = {}) {
    const original = Object.assign(Error("Synthetic UPDATE acknowledgement failure"), { code: "SYNTHETIC_QUERY_FAILURE", cause: Error("Synthetic original driver cause") });
    const reads: { statement: string; parameters: readonly unknown[] }[] = [];
    let updateCount = 0;
    const wrapped: Database = {
      async query<Row extends object>(statement: string, parameters: readonly unknown[] = []) {
        if (statement.startsWith("update ai_agent_safety_reviews set state=") && parameters[0] === target && parameters[3] === "completed") {
          updateCount++;
          if (options.commit !== false) await database.query(statement, parameters);
          await options.afterUpdate?.();
          // This is deliberately after the real autocommit UPDATE, not a fake
          // receipt or an exception before the journal row changes.
          throw original;
        }
        if (statement.startsWith("select 1 from ai_agent_safety_reviews") && statement.includes("dispatch_token=")) {
          reads.push({ statement, parameters: [...parameters] });
          if (options.failRead) throw Error("Synthetic proof read unavailable");
          if (options.clockShift) statement = statement.replaceAll("clock_timestamp()", "(clock_timestamp()-interval '1 hour')");
        }
        return database.query<Row>(statement, parameters);
      },
      run: operation => database.run(operation), health: () => database.health(), close: async () => {},
    };
    return { database: wrapped, original, reads, updateCount: () => updateCount };
  }

  async function setup() {
    const owner = randomUUID(), foreign = randomUUID();
    const identities = createPostgresAiGenerationRepository(database);
    for (const id of [owner, foreign]) await identities.ensurePrincipal({ accountId: id, subject: id, issuer: "https://synthetic.invalid", role: "consumer",
      email: null, displayName: "Synthetic journal acknowledgement", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] });
    const config = loadTencentSafetyConfiguration({ ...safetyEnvironment(), AGENT_APP_REVIEW_APPROVAL_REF: randomUUID() });
    const transport = safetyTransport(), provider = createTencentImageSafetyProvider(config, transport.fetcher);
    const journal = createPostgresSafetyReviewJournal(database);
    const probe = await createAgentSafetyReviewService(journal, provider, config).probe(randomUUID(), safetyPng, "image/png", signal());
    const repository = createPostgresTryOnPersonMediaRepository(database), object = syntheticPrivateS3(2000);
    cleanups.push(() => object.storage.close());
    const options = { retentionMs: 3600000, uploadTtlMs: 300000, consentVersion: "synthetic-consent-v1", imageValidator: syntheticPersonPhotoImageValidator };
    const service = (journalDatabase: Database = database) => createTryOnPersonMediaService(repository, object.storage,
      createAgentSafetyReviewService(createPostgresSafetyReviewJournal(journalDatabase), provider, { ...config, acceptanceId: probe.dataId }), options);
    const photo = await service().begin(owner, { idempotencyKey: randomUUID(), sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length,
      contentType: "image/png", consent: { accepted: true, version: options.consentVersion, purpose: "personal_try_on" } });
    await service().upload(owner, photo.id, safetyPng, signal());
    const source = (await repository.get(owner, photo.id)).source, input = personPhotoReviewInput(source);
    const approvedPuts = () => object.calls.filter(call => call.operation === "put" && call.request.path.endsWith(source.objectKey));
    return { owner, foreign, config, transport, journal, repository, object, service, photo, source, input, approvedPuts };
  }
  async function journalEntry(state: "started" | "completed" | "uncertain" = "completed") {
    const input: SafetyReviewInput = { dataId: personPhotoHash(randomUUID()), scopeHash: personPhotoHash(randomUUID()),
      inputSha256: personPhotoHash(randomUUID()), sha256: personPhotoHash(safetyPng), purpose: "personal_photo", policyVersion: "synthetic-policy-v1" };
    const result: SafetyDecision = { decision: "allow", sha256: input.sha256, policyVersion: input.policyVersion, reviewId: randomUUID() };
    const journal = createPostgresSafetyReviewJournal(database), claim = await journal.claim(input, 100);
    if (state === "completed") await journal.complete(input, claim.token, result);
    if (state === "uncertain") await journal.uncertain(input, claim.token);
    return { input, result, journal, token: claim.token };
  }
  async function http(h: Awaited<ReturnType<typeof setup>>, personal: ReturnType<Awaited<ReturnType<typeof setup>>["service"]>) {
    const unused = async (): Promise<never> => { throw Error("UNRELATED_TRY_ON_OPERATION"); };
    const route = createTryOnRoutes({ authenticate: async req => {
      const accountId = req.headers.authorization?.replace("Bearer ", "");
      if (accountId !== h.owner && accountId !== h.foreign) throw Object.assign(Error("AUTH_REQUIRED"), { statusCode: 401, code: "AUTH_REQUIRED" });
      return { accountId };
    }, service: { sources: { list: unused, inspect: unused }, media: { readSource: unused }, sourceGrants: { readGrant: unused }, personal } });
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => {
      if (!handled) { res.statusCode = 404; res.end(); }
    }).catch(error => sendError(res, error)); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/try-on/person-photos/${h.photo.id}`;
    return (suffix = "", method = "GET", account = h.owner) => fetch(base + suffix, { method,
      headers: { Authorization: `Bearer ${account}`, "Content-Type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) });
  }

  it("recovers an allowed committed journal acknowledgement through real HTTP without another review or PUT", async () => {
    const h = await setup(), fault = faultDatabase(h.input.dataId), request = await http(h, h.service(fault.database));
    expect((await request("/complete", "POST", h.foreign)).status).toBe(404);
    const response = await request("/complete", "POST");
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ id: h.photo.id, state: "available" });
    expect((await database.query("select state,decision from ai_agent_safety_reviews where data_id=$1", [h.input.dataId])).rows).toEqual([{ state: "completed", decision: "allow" }]);
    expect((await h.repository.get(h.owner, h.photo.id)).reviewDataId).toBe(h.input.dataId);
    expect(h.transport.fetcher).toHaveBeenCalledTimes(2); expect(h.approvedPuts()).toHaveLength(1);
    expect(fault.updateCount()).toBe(1); expect(fault.reads).toHaveLength(1);
    const content = await request("/content"); expect(Buffer.from(await content.arrayBuffer())).toEqual(safetyPng);
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "available" });
    expect(h.transport.fetcher).toHaveBeenCalledTimes(2); expect(h.approvedPuts()).toHaveLength(1);
  });
  it.each(["Review", "Block"])("retains committed %s after a lost journal acknowledgement without publication", async suggestion => {
    const h = await setup(), fault = faultDatabase(h.input.dataId); h.transport.controls.suggestion = suggestion;
    expect(await h.service(fault.database).complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "rejected" });
    expect((await h.repository.get(h.owner, h.photo.id)).reviewDecision).toBe(suggestion.toLowerCase());
    expect(fault.updateCount()).toBe(1); expect(fault.reads).toHaveLength(1);
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("keeps a normal zero-row exact replay a conflict without a confirmation read", async () => {
    const h = await journalEntry(), statements: string[] = [];
    const wrapped: Database = { query: (sql, parameters) => { statements.push(sql); return database.query(sql, parameters); },
      run: operation => database.run(operation), health: () => database.health(), close: async () => {} };
    await expect(createPostgresSafetyReviewJournal(wrapped).complete(h.input, h.token, h.result)).rejects.toMatchObject({ code: "AI_SAFETY_RECEIPT_CONFLICT" });
    expect(statements).toHaveLength(1); expect(statements[0]).toMatch(/^update /u);
  });
  it("preserves the original error and cause when proof reading fails after a real commit", async () => {
    const h = await journalEntry("started"), fault = faultDatabase(h.input.dataId, { failRead: true });
    await expect(createPostgresSafetyReviewJournal(fault.database).complete(h.input, h.token, h.result)).rejects.toBe(fault.original);
    expect(fault.original.cause).toBeInstanceOf(Error); expect(fault.reads).toHaveLength(1); expect(fault.updateCount()).toBe(1);
    expect((await database.query("select state from ai_agent_safety_reviews where data_id=$1", [h.input.dataId])).rows).toEqual([{ state: "completed" }]);
  });
  it.each(["started", "uncertain", "missing"] as const)("does not confirm a %s journal when UPDATE failed before committing", async state => {
    const h = await journalEntry(state === "uncertain" ? "uncertain" : "started");
    const input = state === "missing" ? { ...h.input, dataId: personPhotoHash(randomUUID()) } : h.input;
    const fault = faultDatabase(input.dataId, { commit: false });
    await expect(createPostgresSafetyReviewJournal(fault.database).complete(input, h.token, h.result)).rejects.toBe(fault.original);
    expect(fault.reads).toHaveLength(1); expect(fault.updateCount()).toBe(1);
  });
  it.each(["dataId", "scopeHash", "inputSha256", "sha256", "purpose", "policyVersion", "token", "decision", "reviewId"] as const)("does not adopt completed evidence with changed %s", async field => {
    const h = await journalEntry(), input = { ...h.input }, result = { ...h.result };
    let token = h.token;
    if (field === "token") token = randomUUID();
    else if (field === "decision") result.decision = "block";
    else if (field === "reviewId") result.reviewId = randomUUID();
    else if (field === "purpose") input.purpose = "probe";
    else if (field === "policyVersion") { input.policyVersion = "other-policy"; result.policyVersion = input.policyVersion; }
    else { input[field] = personPhotoHash(randomUUID()); if (field === "sha256") result.sha256 = input.sha256; }
    const fault = faultDatabase(input.dataId, { commit: false });
    await expect(createPostgresSafetyReviewJournal(fault.database).complete(input, token, result)).rejects.toBe(fault.original);
    expect(fault.reads).toHaveLength(1); expect((await h.journal.claim(h.input, 100)).result).toEqual(h.result);
  });
  it("does not accept a completion timestamp later than the authority clock", async () => {
    const h = await journalEntry(), fault = faultDatabase(h.input.dataId, { commit: false, clockShift: true });
    await expect(createPostgresSafetyReviewJournal(fault.database).complete(h.input, h.token, h.result)).rejects.toBe(fault.original);
    expect(fault.reads).toHaveLength(1);
  });
  it("pins caller input and result before an asynchronous UPDATE acknowledgement is lost", async () => {
    const h = await journalEntry("started"), entered = deferred(), release = deferred();
    const input = { ...h.input }, result = { ...h.result };
    const fault = faultDatabase(input.dataId, { afterUpdate: async () => { entered.resolve(); await release.promise; } });
    const completed = createPostgresSafetyReviewJournal(fault.database).complete(input, h.token, result);
    await entered.promise;
    input.scopeHash = personPhotoHash(randomUUID()); input.dataId = personPhotoHash(randomUUID()); input.sha256 = personPhotoHash(randomUUID());
    result.decision = "block"; result.reviewId = randomUUID(); result.sha256 = input.sha256;
    release.resolve(); await completed;
    expect((await h.journal.claim(h.input, 100)).result).toEqual(h.result);
    expect(fault.reads[0]?.parameters).toEqual([h.input.dataId, h.input.scopeHash, h.input.inputSha256, h.input.sha256,
      h.input.purpose, h.input.policyVersion, h.token, h.result.decision, h.result.reviewId]);
    expect(fault.updateCount()).toBe(1);
  });
  it.each(["abort", "revoke"] as const)("does not publish after %s while the journal acknowledgement is unknown", async event => {
    const h = await setup(), abort = new AbortController();
    const fault = faultDatabase(h.input.dataId, { afterUpdate: async () => {
      if (event === "abort") abort.abort(); else await h.repository.revoke(h.owner, h.photo.id);
    } });
    await expect(h.service(fault.database).complete(h.owner, h.photo.id, abort.signal)).rejects.toThrow();
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe(event === "abort" ? "reviewing" : "revoked");
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not reinterpret an uncertain supplier response or reopen review_unknown", async () => {
    const h = await setup(), fault = faultDatabase(h.input.dataId); h.transport.controls.loseResponse = true;
    expect(await h.service(fault.database).complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "review_unknown" });
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "review_unknown" });
    expect(fault.updateCount()).toBe(0); expect(fault.reads).toHaveLength(0); expect(h.approvedPuts()).toHaveLength(0);
    expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });
  it("lets a concurrent original-claim recovery publish once before the first acknowledgement resumes", async () => {
    const h = await setup(), entered = deferred(), release = deferred();
    const fault = faultDatabase(h.input.dataId, { afterUpdate: async () => { entered.resolve(); await release.promise; } });
    const first = h.service(fault.database).complete(h.owner, h.photo.id, signal());
    const settled = first.then(() => "fulfilled", () => "rejected");
    await entered.promise;
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "available" });
    release.resolve(); expect(await settled).toBe("rejected");
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe("available");
    expect(h.approvedPuts()).toHaveLength(1); expect(h.transport.fetcher).toHaveBeenCalledTimes(2); expect(fault.updateCount()).toBe(1);
  });
});
