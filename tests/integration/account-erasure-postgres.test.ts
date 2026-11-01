import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { accountErasureSql, createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { AccountErasureError } from "../../server/context/account-erasure.ts";
import type { Database } from "../../server/core/database.ts";

const connectionString = process.env.ACCOUNT_ERASURE_TEST_DATABASE_URL;
if (connectionString) {
  const target = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(target.hostname) || !/^\/erasure_test_[a-z0-9_]+$/u.test(target.pathname)) throw Error("ISOLATED_LOCAL_ERASURE_DATABASE_REQUIRED");
}
const suite = connectionString ? describe : describe.skip;
suite.sequential("erasure PostgreSQL locks and completion ledger (isolated fixtures only)", () => {
  let database: Database;
  const verifiedFixtureCoverage = { async verify() {} }; // Fixture has no personal data outside the core profile.
  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString: connectionString!, maxConnections: 5 });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    await database.query(accountErasureSql);
  });
  afterAll(async () => { await database?.close(); });
  async function account() {
    const userId = crypto.randomUUID(), accounts = createPostgresAccountRepository(database);
    await accounts.ensureIdentity({ accountId: userId, subject: userId, issuer: "https://identity.example.test/realms/ido-consumer", email: "private@example.test", displayName: "private-name", avatarUrl: null, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] });
    const request = await accounts.requestDeletion(userId, crypto.randomUUID(), "fixture");
    return { userId, request, accounts };
  }
  async function due(id: string) { await database.query("update account_deletion_requests set scheduled_for=now()-interval '1 second' where id=$1::uuid", [id]); }
  async function snapshot(userId: string) {
    return (await database.query<{ profile: { account_status: string; identity_subject: string | null; email: string | null; display_name: string }; status: string }>(
      "select to_jsonb(p) as profile,d.status from profiles p join account_deletion_requests d on d.user_id=p.id where p.id=$1::uuid", [userId])).rows[0]!;
  }
  it("does not execute a future or cancelled request", async () => {
    const fixture = await account(), worker = createPostgresAccountErasureRepository(database, verifiedFixtureCoverage);
    expect(await worker.claim()).toBeNull();
    await fixture.accounts.cancelDeletion(fixture.userId, fixture.request.id, fixture.request.version, crypto.randomUUID(), "cancel");
    await due(fixture.request.id);
    expect(await worker.claim()).toBeNull();
    expect((await snapshot(fixture.userId)).profile.account_status).toBe("active");
  });
  it("rolls back the freeze if data coverage rejects the account", async () => {
    const fixture = await account(); await due(fixture.request.id);
    const worker = createPostgresAccountErasureRepository(database, { async verify() { throw new AccountErasureError("ACCOUNT_ERASURE_SCOPE_UNREVIEWED"); } });
    await expect(worker.claim()).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_SCOPE_UNREVIEWED" });
    expect((await snapshot(fixture.userId)).profile.account_status).toBe("deletion_scheduled");
    // Cancel to keep this deliberately rejected request outside subsequent claim fixtures.
    await fixture.accounts.cancelDeletion(fixture.userId, fixture.request.id, fixture.request.version, crypto.randomUUID(), "cancel");
  });
  it("has one claimant, fences cancellation, resumes the next phase, and completes atomically", async () => {
    const fixture = await account(); await due(fixture.request.id);
    const worker = createPostgresAccountErasureRepository(database, verifiedFixtureCoverage);
    const claims = await Promise.all([worker.claim(), worker.claim()]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    const first = claims.find(Boolean)!;
    expect(first.nextStep).toBe("private_data");
    expect((await snapshot(fixture.userId)).profile.account_status).toBe("deletion_executing");
    await expect(fixture.accounts.cancelDeletion(fixture.userId, fixture.request.id, fixture.request.version, crypto.randomUUID(), "cancel")).rejects.toMatchObject({ code: "ACCOUNT_DELETION_NOT_CANCELLABLE" });
    await worker.advance(first);
    await expect(worker.advance(first)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_CLAIM_INVALID" });
    const second = (await worker.claim())!; expect(second.nextStep).toBe("identity"); await worker.advance(second);
    const third = (await worker.claim())!; expect(third.nextStep).toBe("database");
    expect((await snapshot(fixture.userId)).status).toBe("executing");
    await worker.advance(third);
    expect(await snapshot(fixture.userId)).toMatchObject({ status: "completed", profile: { account_status: "deleted", identity_subject: null, email: null, display_name: "" } });
    expect(await worker.claim()).toBeNull();
  });
  it("never automatically reclaims a failure or a lease owned by another token", async () => {
    const fixture = await account(); await due(fixture.request.id);
    const worker = createPostgresAccountErasureRepository(database, verifiedFixtureCoverage), claim = (await worker.claim())!;
    await expect(worker.assertClaim({ ...claim, token: crypto.randomUUID() })).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_CLAIM_INVALID" });
    await worker.fail(claim, "ACCOUNT_ERASURE_STEP_UNCONFIRMED");
    expect(await worker.claim()).toBeNull();
    expect(await snapshot(fixture.userId)).toMatchObject({ status: "executing", profile: { account_status: "deletion_executing", email: "private@example.test" } });
  });
  it("rolls back profile scrubbing if the completion receipt cannot be committed", async () => {
    const fixture = await account(); await due(fixture.request.id);
    const worker = createPostgresAccountErasureRepository(database, verifiedFixtureCoverage);
    await worker.advance((await worker.claim())!); await worker.advance((await worker.claim())!);
    const claim = (await worker.claim())!;
    await database.query(`create function account_erasure.reject_completion() returns trigger language plpgsql as $$
      begin if NEW.status='completed' then raise exception 'TEST_COMPLETION_REFUSED'; end if; return NEW; end $$;
      create trigger erasure_test_refusal before update on account_deletion_requests for each row execute function account_erasure.reject_completion()`);
    try {
      await expect(worker.advance(claim)).rejects.toThrow("TEST_COMPLETION_REFUSED");
      expect(await snapshot(fixture.userId)).toMatchObject({ status: "executing", profile: { account_status: "deletion_executing", email: "private@example.test", identity_subject: fixture.userId } });
    } finally {
      await database.query("drop trigger erasure_test_refusal on account_deletion_requests; drop function account_erasure.reject_completion()");
    }
    await worker.fail(claim, "ACCOUNT_ERASURE_STEP_UNCONFIRMED");
  });
  it("reclaims an expired lease without accepting the old worker result", async () => {
    const fixture = await account(); await due(fixture.request.id);
    const worker = createPostgresAccountErasureRepository(database, verifiedFixtureCoverage), old = (await worker.claim())!;
    await database.query("update account_erasure.jobs set lease_until=clock_timestamp()-interval '1 second' where request_id=$1::uuid", [old.requestId]);
    const replacement = (await worker.claim())!;
    expect(replacement.requestId).toBe(old.requestId); expect(replacement.token).not.toBe(old.token);
    await expect(worker.advance(old)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_CLAIM_INVALID" });
    await worker.fail(replacement, "ACCOUNT_ERASURE_SCOPE_UNREVIEWED");
  });
  it("defers an unfinished phase without advancing or immediately claiming it again", async () => {
    const fixture = await account(); await due(fixture.request.id);
    const worker = createPostgresAccountErasureRepository(database, verifiedFixtureCoverage), claim = (await worker.claim())!;
    await worker.defer(claim, new Date(Date.now()+300_000).toISOString());
    expect(await worker.claim()).toBeNull();
    await expect(worker.assertClaim(claim)).rejects.toMatchObject({ code: "ACCOUNT_ERASURE_CLAIM_INVALID" });
    expect(await snapshot(fixture.userId)).toMatchObject({ status: "executing", profile: { account_status: "deletion_executing" } });
    await database.query("update account_erasure.jobs set next_at=clock_timestamp()-interval '1 second' where request_id=$1", [claim.requestId]);
    const next = (await worker.claim())!;
    expect(next.requestId).toBe(claim.requestId); expect(next.nextStep).toBe("private_data"); expect(next.token).not.toBe(claim.token);
    await worker.fail(next, "ACCOUNT_ERASURE_SCOPE_UNREVIEWED");
  });
});
