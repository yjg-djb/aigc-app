import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { displayProductMigrations } from "../../server/candidates/display-product-migrations.ts";
import { displaySourceErasureCandidate } from "../../server/storage/postgres/display-source-erasure-candidate.ts";

const url = process.env.TRY_ON_TEST_DATABASE_URL;
if (url !== undefined && url !== "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app") throw Error("ISOLATED_TRY_ON_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("restricted display source erasure candidate", () => {
  let database: Database, admin: Database;
  const name = `display_erase_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: url! }); await admin.query(`create database ${name}`);
    const target = new URL(url!); target.pathname = `/${name}`; database = createPostgresDatabase({ connectionString: target.href });
    for (const file of ["0002_creative_profiles.sql", "0003_durable_creative_tasks.sql", "0005_model_invocation_allowances.sql"])
      await database.query((await readFile(`ido-ai-engine/backend/migrations/${file}`, "utf8")).replaceAll("\r\n", "\n"));
    await applyPostgresMigrations(database, displayProductMigrations);
    await database.run(tx => displaySourceErasureCandidate.up(tx));
    await database.query("create role ido_display_erase_test_caller nologin");
    await database.query("grant usage on schema public to ido_display_erase_test_caller");
    await database.query("grant select on profiles,account_deletion_requests to ido_display_erase_test_caller");
    await database.query("grant select,delete on ai_wearable_items,ai_wearable_source_grants,ai_try_on_source_grants to ido_display_erase_test_caller");
  }, 30000);
  afterAll(async () => {
    await database?.close();
    if (admin) { await admin.query(`drop database if exists ${name}`); await admin.query("drop role if exists ido_display_erase_test_caller");
      await admin.query("drop role if exists ido_display_source_eraser_v1"); await admin.close(); }
  });
  it("requires explicit caller permission and a matching executing request, then removes only that account's sources", async () => {
    const a = randomUUID(), b = randomUUID(), request = randomUUID(), otherRequest = randomUUID(), product = randomUUID(), task = randomUUID(), key = randomUUID();
    const item = JSON.stringify({ source: "favorite", id: product, slot: "hand", garmentKey: key });
    const vehicle = JSON.stringify({ source: "favorite", id: product, productKey: key });
    const expires = new Date(Date.now() + 300_000).toISOString();
    // Only fixture seeding bypasses FK/authorization triggers; all operations under test retain every guard.
    await database.run(async tx => {
      await tx.query("set local session_replication_role=replica");
      await tx.query("insert into profiles(id,display_name,account_status) values($1,'A','deletion_executing'),($2,'B','deletion_executing')", [a, b]);
      await tx.query(`insert into account_deletion_requests(id,user_id,subject_hash,status,scheduled_for)
        values($1,$2,$3,'executing',now()),($4,$5,$6,'executing',now())`,
        [request, a, createHash("sha256").update(a).digest("hex"), otherRequest, b, createHash("sha256").update(b).digest("hex")]);
      await tx.query(`insert into ai_wearable_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
        values($1,$2,0,'favorite',$3,'hand',$4,$5),($6,$7,0,'favorite',$3,'hand',$4,$5)`, [task, a, product, key, item, randomUUID(), b]);
      await tx.query(`insert into ai_wearable_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
        values($1,$2,'favorite',$3,$4,$5,'image/png',$6),($7,$8,'favorite',$3,$4,$5,'image/png',$6)`,
      ["a".repeat(64), a, product, item, "f".repeat(64), expires, "b".repeat(64), b]);
      await tx.query(`insert into ai_try_on_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
        values($1,$2,'favorite',$3,$4,$5,'image/png',$6),($7,$8,'favorite',$3,$4,$5,'image/png',$6),
          ($9,$2,'favorite',$3,$10,$5,'image/png',$6)`,
      ["c".repeat(64), a, product, vehicle, "f".repeat(64), expires, "d".repeat(64), b, "e".repeat(64), item]);
    });
    await expect(database.query("delete from ai_wearable_items where user_id=$1", [a])).rejects.toThrow("AI_WEARABLE_SNAPSHOT_IMMUTABLE");
    await expect(database.query("delete from ai_wearable_source_grants where owner_id=$1", [a])).rejects.toThrow("AI_WEARABLE_SOURCE_GRANT_IMMUTABLE");
    await expect(database.query("delete from ai_try_on_source_grants where owner_id=$1", [a])).rejects.toThrow("AI_TRY_ON_SOURCE_GRANT_IMMUTABLE");
    await expect(database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("delete from ai_wearable_items where user_id=$1", [a]); })).rejects.toThrow("AI_WEARABLE_SNAPSHOT_IMMUTABLE");
    expect((await database.query("select pg_has_role('ido_display_erase_test_caller','ido_display_source_eraser_v1','member') member")).rows[0]).toEqual({ member: false });
    await expect(database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("select erase_display_sources_v1($1,$2)", [request, a]); })).rejects.toThrow(/permission denied/u);
    await database.query("grant execute on function erase_display_sources_v1(uuid,uuid) to ido_display_erase_test_caller");
    const visible = await database.run(async tx => { await tx.query("set local role ido_display_source_eraser_v1");
      await tx.query("select set_config('app.account_id',$1,true)", [a]);
      return (await tx.query("select p.id,p.account_status,r.id request_id,r.status from profiles p join account_deletion_requests r on r.user_id=p.id where p.id=$1", [a])).rows; });
    expect(visible).toEqual([{ id: a, account_status: "deletion_executing", request_id: request, status: "executing" }]);
    await expect(database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("select erase_display_sources_v1($1,$2)", [request, b]); })).rejects.toThrow("DISPLAY_ERASER_REQUEST_INVALID");
    const result = await database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      await tx.query("select set_config('app.account_id',$1,true)", [b]);
      const result = (await tx.query("select erase_display_sources_v1($1,$2) result", [request, a])).rows[0]!.result;
      expect((await tx.query("select current_setting('app.account_id',true) id")).rows[0]).toEqual({ id: b }); return result; });
    expect(result).toEqual({ wearableItems: 1, wearableGrants: 1, vehicleGrants: 1 });
    for (const [table, column] of [["ai_wearable_items", "user_id"], ["ai_wearable_source_grants", "owner_id"]]) {
      expect((await database.query(`select ${column} from ${table}`)).rows).toEqual([{ [column]: b }]);
    }
    expect((await database.query("select owner_id,token_sha256 from ai_try_on_source_grants order by token_sha256")).rows)
      .toEqual([{ owner_id: b, token_sha256: "d".repeat(64) }, { owner_id: a, token_sha256: "e".repeat(64) }]);
    const repeat = await database.run(async tx => { await tx.query("set local role ido_display_erase_test_caller");
      return (await tx.query("select erase_display_sources_v1($1,$2) result", [request, a])).rows[0]!.result; });
    expect(repeat).toEqual({ wearableItems: 0, wearableGrants: 0, vehicleGrants: 0 });
  });
});
