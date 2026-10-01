// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createAgentAppRuntime } from "../../server/candidates/agent-app-runtime.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createAgentAppClient, prepareConfirmation, prepareDisplay } from "../../apps/mobile/src/shared/ai/agentClient/index.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("save confirmation evidence and recovery", () => {
  let database: Database, admin: Database;
  const name = `confirmation_${randomUUID().replaceAll("-", "")}`, fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, agentAppRuntimeMigrations);
  }, 30000);
  afterAll(async () => {
    for (const h of fixtures) await h.close(); await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });
  async function setup() {
    const fault = { loseConfirmationAck: false };
    const observed: Database = {
      query: (...args) => database.query(...args), health: () => database.health(), close: async () => {},
      async run(operation) {
        let wroteConfirmation = false;
        const receipt = await database.run(tx => operation({ async query<Row extends object = Record<string, unknown>>(statement: string, parameters?: readonly unknown[]) {
          const result = await tx.query<Row>(statement, parameters);
          if (statement.startsWith("insert into ai_design_confirmations(")) wroteConfirmation = true;
          return result;
        } }));
        // Real PostgreSQL has COMMITted. Inject only the lost acknowledgement.
        if (wroteConfirmation && fault.loseConfirmationAck) throw Error("SYNTHETIC_CONFIRMATION_ACK_LOST");
        return receipt;
      },
    };
    const h = await agentAppFixture(observed); fixtures.push(h);
    const input = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    return { h, fault, input };
  }
  async function completed() {
    const x = await setup(); await x.h.runtime().scheduler.runOnce();
    const task = await x.h.runtime().service.get(x.h.userId, x.input.idempotencyKey);
    expect(task.state).toBe("completed");
    return { ...x, task, path: `/api/ai/agent-tasks/${task.id}/confirm`, choice: { ...task.design!, idempotencyKey: task.id } };
  }
  async function confirmations(generationId: string) {
    return (await database.query<{ id: string }>("select id from ai_design_confirmations where generation_id=$1::uuid", [generationId])).rows;
  }
  function client(h: Awaited<ReturnType<typeof setup>>["h"]) {
    return createAgentAppClient({ accountId: h.userId, assertSessionBinding() {}, transport: createMobileApiClient({
      configuration: { status: "configured", baseUrl: h.base, timeoutMs: 5000 }, metadata: { platform: "ios", version: "confirmation-read-test" },
      sessionProvider: { readAccessSession: async () => ({ accessToken: h.userId, sessionBinding: h.userId }), recoverAccessSession: async () => null },
    }) });
  }
  it("reads an existing confirmation without saving an unconfirmed generation or changing legacy task payloads", async () => {
    const { h, task } = await completed(), app = client(h), before = await h.credit(), readPath = `/api/ai/agent-tasks/${task.id}/confirmation`;
    await expect(app.getConfirmedWork(task.id)).rejects.toMatchObject({ code: "AI_AGENT_DESIGN_CONFIRMATION_UNAVAILABLE" });
    expect(await confirmations(task.id)).toHaveLength(0);
    expect((await app.history()).items.map(item => item.id)).toEqual([task.id]);
    expect((await app.history({ creative: "confirmed" })).items).toEqual([]);
    expect((await h.request(task.assets[0]!.contentPath)).status).toBe(200);
    const saved = await app.confirm(prepareConfirmation(h.userId, task.id, await app.getOwnedTask(task.id)));
    const events = h.confirmationEvents.length;
    const read = await app.getConfirmedWork(task.id);
    expect(read).toEqual({ item: task, confirmed: { ...saved, replayed: true } });
    expect((await h.request(readPath)).headers.get("cache-control")).toContain("no-store");
    expect((await h.request(readPath, undefined, null)).status).toBe(401);
    expect((await h.request(readPath, undefined, h.foreign)).status).toBe(404);
    expect((await h.request(readPath + "?ignored=1")).status).toBe(400);
    expect((await app.history({ creative: "confirmed" })).items.map(item => item.id)).toEqual([task.id]);
    expect(await app.getOwnedTask(task.id)).toEqual(task);
    expect(await confirmations(task.id)).toHaveLength(1); expect(h.confirmationEvents).toHaveLength(events);
    expect(await h.credit()).toEqual(before); expect(h.display.createTask).not.toHaveBeenCalled();
  });
  it("uses the read receipt for scene generation and recovers the same display without another confirmation", async () => {
    const { h, task } = await completed(), app = client(h);
    const receipt = await app.confirm(prepareConfirmation(h.userId, task.id, await app.getOwnedTask(task.id))), count = h.confirmationEvents.length;
    const saved = await app.getConfirmedWork(task.id), policies = await app.policies();
    const command = prepareDisplay(randomUUID(), policies.display, saved.confirmed, { modelId: null, scene: "白色摄影棚", outputs: ["scene"] });
    expect(command.body.input).toMatchObject({ selection: { confirmationId: receipt.confirmationId, sourceTaskId: task.design!.taskId } });
    const draft = await app.saveDraft(command); await app.submitDraft(draft);
    expect((await app.history({ creative: "confirmed" })).items.map(item => item.agent).sort()).toEqual(["creative", "display"]);
    await h.runtime().scheduler.runOnce(); h.restart();
    const output = await app.get({ version: 1, accountId: h.userId, agent: "display", projectId: task.projectId, id: command.body.idempotencyKey });
    expect(output.state).toBe("completed"); expect(output.assets.map(asset => asset.kind)).toEqual(["scene"]);
    expect((await h.request(output.assets[0]!.contentPath)).status).toBe(200);
    expect(await app.displaySource({ version: 1, accountId: h.userId, agent: "display", projectId: task.projectId, id: output.id })).toMatchObject({ workId: task.id, design: task.design });
    expect(await confirmations(task.id)).toHaveLength(1); expect(h.confirmationEvents).toHaveLength(count);
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).toHaveBeenCalledOnce();
  });
  it("keeps confirmed-history pagination scoped while preserving ordinary draft history", async () => {
    const { h, task: unsaved } = await completed(), app = client(h), ids: string[] = [];
    for (let i = 0; i < 52; i++) {
      const body = h.createInput(); await h.runtime().service.create(h.userId, "creative", body); await h.runtime().scheduler.runOnce();
      const task = await h.runtime().service.get(h.userId, body.idempotencyKey);
      await app.confirm(prepareConfirmation(h.userId, task.id, await app.getOwnedTask(task.id))); ids.unshift(task.id);
      await database.query("update ai_generation_jobs set created_at=created_at-interval '7 days' where id=$1::uuid", [task.id]);
    }
    const first = await app.history({ creative: "confirmed" }), next = await app.history({ creative: "confirmed", after: first.nextAfter! });
    expect([...first.items, ...next.items].map(item => item.id)).toEqual(ids); expect(next.nextAfter).toBeNull();
    await expect(app.history({ creative: "confirmed", after: unsaved.id })).rejects.toMatchObject({ code: "AI_AGENT_HISTORY_CURSOR_UNAVAILABLE" });
    expect((await app.history({ after: ids.at(-1)! })).items.map(item => item.id)).toEqual([unsaved.id]);
    expect((await app.history({ creative: "confirmed", projectId: randomUUID() })).items).toEqual([]);
    expect((await h.request("/api/ai/agent-tasks/history?creative=confirmed", undefined, h.foreign)).status).toBe(200);
    expect((await h.request("/api/ai/agent-tasks/history?creative=all")).status).toBe(400);
    expect((await h.request("/api/ai/agent-tasks/history?creative=confirmed&creative=confirmed")).status).toBe(400);
  }, 30000);
  it("keeps one saved work across concurrent clicks and distinct timing requests", async () => {
    const { h, task, path, choice } = await completed(), before = await h.credit();
    const responses = await Promise.all(Array.from({ length: 4 }, () => h.request(path, choice)));
    for (const response of responses) expect(response.status).toBe(200);
    const receipts = await Promise.all(responses.map(async response => {
      const receipt: unknown = await response.json();
      if (!receipt || typeof receipt !== "object" || !("confirmationId" in receipt) || typeof receipt.confirmationId !== "string"
        || !("replayed" in receipt) || typeof receipt.replayed !== "boolean") throw Error("INVALID_CONFIRMATION_RECEIPT");
      return receipt;
    }));
    expect(receipts.filter(receipt => !receipt.replayed)).toHaveLength(1);
    expect(new Set(receipts.map(receipt => receipt.confirmationId)).size).toBe(1);
    expect(Object.keys(receipts[0]!).sort()).toEqual(["confirmationId", "replayed"]);
    expect(await confirmations(task.id)).toHaveLength(1);
    expect(new Set(h.confirmationEvents.map(event => event.requestId)).size).toBe(4);
    for (const requestId of new Set(h.confirmationEvents.map(event => event.requestId))) {
      const own = h.confirmationEvents.filter(event => event.requestId === requestId);
      expect(own.map(event => [event.stage, event.state])).toEqual([
        ["confirmation", "started"], ["task_read", "started"], ["task_read", "returned"],
        ["confirmation_commit", "started"], ["confirmation_commit", "returned"], ["confirmation", "returned"],
      ]);
      expect(own.every(event => event.generationId === task.id)).toBe(true);
      expect(own.filter(event => event.state === "returned").every(event => Number.isSafeInteger(event.durationMs) && event.durationMs! >= 0)).toBe(true);
    }
    expect(await h.credit()).toEqual(before); expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).not.toHaveBeenCalled();
    expect(JSON.stringify(h.confirmationEvents)).not.toMatch(/SYNTHETIC|https:|userId|confirmationId|idempotencyKey|identitySha256/u);
  });
  it("recovers a committed save after lost acknowledgement and restart, then displays that exact source once", async () => {
    const { h, fault, task, path, choice } = await completed(), before = await h.credit();
    fault.loseConfirmationAck = true;
    expect((await h.request(path, choice)).status).toBe(503);
    const stored = await confirmations(task.id); expect(stored).toHaveLength(1);
    expect(h.confirmationEvents.filter(event => event.stage === "confirmation_commit").map(event => event.state)).toEqual(["started", "threw"]);
    expect(await h.credit()).toEqual(before);
    fault.loseConfirmationAck = false; h.restart();
    const recovered = await h.request(path, choice); expect(recovered.status).toBe(200);
    expect(await recovered.json()).toEqual({ confirmationId: stored[0]!.id, replayed: true });
    expect(await confirmations(task.id)).toHaveLength(1);
    expect(new Set(h.confirmationEvents.map(event => event.requestId)).size).toBe(2);
    const eventCount = h.confirmationEvents.length;
    expect((await h.request(task.assets[0]!.contentPath)).status).toBe(200);
    expect(h.confirmationEvents).toHaveLength(eventCount);
    const display = { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion, input: {
      projectId: h.projectId, modelId: randomUUID(), selection: { confirmationId: stored[0]!.id,
        sourceTaskId: task.design!.taskId, sourceTaskVersion: task.design!.taskVersion, identityFingerprintSha256: task.design!.identitySha256,
        outputs: ["model_display"], scene: "自然光摄影棚" },
    } };
    expect((await h.request("/api/ai/agent-tasks/display", display)).status).toBe(202);
    await h.runtime().scheduler.runOnce();
    const output = await h.runtime().service.get(h.userId, display.idempotencyKey);
    expect(output.state).toBe("completed"); expect((await h.request(output.assets[0]!.contentPath)).status).toBe(200);
    expect(await h.runtime().service.displaySource(h.userId, output.id)).toMatchObject({ workId: task.id, design: task.design });
    h.restart(); await h.runtime().scheduler.runOnce();
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).toHaveBeenCalledOnce();
    expect(await h.credit()).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 3 });
  });
  it("does not enter confirmation persistence for pending or stale-version selections", async () => {
    const { h, input } = await setup(), path = `/api/ai/agent-tasks/${input.idempotencyKey}/confirm`;
    const pending = { idempotencyKey: input.idempotencyKey, taskId: randomUUID(), taskVersion: 3, identitySha256: "a".repeat(64) };
    expect((await h.request(path, pending)).status).toBe(409);
    await h.runtime().scheduler.runOnce(); const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
    expect((await h.request(path, { ...task.design!, taskVersion: task.design!.taskVersion + 1, idempotencyKey: task.id })).status).toBe(409);
    expect(h.confirmationEvents.some(event => event.stage === "confirmation_commit")).toBe(false);
    expect(h.confirmationEvents.filter(event => event.stage === "confirmation" && event.state === "threw")).toHaveLength(2);
    expect(await confirmations(task.id)).toHaveLength(0); expect(h.display.createTask).not.toHaveBeenCalled();
  });
  it("keeps authentication and ownership failures out of confirmation persistence", async () => {
    const { h, task, path, choice } = await completed();
    expect((await h.request(path, choice, null)).status).toBe(401); expect(h.confirmationEvents).toHaveLength(0);
    expect((await h.request(path, choice, h.foreign)).status).toBe(404);
    expect(h.confirmationEvents.filter(event => event.stage === "task_read").map(event => event.state)).toEqual(["started", "threw"]);
    expect(h.confirmationEvents.some(event => event.stage === "confirmation_commit")).toBe(false);
    expect(await confirmations(task.id)).toHaveLength(0);
  });
  it("does not revive a revoked saved source through a same-key retry", async () => {
    const { h, task, path, choice } = await completed();
    expect((await h.request(path, choice)).status).toBe(200);
    expect((await h.request(`/api/ai/private-results/${task.id}`, undefined, h.userId, "DELETE")).status).toBe(204);
    h.confirmationEvents.length = 0; h.restart();
    expect((await h.request(path, choice)).status).toBe(409);
    expect(h.confirmationEvents.some(event => event.stage === "confirmation_commit")).toBe(false);
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/confirmation`)).status).toBe(404);
    expect(await confirmations(task.id)).toHaveLength(1); expect(h.display.createTask).not.toHaveBeenCalled();
  });
  it("does not renew an expired saved image through confirmation replay", async () => {
    const { h, input } = await setup(), options = h.runtimeOptions();
    const shortLived = createAgentAppRuntime({ ...options, creativeArtifacts: { ...options.creativeArtifacts,
      async read(...args) { const artifact = await options.creativeArtifacts.read(...args); return { ...artifact, expiresAt: new Date(Date.now() + 2000).toISOString() }; },
    } });
    await shortLived.scheduler.runOnce();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
    expect(task.state).toBe("completed");
    const path = `/api/ai/agent-tasks/${task.id}/confirm`, choice = { ...task.design!, idempotencyKey: task.id };
    expect((await h.request(path, choice)).status).toBe(200);
    // Let the original stored expiry pass; never weaken immutable-result triggers.
    await database.query("select pg_sleep(greatest(0,extract(epoch from (expires_at-clock_timestamp())))+0.05) from ai_private_results where generation_id=$1::uuid", [task.id]);
    h.confirmationEvents.length = 0;
    expect((await h.request(path, choice)).status).toBe(409);
    expect((await h.request(task.assets[0]!.contentPath)).status).toBe(404);
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/confirmation`)).status).toBe(404);
    expect(h.confirmationEvents.some(event => event.stage === "confirmation_commit")).toBe(false);
    expect(await confirmations(task.id)).toHaveLength(1); expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).not.toHaveBeenCalled();
  });
  it("preserves the committed receipt when completion logging fails and recovers without writing another record", async () => {
    const { h, task, choice } = await completed();
    const runtime = createAgentAppRuntime({ ...h.runtimeOptions(), confirmationTimingSink(event) {
      if (event.stage === "confirmation_commit" && event.state === "returned") throw Error("SYNTHETIC_LOG_UNAVAILABLE");
    } });
    await expect(runtime.service.confirm(h.userId, task.id, choice)).rejects.toMatchObject({ code: "AI_AGENT_TIMING_EVIDENCE_FAILED" });
    const stored = await confirmations(task.id); expect(stored).toHaveLength(1);
    expect(await h.runtime().service.confirm(h.userId, task.id, choice)).toEqual({ confirmationId: stored[0]!.id, replayed: true });
    expect(await confirmations(task.id)).toHaveLength(1); expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
});
