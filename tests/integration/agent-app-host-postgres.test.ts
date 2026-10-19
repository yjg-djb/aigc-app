// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Logger } from "../../server/api/observability.ts";
import type { AgentConfirmationTimingEvent } from "../../server/orchestration/agent-confirmation-timing.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { startAgentAppHost, type AgentAppHostResources } from "../../server/candidates/agent-app-host.ts";
import { AGENT_APP_SCHEMA, agentAppRuntimeMigrations, verifyAgentAppSchema } from "../../server/candidates/agent-app-migrations.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { installAiOperationsSchema } from "../../server/storage/postgres/ai-operations-schema.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
type Host = Awaited<ReturnType<typeof startAgentAppHost>>;
const logger = () => ({ info: vi.fn<Logger["info"]>(), warn: vi.fn<Logger["warn"]>(), error: vi.fn<Logger["error"]>() });
function gate() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
describe.skipIf(!url).sequential("Agent App managed candidate host over real PostgreSQL and HTTP", () => {
  let database: Database, admin: Database, connection: string;
  const dbName = `agent_host_${randomUUID().replaceAll("-", "")}`;
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [], hosts: Host[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const parsed = new URL(url!); parsed.pathname = `/${dbName}`; connection = parsed.toString();
    database = createPostgresDatabase({ connectionString: connection }); await applyPostgresMigrations(database, agentAppRuntimeMigrations);
  }, 30000);
  afterEach(async () => { for (const host of hosts.splice(0)) await host.shutdown(); for (const fixture of fixtures.splice(0)) await fixture.close(); });
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  async function setup() {
    const h = await agentAppFixture(database); fixtures.push(h);
    const logs = logger(), closed = vi.fn(), environment = agentAppHostEnvironment(h.policies);
    async function boot(overrides: Partial<AgentAppHostResources> = {}, changes: Record<string, string> = {}) {
      const host = await startAgentAppHost({ environment: { ...environment, ...changes }, logger: logs,
        async openResources() {
          const ownedDatabase = createPostgresDatabase({ connectionString: connection });
          return { ...h.runtimeOptions(), database: ownedDatabase, async preflight() {}, ...overrides,
            async close() { await ownedDatabase.close(); closed(); await overrides.close?.(); },
          };
        },
      }); hosts.push(host); return host;
    }
    return { h, logs, closed, environment, boot };
  }
  async function ready(host: Host) { await expect.poll(() => host.snapshot().status, { timeout: 8000 }).toBe("ready"); }
  it("returns the explicit operational pause through actual HTTP without reserving credits", async()=>{
    await installAiOperationsSchema(database);
    const { h,boot }=await setup(), before=await h.credit();
    await expect(boot({operationsEnabled:true})).rejects.toMatchObject({code:"AI_AGENT_APP_HOST_START_FAILED"});
    const host=await boot({operationsEnabled:true},{AI_OPERATIONS_ENABLED:"true"});await ready(host);
    const result=await request(host,h.userId)("/api/ai/agent-tasks/creative",h.createInput());
    expect(result.status).toBe(503);expect(await result.json()).toMatchObject({code:"AI_OPERATIONS_PAUSED"});
    expect(await h.credit()).toEqual(before);
  });
  function request(host: Host, actor?: string) {
    return (path: string, body?: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${host.address.port}${path}`, {
      method: body === undefined ? "GET" : "POST", headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  it("automatically executes creative → confirm → display and restores the same result after host restart", async () => {
    const { h, boot, closed, logs } = await setup(); let host = await boot(); await ready(host); let send = request(host, h.userId);
    const input = h.createInput(); expect((await send("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    await expect.poll(async () => (await h.runtime().service.get(h.userId, input.idempotencyKey)).state, { timeout: 8000 }).toBe("completed");
    const creative = await h.runtime().service.get(h.userId, input.idempotencyKey);
    const confirmation = await send(`/api/ai/agent-tasks/${creative.id}/confirm`, { ...creative.design!, idempotencyKey: randomUUID() });
    expect(confirmation.status).toBe(200);
    const saveEvents = logs.info.mock.calls.filter(([event]) => event === "agent_confirmation_stage").map(([, detail]) => detail as unknown as AgentConfirmationTimingEvent);
    expect(saveEvents.map(event => [event.stage, event.state])).toEqual([
      ["confirmation", "started"], ["task_read", "started"], ["task_read", "returned"],
      ["confirmation_commit", "started"], ["confirmation_commit", "returned"], ["confirmation", "returned"],
    ]);
    expect(new Set(saveEvents.map(event => event.requestId)).size).toBe(1);
    expect(saveEvents.every(event => event.generationId === creative.id)).toBe(true);
    const confirmationBody=await confirmation.json() as {confirmationId:string};
    const display = { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion, input: { projectId: h.projectId, modelId: randomUUID(), selection: {
      confirmationId: confirmationBody.confirmationId, sourceTaskId: creative.design!.taskId, sourceTaskVersion: creative.design!.taskVersion,
      identityFingerprintSha256: creative.design!.identitySha256, outputs: ["model_display", "scene"], scene: "雪地" } } };
    expect((await send("/api/ai/agent-tasks/display", display)).status).toBe(202);
    await expect.poll(async () => (await h.runtime().service.get(h.userId, display.idempotencyKey)).state, { timeout: 8000 }).toBe("completed");
    const result = await h.runtime().service.get(h.userId, display.idempotencyKey);
    expect(result.assets).toHaveLength(2);
    for (const asset of result.assets) {
      const image = await send(asset.contentPath); expect(image.status).toBe(200); expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(8);
      expect((await request(host, h.foreign)(asset.contentPath)).status).toBe(404);
    }
    await host.shutdown(); expect(closed).toHaveBeenCalledOnce();
    host = await boot(); await ready(host); send = request(host, h.userId);
    expect(await (await send("/api/ai/agent-tasks/display", display)).json()).toMatchObject({replayed:true});
    expect(await (await send(`/api/ai/agent-tasks/${display.idempotencyKey}`)).json()).toMatchObject({state:"completed"});
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).toHaveBeenCalledOnce();
    expect(await h.credit()).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 3 });
  });
  it("pins startup, polling, readiness and business to the original database after resource property replacement",async()=>{
    const {h,environment,logs}=await setup(),ownedDatabase=createPostgresDatabase({connectionString:connection});
    let replacements=0,closed=0;
    const resources={...h.runtimeOptions(),database:ownedDatabase,preflight:async()=>{},close:async()=>{closed++;await ownedDatabase.close();}};
    const host=await startAgentAppHost({environment,logger:logs,openResources:async()=>resources});hosts.push(host);
    try{
      await ready(host);
      resources.database={...ownedDatabase,query:async()=>{replacements++;throw Error("replacement query");},run:async()=>{replacements++;throw Error("replacement transaction");},health:async()=>{replacements++;throw Error("replacement health");}};
      environment.APP_SCHEMA_VERSION="0138_designer_order_intents";
      const before=host.snapshot().worker.lastSuccessAt;
      await expect.poll(()=>host.snapshot().worker.lastSuccessAt).not.toBe(before);
      expect((await request(host)("/api/health/ready")).status).toBe(200);
      expect((await request(host,h.userId)("/api/ai/agent-tasks/policies")).status).toBe(200);
      const input=h.createInput();expect((await request(host,h.userId)("/api/ai/agent-tasks/creative",input)).status).toBe(202);
      await expect.poll(async()=>(await h.runtime().service.get(h.userId,input.idempotencyKey)).state,{timeout:8000}).toBe("completed");
      expect(host.snapshot().schema).toBe(AGENT_APP_SCHEMA);expect(replacements).toBe(0);
    }finally{await host.shutdown();}
    expect(closed).toBe(1);
  });
  it("never lets a missing/malformed bearer reach the host identity helper and applies CORS/request IDs", async () => {
    const { h, boot } = await setup(), authenticate = vi.fn(h.runtimeOptions().authenticate), host = await boot({ authenticate }); await ready(host);
    const send = request(host), path = "/api/ai/agent-tasks/policies";
    const invalidHeaders: Record<string, string>[] = [{}, { Authorization: "Basic synthetic" }, { Authorization: "Bearer two tokens" }];
    for (const headers of invalidHeaders) expect((await send(path, undefined, headers)).status).toBe(401);
    expect(authenticate).not.toHaveBeenCalled();
    const rejected = await send(path, undefined, { Origin: "https://unapproved.invalid" }); expect(rejected.status).toBe(403);
    const allowed = await send(path, undefined, { Authorization: `Bearer ${h.userId}`, Origin: "http://127.0.0.1:5173", "X-Request-Id": "synthetic-request-123" });
    expect(allowed.status).toBe(200); expect(allowed.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173"); expect(allowed.headers.get("x-request-id")).toBe("synthetic-request-123");
    authenticate.mockRejectedValueOnce(Error("postgresql://synthetic:DO_NOT_LEAK@private.invalid/db"));
    const failed = await request(host, h.userId)(path); expect(failed.status).toBe(503); expect(await failed.text()).not.toContain("DO_NOT_LEAK");
  });
  it("fails startup on a missing, changed, or unexpected migration without applying schema changes", async () => {
    const { boot, closed } = await setup(), migration = agentAppRuntimeMigrations.at(-1)!;
    await database.query("delete from app_schema_migrations where id=$1", [migration.id]);
    try { await expect(boot()).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_START_FAILED" }); expect(closed).toHaveBeenCalledOnce();
      expect((await database.query("select 1 from app_schema_migrations where id=$1", [migration.id])).rowCount).toBe(0);
    } finally { await database.query("insert into app_schema_migrations(id,checksum) values($1,$2)", [migration.id, migration.checksum]); }
    await database.query("update app_schema_migrations set checksum=$2 where id=$1", [migration.id, "0".repeat(64)]);
    try { await expect(boot()).rejects.toThrow(); } finally { await database.query("update app_schema_migrations set checksum=$2 where id=$1", [migration.id, migration.checksum]); }
    await database.query("insert into app_schema_migrations(id,checksum) values('9999_unknown',$1)", ["a".repeat(64)]);
    try { await expect(boot()).rejects.toThrow(); } finally { await database.query("delete from app_schema_migrations where id='9999_unknown'"); }
    await expect(verifyAgentAppSchema(database)).resolves.toBeUndefined(); expect(closed).toHaveBeenCalledTimes(3);
  });
  it("rejects wrong Agent scope, storage destination and reused price changes before submitting tasks", async () => {
    const { h, boot, closed } = await setup();
    await expect(boot({ creative: { ...h.creative, submissionScope: "c".repeat(64) } })).rejects.toThrow();
    await expect(boot({}, { AGENT_APP_STORAGE_IDENTITY: `s3-v1:${"d".repeat(64)}` })).rejects.toThrow();
    const input = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    await expect(boot({}, { AGENT_APP_POLICIES: JSON.stringify({ ...h.policies, creative: { ...h.policies.creative, credits: 9 } }) })).rejects.toThrow();
    expect(h.creative.createTask).not.toHaveBeenCalled(); expect(closed).toHaveBeenCalledTimes(3);
    await h.runtime().service.cancel(h.userId, input.idempotencyKey, { idempotencyKey: randomUUID() });
  });
  it("waits for every startup preflight before closing resources when another check fails synchronously", async () => {
    const { h, boot, closed, logs } = await setup(), entered = gate(), release = gate();
    h.creative.preflightSubmission.mockImplementationOnce(async () => { entered.resolve(); await release.promise; });
    h.display.preflightSubmission.mockImplementationOnce(() => { throw Error("synthetic secret DO_NOT_LEAK"); });
    const pending = boot().then(() => "unexpected", () => "rejected"); await entered.promise;
    try { expect(closed).not.toHaveBeenCalled(); } finally { release.resolve(); }
    expect(await pending).toBe("rejected"); expect(closed).toHaveBeenCalledOnce(); expect(JSON.stringify(logs.error.mock.calls)).not.toContain("DO_NOT_LEAK");
  });
  it("cleans owned resources on an occupied listen port", async () => {
    const first = await setup(), host = await first.boot(); await ready(host);
    const second = await setup(); await expect(second.boot({}, { API_PORT: String(host.address.port) })).rejects.toThrow(); expect(second.closed).toHaveBeenCalledOnce();
    expect((await request(host)("/api/health/ready")).status).toBe(200);
  });
  it("rejects an unavailable review/storage/identity preflight and reports close failures once without leaking secrets", async () => {
    const { boot, closed, logs } = await setup();
    await expect(boot({ async preflight() { throw Error("DO_NOT_LEAK external configuration"); } })).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_START_FAILED" });
    const host = await boot({ async close() { throw Error("DO_NOT_LEAK close configuration"); } }); await ready(host);
    const stopped = host.shutdown(); await expect(stopped).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_CLOSE_FAILED" });
    expect(host.shutdown()).toBe(stopped); expect(closed).toHaveBeenCalledTimes(2); expect(JSON.stringify(logs.error.mock.calls)).not.toContain("DO_NOT_LEAK");
    hosts.splice(hosts.indexOf(host), 1);
  });
  it("degrades readiness on scheduler failure, keeps recovery access, and resumes after a healthy pass", async () => {
    const { h, boot, logs } = await setup(); let fail = false;
    const runOnce = vi.fn(async () => { if (fail) throw Object.assign(Error("synthetic failed worker"), { code: "SYNTHETIC_LANE_FAILED" }); });
    const host = await boot({ createGenericWorker: () => ({ runOnce }) }); await ready(host);
    fail = true; await expect.poll(() => host.snapshot().status).toBe("degraded");
    // The log names the failing lane's error, not only the wrapper (2026-10-19 outage had no cause).
    expect(logs.warn.mock.calls.some(([event, data]) => event === "agent_app_host_pass_failed"
      && JSON.stringify((data as { causes?: unknown } | undefined)?.causes ?? []).includes("SYNTHETIC_LANE_FAILED"))).toBe(true);
    const send = request(host, h.userId); expect((await send("/api/health/ready")).status).toBe(503); expect((await send("/api/health")).status).toBe(200);
    expect((await send("/api/ai/agent-tasks/creative", h.createInput())).status).toBe(503);
    const saved = h.createInput();
    expect((await send("/api/ai/agent-tasks/drafts", { version: 1, accountId: h.userId, agent: "creative", terms: h.runtime().service.policies().creative, body: saved })).status).toBe(200);
    const before = await h.credit();
    expect((await send(`/api/ai/agent-tasks/drafts/${saved.idempotencyKey}/submit`, {})).status).toBe(503);
    expect(await h.credit()).toEqual(before);
    expect((await send("/api/ai/agent-tasks/drafts")).status).toBe(200);
    expect((await send(`/api/ai/agent-tasks?projectId=${h.projectId}`)).status).toBe(200);
    fail = false; await ready(host); expect((await send("/api/health/ready")).status).toBe(200);
  });
  it("does not overlap slow passes; stale work fails readiness and shutdown waits for actual settlement", async () => {
    const { h, boot, closed } = await setup(), entered = gate(), release = gate(); let slow = false;
    const runOnce = vi.fn(async () => { if (slow) { entered.resolve(); await release.promise; } });
    const host = await boot({ createGenericWorker: () => ({ runOnce }) }); await ready(host); slow = true; await entered.promise;
    let shutdown: Promise<void> | undefined;
    try {
      const count = runOnce.mock.calls.length;
      await expect.poll(() => host.snapshot().worker.stale, { timeout: 4000 }).toBe(true);
      expect(runOnce).toHaveBeenCalledTimes(count); expect((await request(host)("/api/health/ready")).status).toBe(503);
      const queued = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", queued)).status).toBe(202);
      expect((await request(host, h.userId)(`/api/ai/agent-tasks/${queued.idempotencyKey}/cancel`, { idempotencyKey: randomUUID() })).status).toBe(200);
      expect(h.creative.createTask).not.toHaveBeenCalled();
      shutdown = host.shutdown(); expect(host.shutdown()).toBe(shutdown); expect(host.snapshot().status).toBe("stopping"); expect(closed).not.toHaveBeenCalled();
    } finally { release.resolve(); await shutdown; }
    expect(closed).toHaveBeenCalledOnce(); expect(host.snapshot().status).toBe("stopped");
  });
  it("drains an in-flight route after force-closing its socket before releasing database resources", async () => {
    const { h, boot, closed } = await setup(), entered = gate(), release = gate();
    const host = await boot({ async authenticate(req) { entered.resolve(); await release.promise; return h.runtimeOptions().authenticate(req); } }); await ready(host);
    const response = request(host, h.userId)("/api/ai/agent-tasks/policies").then(value => value.status, () => "socket-closed"); await entered.promise;
    const shutdown = host.shutdown();
    try { expect(await response).toBe("socket-closed"); expect(closed).not.toHaveBeenCalled(); }
    finally { release.resolve(); await shutdown; }
    expect(closed).toHaveBeenCalledOnce();
  });
  it("preserves a submitted original receipt during shutdown and resumes it without a second POST", async () => {
    const { h, boot, closed } = await setup(), entered = gate(), release = gate();
    const original = h.creative.createTask.getMockImplementation()!;
    h.creative.createTask.mockImplementationOnce(async (user, input) => {
      const task = await original(user, input); entered.resolve(); await release.promise; return task;
    });
    const host = await boot(); await ready(host);
    const input = h.createInput(); expect((await request(host, h.userId)("/api/ai/agent-tasks/creative", input)).status).toBe(202); await entered.promise;
    const shutdown = host.shutdown();
    try { expect(closed).not.toHaveBeenCalled(); } finally { release.resolve(); await shutdown; }
    expect(closed).toHaveBeenCalledOnce(); await h.due();
    const restarted = await boot(); await ready(restarted);
    await expect.poll(async () => (await h.runtime().service.get(h.userId, input.idempotencyKey)).state, { timeout: 8000 }).toBe("completed");
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(await h.credit()).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 1 });
  });
  it("constructs generic work with all candidate ownership exclusions", async () => {
    const { boot } = await setup(), { h } = await setup(), entered = gate(), release = gate(); let claimed: unknown;
    // A different scope stays queued throughout this pass, so a generic claim cannot pass merely because the dedicated lane won a race.
    const input = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    const factory = vi.fn((repository: Parameters<NonNullable<AgentAppHostResources["createGenericWorker"]>>[0]) => ({ async runOnce() {
      claimed = await repository.claimNext("synthetic-generic", 300); entered.resolve(); await release.promise;
    } }));
    const host = await boot({ createGenericWorker: factory }); await entered.promise;
    try { expect(claimed).toBeNull(); expect(factory).toHaveBeenCalledOnce(); } finally { release.resolve(); await host.shutdown(); }
    await h.runtime().service.cancel(h.userId, input.idempotencyKey, { idempotencyKey: randomUUID() });
  });
  it("detects schema drift while running without echoing database connection details", async () => {
    const { boot } = await setup(), host = await boot(); await ready(host);
    await database.query("insert into app_schema_migrations(id,checksum) values('9999_unknown',$1)", ["a".repeat(64)]);
    try {
      const health = await request(host)("/api/health/ready"); expect(health.status).toBe(503); expect(await health.text()).not.toMatch(/postgresql|synthetic_only|agent_host_/u);
      await expect.poll(() => host.snapshot().status).toBe("degraded");
    } finally { await database.query("delete from app_schema_migrations where id='9999_unknown'"); }
    await ready(host); expect(host.snapshot().schema).toBe(AGENT_APP_SCHEMA);
  });
});
