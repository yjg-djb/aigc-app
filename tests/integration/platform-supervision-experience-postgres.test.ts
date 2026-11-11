// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import type { SupervisionMutation } from "../../server/context/platform-supervision.ts";
import type { ExperiencePolicy } from "../../shared/ai-experience-policy.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresPlatformSupervisionRepository } from "../../server/storage/postgres/platform-supervision-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
const url = process.env.AGENT_APP_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const name = "supervision_experience_" + randomUUID().replaceAll("-", "");
const actor: IdentityPrincipal = { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic.example.test", email: null, displayName: "Quota operator", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
const user: IdentityPrincipal = { ...actor, accountId: randomUUID(), subject: randomUUID(), role: "consumer" };
const policy: ExperiencePolicy = { daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 0 }, purchase: { enabled: false, minimumPaidFen: 10000, creation: 1, display: 1, monthlyOrderCap: 1, expiresDays: 30 } };
let admin: Database, db: Database, repository: ReturnType<typeof createPostgresPlatformSupervisionRepository>;
function mutation(version: number, dailyLimit: number): SupervisionMutation { return { key: randomUUID(), reason: "Isolated quota semantics", version, action: "quota", dailyLimit, activeLimit: 3, creditDelta: 0, expiresAt: new Date(Date.now() + 86400_000).toISOString() }; }
function bind(tx: QueryExecutor): Database { return { query: (sql, values) => tx.query(sql, values), run: work => work(tx), health: () => db.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } }; }
async function publish(database = db) {
  const repo = createPostgresExperiencePolicyRepository(database); let state = await repo.read();
  await repo.execute(actor.accountId, { action: "save_draft", policy, expectedRevision: state.revision, reason: "Isolated quota policy", idempotencyKey: randomUUID() }); state = await repo.read();
  await repo.execute(actor.accountId, { action: "publish", effectiveAt: null, expectedRevision: state.revision, reason: "Isolated quota policy", idempotencyKey: randomUUID() });
}
suite.sequential("platform management allowance authority", () => {
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString(), maxConnections: 8 });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db); await installCreativeMaterialSchema(db); await installOutputReviewSchema(db);
    await applyPostgresMigrations(db, aiExperienceReleaseMigrations);
    const governance = createPostgresPlatformGovernanceRepository(db);
    await governance.ensurePrincipal(actor); await governance.ensurePrincipal(user);
    await db.query("update ai_credit_accounts set available_credits=0 where user_id=$1", [user.accountId]);
    repository = createPostgresPlatformSupervisionRepository(db);
    await installExperiencePolicySchema(db); await installExperienceRuntime(db);
  }, 60000);
  afterAll(async () => { await db?.close(); if (admin) { await admin.query("drop database if exists " + name); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); } });
  it("keeps legacy per-account daily controls when no free policy is active", async () => {
    expect(await repository.user(user.accountId)).not.toHaveProperty("experience");
    await repository.mutate(actor.accountId, user.accountId, mutation(1, 7));
    expect(await repository.user(user.accountId)).toMatchObject({ quota: { daily_limit: 7, quota_version: 2 } });
  });
  it("returns authoritative shared usage and effective concurrency without rewriting legacy values", async () => {
    await publish(); const ai = createPostgresAiGenerationRepository(db);
    await ai.admit(user.accountId, { id: randomUUID(), kind: "product", prompt: "Synthetic only", input: {}, fingerprint: "a".repeat(64), priceVersion: "synthetic-v1", estimatedCredits: 1, provider: "synthetic", model: "synthetic", mode: "live", safety: { decision: "allow", categories: [], ruleIds: [], policyVersion: "synthetic", fingerprint: "a".repeat(64) } });
    expect(await repository.user(user.accountId)).toMatchObject({ experience: { dailyLimit: 30, dailyRemaining: 29, activeLimit: 1, resetsAt: expect.any(String) }, quota: { daily_limit: 7, quota_version: 2 } });
    const change = { ...mutation(2, 7), activeLimit: 0, creditDelta: 2 };
    await repository.mutate(actor.accountId, user.accountId, change);
    expect(await repository.mutate(actor.accountId, user.accountId, change)).toMatchObject({ replayed: true });
    expect(await repository.user(user.accountId)).toMatchObject({ experience: { dailyRemaining: 29, activeLimit: 0 }, quota: { daily_limit: 7, active_limit: 0, available_credits: 2, reserved_credits: 1, quota_version: 3 } });
  });
  it("refuses a stale legacy daily edit atomically while a policy publication is committing", async () => {
    let ready!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { ready = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
    const publication = db.run(async tx => {
      const revision = Number((await tx.query("select revision from ai_experience_policy.state where singleton=true for update")).rows[0]!.revision);
      const policies = createPostgresExperiencePolicyRepository(bind(tx));
      await policies.execute(actor.accountId, { action: "save_draft", policy, expectedRevision: revision, reason: "Concurrent publication", idempotencyKey: randomUUID() });
      await policies.execute(actor.accountId, { action: "publish", effectiveAt: null, expectedRevision: revision + 1, reason: "Concurrent publication", idempotencyKey: randomUUID() });
      ready(); await released;
    });
    await Promise.race([entered, publication.then(() => { throw Error("PUBLICATION_DID_NOT_REACH_BARRIER"); })]);
    const change = { ...mutation(3, 9), activeLimit: 2, creditDelta: 50 };
    const rejected = expect(repository.mutate(actor.accountId, user.accountId, change)).rejects.toMatchObject({ code: "SUPERVISION_LEGACY_DAILY_LIMIT_INACTIVE", statusCode: 409 });
    let waiting = false;
    try {
      for (let i = 0; i < 100; i++) {
        waiting = (await db.query<{ waiting: boolean }>("select exists(select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%select singleton from ai_experience_policy.state%for share%') waiting")).rows[0]?.waiting === true;
        if (waiting) break; await delay(10);
      }
      expect(waiting).toBe(true);
    } finally { release(); }
    await publication; await rejected;
    expect(await repository.user(user.accountId)).toMatchObject({ quota: { daily_limit: 7, active_limit: 0, available_credits: 2, quota_version: 3 } });
    expect((await db.query("select 1 from platform_admin_audit_events where source_event_key=$1", [`platform-user:${actor.accountId}:${change.key}`])).rows).toHaveLength(0);
  });
});
