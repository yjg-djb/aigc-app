// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { aiExperienceReleaseMigrations } from "../../server/candidates/ai-experience-release-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { applyDaily30, captureDaily30Plan, commandKey, digest, planDaily30, verifyDaily30, TARGET_DATABASE, type Daily30Plan } from "../../ops/launch-readiness-20261111/daily30.ts";
import { runDaily30Cli } from "../../ops/launch-readiness-20261111/daily30-cli.ts";
import type { ExperiencePolicy } from "../../shared/ai-experience-policy.ts";

const connection = process.env.DAILY30_TOOL_TEST_DATABASE_URL;
const allowed = "postgresql://daily30_test:synthetic_only@127.0.0.1:56449/daily30_test";
if (connection !== undefined && connection !== allowed) throw Error("ISOLATED_DAILY30_TOOL_DATABASE_REQUIRED");
const reason = "合成隔离测试：每日30次配置发布";
describe.skipIf(!connection).sequential("daily30 reviewed operator tool on actual complete 0149 PostgreSQL", () => {
  let admin: Database, db: Database, url: string, auditBaseline = 0;
  const actor = randomUUID(), other = randomUUID(), consumer = randomUUID();
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: allowed });
    // This dedicated port has no production mounts; refusing an existing database protects unknown state.
    await admin.query(`create database ${TARGET_DATABASE}`);
    const u = new URL(allowed); u.pathname = `/${TARGET_DATABASE}`; url = u.toString();
    db = createPostgresDatabase({ connectionString: url });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(db); await installCreativeMaterialSchema(db); await installOutputReviewSchema(db);
    await applyPostgresMigrations(db, aiExperienceReleaseMigrations);
    await installExperiencePolicySchema(db); await installExperienceRuntime(db);
    for (const id of [actor, other, consumer]) {
      await db.query("insert into profiles(id,identity_issuer,identity_subject,display_name,account_domain) values($1::uuid,'https://synthetic.invalid',$1::text,'Synthetic only',$2)", [id, id === consumer ? "consumer" : "platform"]);
      if (id !== consumer) await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1::uuid,'platform','https://synthetic.invalid',$1::text,'Synthetic only')", [id]);
    }
  }, 60000);
  afterAll(async () => {
    await db?.close();
    if (admin) { await admin.query(`drop database if exists ${TARGET_DATABASE} with (force)`); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); }
  });
  beforeEach(async () => {
    await db.query("delete from ai_experience_policy.requests"); await db.query("delete from ai_experience_policy.releases");
    await db.query("update ai_experience_policy.state set revision=0,draft=null,restored_from=null");
    auditBaseline = Number((await db.query("select count(*)::int n from platform_admin_audit_events")).rows[0]!.n);
    await db.query("update management_accounts set status='active'"); await db.query("update profiles set account_status='active'");
    await db.query("delete from platform_admin_role_assignments");
    for (const id of [actor, other]) await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Synthetic isolated role')", [id]);
  });
  const plan = (id: string = actor, operation: string = randomUUID()) => planDaily30(db, id, operation, reason);
  const repository = () => createPostgresExperiencePolicyRepository(db);
  const p = (): ExperiencePolicy => ({ daily: { total: 9 }, reset: { hour: 8, timezone: "UTC" },
    protection: { concurrent: 3, requestsPerMinute: 17, cooldownSeconds: 19 },
    purchase: { enabled: true, minimumPaidFen: 4567, creation: 8, display: 2, monthlyOrderCap: 7, expiresDays: 21 } });
  async function save(policy = p()) {
    const repo = repository(), snapshot = await repo.read();
    await repo.execute(actor, { action: "save_draft", policy, expectedRevision: snapshot.revision, idempotencyKey: randomUUID(), reason });
  }
  async function publish(policy = p(), effectiveAt: string | null = null) {
    await save(policy); const repo = repository(), snapshot = await repo.read();
    await repo.execute(actor, { action: "publish", effectiveAt, expectedRevision: snapshot.revision, idempotencyKey: randomUUID(), reason });
  }
  async function counts() {
    return (await db.query(`select (select count(*)::int from ai_experience_policy.requests) requests,
      (select count(*)::int from ai_experience_policy.releases) releases,
      (select count(*)::int from platform_admin_audit_events)-$1::int audit,
      (select revision from ai_experience_policy.state) revision,
      (select draft from ai_experience_policy.state) draft`, [auditBaseline])).rows[0];
  }
  it("plans read-only with conservative defaults and publishes through both existing commands/audits", async () => {
    const before = await counts(), prepared = await plan(); expect(await counts()).toEqual(before);
    expect(prepared).toMatchObject({ database: TARGET_DATABASE, expectedRevision: 0, current: null, nextPolicy: {
      daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 6, cooldownSeconds: 0 }, purchase: { enabled: false } } });
    const result = await applyDaily30(db, prepared);
    expect(result).toMatchObject({ replayed: false, receipt: { publishedVersion: 2, policy: prepared.nextPolicy } });
    expect(await counts()).toEqual({ requests: 2, releases: 1, audit: 3, revision: 2, draft: null });
    expect((await db.query("select action from platform_admin_audit_events order by created_at,id")).rows.map(r => r.action).sort()).toEqual(["ai.experience.save_draft", "ai.experience.publish", "launch.daily30.publish"].sort());
  });
  it("verifies the currently effective publication from its audited receipt without any writes", async () => {
    const prepared = await plan();
    await expect(verifyDaily30(db, prepared)).rejects.toMatchObject({ code: "DAILY30_PUBLICATION_RECEIPT_REQUIRED" });
    const published = await applyDaily30(db, prepared), before = await counts();
    const result = await verifyDaily30(db, prepared);
    expect(result).toMatchObject({ status: "daily30-current-policy-verified", currentPolicyVerified: true,
      database: TARGET_DATABASE, operationId: prepared.operationId, actorId: actor, planSha256: prepared.planSha256,
      receiptSha256: digest(published.receipt), revision: 2, draft: null, scheduled: null, databaseWrites: 0,
      current: { version: 2, effectiveAt: published.receipt.publishedAt, policySha256: digest(prepared.nextPolicy) },
      verificationScope: "read-only-database-snapshot" });
    expect(new Date(result.checkedAt).getTime()).toBeGreaterThanOrEqual(new Date(published.receipt.publishedAt).getTime());
    expect(await counts()).toEqual(before);
    await expect(verifyDaily30(admin, prepared)).rejects.toMatchObject({ code: "DAILY30_DATABASE_MISMATCH" });
  });
  it.each(["different-policy", "same-policy", "policy-hash", "policy-extra-field", "revision", "effective-time"])("refuses historical evidence after %s changes and leaves current state untouched", async change => {
    const prepared = await plan(); await applyDaily30(db, prepared);
    if (change === "different-policy") await publish();
    if (change === "same-policy") await publish(prepared.nextPolicy);
    if (change === "policy-hash") await db.query("update ai_experience_policy.releases set policy=jsonb_set(policy,'{protection,cooldownSeconds}','18')");
    if (change === "policy-extra-field") await db.query("update ai_experience_policy.releases set policy=jsonb_set(policy,'{unexpectedField}','true')");
    if (change === "revision") await db.query("update ai_experience_policy.state set revision=revision+1");
    if (change === "effective-time") await db.query("update ai_experience_policy.releases set effective_at=effective_at-interval '1 second'");
    const before = await counts(), current = (await repository().read()).current;
    await expect(verifyDaily30(db, prepared)).rejects.toMatchObject({ code: change === "policy-extra-field" ? "DAILY30_POLICY_INVALID" : "DAILY30_CURRENT_POLICY_CHANGED" });
    expect(await counts()).toEqual(before); expect((await repository().read()).current).toEqual(current);
    expect((await applyDaily30(db, prepared)).replayed).toBe(true);
  });
  it.each(["draft", "scheduled"])("refuses an existing %s even when the historical policy is still effective", async change => {
    const prepared = await plan(); await applyDaily30(db, prepared);
    if (change === "draft") await save();
    else await publish(p(), new Date(Date.now() + 120000).toISOString());
    const before = await counts();
    await expect(verifyDaily30(db, prepared)).rejects.toMatchObject({ code: change === "draft" ? "DAILY30_EXISTING_DRAFT" : "DAILY30_EXISTING_SCHEDULED" });
    expect(await counts()).toEqual(before);
  });
  it("binds readback to the exact reviewed operation and immutable publication receipt", async () => {
    const prepared = await plan(); await applyDaily30(db, prepared);
    const changed = { ...prepared, reason: "Synthetic changed review reason" }, { planSha256: _old, ...body } = changed;
    void _old;
    const before = await counts();
    await expect(verifyDaily30(db, { ...body, planSha256: digest(body) })).rejects.toMatchObject({ code: "DAILY30_OPERATION_CONFLICT" });
    expect(await counts()).toEqual(before);
  });
  it("runs actual CLI verify as a separate read-only step and refuses later policy changes", async () => {
    const prepared = await plan(), folder = await mkdtemp(join(tmpdir(), "ido-daily30-verify-")), file = join(folder, "plan.json");
    await writeFile(file, JSON.stringify(prepared, null, 2) + "\n");
    const env = { ...process.env, DATABASE_URL: url }, args = ["ops/launch-readiness-20261111/daily30-cli.ts", "verify", "--plan", file];
    try {
      await applyDaily30(db, prepared); const before = await counts();
      const output = execFileSync(process.execPath, args, { env, encoding: "utf8" });
      expect(JSON.parse(output)).toMatchObject({ status: "daily30-current-policy-verified", currentPolicyVerified: true, databaseWrites: 0 });
      expect(output).not.toContain("synthetic_only"); expect(await counts()).toEqual(before);
      await publish(); const later = await counts(), stdout: string[] = [], stderr: string[] = [];
      const code = await runDaily30Cli(args.slice(1), { environment: env, createDatabase: createPostgresDatabase,
        stdout: value => stdout.push(value), stderr: value => stderr.push(value) });
      expect(code).toBe(1); expect(stdout).toEqual([]); expect(stderr).toHaveLength(1);
      expect(JSON.parse(stderr[0]!)).toMatchObject({ status: "daily30-refused", code: "DAILY30_CURRENT_POLICY_CHANGED",
        currentPolicyVerified: false, databaseWrites: 0, operationId: prepared.operationId });
      expect(await counts()).toEqual(later);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
  it("preserves every existing protection and purchase value, changing only total/reset", async () => {
    await publish(); const prepared = await plan();
    expect(prepared.nextPolicy).toEqual({ ...p(), daily: { total: 30 }, reset: { hour: 0, timezone: "Asia/Shanghai" } });
    expect(prepared.current?.policySha256).toBe(digest(p()));
    await applyDaily30(db, prepared); expect((await repository().read()).current?.policy).toEqual(prepared.nextPolicy);
  });
  it("serializes duplicate same-operation execution and never overwrites later publication or draft on replay", async () => {
    const prepared = await plan(), results = await Promise.all([applyDaily30(db, prepared), applyDaily30(db, prepared)]);
    expect(results.map(v => v.replayed).sort()).toEqual([false, true]); expect(results[0]!.receipt).toEqual(results[1]!.receipt);
    await publish(); await save(); const before = await repository().read(), priorCounts = await counts();
    const replay = await applyDaily30(db, prepared); expect(replay.replayed).toBe(true); expect(replay.receipt.publishedVersion).toBe(2);
    expect(await counts()).toEqual(priorCounts); const after = await repository().read(); expect(after.revision).toBe(before.revision); expect(after.current).toEqual(before.current); expect(after.draft).toEqual(before.draft);
  });
  it("rejects changed content or another actor reusing an already committed operation UUID", async () => {
    const prepared = await plan(); await applyDaily30(db, prepared);
    for (const changed of [await plan(actor, prepared.operationId), await plan(other, prepared.operationId)])
      await expect(applyDaily30(db, changed)).rejects.toMatchObject({ code: "DAILY30_OPERATION_CONFLICT" });
    expect((await counts())?.releases).toBe(1);
  });
  it("rejects existing draft/schedule and stale revision without mutating those changes", async () => {
    const prepared = await plan(); await save(); const before = await counts();
    await expect(plan()).rejects.toMatchObject({ code: "DAILY30_EXISTING_DRAFT" });
    await expect(applyDaily30(db, prepared)).rejects.toMatchObject({ code: "DAILY30_EXISTING_DRAFT" }); expect(await counts()).toEqual(before);
    await db.query("update ai_experience_policy.state set draft=null"); await publish(p(), new Date(Date.now() + 120000).toISOString());
    await expect(plan()).rejects.toMatchObject({ code: "DAILY30_EXISTING_SCHEDULED" });
    await expect(applyDaily30(db, prepared)).rejects.toMatchObject({ code: "DAILY30_EXISTING_SCHEDULED" });
  });
  it("rejects policy revision or in-place current policy changes after review", async () => {
    await publish(); const prepared = await plan(); await publish();
    await expect(applyDaily30(db, prepared)).rejects.toMatchObject({ code: "DAILY30_PLAN_STALE" });
    const sameRevision = await plan(); await db.query("update ai_experience_policy.releases set policy=jsonb_set(policy,'{protection,cooldownSeconds}','18') where version=$1", [sameRevision.current!.version]);
    await expect(applyDaily30(db, sameRevision)).rejects.toMatchObject({ code: "DAILY30_PLAN_STALE" });
  });
  it("requires real active platform accounts and both edit/publish permissions including apply recheck", async () => {
    await expect(plan(consumer)).rejects.toMatchObject({ code: "DAILY30_ACTIVE_PLATFORM_ACTOR_REQUIRED" });
    const prepared = await plan();
    await db.query("update platform_admin_role_assignments set role='ai_operator' where user_id=$1", [actor]);
    await expect(plan()).rejects.toMatchObject({ code: "DAILY30_PERMISSION_REQUIRED" });
    await expect(applyDaily30(db, prepared)).rejects.toMatchObject({ code: "DAILY30_PERMISSION_REQUIRED" });
    await db.query("update platform_admin_role_assignments set role='super_admin',expires_at=now()-interval '1 second' where user_id=$1", [actor]);
    await expect(plan()).rejects.toMatchObject({ code: "DAILY30_PERMISSION_REQUIRED" });
    await db.query("update management_accounts set status='suspended' where id=$1", [actor]);
    await expect(plan()).rejects.toMatchObject({ code: "DAILY30_ACTIVE_PLATFORM_ACTOR_REQUIRED" });
  });
  it("rolls back the saved draft, revision and audits when publication fails", async () => {
    const prepared = await plan(), before = await counts();
    await db.query("create function public.reject_synthetic_daily30() returns trigger language plpgsql as $$begin raise exception 'SYNTHETIC_PUBLISH_FAILURE'; end$$");
    await db.query("create trigger synthetic_daily30_fail before insert on ai_experience_policy.releases for each row execute function public.reject_synthetic_daily30()");
    try { await expect(applyDaily30(db, prepared)).rejects.toThrow("SYNTHETIC_PUBLISH_FAILURE"); expect(await counts()).toEqual(before); }
    finally { await db.query("drop trigger synthetic_daily30_fail on ai_experience_policy.releases"); await db.query("drop function public.reject_synthetic_daily30()"); }
    expect((await applyDaily30(db, prepared)).replayed).toBe(false);
  });
  it("rejects unknown fields, modified policy/digest and a partially used subordinate key", async () => {
    const prepared = await plan();
    expect(() => captureDaily30Plan({ ...prepared, injected: true })).toThrow();
    expect(() => captureDaily30Plan({ ...prepared, reason: "changed review reason" })).toThrow();
    expect(() => captureDaily30Plan({ ...prepared, nextPolicy: p() })).toThrow();
    await repository().execute(actor, { action: "save_draft", expectedRevision: 0, policy: prepared.nextPolicy, reason, idempotencyKey: commandKey(prepared.operationId, "save_draft") });
    await db.query("update ai_experience_policy.state set revision=0,draft=null");
    await expect(applyDaily30(db, prepared)).rejects.toMatchObject({ code: "DAILY30_SUBCOMMAND_CONFLICT" });
  });
  it("refuses wrong database, missing runtime, modified ledger or admission function", async () => {
    await expect(planDaily30(admin, actor, randomUUID(), reason)).rejects.toMatchObject({ code: "DAILY30_DATABASE_MISMATCH" });
    await db.query("alter schema ai_experience_runtime rename to synthetic_saved_runtime");
    try { await expect(plan()).rejects.toMatchObject({ code: "DAILY30_RUNTIME_REQUIRED" }); }
    finally { await db.query("alter schema synthetic_saved_runtime rename to ai_experience_runtime"); }
    const migration = aiExperienceReleaseMigrations.at(-1)!;
    await db.query("update app_schema_migrations set checksum=repeat('0',64) where id=$1", [migration.id]);
    try { await expect(plan()).rejects.toMatchObject({ code: "DAILY30_EXACT_0149_LEDGER_REQUIRED" }); }
    finally { await db.query("update app_schema_migrations set checksum=$2 where id=$1", [migration.id, migration.checksum]); }
    const original = (await db.query("select pg_get_functiondef('public.enforce_platform_ai_admission()'::regprocedure) body")).rows[0]!.body;
    await db.query("create or replace function public.enforce_platform_ai_admission() returns trigger language plpgsql as $$begin return NEW; end$$");
    try { await expect(plan()).rejects.toMatchObject({ code: "AI_EXPERIENCE_ADMISSION_MIGRATION_REQUIRED" }); }
    finally { await db.query(String(original)); }
  });
  it("runs the actual Node CLI plan and apply with a review file and no URL in outputs", async () => {
    const folder = await mkdtemp(join(tmpdir(), "ido-daily30-test-")), file = join(folder, "plan.json");
    const env = { ...process.env, DATABASE_URL: url };
    try {
      const output = execFileSync(process.execPath, ["ops/launch-readiness-20261111/daily30-cli.ts", "plan", "--actor", actor, "--operation", randomUUID(), "--reason", reason, "--out", file], { env, encoding: "utf8" });
      expect(output).not.toContain("synthetic_only"); expect(JSON.parse(output).status).toBe("daily30-plan-created-not-applied");
      const reviewed = JSON.parse(await readFile(file, "utf8")) as Daily30Plan; expect(reviewed.expectedRevision).toBe(0);
      const applied = execFileSync(process.execPath, ["ops/launch-readiness-20261111/daily30-cli.ts", "apply", "--plan", file], { env, encoding: "utf8" });
      expect(JSON.parse(applied)).toMatchObject({ status: "daily30-policy-published", replayed: false, receipt: { publishedVersion: 2 } });
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
  it.each(["lost-commit-ack", "cleanup-failed", "definite-refusal", "forged-refusal-code", "lost-commit-and-close"])("reports %s once without misrepresenting actual publication", async mode => {
    const prepared = await plan(), folder = await mkdtemp(join(tmpdir(), "ido-daily30-outcome-")), file = join(folder, "plan.json");
    await writeFile(file, JSON.stringify(prepared, null, 2) + "\n");
    if (mode === "definite-refusal") await save();
    const before = await counts(), stdout: string[] = [], stderr: string[] = [];
    const wrapped: Database = {
      query: (sql, args) => db.query(sql, args), health: () => db.health(),
      async run(operation) {
        const result = await db.run(operation);
        if (["lost-commit-ack", "lost-commit-and-close", "forged-refusal-code"].includes(mode))
          throw Object.assign(Error("Synthetic receipt lost after real COMMIT"), { code: mode === "forged-refusal-code" ? "DAILY30_PLAN_STALE" : "ECONNRESET" });
        return result;
      },
      async close() { if (["cleanup-failed", "lost-commit-and-close"].includes(mode)) throw Object.assign(Error("Synthetic cleanup failure"), { code: "EIO" }); },
    };
    try {
      const code = await runDaily30Cli(["apply", "--plan", file], { environment: { ...process.env, DATABASE_URL: url }, createDatabase: () => wrapped,
        stdout: value => stdout.push(value), stderr: value => stderr.push(value) });
      expect(stdout.length + stderr.length).toBe(1);
      const result = JSON.parse((stdout[0] ?? stderr[0])!);
      if (mode === "cleanup-failed") {
        expect(code).toBe(2); expect(stderr).toEqual([]);
        expect(result).toMatchObject({ status: "daily30-policy-published", replayed: false, currentPolicyVerified: false,
          receipt: { operationId: prepared.operationId, planSha256: prepared.planSha256 }, cleanup: { status: "daily30-cleanup-failed", code: "EIO" } });
      } else {
        expect(stdout).toEqual([]);
        expect(result).toMatchObject({ operationId: prepared.operationId, actorId: actor, planSha256: prepared.planSha256 });
        expect(result.status).toBe(mode === "definite-refusal" ? "daily30-refused" : "daily30-outcome-unknown");
        expect(code).toBe(mode === "lost-commit-and-close" ? 2 : 1);
        if (mode === "lost-commit-and-close") expect(result.cleanup).toEqual({ status: "daily30-cleanup-failed", code: "EIO" });
      }
      if (mode === "definite-refusal") expect(await counts()).toEqual(before);
      else {
        expect(await counts()).toEqual({ requests: 2, releases: 1, audit: 3, revision: 2, draft: null });
        const replay = await applyDaily30(db, prepared); expect(replay.replayed).toBe(true); expect(replay.receipt.policy.daily.total).toBe(30);
      }
      expect(JSON.stringify(result)).not.toContain("synthetic_only");
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
  it("actual CLI reports only a historical receipt after a later policy and draft, without re-enabling 30", async () => {
    const prepared = await plan(), folder = await mkdtemp(join(tmpdir(), "ido-daily30-replay-")), file = join(folder, "plan.json");
    await writeFile(file, JSON.stringify(prepared, null, 2) + "\n");
    const env = { ...process.env, DATABASE_URL: url }, args = ["ops/launch-readiness-20261111/daily30-cli.ts", "apply", "--plan", file];
    try {
      const first = JSON.parse(execFileSync(process.execPath, args, { env, encoding: "utf8" })); expect(first.status).toBe("daily30-policy-published");
      await publish(); await save(); const before = await repository().read(), countBefore = await counts();
      expect(before.current?.policy.daily.total).toBe(9);
      const replay = JSON.parse(execFileSync(process.execPath, args, { env, encoding: "utf8" }));
      expect(replay).toMatchObject({ status: "daily30-historical-receipt-replayed", replayed: true, currentPolicyVerified: false,
        receipt: { operationId: prepared.operationId, policy: { daily: { total: 30 } } } });
      const after = await repository().read(); expect(after.current).toEqual(before.current); expect(after.draft).toEqual(before.draft); expect(after.revision).toBe(before.revision);
      expect(await counts()).toEqual(countBefore);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
});
