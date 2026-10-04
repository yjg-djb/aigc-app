// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { SafetyReviewInput } from "../../server/context/agent-safety-review.ts";
import { personPhotoHash, personPhotoReviewInput, type PersonPhotoRepository, type PersonPhotoStorage } from "../../server/context/try-on-person-media.ts";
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

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_PERSON_PHOTO_DATABASE_REQUIRED");
const signal = () => new AbortController().signal;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(yes => { resolve = yes; }); return { promise, resolve }; };

describe.skipIf(!url).sequential("personal photo completion recovers only its durable completed safety proof", () => {
  let database: Database, admin: Database;
  const name = `phase29_${randomUUID().replaceAll("-", "")}`, cleanup: (() => void | Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => {
    try { for (const close of cleanup) await close(); }
    finally { await database?.close(); if (admin) { try { await admin.query(`drop database if exists ${name}`); } finally { await admin.close(); } } }
  });

  async function setup() {
    const owner = randomUUID(), foreign = randomUUID();
    const identities = createPostgresAiGenerationRepository(database);
    for (const id of [owner, foreign]) await identities.ensurePrincipal({ accountId: id, subject: id, issuer: "https://synthetic.invalid", role: "consumer",
      email: null, displayName: "Synthetic review recovery", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] });
    const config = loadTencentSafetyConfiguration({ ...safetyEnvironment(), AGENT_APP_REVIEW_APPROVAL_REF: randomUUID() });
    const transport = safetyTransport(), provider = createTencentImageSafetyProvider(config, transport.fetcher);
    const journal = createPostgresSafetyReviewJournal(database);
    const probe = await createAgentSafetyReviewService(journal, provider, config).probe(randomUUID(), safetyPng, "image/png", signal());
    const review = createAgentSafetyReviewService(journal, provider, { ...config, acceptanceId: probe.dataId });
    await review.preflight(signal());
    const object = syntheticPrivateS3(2000); cleanup.push(() => object.storage.close());
    const repository = createPostgresTryOnPersonMediaRepository(database);
    const options = { retentionMs: 3600000, uploadTtlMs: 300000, consentVersion: "synthetic-consent-v1", imageValidator: syntheticPersonPhotoImageValidator };
    const service = (repo: PersonPhotoRepository = createPostgresTryOnPersonMediaRepository(database), storage: PersonPhotoStorage = object.storage) =>
      createTryOnPersonMediaService(repo, storage, review, options);
    const photo = await service().begin(owner, { idempotencyKey: randomUUID(), sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length,
      contentType: "image/png", consent: { accepted: true, version: options.consentVersion, purpose: "personal_try_on" } });
    await service().upload(owner, photo.id, safetyPng, signal());
    const source = (await repository.get(owner, photo.id)).source, input = personPhotoReviewInput(source);
    const approvedPuts = () => object.calls.filter(call => call.operation === "put" && call.request.path.endsWith(source.objectKey));
    return { owner, foreign, config, transport, provider, review, journal, object, repository, options, service, photo, source, input, approvedPuts };
  }
  async function gap(suggestion = "Pass") {
    const h = await setup(); h.transport.controls.suggestion = suggestion;
    const interrupted: PersonPhotoRepository = { ...h.repository, async recordReview() { throw Error("SYNTHETIC_PROCESS_LOST_BEFORE_PHOTO_CAS"); } };
    await expect(h.service(interrupted).complete(h.owner, h.photo.id, signal())).rejects.toThrow("SYNTHETIC_PROCESS_LOST_BEFORE_PHOTO_CAS");
    const row = await h.repository.get(h.owner, h.photo.id);
    expect(row.state).toBe("reviewing"); expect(row.claimToken).not.toBeNull();
    expect((await database.query("select state,decision from ai_agent_safety_reviews where data_id=$1", [h.input.dataId])).rows)
      .toEqual([{ state: "completed", decision: suggestion === "Pass" ? "allow" : suggestion.toLowerCase() }]);
    expect(h.transport.fetcher).toHaveBeenCalledTimes(2); expect(h.approvedPuts()).toHaveLength(0);
    return { ...h, token: row.claimToken! };
  }
  async function http(h: Awaited<ReturnType<typeof setup>>) {
    const unused = async (): Promise<never> => { throw Error("UNEXPECTED_UNRELATED_TRY_ON_OPERATION"); };
    const route = createTryOnRoutes({ authenticate: async req => {
      const accountId = req.headers.authorization?.replace("Bearer ", "");
      if (accountId !== h.owner && accountId !== h.foreign) throw Object.assign(Error("AUTH_REQUIRED"), { statusCode: 401, code: "AUTH_REQUIRED" });
      return { accountId };
    }, service: { sources: { list: unused, inspect: unused }, media: { readSource: unused }, sourceGrants: { readGrant: unused }, personal: h.service() } });
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => {
      if (!handled) { res.statusCode = 404; res.end(); }
    }).catch(error => sendError(res, error)); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    cleanup.push(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/try-on/person-photos/${h.photo.id}`;
    return (suffix = "", method = "GET", account = h.owner) => fetch(`${base}${suffix}`, {
      method, headers: { Authorization: `Bearer ${account}`, "Content-Type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}),
    });
  }

  it("recovers an allowed journal after restart through existing authenticated HTTP complete and original content", async () => {
    const h = await gap(), request = await http(h);
    const before = await request(); expect(await before.json()).toMatchObject({ id: h.photo.id, state: "reviewing" });
    expect((await request("/complete", "POST", h.foreign)).status).toBe(404);
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe("reviewing");
    const result = await request("/complete", "POST");
    expect(result.status).toBe(200); expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toMatchObject({ id: h.photo.id, state: "available" });
    const content = await request("/content"); expect(content.status).toBe(200);
    expect(Buffer.from(await content.arrayBuffer())).toEqual(safetyPng);
    expect((await h.repository.get(h.owner, h.photo.id))).toMatchObject({ state: "available", claimToken: h.token, reviewDataId: h.input.dataId, reviewDecision: "allow" });
    expect(h.approvedPuts()).toHaveLength(1); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
    expect(await (await request("/complete", "POST")).json()).toMatchObject({ state: "available" });
    expect(h.approvedPuts()).toHaveLength(1); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["Review", "Block"])("restores committed %s as rejected without object publication or new supplier request", async suggestion => {
    const h = await gap(suggestion);
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "rejected" });
    expect(await h.repository.get(h.owner, h.photo.id)).toMatchObject({ state: "rejected", claimToken: h.token, reviewDataId: h.input.dataId, reviewDecision: suggestion.toLowerCase() });
    await expect(h.service().readAuthorized(h.owner, h.photo.id, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UNAVAILABLE" });
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it("reads completed proof without mutating the photo, journal, budget or claim token", async () => {
    const h = await gap();
    const snapshot = async () => ({ photo: (await database.query("select * from ai_personal_try_on_media where id=$1", [h.photo.id])).rows,
      journal: (await database.query("select * from ai_agent_safety_reviews where scope_hash=$1 order by data_id", [h.config.scopeHash])).rows,
      budget: (await database.query("select * from ai_agent_safety_budgets where scope_hash=$1", [h.config.scopeHash])).rows });
    const before = await snapshot();
    expect(await h.repository.readCompletedReview(h.source, h.token)).toEqual({ dataId: h.input.dataId, decision: "allow" });
    expect(await snapshot()).toEqual(before); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["missing", "started", "uncertain"] as const)("keeps %s review unavailable and never reacquires a supplier dispatch", async state => {
    const h = await setup(), token = randomUUID(); expect(await h.repository.claimReview(h.source, token)).toBe(true);
    if (state !== "missing") {
      const claim = await h.journal.claim(h.input, 100);
      if (state === "uncertain") await h.journal.uncertain(h.input, claim.token);
    }
    expect(await h.repository.readCompletedReview(h.source, token)).toBeNull();
    for (let count = 0; count < 2; count++) expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "reviewing" });
    expect(await h.repository.get(h.owner, h.photo.id)).toMatchObject({ state: "reviewing", claimToken: token, reviewDataId: null });
    expect(h.transport.fetcher).toHaveBeenCalledTimes(1); expect(h.approvedPuts()).toHaveLength(0);
  });

  it.each(["dataId", "scopeHash", "inputSha256", "sha256", "purpose", "policyVersion"] as const)("refuses a completed journal with mismatched %s", async field => {
    const h = await setup(), token = randomUUID(); await h.repository.claimReview(h.source, token);
    const changed: SafetyReviewInput = { ...h.input, [field]: field === "purpose" ? "probe" : field === "policyVersion" ? "other-policy" : "e".repeat(64) };
    const claimed = await h.journal.claim(changed, 100);
    await h.journal.complete(changed, claimed.token, { decision: "allow", sha256: changed.sha256, reviewId: randomUUID(), policyVersion: changed.policyVersion });
    expect(await h.repository.readCompletedReview(h.source, token)).toBeNull();
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "reviewing" });
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(1);
  });

  it("requires the original photo claim and entire captured immutable source", async () => {
    const h = await gap();
    expect(await h.repository.readCompletedReview(h.source, randomUUID())).toBeNull();
    expect(await h.repository.readCompletedReview({ ...h.source, storageIdentity: "s3-v1:" + "f".repeat(64) }, h.token)).toBeNull();
    await expect(h.repository.recordReview(h.source, randomUUID(), h.input.dataId, "allow")).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UNAVAILABLE" });
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe("reviewing");
    expect(h.approvedPuts()).toHaveLength(0);
  });

  it("keeps review_unknown closed even if a completed journal exists", async () => {
    const h = await gap(); await h.repository.reviewUnknown(h.source, h.token);
    expect(await h.repository.readCompletedReview(h.source, h.token)).toBeNull();
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "review_unknown" });
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["revoked", "inactive", "expired"] as const)("does not recover %s ownership after a completed review", async state => {
    const h = await gap();
    if (state === "revoked") await h.repository.revoke(h.owner, h.photo.id);
    if (state === "inactive") await database.query("update profiles set account_status='deletion_scheduled' where id=$1", [h.owner]);
    // Shift only the original read predicate's database clock; immutable source/journal rows are never rewritten.
    const shifted: Database = { query: (statement, parameters) => database.query(statement.replaceAll("clock_timestamp()", "(clock_timestamp()+interval '2 hours')"), parameters),
      run: operation => database.run(operation), health: () => database.health(), close: async () => {} };
    const repo = state === "expired" ? createPostgresTryOnPersonMediaRepository(shifted) : h.repository;
    expect(await repo.readCompletedReview(h.source, h.token)).toBeNull();
    const service = state === "expired" ? createTryOnPersonMediaService(repo, h.object.storage, h.review, { ...h.options, now: () => Date.parse(h.source.expiresAt) + 1 }) : h.service();
    await expect(service.complete(h.owner, h.photo.id, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UNAVAILABLE" });
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it("recovers the original completed policy without invoking a newly configured provider", async () => {
    const h = await gap();
    const changed = { scopeHash: "f".repeat(64), policyVersion: "new-policy", reviewPersonal: vi.fn(async (): Promise<never> => { throw Error("MUST_NOT_REVIEW"); }) };
    const service = createTryOnPersonMediaService(h.repository, h.object.storage, changed, h.options);
    expect(await service.complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "available" });
    expect(changed.reviewPersonal).not.toHaveBeenCalled(); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it("recovers a lost approved PUT acknowledgement by reading the same object without a second PUT", async () => {
    const h = await gap(); h.object.controls.losePutResponse = true;
    await expect(h.service().complete(h.owner, h.photo.id, signal())).rejects.toThrow();
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe("publishing");
    expect(h.approvedPuts()).toHaveLength(1); h.object.controls.losePutResponse = false;
    expect(await h.service().complete(h.owner, h.photo.id, signal())).toMatchObject({ state: "available" });
    expect(h.approvedPuts()).toHaveLength(1); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not publish or rereview a corrupt quarantine after finding an allow proof", async () => {
    const h = await gap(); h.object.objects.get(`/${h.object.config.bucket}/${h.source.quarantineKey}`)!.bytes = Buffer.alloc(safetyPng.length);
    await expect(h.service().complete(h.owner, h.photo.id, signal())).rejects.toThrow();
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe("reviewing");
    expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it("lets only one concurrent original-claim CAS reach publication", async () => {
    const h = await gap(), barrier = deferred(); let arrivals = 0;
    const repository: PersonPhotoRepository = { ...h.repository, async readCompletedReview(source, token) {
      const result = await h.repository.readCompletedReview(source, token); if (++arrivals === 2) barrier.resolve(); await barrier.promise; return result;
    } };
    const outcomes = await Promise.allSettled([h.service(repository).complete(h.owner, h.photo.id, signal()), h.service(repository).complete(h.owner, h.photo.id, signal())]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(outcome => outcome.status === "rejected")).toHaveLength(1);
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe("available");
    expect(h.approvedPuts()).toHaveLength(1); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["revoked", "aborted"] as const)("respects %s while completed proof read is pending", async event => {
    const h = await gap(), entered = deferred(), release = deferred(), abort = new AbortController();
    const repository: PersonPhotoRepository = { ...h.repository, async readCompletedReview(source, token) {
      const proof = await h.repository.readCompletedReview(source, token); entered.resolve(); await release.promise; return proof;
    } };
    const pending = h.service(repository).complete(h.owner, h.photo.id, abort.signal);
    await entered.promise; if (event === "revoked") await h.repository.revoke(h.owner, h.photo.id); else abort.abort(); release.resolve();
    await expect(pending).rejects.toThrow(); expect(h.approvedPuts()).toHaveLength(0); expect(h.transport.fetcher).toHaveBeenCalledTimes(2);
    expect((await h.repository.get(h.owner, h.photo.id)).state).toBe(event === "revoked" ? "revoked" : "reviewing");
  });
});
