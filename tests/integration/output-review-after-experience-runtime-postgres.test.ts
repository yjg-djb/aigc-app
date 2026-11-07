// @vitest-environment node
// Regression for the 2026-11-07 recovery start failure: ai-experience-runtime.sql (part of the 0148 release) rewrites one
// statement of guard_agent_app_failure() after output review recorded the guard's hash in its immutable baseline, so the
// Agent host refused every start (AI_OUTPUT_REVIEW_SCHEMA_REQUIRED) and the API exited 64.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { displayAccountErasureMigrations } from "../../server/candidates/display-account-erasure-migrations.ts";
import { installOutputReviewSchema, verifyOutputReviewSchema, EXPERIENCE_GUARD_REWRITE } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installMessageCenterSchema } from "../../server/storage/postgres/message-center-schema.ts";
import { installExperiencePolicySchema } from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import { installExperienceRuntime } from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");

describe("output review guard rewrite constants", () => {
  it("are exactly the experience runtime's guard patch", async () => {
    const sql = await readFile("server/storage/postgres/ai-experience-runtime.sql", "utf8");
    const match = /\('guard_agent_app_failure\(\)', '((?:[^']|'')*)',\s*'((?:[^']|'')*)'\)/u.exec(sql);
    expect(match?.slice(1).map(text => text.replaceAll("''", "'"))).toEqual([EXPERIENCE_GUARD_REWRITE.before, EXPERIENCE_GUARD_REWRITE.after]);
  });
});

describe.skipIf(!url).sequential("output review on a database migrated 0138 to 0148", () => {
  const name = `output_review_${randomUUID().replaceAll("-", "")}`;
  let admin: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>;
  const verify = () => db.run(tx => verifyOutputReviewSchema(tx));
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; db = createPostgresDatabase({ connectionString: target.href });
    for (const f of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await db.query((await readFile(`ido-ai-engine/backend/migrations/${f}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(db, designerOrderIntentsMigrations); await installDesignerGenerationSchema(db); await installCreativeMaterialSchema(db);
    await installOutputReviewSchema(db);
  }, 60000);
  afterAll(async () => {
    await db?.close();
    if (admin) { await admin.query(`drop database if exists ${name} with (force)`); await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); }
  });

  it("accepts the recorded guard on 0138", async () => { await expect(verify()).resolves.toBeUndefined(); });

  it("accepts exactly the experience runtime rewrite after 0148", async () => {
    await applyPostgresMigrations(db, displayAccountErasureMigrations);
    await installMessageCenterSchema(db); await installExperiencePolicySchema(db); await installExperienceRuntime(db);
    const source = (await db.query<{ source: string }>("select prosrc source from pg_proc where oid='guard_agent_app_failure()'::regprocedure")).rows[0]!.source;
    expect(source).toContain(EXPERIENCE_GUARD_REWRITE.after);
    await expect(verify()).resolves.toBeUndefined();
  });

  it("still refuses any other change to the guard", async () => {
    const body = (await db.query<{ body: string }>("select pg_get_functiondef('guard_agent_app_failure()'::regprocedure) body")).rows[0]!.body;
    const changed = body.replace(EXPERIENCE_GUARD_REWRITE.after, EXPERIENCE_GUARD_REWRITE.after + " perform 1;");
    expect(changed).not.toBe(body);
    await db.query(changed);
    try { await expect(verify()).rejects.toMatchObject({ code: "AI_OUTPUT_REVIEW_SCHEMA_REQUIRED" }); }
    finally { await db.query(body); }
    await expect(verify()).resolves.toBeUndefined();
  });
});
