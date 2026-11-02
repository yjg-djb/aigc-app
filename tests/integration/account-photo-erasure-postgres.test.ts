import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {readFile} from "node:fs/promises";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { managementAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { accountErasureSql, createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { installAccountPhotoErasureSchema } from "../../server/storage/postgres/account-photo-erasure-schema.ts";
import { createPostgresAccountPhotoErasureRepository } from "../../server/storage/postgres/account-photo-erasure-repository.ts";
import { createAccountPhotoErasureService } from "../../server/orchestration/account-photo-erasure-service.ts";
import { createPostgresTryOnPersonMediaRepository } from "../../server/storage/postgres/try-on-person-media-repository.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createTryOnPersonMediaService } from "../../server/orchestration/try-on-person-media-service.ts";
import { personPhotoHash, type PersonPhotoReview } from "../../server/context/try-on-person-media.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
import type { Database } from "../../server/core/database.ts";

const url = process.env.ACCOUNT_ERASURE_TEST_DATABASE_URL;
if (url) { const target = new URL(url); if (!["127.0.0.1", "localhost"].includes(target.hostname) || !/^\/erasure_test_[a-z0-9_]+$/u.test(target.pathname)) throw Error("ISOLATED_LOCAL_ERASURE_DATABASE_REQUIRED"); }
const suite = url ? describe : describe.skip, signal = () => new AbortController().signal;
suite.sequential("actual personal-photo erasure, with real PostgreSQL guards and synthetic S3", () => {
  let database: Database, apiDatabase: Database;
  const apiRole = `erasure_api_${crypto.randomUUID().replaceAll("-", "").slice(0,16)}`;
  const stores: ReturnType<typeof syntheticPrivateS3>[] = [];
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: url!, maxConnections: 5 });
    // Current consumer-domain migrations include the real engine execution references.
    // Install their actual source DDL; do not hand-model missing columns/tables in a test.
    for(const file of ['0002_creative_profiles.sql','0003_durable_creative_tasks.sql'])await database.query((await readFile('ido-ai-engine/backend/migrations/'+file,'utf8')).replaceAll('\r\n','\n'));
    await applyPostgresMigrations(database, managementAppRuntimeMigrations);
    await database.query(accountErasureSql);
    await database.query(`do $$begin
      if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin; end if;
      end $$`);
    await database.query(`create role ${apiRole} login password 'synthetic-api-only'`);
    await installAccountPhotoErasureSchema(database);
    await database.query(`grant select,delete on public.ai_personal_try_on_media,public.ai_personal_try_on_media_grants to ${apiRole}`);
    const apiUrl = new URL(url!); apiUrl.username = apiRole; apiUrl.password = "synthetic-api-only";
    apiDatabase = createPostgresDatabase({ connectionString: apiUrl.href, maxConnections: 2 });
  });
  afterAll(async () => { for (const storage of stores) storage.storage.close(); await apiDatabase?.close(); await database?.close(); });
  async function fixture(freeze = true) {
    const owner = crypto.randomUUID(), accounts = createPostgresAccountRepository(database);
    await accounts.ensureIdentity({ accountId: owner, subject: owner, issuer: "https://identity.example.test/realms/ido-consumer", email: null, displayName: "Synthetic photo owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
    const object = syntheticPrivateS3(2000); stores.push(object);
    const journal = createPostgresSafetyReviewJournal(database), scope = personPhotoHash(owner);
    const review: PersonPhotoReview = { scopeHash: scope, policyVersion: "synthetic-v1", async reviewPersonal(input) {
      const claim = await journal.claim(input, 100);
      const result = { sha256: input.sha256, policyVersion: input.policyVersion, decision: "allow" as const, reviewId: "synthetic-" + crypto.randomUUID() };
      await journal.complete(input, claim.token, result); return result;
    } };
    const photos = createPostgresTryOnPersonMediaRepository(database), service = createTryOnPersonMediaService(photos, object.storage, review,
      { retentionMs: 86_400_000, uploadTtlMs: 300_000, consentVersion: "synthetic-consent-v1" });
    const photo = await service.begin(owner, { idempotencyKey: crypto.randomUUID(), sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length, contentType: "image/png", consent: { accepted: true, version: "synthetic-consent-v1", purpose: "personal_try_on" } });
    await service.upload(owner, photo.id, safetyPng, signal()); await service.complete(owner, photo.id, signal());
    const source = (await photos.get(owner, photo.id)).source;
    await photos.createReadGrant(owner, photo.id, personPhotoHash("grant-" + owner), new Date(Date.now() + 60_000).toISOString());
    if (!freeze) return { owner, accounts, object, photos, service, photo, source, claim: null };
    const request = await accounts.requestDeletion(owner, crypto.randomUUID(), "synthetic-erasure");
    await database.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1::uuid", [request.id]);
    const claims = createPostgresAccountErasureRepository(database, { async verify() {} }); // Photo-domain fixture only; does not attest full-account coverage.
    const claim = (await claims.claim())!;
    expect(claim.userId).toBe(owner);
    return { owner, accounts, object, photos, service, photo, source, claim };
  }
  function eraser(h: Awaited<ReturnType<typeof fixture>>) {
    const repository = createPostgresAccountPhotoErasureRepository(database);
    return { repository, service: createAccountPhotoErasureService(repository, new Map([[h.object.storage.storageIdentity, h.object.storage]])) };
  }
  async function clock(minutes: number) {
    // DBA-only simulation of wall-clock passage in this disposable database. All temporal guards still execute.
    await database.query(`create or replace function account_erasure.photo_clock() returns timestamptz language sql volatile as $$select clock_timestamp()${minutes ? `+interval '${minutes} minutes'` : ''}$$`);
  }
  async function park(h: Awaited<ReturnType<typeof fixture>>) {
    if (h.claim) await createPostgresAccountErasureRepository(database, { async verify() {} }).fail(h.claim, "ACCOUNT_ERASURE_SCOPE_UNREVIEWED");
    await clock(0);
  }
  it("clears both real source rows and read grants only after two spaced absence observations", async () => {
    const h = await fixture(), other = await fixture(false), domain = eraser(h);
    // Model two owners in one bucket, not two independent storage namespaces.
    for (const [key, value] of other.object.objects) h.object.objects.set(key, value);
    const quarantined = [...h.object.objects].find(([key]) => key.endsWith(h.source.quarantineKey))!;
    const first = await domain.service.runBatch(h.claim!, signal());
    expect(first).toMatchObject({ complete: false, photos: 1, objectsConfirmed: 0, objectsTotal: 2 });
    expect(Date.parse(first.nextCheckAt!)-Date.now()).toBeGreaterThan(290_000);
    expect(h.object.objects.size).toBe(2);
    expect((await database.query("select id from ai_personal_try_on_media where owner_id=$1", [h.owner])).rows).toHaveLength(1);
    // A previously admitted write arrives late; the second pass must erase it again.
    h.object.objects.set(quarantined[0], quarantined[1]);
    await clock(6);
    expect(await domain.service.runBatch(h.claim!, signal())).toMatchObject({ complete: true, objectsConfirmed: 2 });
    expect(h.object.objects.size).toBe(2);
    for (const key of other.object.objects.keys()) expect(h.object.objects.has(key)).toBe(true);
    expect((await database.query("select photo_id from ai_personal_try_on_media_grants where owner_id=$1", [h.owner])).rows).toEqual([]);
    expect((await database.query("select id from ai_personal_try_on_media where owner_id=$1", [h.owner])).rows).toEqual([]);
    expect((await database.query("select object_key from account_erasure.photo_objects where request_id=$1", [h.claim!.requestId])).rows).toEqual([]);
    expect((await database.query("select status from account_deletion_requests where id=$1", [h.claim!.requestId])).rows[0]?.status).toBe("executing");
    await park(h);
  });
  it("does not accept a successful DELETE response while the object still exists", async () => {
    const h = await fixture(), domain = eraser(h); h.object.controls.retainOnDelete = true;
    await expect(domain.service.runBatch(h.claim!, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PHOTO_DELETE_UNCONFIRMED" });
    expect(h.object.objects.size).toBe(2);
    expect((await database.query("select count(*)::int n from account_erasure.photo_objects where request_id=$1 and first_absence_at is not null", [h.claim!.requestId])).rows[0]?.n).toBe(0);
    expect((await database.query("select id from ai_personal_try_on_media where owner_id=$1", [h.owner])).rows).toHaveLength(1);
    await park(h);
  });
  it("does not guess the original bucket from today's configuration", async () => {
    const h = await fixture(), repository = createPostgresAccountPhotoErasureRepository(database);
    const service = createAccountPhotoErasureService(repository, new Map());
    const deletes = h.object.calls.filter(call => call.operation === "delete").length;
    await expect(service.runBatch(h.claim!, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PHOTO_STORAGE_UNBOUND" });
    expect(h.object.calls.filter(call => call.operation === "delete")).toHaveLength(deletes);
    await park(h);
  });
  it("fences stale tokens and rejects a premature second proof", async () => {
    const h = await fixture(), domain = eraser(h);
    await expect(domain.service.runBatch({ ...h.claim!, token: crypto.randomUUID() }, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PHOTO_AUTHORITY_REQUIRED" });
    await domain.service.runBatch(h.claim!, signal());
    const object = (await database.query("select * from account_erasure.photo_objects where request_id=$1 limit 1", [h.claim!.requestId])).rows[0]!;
    await expect(domain.repository.acknowledge(h.claim!, { photoId: String(object.photo_id), ownerId: h.owner, kind: object.kind as "original", objectKey: String(object.object_key), storageIdentity: String(object.storage_identity), sourceSha256: String(object.source_sha256) })).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PHOTO_PROOF_INVALID" });
    await park(h);
  });
  it("keeps ordinary guards active even when an API connection spoofs erasure settings", async () => {
    const h = await fixture(), domain = eraser(h); await domain.repository.prepare(h.claim!,[h.object.storage.storageIdentity!]);
    await expect(apiDatabase.run(async tx => {
      await tx.query("select set_config('app.erasure_request',$1,true),set_config('app.erasure_token',$2,true)", [h.claim!.requestId, h.claim!.token]);
      await tx.query("delete from ai_personal_try_on_media where id=$1", [h.photo.id]);
    })).rejects.toThrow("AI_PERSON_PHOTO_IMMUTABLE");
    await expect(apiDatabase.query("set role ido_account_erasure_worker")).rejects.toThrow("permission denied");
    await expect(h.service.upload(h.owner, h.photo.id, safetyPng, signal())).rejects.toThrow();
    expect((await database.query("select id from ai_personal_try_on_media where owner_id=$1", [h.owner])).rows).toHaveLength(1);
    await park(h);
  });
  it("preserves normal photo revocation outside erasure", async () => {
    const h = await fixture(false);
    expect((await h.photos.revoke(h.owner, h.photo.id)).state).toBe("revoked");
    await expect(database.query("delete from ai_personal_try_on_media where id=$1", [h.photo.id])).rejects.toThrow("AI_PERSON_PHOTO_IMMUTABLE");
  });
  it("prepares large photo collections in bounded pages without rejecting the account", async () => {
    const h = await fixture(false);
    for (let i=0;i<100;i++) await h.service.begin(h.owner, { idempotencyKey: crypto.randomUUID(), sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length, contentType: "image/png", consent: { accepted: true, version: "synthetic-consent-v1", purpose: "personal_try_on" } });
    const request = await h.accounts.requestDeletion(h.owner, crypto.randomUUID(), "synthetic-large");
    await database.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1", [request.id]);
    const claims = createPostgresAccountErasureRepository(database, { async verify() {} }), claim = (await claims.claim())!;
    const repository = createPostgresAccountPhotoErasureRepository(database);
    expect(await repository.prepare(claim,[h.object.storage.storageIdentity!])).toMatchObject({ photos: 101, objectsTotal: 202 });
    expect((await database.query("select count(*)::int n from account_erasure.photo_objects where request_id=$1", [claim.requestId])).rows[0]?.n).toBe(200);
    await repository.prepare(claim,[h.object.storage.storageIdentity!]);
    expect((await database.query("select count(*)::int n from account_erasure.photo_objects where request_id=$1", [claim.requestId])).rows[0]?.n).toBe(202);
    await claims.fail(claim, "ACCOUNT_ERASURE_SCOPE_UNREVIEWED");
  });
  it("rolls back grant and photo record purging if an unreviewed reference still holds the photo", async () => {
    const h = await fixture(), domain = eraser(h); await domain.service.runBatch(h.claim!, signal());
    await database.query("create table account_erasure.synthetic_hold(photo_id uuid primary key references public.ai_personal_try_on_media(id))");
    await database.query("insert into account_erasure.synthetic_hold values($1)", [h.photo.id]);
    await clock(6);
    try {
      await expect(domain.service.runBatch(h.claim!, signal())).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_PHOTO_STEP_UNCONFIRMED" });
      expect((await database.query("select id from ai_personal_try_on_media where owner_id=$1", [h.owner])).rows).toHaveLength(1);
      expect((await database.query("select photo_id from ai_personal_try_on_media_grants where owner_id=$1", [h.owner])).rows).toHaveLength(1);
      expect((await database.query("select completed_at from account_erasure.photo_batches where request_id=$1", [h.claim!.requestId])).rows[0]?.completed_at).toBeNull();
    } finally { await database.query("drop table account_erasure.synthetic_hold"); await park(h); }
  });
  it("rechecks an installed schema and refuses a modified guard instead of silently replacing it", async () => {
    await installAccountPhotoErasureSchema(database);
    await database.query("alter trigger account_photo_object_guard on account_erasure.photo_objects rename to synthetic_changed_guard");
    try { await expect(installAccountPhotoErasureSchema(database)).rejects.toThrow("ACCOUNT_ERASURE_PHOTO_SCHEMA_UNSAFE"); }
    finally { await database.query("alter trigger synthetic_changed_guard on account_erasure.photo_objects rename to account_photo_object_guard"); }
    await installAccountPhotoErasureSchema(database);
  });
});
