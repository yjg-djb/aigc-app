import { readFileSync } from "node:fs";
import path from "node:path";
import { describe,expect,it } from "vitest";

const migrationPath=path.resolve(process.cwd(),"supabase/migrations/20260731145325_add_platform_takeover_read_models_v1.sql");
const migration=readFileSync(migrationPath,"utf8");

describe("platform takeover read-model migration",() => {
  it("uses status-aware stable keyset indexes and bounded list arguments",() => {
    expect(migration).toContain("platform_admin_takeover_keyset_v1_idx");
    expect(migration).toContain("platform_admin_takeover_status_keyset_v1_idx");
    const list=migration.split("create or replace function public.list_platform_admin_takeover_plans_v1")[1]
      .split("create or replace function public.get_platform_admin_takeover_plan_v1")[0];
    expect(list).toMatch(/p_scope not in \('all','available','expired','activated','revoked'\)/i);
    expect(list).toMatch(/plan\.created_at < p_before_at[\s\S]+plan\.id < p_before_id/i);
    expect(list).toMatch(/order by plan\.created_at desc,plan\.id desc[\s\S]+limit p_limit/i);
  });

  it("keeps list, detail and eligibility projections free of credentials and actor identifiers",() => {
    const readModels=migration.split("create or replace function public.list_platform_admin_takeover_plans_v1")[1]
      .split("create or replace function public.activate_platform_admin_takeover_idempotent_v2")[0];
    expect(readModels).not.toMatch(/token_hash|source_event_key|activation_event_key|created_by|activated_by|revoked_by/i);
    expect(readModels).toContain("plan.status='armed'");
    expect(readModels).toContain("plan.expires_at > p_checked_at");
    expect(readModels).toContain("p_limit not between 1 and 3");
  });

  it("keeps every new function service-role only and returns the plan id after activation",() => {
    expect(migration).toMatch(/revoke all on function public\.list_platform_admin_takeover_plans_v1[\s\S]+from public,anon,authenticated,service_role/i);
    expect(migration).toMatch(/grant execute on function public\.list_platform_admin_takeover_plans_v1[\s\S]+to service_role/i);
    expect(migration).toContain("activate_platform_admin_takeover_idempotent_v2");
    expect(migration).toContain("return v_plan.id");
    expect(migration).toContain("return v_existing.resource_id::uuid");
  });
});
