import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { readPostgresSchemaGate } from "../../server/storage/postgres/runtime-schema-gate.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { DISPLAY_PRODUCT_SCHEMA, displayProductMigrations, readDisplayProductSchema } from "../../server/candidates/display-product-migrations.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("display product release ledger candidate", () => {
  let database: Database, admin: Database; const name = `display_ledger_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; database = createPostgresDatabase({ connectionString: target.href });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await database.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(database, designerOrderIntentsMigrations);
  }, 30000);
  afterAll(async () => { await database?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  it("accepts the exact 0138 baseline and applies the candidate only in an isolated database", async () => {
    expect((await readPostgresSchemaGate(database, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible).toBe(true);
    expect((await readDisplayProductSchema(database)).compatible).toBe(false);
    const result = await applyPostgresMigrations(database, displayProductMigrations);
    expect(result.applied).toEqual(displayProductMigrations.slice(designerOrderIntentsMigrations.length).map(value => value.id));
    expect(await readDisplayProductSchema(database)).toMatchObject({ compatible: true, databaseSchemaVersion: DISPLAY_PRODUCT_SCHEMA });
    expect((await readPostgresSchemaGate(database, designerOrderIntentsMigrations, "0138_designer_order_intents")).compatible).toBe(false);
  });
});
