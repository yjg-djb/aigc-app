// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerAppRuntimeMigrations } from "../../server/candidates/agent-app-migrations.ts";
import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installPublicationMaterials, verifyPublicationMaterials } from "../../ops/creative-materials/schema.ts";

const connection=process.env.MATERIAL_TEST_DATABASE_URL;
if(connection && connection!=="postgresql://agent_app_test:synthetic_only@127.0.0.1:25437/agent_app")throw Error("ISOLATED_MATERIAL_DATABASE_REQUIRED");
describe.skipIf(!connection).sequential("atomic publication and material maintenance on deployed baseline",()=>{
  let db:ReturnType<typeof createPostgresDatabase>,admin:ReturnType<typeof createPostgresDatabase>;
  const name="materials_maintenance_"+randomUUID().replaceAll("-","");
  let ledger:unknown;
  beforeAll(async()=>{
    admin=createPostgresDatabase({connectionString:connection!});await admin.query("create database "+name);
    const url=new URL(connection!);url.pathname="/"+name;db=createPostgresDatabase({connectionString:url.toString()});
    await applyPostgresMigrations(db,designerAppRuntimeMigrations);
    ledger=(await db.query("select id,checksum from app_schema_migrations order by id")).rows;
  },60000);
  afterAll(async()=>{await db?.close();if(admin){await admin.query("drop database if exists "+name);await admin.close();}});
  it("refuses the wrong target without installing either overlay",async()=>{
    await expect(installPublicationMaterials(db,"wrong_database")).rejects.toThrow("MATERIALS_DATABASE_MISMATCH");
    expect((await db.query("select to_regnamespace('content_mutation_receipts')::text receipts,to_regnamespace('creative_material_internal')::text materials")).rows[0]).toEqual({receipts:null,materials:null});
  });
  it("rolls back receipts when the material prerequisite is absent",async()=>{
    await expect(installPublicationMaterials(db,name)).rejects.toThrow();
    expect((await db.query("select to_regnamespace('content_mutation_receipts')::text receipts,to_regnamespace('creative_material_internal')::text materials")).rows[0]).toEqual({receipts:null,materials:null});
  });
  it("installs and re-verifies both overlays without rewriting history",async()=>{
    await installDesignerGenerationSchema(db);
    await installPublicationMaterials(db,name);await verifyPublicationMaterials(db);
    await installPublicationMaterials(db,name);
    expect((await db.query("select id,checksum from app_schema_migrations order by id")).rows).toEqual(ledger);
    expect((await db.query("select count(*)::integer n from platform_ip_materials")).rows[0]?.n).toBe(0);
  });
});
