// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import type { AgentAppHistoryPage } from "../../server/context/agent-app-task.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("Account Agent history through HTTP and PostgreSQL", () => {
  let admin: Database, database: Database;
  const dbName = `agent_history_${randomUUID().replaceAll("-", "")}`;
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const connection = new URL(url!); connection.pathname = `/${dbName}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, agentAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => {
    for (const fixture of fixtures) await fixture.close();
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); }
  });
  async function setup(equalAdmissionTime = false) {
    // Historical fixtures still pass all admission/reservation/route triggers. Only the
    // insertion clock is fixed to exercise ties and PostgreSQL microsecond precision.
    let stamp = "", admissions = 0; const stamps = new Map<string, string>();
    const clock: Database = equalAdmissionTime ? { query: (sql, parameters) => database.query(sql, parameters),
      health: () => database.health(), close: async () => {}, run: fn => database.run(tx => fn({
      query: (sql, parameters) => {
        if (!sql.includes("clock_timestamp() at)")) return tx.query(sql, parameters);
        if (admissions++ % 4 === 0) stamp = new Date().toISOString().replace("Z", "456Z");
        stamps.set(String(parameters![0]), stamp);
        return tx.query(sql.replace("clock_timestamp() at)", "$9::timestamptz at)"), [...parameters!, stamp]);
      },
    })) } : database;
    const fixture = await agentAppFixture(clock); fixtures.push(fixture); return { ...fixture, stamps };
  }
  async function seed(h: Awaited<ReturnType<typeof setup>>, projectId = h.projectId, actor = h.userId, keepQueued = false) {
    const body = h.createInput(); body.input.projectId = projectId;
    await h.runtime().service.create(actor, "creative", body);
    // Seed the historical day before termination freezes the complete job record.
    await database.query("update ai_generation_jobs set created_at='2026-01-01T00:00:00Z' where id=$1::uuid", [body.idempotencyKey]);
    if (!keepQueued) await h.runtime().service.cancel(actor, body.idempotencyKey, { idempotencyKey: randomUUID() });
    return body.idempotencyKey;
  }
  async function page(h: Awaited<ReturnType<typeof setup>>, query = "", actor: string | null = h.userId): Promise<AgentAppHistoryPage> {
    const response = await h.request(`/api/ai/agent-tasks/history${query}`, undefined, actor);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store"); expect(response.headers.get("pragma")).toBe("no-cache");
    return response.json() as Promise<AgentAppHistoryPage>;
  }
  it("finds every historical task across projects without duplicates at equal microsecond timestamps", async () => {
    const h = await setup(true), secondProject = randomUUID(), ids: string[] = [], scoped: string[] = [];
    for (let i = 0; i < 105; i++) {
      const id = await seed(h, i % 2 ? secondProject : h.projectId, h.userId, i === 0); ids.push(id); if (i % 2 === 0) scoped.push(id);
    }
    const order = (a: string, b: string) => h.stamps.get(b)!.localeCompare(h.stamps.get(a)!) || b.localeCompare(a);
    const pendingId = ids[0]!, before = await h.credit(), ordered = ids.sort(order), first = await page(h);
    expect(h.stamps.get(ordered[49]!)).toBe(h.stamps.get(ordered[50]!));
    expect(first.items.map(task => task.id)).toEqual(ordered.slice(0, 50)); expect(first.nextAfter).toBe(ordered[49]);
    expect(first.items.every(task => ["queued", "cancelled"].includes(task.state) && !task.assets.length)).toBe(true);
    await database.query("update ai_generation_jobs set updated_at=clock_timestamp() where id=$1::uuid", [pendingId]);
    h.restart(); const second = await page(h, `?after=${first.nextAfter}`), third = await page(h, `?after=${second.nextAfter}`);
    expect([...first.items, ...second.items, ...third.items].map(task => task.id)).toEqual(ordered);
    expect(third.nextAfter).toBeNull(); expect(third.items).toHaveLength(5);
    const filtered = await page(h, `?projectId=${h.projectId}`);
    const rest = await page(h, `?projectId=${h.projectId}&after=${filtered.nextAfter}`);
    expect([...filtered.items, ...rest.items].map(task => task.id)).toEqual(scoped.sort(order)); expect(rest.nextAfter).toBeNull();
    expect((await h.runtime().service.list(h.userId, h.projectId)).items).toHaveLength(50);
    expect(await h.credit()).toEqual(before); expect(h.creative.createTask).not.toHaveBeenCalled(); expect(h.display.createTask).not.toHaveBeenCalled();
  }, 60000);
  it("leaves newer admissions on the first page while a reader continues an older page", async () => {
    const h = await setup(), older = await seed(h), anchor = await seed(h), newer = await seed(h);
    const continuation = await page(h, `?after=${anchor}`);
    expect(continuation.items.map(task => task.id)).toEqual([older]);
    expect((await page(h)).items.map(task => task.id)).toEqual([newer, anchor, older]);
    expect((await page(h, `?after=${older}`))).toEqual({ items: [], nextAfter: null });
  });
  it("rejects missing, foreign and wrong-project anchors without leaking account history", async () => {
    const h = await setup(), id = await seed(h), foreignId = await seed(h, h.projectId, h.foreign);
    expect((await page(h, "", h.foreign)).items.map(task => task.id)).toEqual([foreignId]);
    for (const query of [`after=${foreignId}`, `after=${randomUUID()}`, `projectId=${randomUUID()}&after=${id}`]) {
      const response = await h.request(`/api/ai/agent-tasks/history?${query}`);
      expect(response.status).toBe(404); expect((await response.json()).code).toBe("AI_AGENT_HISTORY_CURSOR_UNAVAILABLE");
    }
    expect((await h.request("/api/ai/agent-tasks/history", undefined, null)).status).toBe(401);
    expect(await page(h, `?projectId=${randomUUID()}`)).toEqual({ items: [], nextAfter: null });
    await database.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [h.userId]);
    expect(await page(h)).toEqual({ items: [], nextAfter: null });
    expect((await h.request(`/api/ai/agent-tasks/history?after=${id}`)).status).toBe(404);
  });
  it.each(["after=bad", "after=", "projectId=", "limit=1000", "userId=other", "after=x&after=y", "projectId=x&projectId=y"])("rejects malformed history query %s", async query => {
    const h = await setup(); expect((await h.request(`/api/ai/agent-tasks/history?${query}`)).status).toBe(400);
  });
  it("uses installed account/project indexes and keeps stored admission order immutable", async () => {
    const h = await setup(), id = await seed(h);
    const indexes = await database.query<{ indexname: string }>("select indexname from pg_indexes where tablename='ai_agent_app_tasks' and indexname like 'ai_agent_app_history_%'");
    expect(indexes.rows.map(row => row.indexname).sort()).toEqual(["ai_agent_app_history_account", "ai_agent_app_history_project"]);
    await expect(database.query("update ai_agent_app_tasks set created_at=clock_timestamp() where generation_id=$1::uuid", [id])).rejects.toThrow("AI_AGENT_ROUTE_IMMUTABLE");
    await expect(createPostgresAgentAppTaskRepository(database).history(h.userId, { after: "invalid" })).rejects.toBeDefined();
  });
});
