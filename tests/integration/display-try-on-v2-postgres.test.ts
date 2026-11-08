// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { startAgentApiFixture } from "../fixtures/agent-app-api.ts";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { heldAppRuntimeMigrations, tryOnAppRuntimeMigrations, tryOnV2AppRuntimeMigrations, verifyAgentAppSchema } from "../../server/candidates/agent-app-migrations.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresDisplaySubmissionRepository } from "../../server/storage/postgres/display-agent-submission-repository.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { captureTryOnIntent, tryOnSlotFromClues } from "../../server/context/display-try-on.ts";
import { displayRequestFingerprint } from "../../server/context/display-agent-submission.ts";
import { createTryOnPreparationService } from "../../server/orchestration/display-try-on-preparation-service.ts";
import { applyTryOnV2Upgrade, inspectTryOnV2Upgrade } from "../../server/candidates/try-on-v2-upgrade.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("v2 immutable two-piece work authority", () => {
  let db: Database, admin: Database;
  const name = `try_on_${randomUUID().replaceAll("-", "")}`, fixtures: Awaited<ReturnType<typeof agentAppFixture>>[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; db = createPostgresDatabase({ connectionString: target.href });
    await applyPostgresMigrations(db, tryOnAppRuntimeMigrations);
    await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", "utf8"));
    await applyPostgresMigrations(db, heldAppRuntimeMigrations);
    const baseline = (await db.query("select id,checksum from app_schema_migrations order by id")).rows;
    const rollback = Error("SYNTHETIC_MIGRATION_REHEARSAL");
    try { await db.run(async tx => {
      const scoped: Database = { ...db, query: (sql, params) => tx.query(sql, params), run: fn => fn(tx) };
      await applyTryOnV2Upgrade(scoped); expect(await inspectTryOnV2Upgrade(tx)).toBe("current"); throw rollback;
    }); } catch (error) { if (error !== rollback) throw error; }
    expect(await inspectTryOnV2Upgrade(db)).toBe("pending");
    await applyTryOnV2Upgrade(db);
    expect((await db.query("select id,checksum from app_schema_migrations order by id")).rows.slice(0, -1)).toEqual(baseline);
  }, 30000);
  afterAll(async () => { for (const h of fixtures) await h.close(); await db?.close(); if (admin) { await admin.query(`drop database ${name}`); await admin.close(); } });
  it("verifies exact121 and keeps SQL/TS slot authority equal", async () => {
    await verifyAgentAppSchema(db, true, true, true, true);
    await expect(verifyAgentAppSchema(db, true, true, true)).rejects.toThrow();
    for (const clues of [["滑雪服", "ski jacket and trousers set"], ["滑雪夹克与长裤两件套"], ["ski suit"], ["jacket", "ski jacket and trousers set"], ["shirt"], ["套装"]]) {
      const result = await db.query<{ slot: string | null }>("select try_on_slot_for(null,$1::text[]) slot", [clues]);
      expect(result.rows[0]!.slot).toBe(tryOnSlotFromClues(undefined, ...clues));
    }
  });
  it("boots the actual ordinary API on121 and rejects schema drift without migrating", async () => {
    const jwks = createServer((_req, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ keys: [] })); });
    await new Promise<void>(resolve => jwks.listen(0, "127.0.0.1", resolve));
    const address = jwks.address(); if (!address || typeof address === "string") throw Error("FIXTURE_ADDRESS_INVALID");
    const connection = new URL(url!); connection.pathname = `/${name}`;
    let api: Awaited<ReturnType<typeof startAgentApiFixture>> | undefined;
    try {
      api = await startAgentApiFixture(connection.href, `http://127.0.0.1:${address.port}/synthetic-issuer`, true, true, true, true);
      const ready = await fetch(`${api.baseUrl}/api/health/ready`);
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({ schemaCompatible: true, expectedSchemaVersion: "0121_display_try_on_v2_candidate", databaseSchemaVersion: "0121_display_try_on_v2_candidate" });
      const last = tryOnV2AppRuntimeMigrations.at(-1)!;
      await db.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), last.id]);
      try { expect((await fetch(`${api.baseUrl}/api/health/ready`)).status).toBe(503); }
      finally { await db.query("update app_schema_migrations set checksum=$1 where id=$2", [last.checksum, last.id]); }
    } finally { await api?.stop(); await new Promise<void>(resolve => jwks.close(() => resolve())); }
  }, 30000);
  it("ends an authoritative upstream failure and releases once under the prospective policy", async () => {
    const h = await agentAppFixture(db, 300, "release_undelivered_v1"); fixtures.push(h);
    h.controls.status = "failed";
    const input = h.createInput();
    await h.runtime().service.create(h.userId, "creative", input);
    const reserved = (await h.credit())!;
    if (typeof reserved.available_credits !== "number" || typeof reserved.reserved_credits !== "number") throw Error("CREDIT_FIXTURE_TYPE_INVALID");
    const before = { ...reserved, available_credits: reserved.available_credits + 1, reserved_credits: reserved.reserved_credits - 1 };
    await h.runtime().scheduler.runOnce();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
    expect(task.state).toBe("failed"); expect(task.billing.state).toBe("released");
    expect(await h.credit()).toEqual(before);
    await h.runtime().service.create(h.userId, "creative", input); await h.runtime().scheduler.runOnce();
    expect(h.creative.createTask).toHaveBeenCalledOnce(); expect(await h.credit()).toEqual(before);
  });
  it("binds one owned work to both pieces, reserves once and rejects old dispatch contract", async () => {
    const h = await agentAppFixture(db); fixtures.push(h);
    const original = h.creative.createTask.getMockImplementation()!;
    h.creative.createTask.mockImplementation(async (owner, input) => {
      const task = await original(owner, input);
      const result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      result.creative_agent.design_brief.product_type = "ski jacket and trousers set";
      return task;
    });
    const create = h.createInput(); await h.runtime().service.create(h.userId, "creative", create); await h.runtime().scheduler.runOnce();
    const completed = await h.runtime().service.get(h.userId, create.idempotencyKey);
    expect(completed.state).toBe("completed");
    expect((await h.request(`/api/ai/agent-tasks/${completed.id}/confirm`, { ...completed.design!, idempotencyKey: completed.id })).status).toBe(200);
    const sources = createPostgresTryOnSourceRepository(db), tasks = createPostgresAgentAppTaskRepository(db);
    const source = await sources.inspect(h.userId, "work", create.idempotencyKey);
    expect(source.slot).toBe("outerwear_bottom");
    await expect(sources.inspect(h.foreign, "work", create.idempotencyKey)).rejects.toThrow();
    const intent = captureTryOnIntent({ projectId: h.projectId, mode: "try_on", modelId: randomUUID(), scene: "完整全身棚拍", items: [{ source: "work", id: source.id, slot: source.slot }] });
    const command = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion, input: intent });
    const responses = await Promise.all([tasks.admit(h.userId, command, h.policies.display), tasks.admit(h.userId, command, h.policies.display)]);
    expect(responses.map(x => x.replayed).sort()).toEqual([false, true]);
    const claimed = await tasks.claim("display", h.policies.display.scopeHash, "v2-test", 300); expect(claimed).not.toBeNull();
    const prepare = createTryOnPreparationService(sources, {
      async materialize(_owner, item) {
        if (item.asset.kind !== "private_result") throw Error("owned work expected");
        return { url: "https://synthetic.invalid/outfit", ...item.asset.record };
      },
      async resolveModel() { return { url: "https://synthetic.invalid/person", sha256: "b".repeat(64), contentType: "image/png", expiresAt: new Date(Date.now() + 60000).toISOString() }; },
    }, true);
    const prepared = await prepare.prepare(h.userId, command.id, intent);
    const body = JSON.parse(prepared.body);
    expect(body.try_on.garments).toHaveLength(1);
    expect(body.try_on.garments[0]).toMatchObject({ item_id: source.garmentKey, slot: "outerwear_bottom" });
    const submissions = createPostgresDisplaySubmissionRepository(db);
    const capture = (requestBody: string) => ({ scopeHash: h.policies.display.scopeHash, idempotencyKey: command.id, intentJson: JSON.stringify(intent), requestBody, requestFingerprint: displayRequestFingerprint(requestBody), designReferenceExpiresAt: prepared.designReferenceExpiresAt });
    delete body.try_on.contract_version;
    await expect(async () => submissions.prepare(claimed!.fence, capture(JSON.stringify(body)))).rejects.toThrow();
    const valid = await submissions.prepare(claimed!.fence, capture(prepared.body));
    expect(valid.state).toBe("prepared");
    await expect(db.query(`insert into ai_display_agent_submissions
      (generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
      select generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,$2,$3,design_reference_expires_at,'prepared'
      from ai_display_agent_submissions where generation_id=$1`,
    [command.id, JSON.stringify(body), displayRequestFingerprint(JSON.stringify(body))])).rejects.toThrow("AI_TRY_ON_VERSION_REQUIRED");
    expect((await db.query("select count(*)::int n from ai_credit_reservations where generation_id=$1", [command.id])).rows[0]).toEqual({ n: 1 });
    await expect(db.query("update ai_try_on_items set slot='outerwear' where generation_id=$1", [command.id])).rejects.toThrow("AI_TRY_ON_SNAPSHOT_IMMUTABLE");
  });
});
