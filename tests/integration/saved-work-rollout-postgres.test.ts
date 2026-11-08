// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installSavedWorkRetentionSchema, savedWorkReadTable, verifySavedWorkRetentionSchema, SAVED_WORK_EXPIRY }
  from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPrivateResultService } from "../../server/orchestration/ai-private-result-service.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
const container = process.env.SAVED_WORK_REHEARSAL_CONTAINER;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
// Real pg_dump/pg_restore through docker exec in several tests: I/O-bound, often over the 5s default.
describe.skipIf(!url).sequential("saved-work maintenance readiness and real backup restoration", { timeout: 30000 }, () => {
  let admin: Database, db: Database, baseline: Buffer, protectedDump: Buffer, h: Harness;
  const databases: string[] = [], clients: Database[] = [];
  let saved: string, deleted: string, temporary: string, beforeRows: string, beforeCatalog: string;
  const rootName = "saved_release_" + randomUUID().replaceAll("-", "");
  function localContainer() {
    if (!/^[a-f0-9]{64}$/.test(container ?? "")) throw Error("LOCAL_REHEARSAL_CONTAINER_REQUIRED");
    const state = JSON.parse(execFileSync("docker", ["inspect", container!], { encoding: "utf8", timeout: 10000 }))[0];
    expect(state.Id).toBe(container);
    expect(state.Config.Labels["io.ido.task"]).toBe("saved-work-rollout-20261002");
    expect(state.Image).toBe("sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94");
    expect(state.State.Running).toBe(true);
    expect(state.HostConfig.PortBindings["5432/tcp"]).toEqual([{ HostIp: "127.0.0.1", HostPort: "25437" }]);
  }
  function invoke(args: string[], input?: Buffer) {
    localContainer();
    return execFileSync("docker", ["exec", "-i", container!, ...args],
      { input, timeout: 30000, maxBuffer: 32 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
  }
  async function create(name: string) {
    if (!/^saved_(?:release|restore)_[a-f0-9]{32}$/.test(name)) throw Error("FIXTURE_NAME_REQUIRED");
    await admin.query("create database " + name); databases.push(name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    const target = createPostgresDatabase({ connectionString: connection.toString() }); clients.push(target);
    return target;
  }
  async function restore(dump: Buffer) {
    const name = "saved_restore_" + randomUUID().replaceAll("-", ""), target = await create(name);
    expect((await target.query("select count(*)::int amount from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%'")).rows[0]?.amount).toBe(0);
    invoke(["pg_restore", "--exit-on-error", "--single-transaction", "-U", "agent_app_test", "-d", name], dump);
    return target;
  }
  const dump = () => invoke(["pg_dump", "-U", "agent_app_test", "-d", rootName, "-Fc"]);
  async function snapshot(target: Database) {
    const [records, definitions] = await Promise.all([
      target.query(`select jsonb_build_object(
        'ledger',(select jsonb_agg(to_jsonb(t) order by id) from app_schema_migrations t),
        'jobs',(select jsonb_agg(to_jsonb(t) order by id) from ai_generation_jobs t),
        'confirmations',(select jsonb_agg(to_jsonb(t) order by id) from ai_design_confirmations t),
        'results',(select jsonb_agg(to_jsonb(t) order by generation_id) from ai_private_results t),
        'assets',(select jsonb_agg(to_jsonb(t) order by generation_id) from saved_work.assets t)) data`),
      target.query(`select jsonb_build_object(
        'functions',(select jsonb_agg(pg_get_functiondef(p.oid) order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='saved_work'),
        'triggers',(select jsonb_agg(pg_get_triggerdef(t.oid) order by t.tgname) from pg_trigger t where t.tgname in ('saved_work_asset_guard','saved_work_confirmation')),
        'views',(select jsonb_agg(jsonb_build_object('name',schemaname||'.'||viewname,'definition',definition) order by schemaname,viewname) from pg_views where schemaname='saved_work' or viewname in ('ai_private_cleanup_sources','ai_agent_media_sources'))) data`),
    ]);
    return [records, definitions].map(value => createHash("sha256").update(JSON.stringify(value.rows[0]!.data)).digest("hex"));
  }
  beforeAll(async () => {
    localContainer(); admin = createPostgresDatabase({ connectionString: url! }); db = await create(rootName);
    await db.query(await readFile(new URL("../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", import.meta.url), "utf8"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
  }, 60000);
  afterAll(async () => {
    await h?.close();
    for (const client of clients) await client.close();
    if (admin) { for (const name of databases.reverse()) await admin.query("drop database if exists " + name); await admin.close(); }
  });
  it("takes a real pre-install backup and restores it into a different empty database", async () => {
    baseline = dump(); expect(baseline.subarray(0, 5).toString()).toBe("PGDMP");
    const restored = await restore(baseline);
    expect(await savedWorkReadTable(restored)).toBe("ai_private_results");
    expect((await restored.query("select id,checksum from app_schema_migrations order by id")).rows)
      .toEqual((await db.query("select id,checksum from app_schema_migrations order by id")).rows);
  });
  it("installs and verifies every required preservation hook without rewriting the original ledger", async () => {
    const ledger = (await db.query("select id,checksum from app_schema_migrations order by id")).rows;
    await installSavedWorkRetentionSchema(db);
    await db.run(async tx => { await tx.query("set transaction read only"); await verifySavedWorkRetentionSchema(tx); });
    await installSavedWorkRetentionSchema(db);
    expect((await db.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
  });
  it.each([
    "alter table ai_design_confirmations disable trigger saved_work_confirmation",
    "alter table saved_work.assets disable row level security",
    "drop policy saved_work_owner on saved_work.assets",
    "alter table saved_work.assets drop constraint assets_confirmation_id_fkey",
    "alter view saved_work.private_results reset (security_invoker)",
    "create or replace view public.ai_private_cleanup_sources as select * from saved_work.expiring_cleanup_sources",
    "create or replace function saved_work.retained(id uuid) returns boolean language sql stable as 'select false'",
  ])("refuses incomplete restored structure: %s", async change => {
    await expect(db.run(async tx => { await tx.query(change); await verifySavedWorkRetentionSchema(tx); }))
      .rejects.toThrow();
    await verifySavedWorkRetentionSchema(db); // DDL was rolled back; no repair is silently applied.
  });
  it("preserves active and revoked saved-work records through a real post-install backup", async () => {
    h = await agentAppFixture(db);
    const originalCreate = h.creative.createTask.getMockImplementation()!, originalRead = h.creative.task.getMockImplementation()!;
    const times = new Map<string, string>();
    h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await originalCreate(user, input), updatedAt = new Date(Date.now() - 3600000 + 10000).toISOString();
      times.set(task.taskId, updatedAt); return { ...task, updatedAt };
    });
    h.creative.task.mockImplementation(async id => ({ ...await originalRead(id), updatedAt: times.get(id)! }));
    const tasks = [];
    for (let i = 0; i < 3; i++) {
      const input = h.createInput(); await h.runtime().service.create(h.userId, "creative", input);
      await h.runtime().scheduler.runOnce();
      const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
      expect(task.state).toBe("completed"); tasks.push(task);
    }
    saved = tasks[0]!.id; deleted = tasks[1]!.id; temporary = tasks[2]!.id;
    for (const task of tasks.slice(0, 2)) await h.runtime().service.confirm(h.userId, task.id, { ...task.design!, idempotencyKey: randomUUID() });
    await createPostgresPrivateResultRepository(db).revoke(h.userId, deleted);
    [beforeRows, beforeCatalog] = await snapshot(db) as [string, string];
    protectedDump = dump(); const restored = await restore(protectedDump);
    expect(await snapshot(restored)).toEqual([beforeRows, beforeCatalog]);
    await verifySavedWorkRetentionSchema(restored);
    const remaining = (await db.query<{ seconds: number }>("select greatest(0,extract(epoch from max(expires_at)-clock_timestamp()))::float8 seconds from ai_private_results")).rows[0]!.seconds;
    expect(remaining).toBeLessThan(12);
    await new Promise(resolve => setTimeout(resolve, remaining * 1000 + 80));
    const results = createPostgresPrivateResultRepository(restored), service = createPrivateResultService(results, h.object.storage);
    expect((await results.authorize(h.userId, saved)).expiresAt).toBe(SAVED_WORK_EXPIRY);
    expect((await service.read(h.userId, saved)).bytes.length).toBeGreaterThan(0);
    for (const id of [deleted, temporary]) await expect(service.read(h.userId, id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.read(h.foreign, saved)).rejects.toMatchObject({ statusCode: 404 });
    expect((await restored.query("select generation_id from ai_private_cleanup_sources")).rows.map(row => row.generation_id).sort())
      .toEqual([deleted, temporary].sort());
    expect((await restored.query("select count(*)::int total from saved_work.assets")).rows[0]?.total).toBe(2);
    await service.revoke(h.userId, saved);
    await expect(service.read(h.userId, saved)).rejects.toMatchObject({ statusCode: 404 });
    // Neither restore nor actions on the restored clone change the original live fixture.
    expect(await snapshot(db)).toEqual([beforeRows, beforeCatalog]);
  }, 30000);
  it("can inspect the old backup separately without overwriting newer saved work", async () => {
    const restored = await restore(baseline);
    expect(await savedWorkReadTable(restored)).toBe("ai_private_results");
    expect((await restored.query("select count(*)::int total from ai_design_confirmations")).rows[0]?.total).toBe(0);
    expect(await snapshot(db)).toEqual([beforeRows, beforeCatalog]);
  });
  it("rejects an incomplete backup and leaves the original data unchanged", async () => {
    await expect(restore(protectedDump.subarray(0, 100))).rejects.toThrow();
    expect(await snapshot(db)).toEqual([beforeRows, beforeCatalog]);
  });
});
