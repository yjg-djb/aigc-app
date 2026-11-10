// @vitest-environment node
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresAgentAppDraftRepository } from "../../server/storage/postgres/agent-app-draft-repository.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { connectAgentAppClient, prepareConfirmation, prepareDisplay } from "../../apps/mobile/src/shared/ai/agentClient/index.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("Agent App admission, routing and private result HTTP", () => {
  let database: Database, admin: Database; const dbName = `agent_app_${randomUUID().replaceAll("-", "")}`;
  const fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${dbName}`);
    const connection = new URL(url!); connection.pathname = `/${dbName}`;
    database = createPostgresDatabase({ connectionString: connection.toString() }); await applyPostgresMigrations(database, agentAppRuntimeMigrations); }, 30000);
  afterAll(async () => { for (const fixture of fixtures) await fixture.close(); await database?.close(); if (admin) { await admin.query(`drop database if exists ${dbName}`); await admin.close(); } });
  async function setup() { const h = await agentAppFixture(database); fixtures.push(h); return h; }
  async function create(h: Awaited<ReturnType<typeof setup>>) {
    const input = h.createInput(), response = await h.request("/api/ai/agent-tasks/creative", input);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(202); return input;
  }
  async function creative(h: Awaited<ReturnType<typeof setup>>) {
    const input = await create(h); await h.runtime().scheduler.runOnce();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey); expect(task.state).toBe("completed"); return task;
  }
  async function displayInput(h: Awaited<ReturnType<typeof setup>>) {
    const task = await creative(h), choice = { ...task.design!, idempotencyKey: randomUUID() };
    const response = await h.request(`/api/ai/agent-tasks/${task.id}/confirm`, choice); expect(response.status).toBe(200);
    const confirmation = await response.json();
    return { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion, input: { projectId: h.projectId, modelId: randomUUID(), selection: {
      confirmationId: confirmation.confirmationId, sourceTaskId: task.design!.taskId, sourceTaskVersion: task.design!.taskVersion, identityFingerprintSha256: task.design!.identitySha256,
      outputs: ["model_display", "scene"], scene: "雪地" } } };
  }
  async function scene(h: Awaited<ReturnType<typeof setup>>) {
    const task = await creative(h);
    const client = await connectAgentAppClient({ assertSessionBinding() {}, transport: {
      async requestWithMetadata<T>(path, options) {
        const response = await h.request(path, options.body, h.userId, options.method);
        expect(response.ok, await response.clone().text()).toBe(true);
        return { status: response.status, data: await response.json() as T };
      },
    } });
    const confirmed = await client.confirm(prepareConfirmation(h.userId, task.id, task));
    const command = prepareDisplay(randomUUID(), (await client.policies()).display, confirmed,
      { modelId: null, outputs: ["scene"], scene: "自然光摄影棚" });
    const draft = await client.saveDraft(command);
    return { client, draft, command, work: task };
  }
  it("runs mobile scene command through HTTP, worker, private result and exact-once settlement", async () => {
    const h = await setup(), x = await scene(h), before = await h.credit();
    const first = await x.client.submitDraft(x.draft);
    expect(first.item).toMatchObject({ state: "queued", billing: { state: "reserved", credits: 2 } });
    expect(await h.credit()).toMatchObject({ available_credits: Number(before!.available_credits) - 2, reserved_credits: 2 });
    expect((await x.client.submitDraft(x.draft)).replayed).toBe(true);
    await h.runtime().scheduler.runOnce();
    const task = await x.client.get(first.reference);
    const source = await x.client.displaySource(first.reference);
    expect(source).toEqual({ id: task.id, projectId: task.projectId, workId: x.work.id,
      design: x.work.design, modelId: null, scene: "自然光摄影棚" });
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/display-source`, undefined, h.foreign)).status).toBe(404);
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/display-source?accountId=${h.foreign}`)).status).toBe(400);
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/display-source`, {})).status).toBe(404);
    expect(task).toMatchObject({ state: "completed", billing: { state: "charged", credits: 2 } });
    expect(task.assets.map(asset => asset.kind)).toEqual(["scene"]);
    const image = await h.request(task.assets[0]!.contentPath);
    expect(image.status).toBe(200); expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(8);
    expect((await h.request(task.assets[0]!.contentPath, undefined, h.foreign)).status).toBe(404);
    const paid = await h.credit(); h.restart();
    expect((await x.client.get(first.reference)).state).toBe("completed");
    await h.runtime().scheduler.runOnce(); expect(await h.credit()).toEqual(paid);
    expect(paid).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 3 });
    expect(h.display.createTask).toHaveBeenCalledOnce();
  });
  it("retires a confirmed-work draft after source loss, keeps reload empty and accepts a replacement", async () => {
    const h = await setup(), x = await scene(h), id = x.command.body.idempotencyKey, before = await h.credit();
    expect((await h.request(`/api/ai/private-results/${x.work.id}`, undefined, h.userId, "DELETE")).status).toBe(204);
    const rejected = await h.request(`/api/ai/agent-tasks/drafts/${id}/submit`, {});
    expect(rejected.status).toBe(404); expect(await rejected.json()).toMatchObject({ code: "AI_TRY_ON_SOURCE_UNAVAILABLE" });
    expect(await (await h.request("/api/ai/agent-tasks/drafts")).json()).toEqual({ items: [], nextAfter: null });
    h.restart();
    expect(await (await h.request("/api/ai/agent-tasks/drafts")).json()).toEqual({ items: [], nextAfter: null });
    const replay = await h.request(`/api/ai/agent-tasks/drafts/${id}/submit`, {});
    expect(replay.status).toBe(404); expect(await replay.json()).toMatchObject({ code: "AI_AGENT_DRAFT_UNAVAILABLE" });
    expect((await database.query("select id from ai_generation_jobs where id=$1::uuid", [id])).rows).toEqual([]);
    expect((await database.query("select generation_id from ai_credit_reservations where generation_id=$1::uuid", [id])).rows).toEqual([]);
    expect(await h.credit()).toEqual(before); expect(h.display.createTask).not.toHaveBeenCalled();
    const replacement = await scene(h);
    const listed = await (await h.request("/api/ai/agent-tasks/drafts")).json();
    expect(listed.items.map((item: { command: { body: { idempotencyKey: string } } }) => item.command.body.idempotencyKey))
      .toEqual([replacement.command.body.idempotencyKey]);
    expect((await replacement.client.submitDraft(replacement.draft)).item.state).toBe("queued");
    expect(await (await h.request("/api/ai/agent-tasks/drafts")).json()).toEqual({ items: [], nextAfter: null });
  });
  it("counts retired drafts until their original retention deadline so repeated rejection stays bounded", async () => {
    const h = await setup(), x = await scene(h), drafts = createPostgresAgentAppDraftRepository(database);
    expect(await drafts.retireUnadmitted(h.userId, x.command.body.idempotencyKey)).toBe("retired");
    for (let index = 1; index < 100; index += 1) {
      const command = { ...x.command, body: { ...x.command.body, idempotencyKey: randomUUID() } };
      expect((await h.request("/api/ai/agent-tasks/drafts", command)).status).toBe(200);
      expect(await drafts.retireUnadmitted(h.userId, command.body.idempotencyKey)).toBe("retired");
    }
    await drafts.prune();
    const blocked = await h.request("/api/ai/agent-tasks/drafts", { ...x.command, body: { ...x.command.body, idempotencyKey: randomUUID() } });
    expect(blocked.status).toBe(409); expect(await blocked.json()).toMatchObject({ code: "AI_AGENT_DRAFT_LIMIT" });
    expect((await database.query<{ count: string }>("select count(*) from ai_agent_app_drafts where user_id=$1::uuid", [h.userId])).rows[0]?.count).toBe("100");
    expect(await drafts.list(h.userId)).toEqual({ items: [], nextAfter: null });
  });
  it("cancels the queued mobile scene and releases its reservation without invoking a model", async () => {
    const h = await setup(), x = await scene(h), before = await h.credit();
    const accepted = await x.client.submitDraft(x.draft);
    const cancelled = await x.client.cancel(accepted.reference, accepted.item.id);
    expect(cancelled.item).toMatchObject({ state: "cancelled", billing: { state: "released" } });
    expect((await x.client.cancel(accepted.reference, accepted.item.id)).replayed).toBe(true);
    await h.runtime().scheduler.runOnce(); expect(h.display.createTask).not.toHaveBeenCalled();
    expect(await h.credit()).toEqual(before);
  });
  it("runs create → confirm → display → private per-image HTTP and reload, charging each original reservation once", async () => {
    const h = await setup(), input = await displayInput(h);
    const accepted = await h.request("/api/ai/agent-tasks/display", input); expect(accepted.status, await accepted.clone().text()).toBe(202);
    await h.runtime().scheduler.runOnce();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
    expect(task.state).toBe("completed"); expect(task.assets).toHaveLength(2); expect(task.billing).toMatchObject({ credits: 2, state: "charged" });
    for (const asset of task.assets) {
      const image = await h.request(asset.contentPath); expect(image.status).toBe(200); expect(image.headers.get("cache-control")).toContain("no-store"); expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(8);
      expect((await h.request(asset.contentPath, undefined, h.foreign)).status).toBe(404);
    }
    const credit = await h.credit(); expect(credit).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 3 });
    h.restart(); const replay = await h.request("/api/ai/agent-tasks/display", input); expect((await replay.json()).replayed).toBe(true);
    const list = await h.request(`/api/ai/agent-tasks?projectId=${h.projectId}`), text = await list.text();
    expect(JSON.parse(text).items).toHaveLength(2); expect(text).not.toMatch(/https:|objectKey|scopeHash|requestBody|storageIdentity|worker|sha256/u);
    await h.runtime().scheduler.runOnce(); expect(await h.credit()).toEqual(credit); expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.display.createTask).toHaveBeenCalledOnce();
    expect((await h.request(`/api/ai/private-results/${task.id}`, undefined, h.userId, "DELETE")).status).toBe(204);
    expect((await h.runtime().service.get(h.userId, task.id)).state).toBe("unavailable");
    for (const asset of task.assets) expect((await h.request(asset.contentPath)).status).toBe(404);
  });
  it("atomically reserves once under concurrent create, and rejects changed input, price or owner", async () => {
    const h = await setup(), input = h.createInput();
    const responses = await Promise.all([h.request("/api/ai/agent-tasks/creative", input), h.request("/api/ai/agent-tasks/creative", input)]);
    expect(responses.map(response => response.status)).toEqual([202, 202]); expect((await Promise.all(responses.map(response => response.json()))).map(result => result.replayed).sort()).toEqual([false, true]);
    expect(await h.credit()).toMatchObject({ reserved_credits: 1, lifetime_charged_credits: 0 });
    expect((await h.request("/api/ai/agent-tasks/creative", { ...input, input: { ...input.input, requestText: "red coat" } })).status).toBe(409);
    expect((await h.request("/api/ai/agent-tasks/creative", input, h.foreign)).status).toBe(409);
    expect((await h.request("/api/ai/agent-tasks/creative", { ...h.createInput(), expectedPriceVersion: "old" })).status).toBe(409);
  });
  it("excludes routed jobs before upstream binding and prevents a legacy generic worker from claiming them", async () => {
    const h = await setup(), input = await create(h);
    expect(await h.runtime().genericGenerations.claimNext("generic", 300)).toBeNull();
    await expect(createPostgresAiGenerationRepository(database).claimNext("unconfigured-generic", 300)).rejects.toThrow("AI_AGENT_DEDICATED_CLAIM_REQUIRED");
    const repository = createPostgresAgentAppTaskRepository(database), claims = await Promise.all([repository.claim("creative", h.policies.creative.scopeHash, "first", 300), repository.claim("creative", h.policies.creative.scopeHash, "second", 300)]);
    expect(claims.filter(Boolean)).toHaveLength(1); expect(claims.find(Boolean)!.job.id).toBe(input.idempotencyKey);
    const before = await h.credit(); await expect(h.generations.recoverStale(new Date(Date.now() + 3600000).toISOString())).rejects.toThrow(); expect(await h.credit()).toEqual(before);
    await expect(database.query("update ai_generation_jobs set input='{}'::jsonb where id=$1::uuid", [input.idempotencyKey])).rejects.toThrow("AI_AGENT_ROUTE_IMMUTABLE");
  });
  it.each(["creative", "display"] as const)("recovers a lost %s receipt by original key without a second create", async kind => {
    const h = await setup(), input = kind === "creative" ? h.createInput() : await displayInput(h);
    h.controls.creativeLost = kind === "creative"; h.controls.displayLost = kind === "display";
    expect((await h.request(`/api/ai/agent-tasks/${kind}`, input)).status).toBe(202);
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow(); const before = await h.credit(); expect(before!.reserved_credits).toBeGreaterThan(0);
    h.restart(); h.controls.notFound = true; await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).reason).toBe("AI_AGENT_RECEIPT_PENDING");
    h.controls.notFound = false; await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed");
    expect(kind === "creative" ? h.creative.createTask : h.display.createTask).toHaveBeenCalledOnce();
  });
  it("retains an upstream failure for explicit review, never generic failure charging or retry", async () => {
    const h = await setup(); h.controls.status = "failed"; const input = await create(h); await h.runtime().scheduler.runOnce();
    expect(await h.runtime().service.get(h.userId, input.idempotencyKey)).toMatchObject({ state: "needs_review", reason: "AI_AGENT_UPSTREAM_FAILED", billing: { state: "reserved" } });
    await h.due(); await h.runtime().scheduler.runOnce(); expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(await h.credit()).toMatchObject({ reserved_credits: 1, lifetime_charged_credits: 0 });
  });
  it("persists blocked creative content without repeatedly invoking moderation", async () => {
    const h = await setup(); h.controls.block = true; const input = await create(h);
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect(await h.runtime().service.get(h.userId, input.idempotencyKey)).toMatchObject({ state: "needs_review", reason: "AI_AGENT_CONTENT_REVIEW_REQUIRED", assets: [], billing: { state: "reserved" } });
    h.controls.block = false; await h.due(); h.restart(); await h.runtime().scheduler.runOnce();
    expect(h.review.review).toHaveBeenCalledOnce(); expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("recovers completed creation metadata without generating, storing or charging again", async () => {
    const h = await setup(); h.controls.metadataMissing = true; const input = await create(h);
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect(await h.runtime().service.get(h.userId, input.idempotencyKey)).toMatchObject({ state: "delivering", reason: "AI_AGENT_DESIGN_METADATA_REQUIRED", design: null, billing: { state: "charged" } });
    const credit = await h.credit(), reviews = h.review.review.mock.calls.length;
    h.controls.metadataMissing = false; h.restart(); await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed");
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.review.review).toHaveBeenCalledTimes(reviews); expect(await h.credit()).toEqual(credit);
  });
  it("takes over an expired lease on the original attempt and rejects late work from the previous owner", async () => {
    const h = await setup(), input = await create(h), repository = createPostgresAgentAppTaskRepository(database);
    const first = (await repository.claim("creative", h.policies.creative.scopeHash, "dead-worker", 300))!;
    await database.query("update ai_generation_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1::uuid", [input.idempotencyKey]); await h.due();
    const second = (await repository.claim("creative", h.policies.creative.scopeHash, "new-worker", 300))!;
    expect(second.fence.attemptCount).toBe(first.fence.attemptCount); expect(second.fence.workerId).not.toBe(first.fence.workerId);
    await expect(h.generations.markProviderInvoked(first.fence)).rejects.toThrow(); await expect(repository.defer(first, null, 5)).rejects.toThrow();
    await repository.defer(second, null, 5); await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed"); expect(h.creative.createTask).toHaveBeenCalledOnce();
    expect((await database.query("select count(*)::int total from ai_generation_cost_events where generation_id=$1::uuid", [input.idempotencyKey])).rows[0]).toEqual({ total: 1 });
  });
  it("keeps processing results private until publication and preserves one attempt across polling", async () => {
    const h = await setup(); h.controls.status = "processing"; const input = await create(h); await h.runtime().scheduler.runOnce();
    expect(await h.runtime().service.get(h.userId, input.idempotencyKey)).toMatchObject({ state: "processing", assets: [], billing: { state: "reserved" } });
    await h.due(); await h.runtime().scheduler.runOnce(); expect(h.creative.createTask).toHaveBeenCalledOnce();
    h.controls.status = "completed"; await h.due(); await h.runtime().scheduler.runOnce(); expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed");
  });
  it("resumes the stored original image after a publication interruption and rejects generic completion without private registration", async () => {
    const h = await setup(), input = await create(h);
    h.object.controls.before = async operation => { if (operation === "get") throw Error("synthetic verification interrupted"); };
    await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("delivering");
    expect(await h.credit()).toMatchObject({ reserved_credits: 1, lifetime_charged_credits: 0 });
    h.object.controls.before = async () => {}; await h.due();
    const repository = createPostgresAgentAppTaskRepository(database), claim = (await repository.claim("creative", h.policies.creative.scopeHash, "generic-bypass", 300))!;
    const publication = (await database.query<{ sha256: string }>("select sha256 from ai_private_publications where generation_id=$1::uuid", [input.idempotencyKey])).rows[0]!;
    await expect(h.generations.complete(claim.fence, { imageUrl: `/api/ai/private-results/${input.idempotencyKey}/content`, storagePath: `ai-private-results/${h.userId}/${input.idempotencyKey}/${publication.sha256}.png`, provider: claim.job.provider, model: claim.job.model, mode: "live" })).rejects.toThrow("AI_AGENT_PRIVATE_COMMIT_INCOMPLETE");
    await repository.defer(claim, null, 5); h.restart(); await h.due(); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed"); expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(h.review.review).toHaveBeenCalledOnce();
    expect(h.object.calls.filter(call => call.operation === "put")).toHaveLength(1); expect(await h.credit()).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 1 });
  });
  it("rolls back the job and reservation if route creation fails", async () => {
    const h = await setup(), input = h.createInput();
    const failing: Database = { ...database, query: (sql, p) => database.query(sql, p), health: () => database.health(), close: async () => {},
      run: fn => database.run(tx => fn({ async query<Row extends object>(sql: string, p?: readonly unknown[]) { const value = await tx.query<Row>(sql, p); if (sql.includes("insert into ai_agent_app_tasks")) throw Error("synthetic route write fault"); return value; } })) };
    await expect(createPostgresAgentAppTaskRepository(failing).admit(h.userId, captureAgentAppCommand("creative", input), h.policies.creative)).rejects.toThrow("synthetic route write fault");
    expect(await h.generations.findJob(h.userId, input.idempotencyKey)).toBeNull();
    expect((await database.query("select * from ai_credit_reservations where generation_id=$1::uuid", [input.idempotencyKey])).rows).toEqual([]);
  });
  it("refuses account-disabled execution and confirmation of revoked or foreign designs", async () => {
    const h = await setup(), task = await creative(h), input = await create(h);
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/confirm`, { ...task.design!, idempotencyKey: randomUUID() }, h.foreign)).status).toBe(404);
    await h.request(`/api/ai/private-results/${task.id}`, undefined, h.userId, "DELETE");
    expect((await h.request(`/api/ai/agent-tasks/${task.id}/confirm`, { ...task.design!, idempotencyKey: randomUUID() })).status).toBe(409);
    await database.query("update profiles set account_status='deleted' where id=$1::uuid", [h.userId]);
    await h.runtime().scheduler.runOnce(); expect(h.creative.createTask).toHaveBeenCalledOnce();
    const disabled = await h.request(`/api/ai/agent-tasks/${input.idempotencyKey}`);
    expect(disabled.status).toBe(403);
    expect(await disabled.json()).toMatchObject({ code: "ACCOUNT_ACCESS_DISABLED", retryable: false });
  });
  it.each(["partial", "block"] as const)("exposes persisted display %s review without delivering or charging", async failure => {
    const h = await setup(), input = await displayInput(h); h.controls[failure] = true;
    expect((await h.request("/api/ai/agent-tasks/display", input)).status).toBe(202); await expect(h.runtime().scheduler.runOnce()).rejects.toThrow();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey); expect(task.state).toBe("needs_review"); expect(task.assets).toEqual([]); expect(task.billing.state).toBe("reserved");
    const credit = await h.credit(); h.controls[failure] = false; await h.due(); await h.runtime().scheduler.runOnce(); expect(await h.credit()).toEqual(credit); expect(h.display.createTask).toHaveBeenCalledOnce();
  });
  it("blocks anonymous, foreign, malformed and privilege-bearing API input", async () => {
    const h = await setup(), input = await create(h);
    expect((await h.request("/api/ai/agent-tasks/policies", undefined, null)).status).toBe(401);
    expect((await h.request(`/api/ai/agent-tasks/${input.idempotencyKey}`, undefined, h.foreign)).status).toBe(404);
    expect((await (await h.request(`/api/ai/agent-tasks?projectId=${h.projectId}`, undefined, h.foreign)).json()).items).toEqual([]);
    expect((await h.request("/api/ai/agent-tasks/creative", { ...h.createInput(), credits: 0, userId: h.foreign })).status).toBe(400);
    expect((await h.request("/api/ai/agent-tasks/display", { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion, input: {} })).status).toBe(400);
    expect((await h.request(`/api/ai/agent-tasks/${input.idempotencyKey}?url=https://external.invalid`)).status).toBe(400);
    expect((await h.request(`/api/ai/agent-tasks?projectId=${h.projectId}&projectId=${h.projectId}`)).status).toBe(400);
    expect((await h.request("/api/ai/agent-tasks/creative", { ...h.createInput(), input: { projectId: h.projectId, requestText: "x".repeat(70000) } })).status).toBe(413);
  });
});
