// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
type Row = { generation_id: string; user_id: string; object_key: string; state: string; binding_valid: boolean; expired: boolean; cleanup_state: string | null };
type Report = { count: number; rows: Row[]; transactionReadOnly: string };
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
describe.skipIf(!url).sequential("saved-work audit query on real isolated PostgreSQL", () => {
  let db: Database, admin: Database, sql: string;
  const name = "object_audit_" + randomUUID().replaceAll("-", ""), fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, tryOnAppRuntimeMigrations);
    sql = await readFile(new URL("../../ops/designer-workspace/saved-work-object-audit.sql", import.meta.url), "utf8");
  }, 60000);
  afterAll(async () => {
    for (const h of fixtures) await h.close();
    await db?.close(); if (admin) { await admin.query("drop database if exists " + name); await admin.close(); }
  });
  async function report() {
    return db.run(async tx => {
      await tx.query("set transaction isolation level repeatable read read only");
      await tx.query("set local statement_timeout='8s'; set local lock_timeout='2s'; set local search_path=pg_catalog,public; set local timezone='UTC'");
      return (await tx.query<{ report: Report }>(sql)).rows[0]!.report;
    });
  }
  async function setup() { const h = await agentAppFixture(db); fixtures.push(h); return h; }
  async function creative(h: Harness) {
    const input = h.createInput(); await h.runtime().service.create(h.userId, "creative", input); await h.runtime().scheduler.runOnce();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey); expect(task.state).toBe("completed"); return task;
  }
  it("returns an empty bounded read-only snapshot without fabricating works", async () => {
    expect(await report()).toMatchObject({ count: 0, rows: [], transactionReadOnly: "on" });
  });
  it("rejects writes under the audit transaction", async () => {
    await expect(db.run(async tx => { await tx.query("set transaction read only"); await tx.query("delete from ai_design_confirmations"); }))
      .rejects.toMatchObject({ code: "25006" });
  });
  it("includes explicitly confirmed originals once and excludes merely generated results", async () => {
    const h = await setup(), first = await creative(h), second = await creative(h);
    expect((await report()).count).toBe(0);
    for (let i = 0; i < 2; i++) await h.runtime().service.confirm(h.userId, first.id, { ...first.design!, idempotencyKey: randomUUID() });
    const result = await report();
    expect(result.count).toBe(1); expect(result.rows.some(row => row.generation_id === second.id)).toBe(false);
    expect(result.rows[0]).toMatchObject({ generation_id: first.id, user_id: h.userId, state: "active",
      binding_valid: true, expired: false, cleanup_state: null });
    const row = (await db.query("select object_key from ai_private_results where generation_id=$1", [first.id])).rows[0];
    expect(result.rows[0]!.object_key).toBe(row!.object_key);
    expect(await report()).toMatchObject({ rows: result.rows });
  });
  it("retains revocation evidence instead of calling a deleted result recoverable", async () => {
    const before = await report(), row = before.rows[0]!;
    await createPostgresPrivateResultRepository(db).revoke(row.user_id, row.generation_id);
    const after = await report(); expect(after.count).toBe(before.count);
    expect(after.rows[0]).toMatchObject({ state: "revoked", generation_id: row.generation_id });
  });
  it("keeps expired confirmed metadata for diagnosis without extending expiry or granting content access", async () => {
    const h = await setup(), originalCreate = h.creative.createTask.getMockImplementation()!;
    const originalRead = h.creative.task.getMockImplementation()!, times = new Map<string, string>();
    h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await originalCreate(user, input);
      const updatedAt = new Date(Date.now() - 3600000 + 6000).toISOString();
      times.set(task.taskId, updatedAt); return { ...task, updatedAt };
    });
    h.creative.task.mockImplementation(async id => ({ ...await originalRead(id), updatedAt: times.get(id)! }));
    const task = await creative(h); await h.runtime().service.confirm(h.userId, task.id, { ...task.design!, idempotencyKey: randomUUID() });
    const original = (await db.query<{ expires_at: Date }>("select expires_at from ai_private_results where generation_id=$1", [task.id])).rows[0]!;
    const remaining = original.expires_at.getTime() - Date.now(); expect(remaining).toBeLessThan(7000);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, remaining) + 80));
    expect((await report()).rows.find(row => row.generation_id === task.id)).toMatchObject({ expired: true, binding_valid: true, state: "active" });
    const after = (await db.query<{ expires_at: Date }>("select expires_at from ai_private_results where generation_id=$1", [task.id])).rows[0]!;
    expect(after.expires_at.toISOString()).toBe(original.expires_at.toISOString());
    await expect(createPostgresPrivateResultRepository(db).authorize(h.userId, task.id)).rejects.toMatchObject({ statusCode: 404 });
  }, 20000); // Waits for the result to expire (~6-7s) on purpose.
});
