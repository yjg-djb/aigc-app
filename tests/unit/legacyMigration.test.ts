import path from "node:path";
import { describe,expect,it } from "vitest";

import { buildKeycloakUsers,buildMigrationPlan,loadLegacyExport } from "../../scripts/migrate-legacy-export.ts";

const fixture=path.resolve("tests/fixtures/legacy-export");

describe("legacy export migration",()=>{
  it("loads the offline export and accounts for every table and object",async()=>{
    const exported=await loadLegacyExport(fixture);
    expect(Object.keys(exported.tables)).toHaveLength(16);
    expect(Object.values(exported.tables).reduce((total,rows)=>total+rows.length,0)).toBe(17);
    expect(exported.storage).toHaveLength(1);
    expect(exported.manifestHash).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("preserves account ids and roles while forcing password and TOTP setup",async()=>{
    const exported=await loadLegacyExport(fixture);
    const users=buildKeycloakUsers(exported.users,exported.tables.profiles);
    expect(users).toHaveLength(2);
    expect(users[1]).toMatchObject({
      email:"merchant@example.test",
      realmRoles:["merchant"],
      requiredActions:["UPDATE_PASSWORD","CONFIGURE_TOTP"],
      attributes:{account_id:["10000000-0000-4000-8000-000000000002"]},
    });
    expect(JSON.stringify(users)).not.toContain("password");
  });

  it("accounts for archived rows and every compatible target in the dry-run plan",async()=>{
    const exported=await loadLegacyExport(fixture),plan=buildMigrationPlan(exported);
    expect(plan.archivedRows).toBe(19);
    expect(plan.materialized).toMatchObject({
      "profiles->profiles":2,
      "products->products":1,
      "favorites->product_favorites":1,
      "generation_jobs->ai_generation_jobs":1,
    });
  });

  it("infers the merchant role from store ownership when legacy metadata has no role",()=>{
    const users=buildKeycloakUsers(
      [{id:"10000000-0000-4000-8000-000000000003",email:"owner@example.test",app_metadata:{}}],
      [],
      [{id:"30000000-0000-4000-8000-000000000001",owner_id:"10000000-0000-4000-8000-000000000003"}],
    );
    expect(users[0]).toMatchObject({realmRoles:["merchant"],requiredActions:["UPDATE_PASSWORD","CONFIGURE_TOTP"]});
  });
});
