// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { captureDesignerCreate, captureDesignerTurn } from "../../server/context/designer-session.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { createPostgresDesignerRepository } from "../../server/storage/postgres/designer-session-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const url = process.env.DESIGNER_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") {
  throw Error("ISOLATED_DESIGNER_DATABASE_REQUIRED");
}
const readSql = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const drainSql = readSql("ops/review-policy/drain.sql");
type Snapshot = { protocol_version: number; observed_at: string; counters: Record<string, number> };

describe.skipIf(!url).sequential("read-only review switch drain evidence", () => {
  let database: Database, admin: Database, h: Awaited<ReturnType<typeof agentAppFixture>>;
  const name = `review_drain_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    await admin.query(`create database ${name}`);
    const connection = new URL(url!); connection.pathname = `/${name}`;
    database = createPostgresDatabase({ connectionString: connection.toString() });
    for (const migration of ["0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"]) {
      await database.query(readSql(`ido-ai-engine/backend/migrations/${migration}`));
    }
    await applyPostgresMigrations(database, designerAppRuntimeMigrations);
    await installDesignerGenerationSchema(database);
    h = await agentAppFixture(database);
  }, 60000);
  afterAll(async () => {
    await h?.close(); await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); }
  });
  async function snapshot() {
    return database.run(async tx => {
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      expect((await tx.query("SHOW transaction_read_only")).rows[0]).toEqual({ transaction_read_only: "on" });
      return (await tx.query<{ drain_snapshot: Snapshot }>(drainSql)).rows[0]!.drain_snapshot;
    });
  }
  it("returns bounded counts from the installed schema without task content", async () => {
    const result = await snapshot();
    expect(Object.keys(result).sort()).toEqual(["counters", "observed_at", "protocol_version"]);
    expect(result.protocol_version).toBe(1);
    expect(Date.now() - Date.parse(result.observed_at)).toBeLessThan(30000);
    expect(result.counters).toEqual({
      modelUnresolved: 0, reservedCredits: 0, agentActive: 0, apiActive: 0,
      creativeSubmissionUnknown: 0, displaySubmissionUnknown: 0, designerActive: 0,
      designerOutcomeUnknown: 0, designerPendingIntents: 0, privatePublicationPending: 0,
      displayPublicationPending: 0, creativeMetadataPending: 0,
    });
    expect(JSON.stringify(result)).not.toContain(h.userId);
  });
  it("sees API admission and reserved credits before an engine task exists, then clears on delivery", async () => {
    const input = h.createInput();
    expect((await h.request("/api/ai/agent-tasks/creative", input)).status).toBe(202);
    const before = await snapshot();
    expect(before.counters).toMatchObject({ apiActive: 1, reservedCredits: 1, agentActive: 0 });
    expect((await snapshot()).counters).toEqual(before.counters);
    expect(h.creative.createTask).not.toHaveBeenCalled();
    await h.runtime().scheduler.runOnce();
    expect((await h.runtime().service.get(h.userId, input.idempotencyKey)).state).toBe("completed");
    expect(Object.values((await snapshot()).counters).every(count => count === 0)).toBe(true);
    expect(await h.credit()).toMatchObject({ reserved_credits: 0, lifetime_charged_credits: 1 });
    expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("keeps a completed dialogue's pending generation intent visible between worker phases", async () => {
    const repository = createPostgresDesignerRepository(database, false, true);
    const allowance = { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10,
      expiresAt: new Date(Date.now() + 3600000).toISOString() };
    const { item: session } = await repository.create(h.userId, captureDesignerCreate({
      idempotencyKey: randomUUID(), template: { id: "synthetic-template", title: "夹克", productType: "服装" }, attributes: {},
    }));
    const turn = randomUUID();
    await repository.enqueue(h.userId, session.id, captureDesignerTurn({
      idempotencyKey: turn, expectedVersion: 1, message: "保留剪裁，改为灰色山脊图案", attributes: {},
      generation: { expectedPriceVersion: h.policies.creative.priceVersion },
    }), allowance, "synthetic", "drain-test", h.policies.creative.scopeHash);
    expect((await snapshot()).counters).toMatchObject({ designerActive: 1, designerPendingIntents: 1, apiActive: 0, agentActive: 0 });
    const claim = await repository.claim(allowance, "synthetic", "drain-test");
    expect(claim).not.toBeNull();
    await repository.finish(claim!, designerGuide());
    const before = await snapshot();
    expect(before.counters).toMatchObject({ designerActive: 0, designerPendingIntents: 1, apiActive: 0, agentActive: 0 });
    expect((await snapshot()).counters).toEqual(before.counters);
    expect((await database.query("select state,task_id from designer_generation.intents where id=$1::uuid", [turn])).rows)
      .toEqual([{ state: "pending", task_id: null }]);
    expect((await database.query("select id from ai_generation_jobs where id=$1::uuid", [turn])).rows).toHaveLength(0);
    expect(h.creative.createTask).toHaveBeenCalledOnce();
  });
  it("reports unresolved provider dispatches even when no engine task is running", async () => {
    const allowance = randomUUID(), task = randomUUID(), hash = "a".repeat(64);
    await database.query(`insert into agent_model_allowances(id,policy_sha256,image_limit,vision_limit,expires_at)
      values($1,$2,1,1,clock_timestamp()+interval '1 hour')`, [allowance, hash]);
    await database.query(`insert into agent_model_invocations(allowance_id,invocation_sha256,task_id,user_id,project_id,
      capability,request_sha256,claim_token) values($1,$2,$3::uuid,$4::uuid,$5::uuid,'image',$2,$6::uuid)`,
    [allowance, hash, task, h.userId, h.projectId, randomUUID()]);
    expect((await snapshot()).counters).toMatchObject({ modelUnresolved: 1, agentActive: 0, apiActive: 0 });
    expect((await database.query("select receipt,completed_at from agent_model_invocations where task_id=$1::uuid", [task])).rows)
      .toEqual([{ receipt: null, completed_at: null }]);
  });
});
