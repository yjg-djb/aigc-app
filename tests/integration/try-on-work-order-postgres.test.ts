import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
// Windows may reserve 56437; both accepted endpoints remain fixed loopback-only synthetic databases.
if (url !== undefined && !["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
  "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(url)) throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
type Fixture = Awaited<ReturnType<typeof agentAppFixture>>;

describe.skipIf(!url).sequential("recent completed works and stable source pagination", () => {
  let database: Database, admin: Database;
  const name = `try_on_order_${randomUUID().replaceAll("-", "")}`, fixtures: Fixture[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => {
    for (const h of fixtures) await h.close();
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });
  async function setup() {
    const h = await agentAppFixture(database); fixtures.push(h);
    const original = h.creative.createTask.getMockImplementation()!;
    h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await original(user, input);
      const result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      result.creative_agent.design_brief.product_type = "shirt"; return task;
    });
    const prefix = randomUUID().slice(0, 24), sources = createPostgresTryOnSourceRepository(database);
    async function work(index: number) {
      const id = prefix + index.toString(16).padStart(12, "0"), body = { ...h.createInput(), idempotencyKey: id };
      await h.runtime().service.create(h.userId, "creative", body); await h.runtime().scheduler.runOnce();
      expect((await h.runtime().service.get(h.userId, id)).state).toBe("completed");
      // Seed historical library dates; leave the real daily admission guard and ledger intact.
      await database.query("update ai_generation_jobs set created_at=created_at-interval '7 days',completed_at=completed_at-interval '7 days' where id=$1::uuid", [id]);
      return id;
    }
    return { h, sources, work, list: (after?: string) => sources.list(h.userId, "work", after) };
  }
  it("orders by completion time with microsecond precision, preserving source identity and the public shape", async () => {
    const x = await setup(), createdFirst = await x.work(2), createdLater = await x.work(1);
    // Older creation can finish last. Both completion times share one JS millisecond.
    await database.query(`update ai_generation_jobs set completed_at=case when id=$1::uuid
      then '2026-01-01T00:00:00.123456Z'::timestamptz else '2026-01-01T00:00:00.123455Z'::timestamptz end
      where user_id=$2::uuid`, [createdFirst, x.h.userId]);
    const source = await x.sources.inspect(x.h.userId, "work", createdFirst), before = await x.h.credit(), calls = x.h.creative.createTask.mock.calls.length;
    const first = await x.list();
    expect(first.items.map(item => item.id)).toEqual([createdFirst, createdLater]);
    expect((await x.list(createdFirst)).items.map(item => item.id)).toEqual([createdLater]);
    expect(first.items[0]).toMatchObject({ garmentKey: source.garmentKey, contentPath: source.contentPath, source: "work" });
    expect(JSON.stringify(first)).not.toMatch(/completed_at|sort_time|https:|objectKey|sha256|snapshotJson/u);
    expect(await x.h.credit()).toEqual(before); expect(x.h.creative.createTask).toHaveBeenCalledTimes(calls); expect(x.h.display.createTask).not.toHaveBeenCalled();
  });
  it("uses descending IDs only to break equal completion times, including the continuation boundary", async () => {
    const x = await setup(), a = await x.work(1), b = await x.work(2), c = await x.work(3);
    await database.query("update ai_generation_jobs set completed_at='2026-01-01T00:00:00.123456Z' where user_id=$1::uuid", [x.h.userId]);
    expect((await x.list()).items.map(item => item.id)).toEqual([c, b, a]);
    expect((await x.list(b)).items.map(item => item.id)).toEqual([a]);
    expect((await x.list(a))).toEqual({ items: [], nextAfter: null });
  });
  it("pages beyond 50 tied works without omissions or duplicates when a new work arrives between pages", async () => {
    const x = await setup(), ids: string[] = [];
    for (let index = 1; index <= 53; index++) ids.push(await x.work(index));
    await database.query("update ai_generation_jobs set completed_at='2026-01-01T00:00:00.123456Z' where user_id=$1::uuid", [x.h.userId]);
    const expected = [...ids].reverse(), first = await x.list();
    expect(first.items.map(item => item.id)).toEqual(expected.slice(0, 50));
    expect(first.nextAfter).toBe(expected[49]);
    const inserted = await x.work(0), second = await x.list(first.nextAfter!);
    expect(second.items.map(item => item.id)).toEqual(expected.slice(50)); expect(second.nextAfter).toBeNull();
    expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(53);
    expect((await x.list()).items[0]!.id).toBe(inserted);
  }, 30000);
  it("continues past an entirely revoked first page using its original scanned boundary", async () => {
    const x = await setup(), ids: string[] = [];
    for (let index = 1; index <= 52; index++) ids.push(await x.work(index));
    await database.query("update ai_generation_jobs set completed_at='2026-01-01T00:00:00.123456Z' where user_id=$1::uuid", [x.h.userId]);
    const expected = [...ids].reverse();
    for (const id of expected.slice(0, 50)) expect((await x.h.request(`/api/ai/private-results/${id}`, undefined, x.h.userId, "DELETE")).status).toBe(204);
    const first = await x.list(); expect(first).toEqual({ items: [], nextAfter: expected[49] });
    expect((await x.list(first.nextAfter!)).items.map(item => item.id)).toEqual(expected.slice(50));
    await expect(x.sources.inspect(x.h.userId, "work", first.nextAfter!)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
  }, 30000);
  it("rejects absent, foreign and unfinished cursor jobs before returning source data", async () => {
    const x = await setup(), id = await x.work(1), pending = x.h.createInput();
    await x.h.runtime().service.create(x.h.userId, "creative", pending);
    for (const cursor of [randomUUID(), pending.idempotencyKey]) await expect(x.list(cursor)).rejects.toMatchObject({ code: "AI_TRY_ON_CURSOR_UNAVAILABLE" });
    await expect(x.sources.list(x.h.foreign, "work", id)).rejects.toMatchObject({ code: "AI_TRY_ON_CURSOR_UNAVAILABLE" });
    expect((await x.list()).items.map(item => item.id)).toEqual([id]);
  });
});
