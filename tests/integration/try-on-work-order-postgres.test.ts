// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { tryOnAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { createTryOnRoutes } from "../../server/api/routes/try-on-routes.ts";
import { sendError } from "../../server/api/http.mjs";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAgentAppClient } from "../../apps/mobile/src/shared/ai/agentClient/client.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
// Windows may reserve 56437; both accepted endpoints remain fixed loopback-only synthetic databases.
if (url !== undefined && !["postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app",
  "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app"].includes(url)) throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
type Fixture = Awaited<ReturnType<typeof agentAppFixture>>;

describe.skipIf(!url).sequential("recent completed works and stable source pagination", () => {
  let database: Database, admin: Database;
  const name = `try_on_order_${randomUUID().replaceAll("-", "")}`, fixtures: Fixture[] = [], closeHttp: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(database, tryOnAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => {
    for (const close of closeHttp) await close();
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
    // Exercise the published HTTP route and the same strict decoder used by the mobile screen.
    const unused = async (): Promise<never> => { throw Error("UNEXPECTED_MEDIA_OPERATION"); };
    const route = createTryOnRoutes({ authenticate: h.runtimeOptions().authenticate, service: { sources,
      media: { readSource: unused }, sourceGrants: { readGrant: unused }, personal: {
        readGrant: unused, begin: unused, status: unused, readAuthorized: unused, upload: unused, complete: unused, revoke: unused,
      } } });
    const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://127.0.0.1") }).then(handled => {
      if (!handled) { res.statusCode = 404; res.end(); }
    }).catch(error => sendError(res, error)); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    closeHttp.push(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
    const transport = createMobileApiClient({ configuration: { status: "configured", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 5000 },
      metadata: { platform: "ios", version: "integration" }, sessionProvider: {
        readAccessSession: async () => ({ accessToken: h.userId, sessionBinding: h.userId }), recoverAccessSession: async () => null,
      } });
    const client = createAgentAppClient({ accountId: h.userId, transport, assertSessionBinding() {} });
    async function work(index: number, confirmed = true) {
      const id = prefix + index.toString(16).padStart(12, "0"), body = { ...h.createInput(), idempotencyKey: id };
      await h.runtime().service.create(h.userId, "creative", body); await h.runtime().scheduler.runOnce();
      const completed = await h.runtime().service.get(h.userId, id);
      expect(completed.state).toBe("completed");
      if (confirmed) expect((await h.request(`/api/ai/agent-tasks/${id}/confirm`, { ...completed.design!, idempotencyKey: id })).status).toBe(200);
      // Seed historical library dates; leave the real daily admission guard and ledger intact.
      await database.query("update ai_generation_jobs set created_at=created_at-interval '7 days',completed_at=completed_at-interval '7 days' where id=$1::uuid", [id]);
      return id;
    }
    return { h, sources, client, work, list: (after?: string) => client.tryOnSources("work", after) };
  }
  it("reads an owned work's category through the authenticated mobile client and new profile route", async () => {
    const x = await setup(), id = await x.work(1), before = await x.h.credit();
    expect(await x.client.displayProductProfile("work", id)).toMatchObject({ version: 1, source: "work", id,
      subject: "person", placement: "apparel", selectionRoute: "try_on", garmentSlot: "top" });
    expect(await x.h.credit()).toEqual(before);
    expect(x.h.display.createTask).not.toHaveBeenCalled();
  });
  it("keeps a reviewed but unconfirmed result out of the work library without hiding its creation preview", async () => {
    const x = await setup(), id = await x.work(1, false), before = await x.h.credit();
    expect((await x.list()).items).toEqual([]);
    expect((await x.h.runtime().service.get(x.h.userId, id)).state).toBe("completed");
    expect((await x.h.request(`/api/ai/private-results/${id}/content`)).status).toBe(200);
    expect((await database.query("select count(*)::int count from ai_design_confirmations where generation_id=$1::uuid", [id])).rows[0]).toEqual({ count: 0 });
    expect(await x.h.credit()).toEqual(before); expect(x.h.display.createTask).not.toHaveBeenCalled();
  });
  it("rejects unconfirmed direct selection and paid admission before creating any reservation", async () => {
    const x = await setup(), id = await x.work(1, false), before = await x.h.credit(), generationId = randomUUID();
    const command = captureAgentAppCommand("display", { idempotencyKey: generationId, expectedPriceVersion: x.h.policies.display.priceVersion,
      input: { projectId: x.h.projectId, mode: "try_on", modelId: randomUUID(), scene: "自然光棚拍", items: [{ source: "work", id, slot: "top" }] } });
    await expect(createPostgresAgentAppTaskRepository(database).admit(x.h.userId, command, x.h.policies.display))
      .rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    await expect(x.client.tryOnSource("work", id)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect((await database.query("select count(*)::int count from ai_credit_reservations where generation_id=$1::uuid", [generationId])).rows[0]).toEqual({ count: 0 });
    expect((await database.query("select count(*)::int count from ai_generation_jobs where id=$1::uuid", [generationId])).rows[0]).toEqual({ count: 0 });
    expect(await x.h.credit()).toEqual(before); expect(x.h.display.createTask).not.toHaveBeenCalled();
  });
  it("lists only the explicitly confirmed version and never duplicates it across confirmation receipts", async () => {
    const x = await setup(), first = await x.work(1, false), later = await x.work(2, false);
    const a = await x.h.runtime().service.get(x.h.userId, first), b = await x.h.runtime().service.get(x.h.userId, later), before = await x.h.credit();
    const confirm = (id: string, design = a.design!, key = first, owner = x.h.userId) => x.h.request(`/api/ai/agent-tasks/${id}/confirm`, { ...design, idempotencyKey: key }, owner);
    expect((await confirm(later)).status).toBe(409);
    expect((await confirm(first, a.design!, first, x.h.foreign)).status).toBe(404);
    expect((await confirm(first)).status).toBe(200);
    expect((await x.list()).items.map(item => item.id)).toEqual([first]);
    const selected = await x.client.tryOnSource("work", first);
    expect(selected.id).toBe(first); expect((await x.sources.inspect(x.h.userId, "work", first)).snapshotJson).toContain(a.design!.taskId);
    expect(await (await confirm(first)).json()).toMatchObject({ replayed: true });
    expect((await confirm(first, a.design!, randomUUID())).status).toBe(200);
    expect((await x.list()).items.map(item => item.id)).toEqual([first]);
    await expect(x.client.tryOnSource("work", later)).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect((await confirm(later, b.design!, later)).status).toBe(200);
    expect((await x.list()).items.map(item => item.id)).toEqual([later, first]);
    expect(await x.h.credit()).toEqual(before); expect(x.h.display.createTask).not.toHaveBeenCalled();
  });
  it("does not let over 50 unconfirmed generations consume saved-work pages or become cursors", async () => {
    const x = await setup(), saved = await x.work(1), drafts: string[] = [];
    for (let index = 2; index <= 53; index++) drafts.push(await x.work(index, false));
    expect((await x.list())).toMatchObject({ items: [{ id: saved }], nextAfter: null });
    expect((await x.list()).items).toHaveLength(1);
    await expect(x.list(drafts[0])).rejects.toMatchObject({ code: "AI_TRY_ON_CURSOR_UNAVAILABLE" });
    expect(await x.list(saved)).toEqual({ items: [], nextAfter: null });
  }, 30000);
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
  it("keeps completion order with non-monotonic UUIDs and resolves the exact selected work", async () => {
    const x = await setup(), a = await x.work(1), b = await x.work(2), c = await x.work(3);
    await database.query(`update ai_generation_jobs set completed_at=case when id=$1::uuid then '2026-01-01T00:00:03Z'::timestamptz
      when id=$2::uuid then '2026-01-01T00:00:02Z'::timestamptz else '2026-01-01T00:00:01Z'::timestamptz end where user_id=$3::uuid`, [b, a, x.h.userId]);
    const before = await x.h.credit();
    expect((await x.list()).items.map(item => item.id)).toEqual([b, a, c]);
    expect((await x.list(a)).items.map(item => item.id)).toEqual([c]);
    const selected = await x.client.tryOnSource("work", a), authoritative = await x.sources.inspect(x.h.userId, "work", a);
    expect(selected).toMatchObject({ id: a, garmentKey: authoritative.garmentKey, contentPath: authoritative.contentPath });
    expect((await x.h.request(`/api/ai/private-results/${selected.id}/content`)).status).toBe(200);
    expect(await x.h.credit()).toEqual(before); expect(x.h.display.createTask).not.toHaveBeenCalled();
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
