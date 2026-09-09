// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { agentAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresAgentAppDraftRepository } from "../../server/storage/postgres/agent-app-draft-repository.ts";
import { connectAgentAppClient, prepareCreative, prepareConfirmation, prepareDisplay, taskReference } from "../../clients/agent-app/index.ts";
import type { AgentAppTransport, CreateCommand } from "../../clients/agent-app/index.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("Mobile Agent online drafts through real HTTP and PostgreSQL", () => {
  let admin: Database, database: Database;
  const dbName = `agent_drafts_${randomUUID().replaceAll("-", "")}`;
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
  async function setup() {
    const h = await agentAppFixture(database); fixtures.push(h);
    const transport: AgentAppTransport = { async requestWithMetadata<T>(path: string, options: Parameters<AgentAppTransport["requestWithMetadata"]>[1]) {
      const response = await h.request(path, options.body);
      const data = await response.json() as T;
      if (!response.ok) throw Object.assign(Error("synthetic HTTP failure"), data);
      return { status: response.status, data };
    } };
    const client = await connectAgentAppClient({ transport, assertSessionBinding() {} });
    const policies = await client.policies();
    const command = () => prepareCreative(client.accountId, randomUUID(), policies.creative, { projectId: h.projectId, requestText: "蓝色滑雪服，保留口袋" });
    return { ...h, client, command };
  }
  it("saves without reservation, resumes after restart and submits each of the two Agents once", async () => {
    const h = await setup(), before = await h.credit(), command = h.command();
    expect(h.client.accountId).toBe(h.userId);
    const draft = await h.client.saveDraft(command);
    expect(await h.client.saveDraft(command)).toEqual(draft);
    expect(await h.credit()).toEqual(before);
    expect(h.creative.createTask).not.toHaveBeenCalled(); expect(h.display.createTask).not.toHaveBeenCalled();
    h.restart(); expect((await h.client.drafts()).items).toEqual([draft]);
    const first = await h.client.submitDraft(draft), duplicate = await h.client.submitDraft(draft);
    expect(first.replayed).toBe(false); expect(duplicate.replayed).toBe(true);
    expect((await h.client.drafts()).items).toHaveLength(0);
    await h.runtime().scheduler.runOnce();
    const creative = await h.client.get(first.reference); expect(creative.state).toBe("completed");
    const confirmed = await h.client.confirm(prepareConfirmation(h.userId, creative.id, creative));
    h.restart();
    const confirmedAgain = await h.client.confirm(prepareConfirmation(h.userId, creative.id, await h.client.get(first.reference)));
    expect(confirmedAgain.confirmationId).toBe(confirmed.confirmationId); expect(confirmedAgain.replayed).toBe(true);
    const displayDraft = await h.client.saveDraft(prepareDisplay(randomUUID(), (await h.client.policies()).display, confirmedAgain,
      { modelId: randomUUID(), outputs: ["model_display", "scene"], scene: "自然光摄影棚" }));
    const display = await h.client.submitDraft(displayDraft); await h.runtime().scheduler.runOnce();
    expect((await h.client.get(display.reference)).assets.map(asset => asset.kind).sort()).toEqual(["model_display", "scene"]);
    expect((await h.client.submitDraft(displayDraft)).replayed).toBe(true);
    expect((await h.client.history()).items).toHaveLength(2);
    expect(h.creative.createTask).toHaveBeenCalledTimes(1); expect(h.display.createTask).toHaveBeenCalledTimes(1);
  });
  it("binds owner, immutable body, terms and draft TTL before any task reservation", async () => {
    const h = await setup(), before = await h.credit(), command = h.command(), draft = await h.client.saveDraft(command);
    expect((await h.request("/api/ai/agent-tasks/session", undefined, null)).status).toBe(401);
    expect((await h.request("/api/ai/agent-tasks/drafts", undefined, h.foreign)).status).toBe(200);
    expect((await h.request(`/api/ai/agent-tasks/drafts/${command.body.idempotencyKey}/submit`, {}, h.foreign)).status).toBe(404);
    expect((await h.request("/api/ai/agent-tasks/drafts", command, h.foreign)).status).toBe(400);
    const changed = JSON.parse(JSON.stringify(command)) as CreateCommand & { body: { input: { requestText: string } } };
    changed.body.input.requestText = "不同设计";
    expect((await h.request("/api/ai/agent-tasks/drafts", changed)).status).toBe(409);
    expect((await h.request(`/api/ai/agent-tasks/drafts/${command.body.idempotencyKey}/submit`, { input: "override" })).status).toBe(400);
    h.policies.creative.credits++; h.restart();
    await expect(h.client.submitDraft(draft)).rejects.toMatchObject({ code: "AI_AGENT_APP_PRICE_CHANGED" });
    expect(await h.credit()).toEqual(before);
    await database.query("update ai_agent_app_drafts set expires_at=clock_timestamp()-interval '1 second' where id=$1::uuid", [command.body.idempotencyKey]);
    expect((await h.client.drafts()).items).toHaveLength(0);
    await expect(h.client.submitDraft(draft)).rejects.toMatchObject({ code: "AI_AGENT_DRAFT_UNAVAILABLE" });
    expect(await createPostgresAgentAppDraftRepository(database).prune()).toBe(1);
    expect((await database.query("select id from ai_agent_app_drafts where id=$1::uuid", [command.body.idempotencyKey])).rows).toHaveLength(0);
  });
  it("paginates pending requests and rejects foreign, duplicate and invalid cursors", async () => {
    const h = await setup();
    for (let i = 0; i < 52; i++) await h.client.saveDraft(h.command());
    const first = await h.client.drafts(), second = await h.client.drafts(first.nextAfter!);
    expect(first.items).toHaveLength(50); expect(second.items).toHaveLength(2); expect(second.nextAfter).toBeNull();
    expect(new Set([...first.items, ...second.items].map(item => item.command.body.idempotencyKey)).size).toBe(52);
    expect((await h.request(`/api/ai/agent-tasks/drafts?after=${first.nextAfter}`, undefined, h.foreign)).status).toBe(404);
    for (const query of ["after=", "after=bad", "after=x&after=y", "limit=100", "accountId=other"]) {
      expect((await h.request(`/api/ai/agent-tasks/drafts?${query}`)).status).toBe(400);
    }
    const reference = taskReference(h.userId, (await h.client.submitDraft(first.items[0]!)).item);
    expect((await h.client.history()).items[0]!.id).toBe(reference.id);
    await database.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [h.userId]);
    expect((await h.request("/api/ai/agent-tasks/session")).status).toBe(404);
    expect((await h.request("/api/ai/agent-tasks/drafts")).status).toBe(404);
  });
});
