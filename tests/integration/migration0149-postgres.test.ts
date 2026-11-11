// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { beforeAll, beforeEach, afterEach, afterAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { displayAccountErasureMigrations } from "../../server/candidates/display-account-erasure-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installOutputReviewSchema, verifyOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { aiExperienceAdmissionFunctionSha256 } from "../../server/storage/postgres/ai-experience-admission-migration.ts";
import { createPostgresExperiencePolicyRepository } from "../../server/storage/postgres/ai-experience-policy-repository.ts";
import { readExperienceAvailability } from "../../server/storage/postgres/ai-experience-runtime.ts";
import { applyMigration0149, captureMigration0149Plan, planMigration0149, type Migration0149Plan } from "../../ops/launch-readiness-20261111/migration0149.ts";
import { runMigration0149Cli } from "../../ops/launch-readiness-20261111/migration0149-cli.ts";
import { applyDaily30, digest, planDaily30, TARGET_DATABASE } from "../../ops/launch-readiness-20261111/daily30.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const connection = process.env.MIGRATION0149_TEST_DATABASE_URL;
const allowed = "postgresql://migration0149_test:synthetic_only@127.0.0.1:56450/migration0149_test";
if (connection !== undefined && connection !== allowed) throw Error("ISOLATED_MIGRATION0149_DATABASE_REQUIRED");
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
describe.skipIf(!connection).sequential("bounded actual 0148 to 0149 migration", () => {
  let admin: Database, db: Database, url: string;
  const template = `migration0149_template_${randomUUID().replaceAll("-", "")}`, fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: allowed });
    if ((await admin.query("select 1 from pg_database where datname=$1", [TARGET_DATABASE])).rows.length) throw Error("MIGRATION0149_TEST_TARGET_ALREADY_EXISTS");
    await admin.query(`create database ${template}`);
    const u = new URL(allowed); u.pathname = `/${template}`;
    const source = createPostgresDatabase({ connectionString: u.toString() });
    try {
      for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
        await source.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
      await applyPostgresMigrations(source, designerOrderIntentsMigrations);
      await installDesignerGenerationSchema(source); await installCreativeMaterialSchema(source); await installOutputReviewSchema(source);
      await applyPostgresMigrations(source, displayAccountErasureMigrations);
    } finally { await source.close(); }
    u.pathname = `/${TARGET_DATABASE}`; url = u.toString();
  }, 60000);
  beforeEach(async () => { await admin.query(`create database ${TARGET_DATABASE} template ${template}`); db = createPostgresDatabase({ connectionString: url }); });
  afterEach(async () => { for (const h of fixtures.splice(0)) await h.close(); await db?.close(); await admin?.query(`drop database if exists ${TARGET_DATABASE} with (force)`); });
  afterAll(async () => { if (admin) { await admin.query(`drop database if exists ${template} with (force)`); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); } });
  const plan = () => planMigration0149(db, randomUUID(), "install-missing");
  const reseal = (p: Migration0149Plan): Migration0149Plan => ({ ...p, planSha256: digest(Object.fromEntries(Object.entries(p).filter(([key]) => key !== "planSha256"))) });
  async function body() { return (await db.query("select prosrc body from pg_proc where oid='public.enforce_platform_ai_admission()'::regprocedure")).rows[0]?.body; }
  async function snapshot() {
    return (await db.query(`select jsonb_build_object(
      'ledger',(select jsonb_agg(to_jsonb(m) order by id) from app_schema_migrations m),
      'credits',(select coalesce(jsonb_agg(to_jsonb(c) order by user_id),'[]') from ai_credit_accounts c),
      'jobs',(select coalesce(jsonb_agg(to_jsonb(j)-'billing_failure_policy' order by id),'[]') from ai_generation_jobs j),
      'reservations',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from ai_credit_reservations r),
      'policy',to_regnamespace('ai_experience_policy') is not null,'runtime',to_regnamespace('ai_experience_runtime') is not null,
      'triggers',(select jsonb_agg(jsonb_build_object('name',tgname,'enabled',tgenabled,'definition',pg_get_triggerdef(oid,false)) order by tgname) from pg_trigger
        where tgname in ('platform_ai_admission_guard','experience_settlement','experience_purchase','experience_account_erasure')),
      'functions',(select jsonb_agg(jsonb_build_object('name',p.proname,'source',p.prosrc) order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
         and p.proname in ('enforce_platform_ai_admission','settle_agent_app_termination','settle_agent_app_failure','guard_agent_app_failure'))) snapshot`)).rows[0]?.snapshot as Record<string, unknown>;
  }
  async function setup(credits = 10) {
    const h = await agentAppFixture(db); fixtures.push(h);
    await db.query("update ai_credit_accounts set available_credits=$2 where user_id=$1", [h.userId, credits]); return h;
  }
  async function actor() {
    const id = randomUUID();
    await db.query("insert into profiles(id,identity_issuer,identity_subject,display_name,account_domain) values($1::uuid,'https://synthetic.invalid',$1::text,'Synthetic operator','platform')", [id]);
    await db.query("insert into management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1::uuid,'platform','https://synthetic.invalid',$1::text,'Synthetic operator')", [id]);
    await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'super_admin','active',$1,'Synthetic isolated role')", [id]); return id;
  }
  async function policyBeforeRuntime(id: string) {
    await installExperiencePolicySchema(db);
    const repository = createPostgresExperiencePolicyRepository(db);
    await repository.execute(id, { action: "save_draft", expectedRevision: 0, idempotencyKey: randomUUID(), reason: "合成原有政策保持",
      policy: { daily: { total: 9 }, reset: { hour: 0, timezone: "Asia/Shanghai" }, protection: { concurrent: 1, requestsPerMinute: 60, cooldownSeconds: 0 },
        purchase: { enabled: false, minimumPaidFen: 10000, creation: 0, display: 0, monthlyOrderCap: 1, expiresDays: 30 } } });
    await repository.execute(id, { action: "publish", expectedRevision: 1, idempotencyKey: randomUUID(), reason: "合成原有政策保持", effectiveAt: null });
  }
  it("requires explicit missing installation, preserves a completed old paid job and adds only 0149", async () => {
    const h = await setup(), input = h.createInput();
    const response = await h.request("/api/ai/agent-tasks/creative", input); expect(response.status, JSON.stringify(await response.json())).toBe(202);
    await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed");
    await db.query("update ai_credit_accounts set cycle_ends_at=now()-interval '1 day' where user_id=$1", [h.userId]);
    const before = await snapshot();
    await expect(planMigration0149(db, randomUUID(), "require-installed")).rejects.toMatchObject({ code: "MIGRATION0149_EXPLICIT_INSTALL_REQUIRED" });
    expect(await snapshot()).toEqual(before);
    const prepared = await plan(); expect(prepared.baseline).toMatchObject({ policyInstalled: false, runtimeInstalled: false });
    const result = await applyMigration0149(db, prepared), after = await snapshot();
    expect(result).toMatchObject({ status: "migration0149-applied", operationOwnershipProven: false, installed: { policy: true, runtime: true }, migrationsApplied: ["0149_ai_experience_admission"] });
    for (const key of ["credits", "jobs", "reservations"]) expect(after[key]).toEqual(before[key]);
    expect((after.ledger as unknown[]).slice(0, -1)).toEqual(before.ledger);
    expect((await db.query("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') digest from pg_proc where oid='public.enforce_platform_ai_admission()'::regprocedure")).rows[0]?.digest).toBe(aiExperienceAdmissionFunctionSha256);
    expect((await db.query("select revision,draft from ai_experience_policy.state")).rows).toEqual([{ revision: 0, draft: null }]);
    expect((await db.query("select count(*)::int n from ai_experience_policy.releases")).rows[0]?.n).toBe(0);
    await db.run(tx => verifyOutputReviewSchema(tx));
  });
  it("accepts existing runtime rewrite on exact 0148 without changing its policy or prior usage", async () => {
    const id = await actor(); await policyBeforeRuntime(id); const oldAdmission = await body(); await installExperienceRuntime(db);
    expect(await body()).toBe(oldAdmission);
    const h = await setup();
    await db.query("insert into ai_experience_runtime.cycles(user_id,starts_at,ends_at) values($1,now()-interval '1 hour',now()+interval '23 hours')", [h.userId]);
    const before = await createPostgresExperiencePolicyRepository(db).read(), cycles = (await db.query("select * from ai_experience_runtime.cycles")).rows;
    const prepared = await planMigration0149(db, randomUUID(), "require-installed");
    expect(prepared.baseline).toMatchObject({ policyInstalled: true, runtimeInstalled: true });
    expect(await applyMigration0149(db, prepared)).toMatchObject({ installed: { policy: false, runtime: false } });
    const after = await createPostgresExperiencePolicyRepository(db).read(); expect(after.current).toEqual(before.current); expect(after.revision).toBe(before.revision);
    expect((await db.query("select * from ai_experience_runtime.cycles")).rows).toEqual(cycles);
  });
  it.each(["checksum", "missing", "extra"])("refuses %s ledger corruption without side effects", async mode => {
    const prepared = await plan();
    if (mode === "checksum") await db.query("update app_schema_migrations set checksum=repeat('0',64) where id='0148_display_payload_erasure_candidate'");
    if (mode === "missing") await db.query("delete from app_schema_migrations where id='0148_display_payload_erasure_candidate'");
    if (mode === "extra") await db.query("insert into app_schema_migrations(id,checksum) values('9999_synthetic_extra',repeat('0',64))");
    const before = await snapshot(); await expect(plan()).rejects.toMatchObject({ code: "MIGRATION0149_EXACT_0148_REQUIRED" });
    await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_EXACT_0148_REQUIRED" }); expect(await snapshot()).toEqual(before);
  });
  it("refuses missing/changed admission and disabled trigger", async () => {
    const prepared = await plan();
    const definition = String((await db.query("select pg_get_functiondef('public.enforce_platform_ai_admission()'::regprocedure) source")).rows[0]?.source);
    await db.query(definition.replace("AI_DAILY_QUOTA_EXCEEDED", "SYNTHETIC_CHANGED_GUARD"));
    const before = await snapshot(); await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_ADMISSION_CHANGED" }); expect(await snapshot()).toEqual(before);
    await db.query(definition); await db.query("alter table ai_generation_jobs disable trigger platform_ai_admission_guard");
    await expect(plan()).rejects.toMatchObject({ code: "MIGRATION0149_ADMISSION_TRIGGER_REQUIRED" });
  });
  it.each(["version", "body", "trigger"])("refuses installed runtime %s drift instead of treating a version row as sufficient", async mode => {
    await installExperiencePolicySchema(db); await installExperienceRuntime(db);
    if (mode === "version") await db.query("update ai_experience_runtime.schema_version set checksum=repeat('0',64)");
    if (mode === "body") {
      const definition = String((await db.query("select pg_get_functiondef('ai_experience_runtime.sponsored(uuid,integer)'::regprocedure) source")).rows[0]?.source);
      await db.query(definition.replace("source<>'credits'", "source='credits'"));
    }
    if (mode === "trigger") await db.query("alter table ai_credit_reservations disable trigger experience_settlement");
    const before = await snapshot(); await expect(plan()).rejects.toThrow(mode === "version" ? "EXPERIENCE_RUNTIME_SCHEMA_MISMATCH" : mode === "body" ? "MIGRATION0149_RUNTIME_FUNCTION_CHANGED" : "MIGRATION0149_RUNTIME_TRIGGER_INVALID"); expect(await snapshot()).toEqual(before);
  });
  const triggerCases = [
    { table: "ai_credit_reservations", trigger: "experience_settlement", fn: "settle", column: "status", wrongColumn: "credits", when: "OLD.status='reserved' AND NEW.status IN ('charged','released')" },
    { table: "orders", trigger: "experience_purchase", fn: "purchase_completed", column: "status", wrongColumn: "total", when: "" },
    { table: "profiles", trigger: "experience_account_erasure", fn: "erase_account", column: "account_status", wrongColumn: "display_name", when: "NEW.account_status='deleted' AND OLD.account_status IS DISTINCT FROM NEW.account_status" },
  ].flatMap(t => (t.when ? ["event", "column", "missing-when", "changed-when"] : ["event", "column", "added-when"]).map(mode => ({ ...t, mode })));
  it.each(triggerCases)("refuses $trigger $mode changes in plan, apply and reconciliation", async t => {
    await installExperiencePolicySchema(db); await installExperienceRuntime(db); const prepared = await plan();
    const original = String((await db.query("select pg_get_triggerdef(oid,false) definition from pg_trigger where tgrelid=to_regclass($1) and tgname=$2", [`public.${t.table}`, t.trigger])).rows[0]?.definition);
    const event = t.mode === "event" ? "INSERT" : `UPDATE OF ${t.mode === "column" ? t.wrongColumn : t.column}`;
    const when = ["event", "missing-when"].includes(t.mode) ? "" : ["changed-when", "added-when"].includes(t.mode) ? "WHEN (false)" : t.when ? `WHEN (${t.when})` : "";
    const tamper = async () => {
      await db.query(`drop trigger ${t.trigger} on public.${t.table}`);
      await db.query(`create trigger ${t.trigger} after ${event} on public.${t.table} for each row ${when} execute function ai_experience_runtime.${t.fn}()`);
    };
    await tamper(); const before = await snapshot();
    await expect(plan()).rejects.toMatchObject({ code: "MIGRATION0149_RUNTIME_TRIGGER_INVALID" });
    await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_RUNTIME_TRIGGER_INVALID" }); expect(await snapshot()).toEqual(before);
    await db.query(`drop trigger ${t.trigger} on public.${t.table}`); await db.query(original); await applyMigration0149(db, prepared);
    await tamper(); const final = await snapshot();
    await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_RUNTIME_TRIGGER_INVALID" }); expect(await snapshot()).toEqual(final);
  });
  it("refuses the admission trigger with the right event and column but WHEN(false)", async () => {
    const prepared = await plan();
    await db.query("drop trigger platform_ai_admission_guard on ai_generation_jobs");
    await db.query("create trigger platform_ai_admission_guard before insert or update of status on ai_generation_jobs for each row when(false) execute function enforce_platform_ai_admission()");
    const before = await snapshot(); await expect(plan()).rejects.toMatchObject({ code: "MIGRATION0149_ADMISSION_TRIGGER_REQUIRED" });
    await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_ADMISSION_TRIGGER_REQUIRED" }); expect(await snapshot()).toEqual(before);
  });
  it("refuses changed policy revision or installation after plan instead of overwriting it", async () => {
    const id = await actor(); await policyBeforeRuntime(id); const prepared = await plan();
    await db.query("update ai_experience_policy.state set revision=revision+1");
    const before = await snapshot(); await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_PLAN_STALE" }); expect(await snapshot()).toEqual(before);
    const later = await plan(); await installExperienceRuntime(db);
    await expect(applyMigration0149(db, later)).rejects.toMatchObject({ code: "MIGRATION0149_PLAN_STALE" });
  });
  it("refuses a running job and returns no schema changes", async () => {
    const prepared = await plan(), h = await setup();
    const response = await h.request("/api/ai/agent-tasks/creative", h.createInput()); expect(response.status, JSON.stringify(await response.json())).toBe(202);
    const before = await snapshot(); await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_ACTIVE_TASKS" }); expect(await snapshot()).toEqual(before);
  });
  it("rolls back installation, new guard and ledger when final ledger insertion fails", async () => {
    const prepared = await plan(), before = await snapshot();
    await db.query("create function reject_synthetic0149() returns trigger language plpgsql as $$begin if NEW.id='0149_ai_experience_admission' then raise exception 'SYNTHETIC_MIGRATION_FAILURE'; end if; return NEW; end$$");
    await db.query("create trigger synthetic0149_failure before insert on app_schema_migrations for each row execute function reject_synthetic0149()");
    await expect(applyMigration0149(db, prepared)).rejects.toThrow("SYNTHETIC_MIGRATION_FAILURE"); expect(await snapshot()).toEqual(before);
    await db.query("drop trigger synthetic0149_failure on app_schema_migrations"); await db.query("drop function reject_synthetic0149()");
    expect((await applyMigration0149(db, prepared)).status).toBe("migration0149-applied");
  });
  it("serializes concurrent requests and reconciles exact ledger without claiming operation ownership or resetting later policy", async () => {
    const prepared = await plan(), results = await Promise.all([applyMigration0149(db, prepared), applyMigration0149(db, prepared)]);
    expect(results.map(r => r.status).sort()).toEqual(["migration0149-applied", "migration0149-reconciled"]);
    const id = await actor(); await applyDaily30(db, await planDaily30(db, id, randomUUID(), "合成并发迁移后的政策"));
    const before = await createPostgresExperiencePolicyRepository(db).read();
    const differentOperation = reseal({ ...prepared, operationId: randomUUID() });
    expect(await applyMigration0149(db, differentOperation)).toMatchObject({ status: "migration0149-reconciled", operationOwnershipProven: false, migrationsApplied: [] });
    const after = await createPostgresExperiencePolicyRepository(db).read(); expect(after.current).toEqual(before.current); expect(after.revision).toBe(before.revision);
  });
  it("rejects invalid/forged plan, another DB identity and a false final migration state", async () => {
    const prepared = await plan();
    expect(() => captureMigration0149Plan({ ...prepared, unknown: true })).toThrow();
    expect(() => captureMigration0149Plan({ ...prepared, operationId: randomUUID() })).toThrow("MIGRATION0149_PLAN_DIGEST_MISMATCH");
    await expect(planMigration0149(admin, randomUUID(), "install-missing")).rejects.toMatchObject({ code: "MIGRATION0149_DATABASE_MISMATCH" });
    await expect(applyMigration0149(db, reseal({ ...prepared, identity: { ...prepared.identity, oid: prepared.identity.oid + 1 } }))).rejects.toMatchObject({ code: "MIGRATION0149_DATABASE_IDENTITY_CHANGED" });
    await db.query("insert into app_schema_migrations(id,checksum) values('0149_ai_experience_admission',$1)", [prepared.migrationChecksum]);
    const before = await snapshot(); await expect(applyMigration0149(db, prepared)).rejects.toMatchObject({ code: "MIGRATION0149_ADMISSION_CHANGED" }); expect(await snapshot()).toEqual(before);
  });
  it("uses generated CLI plan, refuses duplicate JSON keys and reconciles the raw saved plan", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ido-migration0149-test-")), file = join(dir, "plan.json"), script = "ops/launch-readiness-20261111/migration0149-cli.ts";
    const env = { ...process.env, DATABASE_URL: url };
    try {
      const prepared = JSON.parse(execFileSync(process.execPath, [script, "plan", "--operation", randomUUID(), "--installation", "install-missing", "--out", file], { env, encoding: "utf8" }));
      expect(prepared.status).toBe("migration0149-plan-created-not-applied");
      const raw = await readFile(file, "utf8");
      await writeFile(file, raw.replace("{", '{"operationId":"00000000-0000-0000-0000-000000000000",'));
      try { execFileSync(process.execPath, [script, "apply", "--plan", file], { env, encoding: "utf8", stdio: "pipe" }); throw Error("CLI_ACCEPTED_DUPLICATE_KEY"); }
      catch (error) { expect(String((error as { stderr?: unknown }).stderr)).toContain("MIGRATION0149_PLAN_FILE_CHANGED"); }
      await writeFile(file, raw);
      const result = JSON.parse(execFileSync(process.execPath, [script, "apply", "--plan", file], { env, encoding: "utf8" })); expect(result.status).toBe("migration0149-applied");
      expect(JSON.parse(execFileSync(process.execPath, [script, "apply", "--plan", file], { env, encoding: "utf8" })).status).toBe("migration0149-reconciled");
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 30000);
  it.each(["lost-commit-ack", "cleanup-failed", "definite-refusal"])("CLI reports $0 without contradicting the actual transaction", async mode => {
    const prepared = await plan(), folder = await mkdtemp(join(tmpdir(), "ido-migration0149-outcome-")), file = join(folder, "plan.json");
    await writeFile(file, JSON.stringify(prepared, null, 2) + "\n");
    if (mode === "definite-refusal") await db.query("update app_schema_migrations set checksum=repeat('0',64) where id='0148_display_payload_erasure_candidate'");
    const stdout: string[] = [], stderr: string[] = [];
    const wrapped: Database = {
      query: (sql, args) => db.query(sql, args), health: () => db.health(),
      async run(operation) { const result = await db.run(operation); if (mode === "lost-commit-ack") throw Object.assign(Error("synthetic receipt lost"), { code: "ECONNRESET" }); return result; },
      async close() { if (mode === "cleanup-failed") throw Object.assign(Error("synthetic cleanup failed"), { code: "EIO" }); },
    };
    try {
      const code = await runMigration0149Cli(["apply", "--plan", file], { environment: { ...process.env, DATABASE_URL: url }, createDatabase: () => wrapped, stdout: text => stdout.push(text), stderr: text => stderr.push(text) });
      expect(stdout.length + stderr.length).toBe(1);
      const result = JSON.parse((stdout[0] ?? stderr[0])!);
      expect(result).toMatchObject({ operationId: prepared.operationId, planSha256: prepared.planSha256 });
      if (mode === "lost-commit-ack") { expect(code).toBe(1); expect(result).toMatchObject({ status: "migration0149-outcome-unknown", code: "ECONNRESET" }); expect(stdout).toEqual([]); }
      if (mode === "cleanup-failed") { expect(code).toBe(2); expect(result).toMatchObject({ status: "migration0149-applied", cleanup: { status: "migration0149-cleanup-failed", code: "EIO" } }); expect(stderr).toEqual([]); }
      if (mode === "definite-refusal") { expect(code).toBe(1); expect(result).toMatchObject({ status: "migration0149-refused", code: "MIGRATION0149_EXACT_0148_REQUIRED" }); expect(stdout).toEqual([]); }
      expect((await db.query("select count(*)::int n from app_schema_migrations where id='0149_ai_experience_admission'")).rows[0]?.n).toBe(mode === "definite-refusal" ? 0 : 1);
      expect(JSON.stringify(result)).not.toContain("synthetic_only");
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
  it("upgrades old 20-limit/expired-credit data, then the separate daily30 tool admits 30 actual tasks and refuses 31", async () => {
    const id = await actor(); await policyBeforeRuntime(id); const h = await setup(0);
    await db.query("update ai_credit_accounts set cycle_ends_at=now()-interval '1 day',daily_limit=20 where user_id=$1", [h.userId]);
    const original = (await db.query("select * from ai_credit_accounts where user_id=$1", [h.userId])).rows;
    const result = await applyMigration0149(db, await plan()); expect(result.status).toBe("migration0149-applied");
    expect((await db.query("select * from ai_credit_accounts where user_id=$1", [h.userId])).rows).toEqual(original);
    const publication = await applyDaily30(db, await planDaily30(db, id, randomUUID(), "合成实际30次受理验证")); expect(publication.receipt.policy.daily.total).toBe(30);
    let last: Awaited<ReturnType<ReturnType<Harness["runtime"]>["service"]["get"]>> | undefined;
    for (let n = 0; n < 29; n++) {
      const input = h.createInput(), response = await h.request("/api/ai/agent-tasks/creative", input);
      expect(response.status, JSON.stringify(await response.json())).toBe(202); await h.due(); await h.runtime().scheduler.runOnce();
      last = await h.runtime().service.get(h.userId, input.idempotencyKey); expect(last.state).toBe("completed");
    }
    const confirmation = await h.runtime().service.confirm(h.userId, last!.id, { ...last!.design!, idempotencyKey: randomUUID() });
    const response = await h.request("/api/ai/agent-tasks/display", { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion,
      input: { projectId: h.projectId, modelId: randomUUID(), selection: { confirmationId: confirmation.confirmationId, sourceTaskId: last!.design!.taskId,
        sourceTaskVersion: last!.design!.taskVersion, identityFingerprintSha256: last!.design!.identitySha256, outputs: ["model_display", "scene"], scene: "snow" } } });
    expect(response.status, JSON.stringify(await response.json())).toBe(202); await h.due(); await h.runtime().scheduler.runOnce();
    expect(await readExperienceAvailability(db, h.userId, "product")).toMatchObject({ dailyLimit: 30, dailyRemaining: 0 });
    expect((await h.request("/api/ai/agent-tasks/creative", h.createInput())).status).toBe(429);
    expect(await h.credit()).toMatchObject({ available_credits: 0, reserved_credits: 0, lifetime_charged_credits: 0 });
    expect((await db.query("select count(*)::int n from ai_experience_runtime.reservations where user_id=$1 and state='consumed'", [h.userId])).rows[0]?.n).toBe(30);
  }, 60000);
});
