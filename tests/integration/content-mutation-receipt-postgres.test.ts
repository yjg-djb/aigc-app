// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { assertOwnedContentMutationAuthority, assertOwnedContentMutationReceipt } from "../../apps/mobile/src/shared/content/ownedContentMutationAuthority.ts";
import { createOwnedContentRepository } from "../../apps/mobile/src/shared/content/ownedContentRepository.ts";
import { readJsonBody, send, sendError } from "../../server/api/http.mjs";
import { createContentCommunityRoutes } from "../../server/api/routes/content-community-routes.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { capturePublicationRequest, contentFingerprint, normalizePublication, type PublicationInput } from "../../server/context/content-community.ts";
import type { Database, DatabaseQueryResult, QueryExecutor } from "../../server/core/database.ts";
import { createContentCommunityService } from "../../server/orchestration/content-community-service.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { contentMutationReceiptChecksum, contentMutationReceiptV1Sql, installContentMutationReceiptSchema, verifyContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl = process.env.CONTENT_RECEIPT_TEST_DATABASE_URL;
const fixturePort = process.env.CONTENT_RECEIPT_TEST_PORT ?? "56437";
if (!/^[1-9]\d{0,4}$/u.test(fixturePort) || Number(fixturePort) > 65535) {
  throw new Error("CONTENT_RECEIPT_TEST_PORT must be a decimal port between 1 and 65535");
}
const fixtureUrl = `postgresql://agent_app_test:synthetic_only@127.0.0.1:${fixturePort}/agent_app`;
if (databaseUrl && databaseUrl !== fixtureUrl) throw new Error("Content receipt tests require the isolated local synthetic PostgreSQL fixture");
const suite = databaseUrl ? describe : describe.skip;
const databaseName = `phase32_${randomUUID().replaceAll("-", "")}`;
let database: Database;
let admin: Database;
let repository: ReturnType<typeof createPostgresContentRepository>;
let created = false;
function principal(): IdentityPrincipal {
  return { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic", email: "receipt@example.test", displayName: "Synthetic receipt owner", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
}
const owner = principal(), other = principal();
const schemaError = { statusCode: 503, code: "CONTENT_MUTATION_RECEIPT_SCHEMA_REQUIRED" };
const unavailable = { statusCode: 409, code: "CONTENT_MUTATION_RECEIPT_UNAVAILABLE" };
const conflict = { statusCode: 409, code: "CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT" };
function bind(tx: QueryExecutor): Database {
  return { query: tx.query.bind(tx), run: operation => operation(tx), health: () => database.health(), close: async () => {} };
}
async function rollback(work: (tx: QueryExecutor, scoped: Database) => Promise<void>): Promise<void> {
  const rollbackOnly = new Error("Synthetic fixture rollback");
  try { await database.run(async tx => { await work(tx, bind(tx)); throw rollbackOnly; }); }
  catch (error) { if (error !== rollbackOnly) throw error; }
}
function draftInput() { return { product_id: null, title: "Original draft", payload: { title: "Original draft", story: "Original story" } }; }
async function draft(actor = owner, repo = repository, key = randomUUID()) {
  const input = draftInput(), fingerprint = contentFingerprint(input);
  const receipt = await repo.saveCreation(actor.accountId, input, key, fingerprint);
  return { key, input, fingerprint, receipt, id: String(receipt.item.id) };
}
async function publish(id: string, expectedVersion: number, repo = repository, actor = owner, decision: "allow" | "review" = "allow") {
  const key = randomUUID(), input: PublicationInput = { expectedVersion, contentKind: "product", title: "Public title", body: "Public story", coverAssetRef: null, videoAssetRef: null, relatedProductIds: [] };
  const fingerprint = contentFingerprint({ creationId: id, input });
  const receipt = await repo.publish(actor.accountId, id, input, key, fingerprint, decision);
  return { key, input, fingerprint, receipt };
}
async function withdraw(id: string, version: number, repo = repository, actor = owner) {
  const key = randomUUID(), reason = "The owner withdrew this work", fingerprint = contentFingerprint({ creationId: id, version, why: reason });
  const receipt = await repo.withdraw(actor.accountId, id, version, reason, key, fingerprint);
  return { key, version, reason, fingerprint, receipt };
}
function rawPublish(repo: ReturnType<typeof createPostgresContentRepository>, id: string, fields: Readonly<Record<string, unknown>>, key: string, actor = owner) {
  return repo.publishRequest(actor.accountId, id, capturePublicationRequest(fields), key);
}
async function counts(id: string): Promise<readonly number[]> {
  const result = await database.query<{ creations: number; drafts: number; publications: number; receipts: number }>(`select
    (select count(*)::integer from creation_projects where id=$1::uuid) creations,
    (select count(*)::integer from content_creation_events where creation_id=$1::uuid) drafts,
    (select count(*)::integer from content_publication_events where creation_id=$1::uuid) publications,
    (select count(*)::integer from content_mutation_receipts.receipts where creation_id=$1::uuid) receipts`, [id]);
  const row = result.rows[0];
  if (!row) throw new Error("Missing synthetic counts");
  return [row.creations, row.drafts, row.publications, row.receipts];
}
function intercept(target: Database, match: (statement: string) => boolean): Database {
  return { query: target.query.bind(target), health: target.health.bind(target), close: async () => {},
    run: operation => target.run(tx => operation({
      async query<Row extends object = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]): Promise<DatabaseQueryResult<Row>> {
        if (match(statement)) throw new Error("SYNTHETIC_WRITE_FAILURE");
        return tx.query<Row>(statement, parameters);
      },
    })),
  };
}

suite.sequential("immutable consumer content receipts in real PostgreSQL", () => {
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: fixtureUrl, applicationName: "phase32-receipt-admin" });
    await admin.query(`create database ${databaseName}`); created = true;
    process.stdout.write(`Synthetic receipt database created: ${databaseName}\n`);
    database = createPostgresDatabase({ connectionString: fixtureUrl.replace(/agent_app$/u, databaseName), applicationName: "phase32-receipt", maxConnections: 8 });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    await installContentMutationReceiptSchema(database);
    repository = createPostgresContentRepository(database);
    await repository.ensurePrincipal(owner); await repository.ensurePrincipal(other);
  }, 60_000);
  afterAll(async () => {
    try { await database?.close(); }
    finally {
      try {
        if (created) { await admin.query(`drop database ${databaseName} with (force)`); process.stdout.write(`Synthetic receipt database dropped: ${databaseName}\n`); }
      } finally { await admin?.close(); }
    }
  }, 30_000);

  it("upgrades the released v1 ledger without losing receipts, replay keys or runtime grants", async () => {
    // This is the checksum from the original v1 release, independent of the upgrade implementation.
    const v1Checksum = "6f1efcea97949bc1e886bf66cd4470cd57aaab1654457518e9bb8b2ba489fedc";
    expect(createHash("sha256").update(contentMutationReceiptV1Sql).digest("hex")).toBe(v1Checksum);
    await rollback(async (tx, scoped) => {
      await tx.query("drop schema content_mutation_receipts cascade");
      await tx.query(contentMutationReceiptV1Sql);
      await tx.query("insert into content_mutation_receipts.schema_version values (1,$1)", [v1Checksum]);
      const role = `phase32_${randomUUID().replaceAll("-", "")}`;
      await tx.query(`create role ${role} nologin nosuperuser nobypassrls`);
      await tx.query(`grant usage on schema content_mutation_receipts to ${role}`);
      await tx.query(`grant select on content_mutation_receipts.schema_version to ${role}`);
      await tx.query(`grant select,insert on content_mutation_receipts.receipts to ${role}`);

      const repo = createPostgresContentRepository(scoped);
      const d = await draft(owner, repo);
      const p = await publish(d.id, 0, repo);
      const readReceipts = () => tx.query(
        "select to_jsonb(r) snapshot from content_mutation_receipts.receipts r where creation_id=$1 order by source_event_key", [d.id],
      );
      const history = (await readReceipts()).rows;
      expect(history).toHaveLength(2);
      await installContentMutationReceiptSchema(scoped);
      await installContentMutationReceiptSchema(scoped);
      expect((await tx.query("select version,checksum from content_mutation_receipts.schema_version")).rows)
        .toEqual([{ version: 2, checksum: contentMutationReceiptChecksum }]);
      expect((await readReceipts()).rows).toEqual(history);
      expect(await repo.saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).toEqual({ ...d.receipt, replayed: true });
      expect(await repo.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).toEqual({ ...p.receipt, replayed: true });
      expect(await repo.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ publication_status: "published", publication_version: 1 });

      await tx.query(`set local role ${role}`);
      await tx.query("select set_config('app.account_id',$1,true)", [owner.accountId]);
      await verifyContentMutationReceiptSchema(tx);
      expect((await readReceipts()).rows).toEqual(history);
      expect((await tx.query("select has_table_privilege(current_user,'content_mutation_receipts.receipts','INSERT') as can_insert")).rows)
        .toEqual([{ can_insert: true }]);
      await expect(tx.query("delete from content_mutation_receipts.receipts where creation_id=$1", [d.id]))
        .rejects.toMatchObject({ code: "42501" });
    });
  });

  it("returns the original draft DTO after publication without changing current authority", async () => {
    const d = await draft(); await publish(d.id, 0);
    expect(await repository.saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).toEqual({ ...d.receipt, replayed: true });
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ publication_status: "published", publication_version: 1 });
    expect(await counts(d.id)).toEqual([1, 1, 1, 2]);
  });
  it("returns the original publication DTO after withdrawal", async () => {
    const d = await draft(), p = await publish(d.id, 0); await withdraw(d.id, 1);
    expect(await repository.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).toEqual({ ...p.receipt, replayed: true });
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ publication_status: "deleted", publication_version: 2 });
  });
  it("returns the original withdrawal DTO after republication", async () => {
    const d = await draft(); await publish(d.id, 0); const w = await withdraw(d.id, 1); await publish(d.id, 2);
    expect(await repository.withdraw(owner.accountId, d.id, w.version, w.reason, w.key, w.fingerprint)).toEqual({ ...w.receipt, replayed: true });
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ publication_status: "published", publication_version: 3 });
  });
  it("returns the original pending-review DTO after same-version moderation", async () => {
    const d = await draft(), p = await publish(d.id, 0, repository, owner, "review");
    await database.query("update creation_projects set publication_status='rejected',publication_policy_decision='block',publication_review_note='Later review',visibility='private',updated_at=clock_timestamp() where id=$1::uuid", [d.id]);
    expect(await repository.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "review")).toEqual({ ...p.receipt, replayed: true });
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ publication_status: "rejected", publication_version: 1 });
  });
  it("binds omitted raw defaults before later versions change the current title and version", async () => {
    const d = await draft(), key = randomUUID(), raw = { body: "Original defaulted publication" };
    const first = await rawPublish(repository, d.id, raw, key); await withdraw(d.id, 1); await publish(d.id, 2);
    const service = createContentCommunityService(repository);
    expect(await service.publish(owner, d.id, { ...raw, idempotency_key: key }, key)).toEqual({ ...first, replayed: true });
    expect(first.item.title).toBe("Original draft");
    expect(await counts(d.id)).toEqual([1, 1, 3, 4]);
  });
  it("distinguishes an omitted field from a newly explicit field on the same raw key", async () => {
    const d = await draft(), key = randomUUID();
    await rawPublish(repository, d.id, { body: "Original defaulted publication" }, key);
    await expect(rawPublish(repository, d.id, { body: "Original defaulted publication", expected_version: 0 }, key)).rejects.toMatchObject(conflict);
  });
  it("does not recompute old asset defaults or require a deleted reference during receipt replay", async () => {
    const d = await draft(), asset = "https://assets.example.test/original.webp", key = randomUUID();
    await database.query("insert into creation_assets(id,project_id,asset_type,url) values($1::uuid,$2::uuid,'cover',$3)", [randomUUID(), d.id, asset]);
    const first = await rawPublish(repository, d.id, { body: "Owned image", cover_asset_ref: asset }, key);
    await withdraw(d.id, 1); await database.query("delete from creation_assets where project_id=$1::uuid", [d.id]);
    expect(await rawPublish(repository, d.id, { body: "Owned image", cover_asset_ref: asset }, key)).toEqual({ ...first, replayed: true });
  });
  it("serializes concurrent identical raw publication commands to one event and receipt", async () => {
    const d = await draft(), key = randomUUID(), fields = { body: "Concurrent original body" };
    const results = await Promise.all([rawPublish(repository, d.id, fields, key), rawPublish(repository, d.id, fields, key)]);
    expect(results.map(result => result.replayed).sort()).toEqual([false, true]);
    expect(results[0]?.item).toEqual(results[1]?.item); expect(await counts(d.id)).toEqual([1, 1, 1, 2]);
  });
  it("serializes conflicting same-key commands without a second mutation", async () => {
    const d = await draft(), key = randomUUID();
    const results = await Promise.allSettled([rawPublish(repository, d.id, { body: "Original A" }, key), rawPublish(repository, d.id, { body: "Original B" }, key)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(result => result.status === "rejected");
    expect(rejected?.status === "rejected" ? rejected.reason : null).toMatchObject(conflict);
    expect(await counts(d.id)).toEqual([1, 1, 1, 2]);
  });
  it("binds normalized payload and decision even when a caller reuses the old event fingerprint", async () => {
    const d = await draft(), p = await publish(d.id, 0);
    await expect(repository.publish(owner.accountId, d.id, { ...p.input, title: "Different intent" }, p.key, p.fingerprint, "allow")).rejects.toMatchObject(conflict);
    await expect(repository.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "review")).rejects.toMatchObject(conflict);
  });
  it("rejects changed draft and withdrawal intent without trusting caller fingerprints", async () => {
    const d = await draft();
    await expect(repository.saveCreation(owner.accountId, { ...d.input, title: "Different draft" }, d.key, d.fingerprint)).rejects.toMatchObject({ code: "CONTENT_DRAFT_IDEMPOTENCY_CONFLICT" });
    await publish(d.id, 0); const w = await withdraw(d.id, 1);
    await expect(repository.withdraw(owner.accountId, d.id, 1, "Different original reason", w.key, w.fingerprint)).rejects.toMatchObject(conflict);
  });
  it("preserves the existing PostgreSQL 64 KiB payload boundary and service oversized rejection", async () => {
    const service = createContentCommunityService(repository), key = randomUUID();
    // The historical check uses pg_column_size(jsonb), including JSONB storage
    // overhead. Keep that independent from the service's compact JSON bound.
    const payload = { story: "x".repeat(65_515) };
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBe(65_527);
    expect((await database.query<{ bytes: number }>("select pg_column_size($1::jsonb) bytes", [JSON.stringify(payload)])).rows[0]?.bytes).toBe(65_536);
    const body = { title: "Payload boundary", payload, idempotency_key: key };
    const receipt = await service.saveCreation(owner, body, key);
    expect(receipt.status).toBe(201); expect(receipt.item.payload).toEqual(payload);
    expect(await service.saveCreation(owner, body, key)).toEqual({ ...receipt, replayed: true });
    const oversizedKey = randomUUID();
    const oversizedPayload = { story: "x".repeat(65_525) };
    expect(Buffer.byteLength(JSON.stringify(oversizedPayload), "utf8")).toBe(65_537);
    await expect(service.saveCreation(owner, { ...body, payload: oversizedPayload, idempotency_key: oversizedKey }, oversizedKey)).rejects.toMatchObject({ statusCode: 413, code: "CONTENT_DRAFT_PAYLOAD_TOO_LARGE" });
    expect((await database.query("select id from content_creation_events where source_event_key=$1", [`content-draft:${owner.accountId}:${oversizedKey}`])).rowCount).toBe(0);
  });
  it("does not let one original publication key address another owned creation", async () => {
    const first = await draft(), second = await draft(), p = await publish(first.id, 0);
    await expect(repository.publish(owner.accountId, second.id, p.input, p.key, p.fingerprint, "allow")).rejects.toMatchObject(conflict);
    expect(await counts(second.id)).toEqual([1, 1, 0, 1]);
  });
  it("keeps identical client keys independent between active owners", async () => {
    const key = randomUUID(), a = await draft(owner, repository, key), b = await draft(other, repository, key);
    expect(a.id).not.toBe(b.id); expect(await repository.getOwnedCreation(other.accountId, a.id)).toBeNull();
    await expect(repository.publishRequest(other.accountId, a.id, capturePublicationRequest({ body: "Foreign access" }), randomUUID())).rejects.toMatchObject({ statusCode: 404, code: "CONTENT_PUBLICATION_NOT_FOUND" });
  });
  it("rechecks current account status before both original replay and new write", async () => {
    const d = await draft();
    await rollback(async (tx, scoped) => {
      await tx.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [owner.accountId]);
      const repo = createPostgresContentRepository(scoped);
      await expect(repo.saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).rejects.toMatchObject({ statusCode: 403, code: "CONTENT_ACCOUNT_INACTIVE" });
      await expect(draft(owner, repo)).rejects.toMatchObject({ statusCode: 403, code: "CONTENT_ACCOUNT_INACTIVE" });
    });
  });
  it("does not disclose an original receipt after ownership changed", async () => {
    const d = await draft(), p = await publish(d.id, 0);
    await rollback(async (tx, scoped) => {
      await tx.query("update creation_projects set user_id=$2::uuid where id=$1::uuid", [d.id, other.accountId]);
      const repo = createPostgresContentRepository(scoped);
      await expect(repo.saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).rejects.toMatchObject({ statusCode: 404, code: "CONTENT_PUBLICATION_NOT_FOUND" });
      await expect(repo.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).rejects.toMatchObject({ statusCode: 404, code: "CONTENT_PUBLICATION_NOT_FOUND" });
    });
  });

  it("marks an old draft event without its original DTO as unrecoverable", async () => {
    const id = randomUUID(), key = randomUUID(), input = draftInput();
    await database.query("insert into creation_projects(id,user_id,title,payload) values($1::uuid,$2::uuid,$3,$4::jsonb)", [id, owner.accountId, input.title, JSON.stringify(input.payload)]);
    await database.query("insert into content_creation_events(user_id,creation_id,action,source_event_key,request_fingerprint) values($1::uuid,$2::uuid,'create',$3,$4)", [owner.accountId, id, `content-draft:${owner.accountId}:${key}`, contentFingerprint(input)]);
    await expect(repository.saveCreation(owner.accountId, input, key, contentFingerprint(input))).rejects.toMatchObject(unavailable);
    expect(await counts(id)).toEqual([1, 1, 0, 0]);
  });
  it("reports missing legacy HTTP receipt before comparing its old normalized fingerprint format", async () => {
    const d = await draft(), key = randomUUID(), body = { title: "Legacy title", body: "Legacy original story", expected_version: 0 };
    const current = await repository.getOwnedCreation(owner.accountId, d.id);
    if (!current) throw new Error("Missing fixture");
    const input = normalizePublication(body, current), fingerprint = contentFingerprint({ creationId: d.id, input });
    await database.query("update creation_projects set publication_status='published',publication_version=1,status='published',visibility='public',public_title=$2,public_body=$3,published_at=now() where id=$1::uuid", [d.id, input.title, input.body]);
    await database.query(`insert into content_publication_events(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,source_event_key,request_fingerprint) values($1::uuid,$2::uuid,'consumer','publish','draft','published',0,1,$3,$4)`, [d.id, owner.accountId, `content-publication:${owner.accountId}:${key}`, fingerprint]);
    await expect(createContentCommunityService(repository).publish(owner, d.id, { ...body, idempotency_key: key }, key)).rejects.toMatchObject(unavailable);
    expect(await counts(d.id)).toEqual([1, 1, 1, 1]);
  });
  it("reports a legacy withdrawal without a receipt instead of treating current state as proof", async () => {
    const d = await draft(); await publish(d.id, 0);
    const key = randomUUID(), reason = "Legacy withdrawal", fingerprint = contentFingerprint({ creationId: d.id, version: 1, why: reason });
    await database.query("update creation_projects set publication_status='deleted',publication_version=2,visibility='private',published_at=null where id=$1::uuid", [d.id]);
    await database.query(`insert into content_publication_events(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint) values($1::uuid,$2::uuid,'consumer','delete','published','deleted',1,2,$3,$4,$5)`, [d.id, owner.accountId, reason, `content-publication-delete:${owner.accountId}:${key}`, fingerprint]);
    await expect(repository.withdraw(owner.accountId, d.id, 1, reason, key, fingerprint)).rejects.toMatchObject(unavailable);
  });

  it("verifies installed schema with only SELECT and permits explicit idempotent installation", async () => {
    const statements: string[] = [];
    await database.run(tx => verifyContentMutationReceiptSchema({ query<Row extends object = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]) { statements.push(statement); return tx.query<Row>(statement, parameters); } }));
    expect(statements.length).toBeGreaterThan(5); expect(statements.every(sql => /^\s*select\b/iu.test(sql))).toBe(true);
    await installContentMutationReceiptSchema(database);
  });
  it("allows an explicitly granted least-privilege runtime role to verify the overlay", async () => {
    const role = `phase32_${randomUUID().replaceAll("-", "")}`;
    await rollback(async tx => {
      await tx.query(`create role ${role} nologin`);
      await tx.query(`grant usage on schema content_mutation_receipts to ${role}`);
      await tx.query(`grant select on content_mutation_receipts.schema_version to ${role}`);
      await tx.query(`grant select,insert on content_mutation_receipts.receipts to ${role}`);
      await tx.query(`set local role ${role}`);
      await expect(verifyContentMutationReceiptSchema(tx)).resolves.toBeUndefined();
      expect((await tx.query<{ role: string }>("select current_user as role")).rows[0]?.role).toBe(role);
    });
  });
  for (const [label, change] of [
    ["missing", "drop schema content_mutation_receipts cascade"],
    ["partial", "drop table content_mutation_receipts.receipts"],
    ["wrong ledger", "update content_mutation_receipts.schema_version set checksum=repeat('0',64)"],
    ["disabled guard", "alter table content_mutation_receipts.receipts disable trigger receipt_guard"],
    ["missing RLS", "alter table content_mutation_receipts.receipts disable row level security"],
    ["public grants", "grant select on content_mutation_receipts.receipts to public"],
    ["public column grants", "grant select(response_status) on content_mutation_receipts.receipts to public"],
    ["ledger default drift", "alter table content_mutation_receipts.schema_version alter column version set default 1"],
    ["changed guard", "alter function content_mutation_receipts.guard_receipt() security invoker"],
  ] as const) {
    it(`fails closed for ${label} overlay before any consumer mutation`, async () => {
      const d = await draft(), p = await publish(d.id, 0), before = await counts(d.id);
      await rollback(async (tx, scoped) => {
        await tx.query(change);
        const repo = createPostgresContentRepository(scoped);
        await expect(draft(owner, repo)).rejects.toMatchObject(schemaError);
        await expect(repo.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).rejects.toMatchObject(schemaError);
        await expect(repo.withdraw(owner.accountId, d.id, 1, "No unverified mutation", randomUUID(), contentFingerprint({}))).rejects.toMatchObject(schemaError);
      });
      expect(await counts(d.id)).toEqual(before);
    });
  }
  it("refuses to repair a partial installation implicitly or through its explicit installer", async () => {
    await rollback(async (tx, scoped) => {
      await tx.query("drop table content_mutation_receipts.receipts");
      await expect(installContentMutationReceiptSchema(scoped)).rejects.toMatchObject(schemaError);
    });
  });

  for (const target of ["content_publication_events", "content_mutation_receipts.receipts"] as const) {
    it(`rolls back the whole publication when ${target} insertion fails`, async () => {
      const d = await draft(), before = await repository.getOwnedCreation(owner.accountId, d.id);
      const broken = createPostgresContentRepository(intercept(database, sql => sql.startsWith(`insert into ${target}`)));
      await expect(publish(d.id, 0, broken)).rejects.toThrow("SYNTHETIC_WRITE_FAILURE");
      expect(await repository.getOwnedCreation(owner.accountId, d.id)).toEqual(before); expect(await counts(d.id)).toEqual([1, 1, 0, 1]);
    });
  }
  it("rolls back draft creation and its event when receipt persistence fails", async () => {
    const key = randomUUID(), input = draftInput();
    const before = (await database.query<{ n: number }>("select count(*)::integer n from creation_projects")).rows[0]?.n;
    const broken = createPostgresContentRepository(intercept(database, sql => sql.startsWith("insert into content_mutation_receipts.receipts")));
    await expect(broken.saveCreation(owner.accountId, input, key, contentFingerprint(input))).rejects.toThrow("SYNTHETIC_WRITE_FAILURE");
    expect((await database.query<{ n: number }>("select count(*)::integer n from creation_projects")).rows[0]?.n).toBe(before);
    expect((await database.query("select id from content_creation_events where source_event_key=$1", [`content-draft:${owner.accountId}:${key}`])).rowCount).toBe(0);
  });
  it("rolls back withdrawal when its original DTO cannot be persisted", async () => {
    const d = await draft(); await publish(d.id, 0); const before = await repository.getOwnedCreation(owner.accountId, d.id);
    const broken = createPostgresContentRepository(intercept(database, sql => sql.startsWith("insert into content_mutation_receipts.receipts")));
    await expect(withdraw(d.id, 1, broken)).rejects.toThrow("SYNTHETIC_WRITE_FAILURE");
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toEqual(before); expect(await counts(d.id)).toEqual([1, 1, 1, 2]);
  });
  it("rejects direct receipt update or delete without forgetting the original key", async () => {
    const d = await draft(), key = `content-draft:${owner.accountId}:${d.key}`;
    await expect(database.query("update content_mutation_receipts.receipts set response_item='{}'::jsonb where source_event_key=$1", [key])).rejects.toThrow(/CONTENT_MUTATION_RECEIPT_IMMUTABLE/u);
    await expect(database.query("delete from content_mutation_receipts.receipts where source_event_key=$1", [key])).rejects.toThrow(/CONTENT_MUTATION_RECEIPT_IMMUTABLE/u);
    expect(await repository.saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).toMatchObject({ replayed: true, item: d.receipt.item });
  });
  it("rejects deleting either original event while its real parent and owner remain", async () => {
    const d = await draft(); await publish(d.id, 0);
    await expect(database.query("delete from content_creation_events where creation_id=$1::uuid", [d.id])).rejects.toThrow(/CONTENT_MUTATION_RECEIPT_IMMUTABLE/u);
    await expect(database.query("delete from content_publication_events where creation_id=$1::uuid", [d.id])).rejects.toThrow(/CONTENT_MUTATION_RECEIPT_IMMUTABLE/u);
    expect(await counts(d.id)).toEqual([1, 1, 1, 2]);
  });
  for (const [field, assignment] of [
    ["reason", "reason='Changed historical reason'"],
    ["from_version", "from_version=17"],
    ["metadata", "metadata=jsonb_build_object('changed',true)"],
    ["created_at", "created_at=created_at+interval '1 microsecond'"],
  ] as const) {
    it(`rejects replay after original publication event ${field} was rewritten`, async () => {
      const d = await draft(), p = await publish(d.id, 0);
      await rollback(async (tx, scoped) => {
        await tx.query(`update content_publication_events set ${assignment} where source_event_key=$1`, [`content-publication:${owner.accountId}:${p.key}`]);
        await expect(createPostgresContentRepository(scoped).publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).rejects.toMatchObject(unavailable);
      });
      expect(await repository.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).toMatchObject({ replayed: true });
    });
  }
  it("rejects replay after the original draft event timestamp was rewritten", async () => {
    const d = await draft();
    await rollback(async (tx, scoped) => {
      await tx.query("update content_creation_events set created_at=created_at+interval '1 microsecond' where creation_id=$1::uuid", [d.id]);
      await expect(createPostgresContentRepository(scoped).saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).rejects.toMatchObject(unavailable);
    });
  });
  it("keeps true creation deletion cascades compatible", async () => {
    const d = await draft(); await publish(d.id, 0); await withdraw(d.id, 1);
    await database.query("delete from creation_projects where id=$1::uuid", [d.id]);
    expect(await counts(d.id)).toEqual([0, 0, 0, 0]);
  });
  it("keeps true account deletion cascades compatible", async () => {
    const erased = principal(); await repository.ensurePrincipal(erased);
    const d = await draft(erased); await publish(d.id, 0, repository, erased);
    await database.query("delete from profiles where id=$1::uuid", [erased.accountId]);
    expect(await counts(d.id)).toEqual([0, 0, 0, 0]);
  });
  it("does not mistake an RLS-hidden parent for a deleted parent during event cascade", async () => {
    const d = await draft(), p = await publish(d.id, 0), role = `phase32_${randomUUID().replaceAll("-", "")}`;
    await rollback(async tx => {
      await tx.query(`create role ${role} nologin`);
      await tx.query(`grant usage on schema public,content_mutation_receipts to ${role}`);
      await tx.query(`grant select on creation_projects to ${role}`);
      await tx.query(`grant select,delete on content_publication_events to ${role}`);
      await tx.query(`set local role ${role}`);
      await tx.query("select set_config('app.account_id',$1,true)", [other.accountId]);
      expect((await tx.query("select id from creation_projects where id=$1::uuid", [d.id])).rowCount).toBe(0);
      await expect(tx.query("delete from content_publication_events where source_event_key=$1", [`content-publication:${owner.accountId}:${p.key}`])).rejects.toThrow(/CONTENT_MUTATION_RECEIPT_IMMUTABLE/u);
    });
    expect(await counts(d.id)).toEqual([1, 1, 1, 2]);
  });
  it("replays the exact original event across UTC and Asia/Shanghai sessions", async () => {
    const d = await database.run(async tx => { await tx.query("set local timezone='UTC'"); return draft(owner, createPostgresContentRepository(bind(tx))); });
    const p = await database.run(async tx => { await tx.query("set local timezone='UTC'"); return publish(d.id, 0, createPostgresContentRepository(bind(tx))); });
    const w = await database.run(async tx => { await tx.query("set local timezone='UTC'"); return withdraw(d.id, 1, createPostgresContentRepository(bind(tx))); });
    await database.run(async tx => {
      await tx.query("set local timezone='Asia/Shanghai'"); const repo = createPostgresContentRepository(bind(tx));
      expect(await repo.saveCreation(owner.accountId, d.input, d.key, d.fingerprint)).toEqual({ ...d.receipt, replayed: true });
      expect(await repo.publish(owner.accountId, d.id, p.input, p.key, p.fingerprint, "allow")).toEqual({ ...p.receipt, replayed: true });
      expect(await repo.withdraw(owner.accountId, d.id, w.version, w.reason, w.key, w.fingerprint)).toEqual({ ...w.receipt, replayed: true });
    });
  });
  it("retains driver Date milliseconds when same-version authority advances", async () => {
    const d = await draft();
    await database.query("update creation_projects set created_at='2026-09-01T10:00:00.123Z',updated_at='2026-09-01T10:00:00.123Z' where id=$1::uuid", [d.id]);
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ created_at: "2026-09-01T10:00:00.123Z", updated_at: "2026-09-01T10:00:00.123Z", publication_version: 0 });
    await database.query("update creation_projects set updated_at='2026-09-01T10:00:00.987Z' where id=$1::uuid", [d.id]);
    expect(await repository.getOwnedCreation(owner.accountId, d.id)).toMatchObject({ updated_at: "2026-09-01T10:00:00.987Z", publication_version: 0 });
  });

  it("recovers a lost HTTP receipt through the unchanged mobile typed client then reads advanced authority", async () => {
    const actor = principal(), service = createContentCommunityService(repository);
    const route = createContentCommunityRoutes({ service, authenticate: async () => actor, optionalAuthenticate: async () => actor, readJsonBody, send });
    const requests: string[] = [];
    const server = createServer(async (req, res) => {
      res.setHeader("X-Request-Id", randomUUID()); requests.push(`${req.method} ${req.url}`);
      try { if (!await route({ req, res, url: new URL(req.url ?? "/", "http://localhost") })) send(res, 404, {}); }
      catch (error) { sendError(res, error); }
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing synthetic HTTP listener");
      const session = { accessToken: "synthetic-fixture-only", sessionBinding: "synthetic-content-receipt" };
      let loseNextPublication = true;
      const client = createOwnedContentRepository(createMobileApiClient({
        configuration: { status: "configured", baseUrl: `http://127.0.0.1:${address.port}`, timeoutMs: 5000 }, metadata: { platform: "ios", version: "test" },
        sessionProvider: { readAccessSession: async () => session, recoverAccessSession: async () => session },
        fetchImplementation: async (input, init) => {
          const response = await fetch(input, init);
          if (init?.method === "PATCH" && loseNextPublication) { loseNextPublication = false; await response.arrayBuffer(); throw new TypeError("Synthetic response lost after commit"); }
          return response;
        },
      }));
      const draftCommand = { title: "Mobile original draft", body: "Mobile original story" }, draftReceipt = await client.createDraft(draftCommand, randomUUID());
      assertOwnedContentMutationReceipt({ operation: "content-draft-create", input: draftCommand }, draftReceipt.publication);
      const command = { creationId: draftReceipt.publication.id, expectedVersion: 0, kind: "product" as const, title: "Mobile published title", body: "Mobile published body" }, key = randomUUID();
      await expect(client.publish(command, key)).rejects.toMatchObject({ kind: "network" });
      const original = await repository.getOwnedCreation(actor.accountId, command.creationId); expect(original).toMatchObject({ publication_status: "published", publication_version: 1 });
      await withdraw(command.creationId, 1, repository, actor);
      const replay = await client.publish(command, key);
      expect(replay).toMatchObject({ idempotencyKey: key, replayed: true, publication: { publicationStatus: "published", publicationVersion: 1 } });
      assertOwnedContentMutationReceipt({ operation: "content-publication-publish", input: command }, replay.publication);
      const current = await client.getPublication(command.creationId);
      expect(current.value).toMatchObject({ publicationStatus: "deleted", publicationVersion: 2 });
      expect(() => assertOwnedContentMutationAuthority(replay.publication, current.value)).toThrow(expect.objectContaining({ code: "OWNED_CONTENT_AUTHORITY_ADVANCED" }));
      expect(requests).toEqual(["POST /api/creations", `PATCH /api/content/publications/${command.creationId}`, `PATCH /api/content/publications/${command.creationId}`, `GET /api/creations/${command.creationId}`]);
      expect(await counts(command.creationId)).toEqual([1, 1, 2, 3]);
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
});
