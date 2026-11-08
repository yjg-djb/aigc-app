// @vitest-environment node
import { randomUUID } from "node:crypto";
import { runOutputReviewOperator } from "../fixtures/output-review-operator.ts";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { agentAppRuntimeMigrations, verifyAgentAppSchema } from "../../server/candidates/agent-app-migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { createDesignerOrderHostSchemaVerifier } from "../../server/candidates/designer-order-host-schema.ts";
import { startAgentAppHost } from "../../server/candidates/agent-app-host.ts";
import { installOutputReviewSchema, verifyOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installDesignerGenerationSchema, verifyDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installDesignerWorkspaceSchema, verifyDesignerWorkspaceSchema } from "../../server/storage/postgres/designer-workspace-schema.ts";
import { installSavedWorkRetentionSchema, verifySavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { agentAppHostEnvironment } from "../fixtures/agent-app-host.ts";
import { designerOrderHostProfileEnvironment } from "../fixtures/designer-order-host-profile.ts";

const url = process.env.AGENT_APP_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_AGENT_APP_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("Output review deployment is explicit and compatible with current candidate schemas", () => {
  let admin: Database, base: Database, full: Database;
  const names = ["review_host_", "review_full_"].map(prefix => prefix + randomUUID().replaceAll("-", ""));
  const connections: Database[] = [];
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! });
    for (const name of names) {
      await admin.query("create database " + name);
      const connection = new URL(url!); connection.pathname = "/" + name;
      connections.push(createPostgresDatabase({ connectionString: connection.toString() }));
    }
    [base, full] = connections as [Database, Database];
    await applyPostgresMigrations(base, agentAppRuntimeMigrations);
    await full.query(await readFile(new URL("../../ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql", import.meta.url), "utf8"));
    await applyPostgresMigrations(full, designerOrderIntentsMigrations);
    await installDesignerGenerationSchema(full); await installDesignerWorkspaceSchema(full); await installSavedWorkRetentionSchema(full);
  }, 60000);
  afterAll(async () => {
    for (const db of connections) await db.close();
    if (admin) { for (const name of names) await admin.query("drop database if exists " + name); await admin.close(); }
  });
  async function boot(enabled: boolean) {
    const h = await agentAppFixture(base, 300, "release_undelivered_v1"), closed = vi.fn();
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    try {
      const host = await startAgentAppHost({
        environment: { ...agentAppHostEnvironment(h.policies), AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED: String(enabled) }, logger,
        async openResources() { return { ...h.runtimeOptions(), async preflight() {}, async close() { closed(); } }; },
      });
      return { host, h, closed };
    } catch (error) { await h.close(); expect(closed).toHaveBeenCalledTimes(1); throw error; }
  }
  it("provides a target-pinned read-only operator and rejects writes without explicit arguments", async () => {
    const checked = await runOutputReviewOperator(base, names[0]!);
    expect(checked).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(checked.stdout)).toMatchObject({ status: "output-review-schema-not-installed", paidCalls: 0 });
    const refusals: { args: Record<string, string | boolean>; stage: string; code: string }[] = [
      { args: { operation: "install" }, stage: "arguments", code: "ARGUMENTS_REQUIRED" },
      { args: { operation: "install", apply: true, "system-identifier": "0" }, stage: "target", code: "DATABASE_TARGET_MISMATCH" },
      { args: { operation: "install", apply: true, "expected-checksum": "0".repeat(64) }, stage: "arguments", code: "EXPECTED_SCHEMA_CHECKSUM_MISMATCH" },
      { args: { operation: "recover", apply: true }, stage: "arguments", code: "ARGUMENTS_REQUIRED" },
    ];
    for (const refusal of refusals) {
      const result = await runOutputReviewOperator(base, names[0]!, refusal.args);
      expect(result.code).toBe(1); expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr)).toMatchObject({ stage: refusal.stage, code: refusal.code });
      expect(result.stderr).not.toMatch(/postgresql|synthetic_only|review_host_/u);
    }
    expect((await base.query("select to_regnamespace('output_review') present")).rows[0]?.present).toBeNull();
  });
  it("keeps the old host ready with the flag off and refuses flag on before schema installation", async () => {
    await expect(boot(true)).rejects.toMatchObject({ code: "AI_AGENT_APP_HOST_START_FAILED" });
    expect((await base.query("select to_regnamespace('output_review') present")).rows[0]?.present).toBeNull();
    const { host, h } = await boot(false);
    try { await expect.poll(() => host.snapshot().status).toBe("ready"); await verifyAgentAppSchema(base); }
    finally { await host.shutdown(); await h.close(); }
  });
  it("rolls back the entire new namespace when an existing guard is not the pinned baseline", async () => {
    const original = (await base.query<{ body: string }>("select pg_get_functiondef('guard_agent_app_failure()'::regprocedure) body")).rows[0]!.body;
    // This isolated synthetic database deliberately differs by one harmless comment.
    const altered = original.replace(/begin/iu, "begin\n -- synthetic altered baseline");
    expect(altered).not.toBe(original);
    await base.query(altered);
    try {
      await expect(installOutputReviewSchema(base)).rejects.toThrow("AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED");
      expect((await base.query("select to_regnamespace('output_review') present")).rows[0]?.present).toBeNull();
    } finally { await base.query(original); }
  });
  it("starts the enabled host only after installation while the old base schema verifier still passes", async () => {
    expect(await runOutputReviewOperator(base, names[0]!, { operation: "install", apply: true })).toMatchObject({ code: 0, stderr: "" });
    await verifyAgentAppSchema(base); await verifyOutputReviewSchema(base);
    const { host, h } = await boot(true);
    try {
      await expect.poll(() => host.snapshot().status).toBe("ready");
      const response = await fetch(`http://127.0.0.1:${host.address.port}/api/health/ready`);
      expect(response.status).toBe(200);
    } finally { await host.shutdown(); await h.close(); }
  });
  it("preserves the actual 0138 host gate and generation, draft and saved-work checksums and verifiers", async () => {
    const gate = createDesignerOrderHostSchemaVerifier({ database: full, environment: designerOrderHostProfileEnvironment() })!;
    const snapshot = async () => ({
      migrations: (await full.query("select id,checksum from app_schema_migrations order by id")).rows,
      generation: (await full.query("select * from designer_generation.schema_version")).rows,
      workspace: (await full.query("select * from designer_workspace.schema_version")).rows,
      retained: (await full.query("select * from saved_work.schema_version")).rows,
    });
    const before = await snapshot(); await gate.verify();
    await installOutputReviewSchema(full); await installOutputReviewSchema(full);
    await gate.verify(); await verifyDesignerGenerationSchema(full); await verifyDesignerWorkspaceSchema(full);
    await verifySavedWorkRetentionSchema(full); await verifyOutputReviewSchema(full);
    expect(await snapshot()).toEqual(before);
  });
});
