// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { installSavedWorkRetentionSchema, savedWorkReadTable, savedWorkRetentionChecksum, SAVED_WORK_EXPIRY } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresTryOnSourceRepository } from "../../server/storage/postgres/display-try-on-repository.ts";
import { createPostgresAgentAppTaskRepository } from "../../server/storage/postgres/agent-app-task-repository.ts";
import { createPostgresAgentMediaRepository } from "../../server/storage/postgres/agent-app-media-repository.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";
import { createAgentMediaService } from "../../server/orchestration/agent-app-media-service.ts";
import { createPostgresPrivateCleanupRepository } from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app") throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
type Harness = Awaited<ReturnType<typeof agentAppFixture>>;
describe.skipIf(!url).sequential("saved works survive temporary expiry until owner deletion", () => {
  let db: Database, admin: Database, connectionString: string;
  const name = "saved_work_" + randomUUID().replaceAll("-", ""), fixtures: Harness[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query("create database " + name);
    const connection = new URL(url!); connection.pathname = "/" + name;
    connectionString = connection.toString();
    db = createPostgresDatabase({ connectionString });
    await db.query(await readFile(new URL("../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", import.meta.url), "utf8"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations);
  }, 60000);
  afterAll(async () => {
    for (const h of fixtures) await h.close();
    await db?.close(); if (admin) { await admin.query("drop database if exists " + name); await admin.close(); }
  });
  async function operator(overrides: Record<string, string | boolean> = {}) {
    const identity = (await db.query<{ system: string; oid: string }>(
      "select system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()"
    )).rows[0]!;
    const values: Record<string, string | boolean> = { operation: "check", "database-name": name, "system-identifier": identity.system,
      "database-oid": identity.oid, "expected-checksum": savedWorkRetentionChecksum, ...overrides };
    const args = Object.entries(values).flatMap(([key, value]) => value === true ? ["--" + key] : ["--" + key, String(value)]);
    return new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
      execFile(process.execPath, [fileURLToPath(new URL("../../ops/designer-workspace/saved-work-schema-operation.mjs", import.meta.url)), ...args],
        { env: { ...process.env, DATABASE_URL: connectionString }, timeout: 15000 },
        (error, stdout, stderr) => resolve({ code: error ? Number(error.code) || 1 : 0, stdout, stderr }));
    });
  }
  it("the explicit operator is read-only by default and refuses the wrong database or code", async () => {
    expect(await operator()).toMatchObject({ code: 0 });
    expect((await operator({ "system-identifier": "0", operation: "install", apply: true })).code).not.toBe(0);
    expect((await operator({ "expected-checksum": "0".repeat(64), operation: "install", apply: true })).code).not.toBe(0);
    expect((await operator({ operation: "install" })).code).not.toBe(0);
    expect(await savedWorkReadTable(db)).toBe("ai_private_results");
  });
  async function setup(remainingMs = 9000, target = db) {
    const h = await agentAppFixture(target); fixtures.push(h);
    const originalCreate = h.creative.createTask.getMockImplementation()!, originalRead = h.creative.task.getMockImplementation()!;
    const times = new Map<string, string>();
    h.creative.createTask.mockImplementation(async (user, input) => {
      const task = await originalCreate(user, input);
      const result = task.result as { creative_agent: { design_brief: Record<string, unknown> } };
      result.creative_agent.design_brief.product_type = "shirt";
      // Synthetic upstream completion nearly one hour ago. The REAL artifact
      // adapter retains its one-hour policy; no DB clock or expiry guard is patched.
      const updatedAt = new Date(Date.now() - 3600000 + remainingMs).toISOString();
      times.set(task.taskId, updatedAt); return { ...task, updatedAt };
    });
    h.creative.task.mockImplementation(async id => ({ ...await originalRead(id), updatedAt: times.get(id)! }));
    return h;
  }
  async function creative(h: Harness) {
    const input = h.createInput(); await h.runtime().service.create(h.userId, "creative", input);
    await h.runtime().scheduler.runOnce();
    const task = await h.runtime().service.get(h.userId, input.idempotencyKey);
    expect(task.state).toBe("completed"); return task;
  }
  async function untilExpired(id: string) {
    const row = (await db.query<{ remaining: number }>("select greatest(0,extract(epoch from expires_at-clock_timestamp()))::float8 remaining from ai_private_results where generation_id=$1::uuid", [id])).rows[0]!;
    expect(row.remaining).toBeLessThan(20);
    await new Promise(resolve => setTimeout(resolve, row.remaining * 1000 + 80));
    expect((await db.query<{ expired: boolean }>("select expires_at<=clock_timestamp() expired from ai_private_results where generation_id=$1::uuid", [id])).rows[0]?.expired).toBe(true);
  }
  it("shares the original migration lock and leaves no schema when another migration owns it", async () => {
    await db.run(async tx => {
      await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
      const result = await operator({ operation: "install", apply: true });
      expect(result.code).not.toBe(0);
      expect(await savedWorkReadTable(db)).toBe("ai_private_results");
    });
  }, 20000); // The operator waits its full lock_timeout (5s) before refusing, plus a process start.
  it("reproduces the legacy expiry and does not resurrect old confirmations on installation", async () => {
    const h = await setup(), task = await creative(h), sources = createPostgresTryOnSourceRepository(db);
    const legacyOwner = await setup(3600000), legacy = await creative(legacyOwner);
    const legacyChoice = { ...legacy.design!, idempotencyKey: randomUUID() };
    const originalConfirmation = await legacyOwner.runtime().service.confirm(legacyOwner.userId, legacy.id, legacyChoice);
    await h.runtime().service.confirm(h.userId, task.id, { ...task.design!, idempotencyKey: randomUUID() });
    expect((await sources.list(h.userId, "work")).items.map(row => row.id)).toContain(task.id);
    await untilExpired(task.id);
    expect((await sources.list(h.userId, "work")).items).toEqual([]);
    expect((await h.request("/api/ai/private-results/" + task.id + "/content")).status).toBe(404);
    const ledger = (await db.query("select id,checksum from app_schema_migrations order by id")).rows;
    const installed = await operator({ operation: "install", apply: true });
    expect(installed).toMatchObject({ code: 0 });
    expect(JSON.parse(installed.stdout).status).toBe("saved-work-schema-installed");
    expect((await db.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
    expect(await savedWorkReadTable(db)).toBe("saved_work.private_results");
    expect((await db.query("select * from saved_work.assets")).rows).toEqual([]);
    expect(await legacyOwner.runtime().service.confirm(legacyOwner.userId, legacy.id, legacyChoice))
      .toEqual({ ...originalConfirmation, replayed: true });
    expect((await db.query("select generation_id from saved_work.assets where generation_id=$1::uuid", [legacy.id])).rows).toHaveLength(1);
    expect((await createPostgresPrivateResultRepository(db).authorize(legacyOwner.userId, legacy.id)).expiresAt).toBe(SAVED_WORK_EXPIRY);

    expect((await sources.list(h.userId, "work")).items).toEqual([]);
  }, 25000);
  it("the maintenance operator refuses a missing saving hook without repairing it", async () => {
    await db.query("alter table ai_design_confirmations disable trigger saved_work_confirmation");
    try {
      const commands: Record<string, string | boolean>[] = [{}, { operation: "install", apply: true }];
      for (const options of commands) {
        const result = await operator(options);
        expect(result.code).not.toBe(0);
        expect(JSON.parse(result.stderr)).toEqual({ status: "saved-work-schema-operation-failed", code: "SAVED_WORK_SCHEMA_OPERATION_REFUSED" });
        expect((await db.query("select tgenabled from pg_trigger where tgrelid='ai_design_confirmations'::regclass and tgname='saved_work_confirmation'")).rows[0]?.tgenabled).toBe("D");
      }
    } finally {
      await db.query("alter table ai_design_confirmations enable trigger saved_work_confirmation");
    }
    const result = await operator();
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).status).toBe("saved-work-schema-verified");
  });
  it("preserves the exact work after expiry for content, history, confirmation, scene and try-on; delete still wins", async () => {
    const h = await setup(12000), work = await creative(h), transient = await creative(h);
    const key = randomUUID(), choice = { ...work.design!, idempotencyKey: key };
    const confirmation = await h.runtime().service.confirm(h.userId, work.id, choice);
    const original = (await db.query("select expires_at,object_key,sha256 from ai_private_results where generation_id=$1::uuid", [work.id])).rows[0];
    expect((await db.query("select * from saved_work.assets where generation_id=$1::uuid", [work.id])).rows).toHaveLength(1);
    await untilExpired(transient.id);
    expect((await db.query("select expires_at,object_key,sha256 from ai_private_results where generation_id=$1::uuid", [work.id])).rows[0]).toEqual(original);
    const retained = await createPostgresPrivateResultRepository(db).authorize(h.userId, work.id);
    expect(retained.expiresAt).toBe(SAVED_WORK_EXPIRY);
    const media = createAgentMediaService(createPostgresAgentMediaRepository(db), h.object.storage,
      { origin: "https://synthetic.invalid", ttlMs: 60000, timeoutMs: 5000 });
    const grant = await media.issuer.issue(retained);
    expect(Date.parse(grant.expiresAt) - Date.now()).toBeGreaterThan(0);
    expect(Date.parse(grant.expiresAt) - Date.now()).toBeLessThanOrEqual(60000);
    const token = new URL(grant.url).searchParams.get("access_token")!;
    expect(await media.read(token, new AbortController().signal)).toMatchObject({ expiresAt: grant.expiresAt });

    expect((await h.runtime().service.get(h.userId, work.id))).toMatchObject({ state: "completed", assets: [{ expiresAt: SAVED_WORK_EXPIRY }] });
    const sources = createPostgresTryOnSourceRepository(db);
    expect((await sources.list(h.userId, "work")).items.map(row => row.id)).toEqual([work.id]);
    const content = "/api/ai/private-results/" + work.id + "/content";
    const response = await h.request(content);
    expect(response.status).toBe(200); expect((await response.arrayBuffer()).byteLength).toBe(retained.byteLength);
    expect((await h.request(content, undefined, h.foreign)).status).toBe(404);
    expect((await h.request("/api/ai/private-results/" + transient.id + "/content")).status).toBe(404);
    expect(await h.runtime().service.confirm(h.userId, work.id, choice)).toMatchObject({ confirmationId: confirmation.confirmationId, replayed: true });
    await h.runtime().service.confirm(h.userId, work.id, { ...choice, idempotencyKey: randomUUID() });
    expect((await db.query("select * from saved_work.assets where generation_id=$1::uuid", [work.id])).rows).toHaveLength(1);
    // Saved work is excluded even though the unmodified underlying expiry view has it.
    expect((await db.query("select generation_id from saved_work.expiring_cleanup_sources where generation_id=$1::uuid", [work.id])).rows).toHaveLength(1);
    expect((await db.query("select generation_id from ai_private_cleanup_sources where generation_id=$1::uuid", [work.id])).rows).toEqual([]);
    expect((await db.query("select generation_id from ai_private_cleanup_sources where generation_id=$1::uuid", [transient.id])).rows).toHaveLength(1);
    const scene = { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion,
      input: { projectId: h.projectId, modelId: null, selection: { confirmationId: confirmation.confirmationId,
        sourceTaskId: work.design!.taskId, sourceTaskVersion: work.design!.taskVersion,
        identityFingerprintSha256: work.design!.identitySha256, outputs: ["scene"], scene: "white studio" } } };
    await h.runtime().service.create(h.userId, "display", scene); await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, scene.idempotencyKey)).state).toBe("completed");
    const tryOn = captureAgentAppCommand("display", { idempotencyKey: randomUUID(), expectedPriceVersion: h.policies.display.priceVersion,
      input: { projectId: h.projectId, mode: "try_on", modelId: randomUUID(), scene: "studio", items: [{ source: "work", id: work.id, slot: "top" }] } });
    await createPostgresAgentAppTaskRepository(db).admit(h.userId, tryOn, h.policies.display);
    expect(await sources.admitted(h.userId, tryOn.id)).toHaveLength(1);
    expect((await h.request("/api/ai/private-results/" + work.id, undefined, h.foreign, "DELETE")).status).toBe(404);
    expect((await h.request("/api/ai/private-results/" + work.id, undefined, h.userId, "DELETE")).status).toBe(204);
    await expect(media.read(token, new AbortController().signal)).rejects.toThrow();
    expect((await h.request(content)).status).toBe(404);
    expect((await sources.list(h.userId, "work")).items).toEqual([]);
    await expect(sources.admitted(h.userId, tryOn.id)).rejects.toThrow();
    await expect(h.runtime().service.confirm(h.userId, work.id, choice)).rejects.toThrow();
    expect((await db.query("select generation_id from ai_private_cleanup_sources where generation_id=$1::uuid", [work.id])).rows).toHaveLength(1);
  }, 30000);
  it("preservation cannot be forged, edited or deleted and a partial schema fails closed", async () => {
    const h = await setup(), task = await creative(h);
    await expect(db.query("insert into saved_work.assets(generation_id,user_id,confirmation_id,object_key,storage_identity,sha256) select generation_id,user_id,$2::uuid,object_key,storage_identity,sha256 from ai_private_results where generation_id=$1::uuid", [task.id, randomUUID()])).rejects.toThrow("SAVED_WORK_SOURCE_UNAVAILABLE");
    await h.runtime().service.confirm(h.userId, task.id, { ...task.design!, idempotencyKey: randomUUID() });
    await expect(db.query("delete from saved_work.assets where generation_id=$1::uuid", [task.id])).rejects.toThrow("SAVED_WORK_EVIDENCE_IMMUTABLE");
    await expect(db.query("update saved_work.assets set sha256=repeat('0',64) where generation_id=$1::uuid", [task.id])).rejects.toThrow("SAVED_WORK_EVIDENCE_IMMUTABLE");
    await expect(db.run(async tx => {
      await tx.query("update saved_work.schema_version set checksum='wrong'");
      await savedWorkReadTable(tx);
    })).rejects.toMatchObject({ code: "SAVED_WORK_SCHEMA_REQUIRED" });
    expect(await savedWorkReadTable(db)).toBe("saved_work.private_results");
    await installSavedWorkRetentionSchema(db);
  });

  it("serializes duplicate confirmations and concurrent deletion without resurrecting the work", async () => {
    const h = await setup(20000), task = await creative(h), before = await h.credit();
    const choice = { ...task.design!, idempotencyKey: randomUUID() };
    const confirmed = await Promise.all(Array.from({ length: 6 }, () => h.runtime().service.confirm(h.userId, task.id, choice)));
    expect(new Set(confirmed.map(row => row.confirmationId)).size).toBe(1);
    expect(confirmed.filter(row => !row.replayed)).toHaveLength(1);
    const outcomes = await Promise.allSettled([
      h.runtime().service.confirm(h.userId, task.id, { ...choice, idempotencyKey: randomUUID() }),
      createPostgresPrivateResultRepository(db).revoke(h.userId, task.id),
    ]);
    expect(outcomes[1]?.status).toBe("fulfilled");
    await expect(createPostgresPrivateResultRepository(db).authorize(h.userId, task.id)).rejects.toThrow();
    expect((await db.query("select saved_work.retained($1::uuid) retained", [task.id])).rows[0]?.retained).toBe(false);
    expect((await db.query("select * from saved_work.assets where generation_id=$1::uuid", [task.id])).rows).toHaveLength(1);
    expect(await h.credit()).toEqual(before);
  });
  it("the real cleanup worker removes expired and deleted objects, preserving a saved object after the real grace period", async () => {
    const cleanupName = "saved_cleanup_" + randomUUID().replaceAll("-", "");
    await admin.query("create database " + cleanupName);
    const connection = new URL(url!); connection.pathname = "/" + cleanupName;
    const target = createPostgresDatabase({ connectionString: connection.toString() });
    try {
      await target.query(await readFile(new URL("../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", import.meta.url), "utf8"));
      await applyPostgresMigrations(target, designerOrderIntentsMigrations);
      await installSavedWorkRetentionSchema(target);
      const h = await setup(9000, target);
      const work = await creative(h), temporary = await creative(h), deleted = await creative(h);
      const results = createPostgresPrivateResultRepository(target);
      for (const task of [work, deleted])
        await h.runtime().service.confirm(h.userId, task.id, { ...task.design!, idempotencyKey: randomUUID() });
      const saved = await results.authorize(h.userId, work.id), removed = await results.authorize(h.userId, deleted.id);
      const temp = await results.authorize(h.userId, temporary.id);
      await results.revoke(h.userId, deleted.id);
      const cleanup = createPrivateCleanupService(createPostgresPrivateCleanupRepository(target), h.object.storage, 5000);
      expect(await cleanup.processNext("saved-retention-test", 90)).toBeNull();
      const remaining = (await target.query<{ seconds: number }>(
        "select greatest(0,extract(epoch from (max(expires_at)+interval '60 seconds'-clock_timestamp())))::float8 seconds from ai_private_results"
      )).rows[0]!.seconds;
      expect(remaining).toBeLessThan(75);
      await new Promise(resolve => setTimeout(resolve, remaining * 1000 + 80));
      const receipts = [await cleanup.processNext("saved-retention-test", 90), await cleanup.processNext("saved-retention-test", 90)];
      expect(receipts.map(row => row?.objectKey).sort()).toEqual([removed.objectKey, temp.objectKey].sort());
      expect(await cleanup.processNext("saved-retention-test", 90)).toBeNull();
      expect(h.object.objects.size).toBe(1);
      const response = await h.request("/api/ai/private-results/" + work.id + "/content");
      expect(response.status).toBe(200);
      expect((await response.arrayBuffer()).byteLength).toBe(saved.byteLength);
      expect((await target.query("select state from ai_private_cleanup_jobs")).rows.map(row => row.state))
        .toEqual(["absence_observed", "absence_observed"]);
      await expect(h.runtime().service.confirm(h.userId, deleted.id, { ...deleted.design!, idempotencyKey: randomUUID() })).rejects.toThrow();
    } finally { await target.close(); await admin.query("drop database " + cleanupName); }
  }, 110000);
});
