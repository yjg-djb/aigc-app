// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { captureRuntimeProgress, type AgentRuntimeProgressPort } from "../../server/context/agent-app-progress.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { runtimeProgressWire } from "../fixtures/agent-app-progress.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("owned progress and authoritative App delivery", () => {
  let database: Database, admin: Database;
  const name = `app_progress_${randomUUID().replaceAll("-", "")}`, fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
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
    const h = await agentAppFixture(database); fixtures.push(h);
    const read = vi.fn<AgentRuntimeProgressPort["read"]>(async binding => captureRuntimeProgress(runtimeProgressWire(binding.taskId), binding.taskId));
    h.setProgress({ creative: { scopeHash: h.policies.creative.scopeHash, read }, display: { scopeHash: h.policies.display.scopeHash, read } });
    return { h, read };
  }
  async function creative(h: Awaited<ReturnType<typeof agentAppFixture>>) {
    const input = h.createInput(); expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    await h.runtime().scheduler.runOnce(); return h.runtime().service.get(h.userId, input.idempotencyKey);
  }
  it("never reads upstream for unbound, foreign, missing or unauthenticated tasks", async () => {
    const { h, read } = await setup(), input = h.createInput();
    await h.request("/api/ai/agent-tasks/creative", input);
    const path = `/api/ai/agent-tasks/${input.idempotencyKey}/progress`;
    const queued = await h.request(path);
    expect(queued.status).toBe(200); expect(queued.headers.get("cache-control")).toContain("no-store");
    expect(await queued.json()).toMatchObject({ task: { state: "queued" }, delivery: { state: "pending" }, runtime: { availability: "not_bound" } });
    expect((await h.request(path, undefined, h.foreign)).status).toBe(404);
    expect((await h.request(path, undefined, null)).status).toBe(401);
    expect((await h.request(`/api/ai/agent-tasks/${randomUUID()}/progress`)).status).toBe(404);
    expect((await h.request(path + `?userId=${h.foreign}`)).status).toBe(400);
    expect(read).not.toHaveBeenCalled(); expect(h.creative.createTask).not.toHaveBeenCalled();
  });
  it("merges both modules without writes, retries or changing old task responses", async () => {
    const { h, read } = await setup(), source = await creative(h);
    const confirmation = await (await h.request(`/api/ai/agent-tasks/${source.id}/confirm`, { ...source.design!, idempotencyKey: randomUUID() })).json();
    const input = { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion, input: { projectId: h.projectId, modelId: randomUUID(), selection: {
      confirmationId: confirmation.confirmationId, sourceTaskId: source.design!.taskId, sourceTaskVersion: source.design!.taskVersion, identityFingerprintSha256: source.design!.identitySha256,
      outputs: ["model_display", "scene"], scene: "雪地" } } };
    expect((await h.request("/api/ai/agent-tasks/display", input)).status).toBe(202); await h.runtime().scheduler.runOnce();
    const before = await h.credit();
    for (const id of [source.id, input.idempotencyKey]) {
      const old = await h.runtime().service.get(h.userId, id);
      for (let round = 0; round < 2; round++) {
        const response = await h.request(`/api/ai/agent-tasks/${id}/progress`); expect(response.status).toBe(200);
        const value = await response.json();
        expect(value).toMatchObject({ task: { state: "completed" }, delivery: { state: "authorized", authorizedAssetCount: old.assets.length }, runtime: { availability: "available" } });
        expect(JSON.stringify(value)).not.toMatch(/scopeHash|request_body|objectKey|storageIdentity|https:/u);
      }
      expect(await h.runtime().service.get(h.userId, id)).toEqual(old);
    }
    expect(read).toHaveBeenCalledTimes(4);
    for (const [binding] of read.mock.calls) expect(binding).toMatchObject({ userId: h.userId, projectId: h.projectId });
    expect(await h.credit()).toEqual(before);
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).toHaveBeenCalledOnce();
  });
  it("rereads revocation committed while waiting for runtime", async () => {
    const { h, read } = await setup(), source = await creative(h);
    read.mockImplementationOnce(async binding => {
      expect((await h.request(`/api/ai/private-results/${source.id}`, undefined, h.userId, "DELETE")).status).toBe(204);
      return captureRuntimeProgress(runtimeProgressWire(binding.taskId), binding.taskId);
    });
    const response = await h.request(`/api/ai/agent-tasks/${source.id}/progress`);
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({
      task: { state: "unavailable" }, delivery: { state: "unavailable", authorizedAssetCount: 0 }, runtime: { availability: "available", progress: { state: "completed" } },
    });
  });
  it("keeps real publication facts with an explicit unavailable runtime read", async () => {
    const { h, read } = await setup(), source = await creative(h), before = await h.credit();
    read.mockRejectedValueOnce(Object.assign(Error("private-body"), { code: "AI_ENGINE_TIMEOUT" }));
    const response = await h.request(`/api/ai/agent-tasks/${source.id}/progress`); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ task: { state: "completed" }, delivery: { state: "authorized" }, runtime: { availability: "unavailable", code: "AI_AGENT_PROGRESS_TIMEOUT", progress: null } });
    expect(await h.credit()).toEqual(before); expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("records failed storage acknowledgement then recovers the same object without another model task", async () => {
    const { h } = await setup(), input = h.createInput();
    h.controls.storageAckLost = true;
    await h.request("/api/ai/agent-tasks/creative", input);
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect(h.timingEvents.filter(event => event.stage === "storage_write").map(event => event.state)).toEqual(["started", "failed"]);
    expect(h.timingEvents.some(event => event.stage === "publication_commit")).toBe(false);
    h.controls.storageAckLost = false; await h.due(); await h.runtime().scheduler.runOnce();
    expect(await h.runtime().service.get(h.userId, input.idempotencyKey)).toMatchObject({ state: "completed", billing: { state: "charged" } });
    expect(h.creative.createTask).toHaveBeenCalledOnce();
    expect(h.timingEvents.filter(event => event.stage === "storage_read").map(event => event.state)).toEqual(["started", "completed"]);
    expect(h.timingEvents.filter(event => event.stage === "artifact_read")).toHaveLength(2);
    expect(h.timingEvents.filter(event => event.stage === "publication_commit" && event.state === "completed")).toHaveLength(1);
    expect(JSON.stringify(h.timingEvents)).not.toMatch(/SYNTHETIC|https:|userId|sha256|storageIdentity/u);
  });
  it("does not treat an old deployment scope as an upstream task URL", async () => {
    const { h, read } = await setup(), source = await creative(h);
    h.setProgress({ creative: { scopeHash: "f".repeat(64), read }, display: { scopeHash: h.policies.display.scopeHash, read } });
    const response = await h.request(`/api/ai/agent-tasks/${source.id}/progress`); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ runtime: { availability: "unavailable", code: "AI_AGENT_PROGRESS_SCOPE_MISMATCH" } });
    expect(read).not.toHaveBeenCalled();
  });
});
