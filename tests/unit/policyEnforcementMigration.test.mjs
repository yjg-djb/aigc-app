import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(resolve(process.cwd(),"supabase/migrations/20260731161303_add_policy_enforcement_read_models_v1.sql"),"utf8");
const sensitive=migration.split("function public.evaluate_sensitive_policy_v1")[1].split("create or replace function public.evaluate_product_rights_v1")[0];
const rights=migration.split("function public.evaluate_product_rights_v1")[1].split("revoke all on function")[0];

describe("runtime policy enforcement database read models",() => {
  it("evaluates the complete scoped rule set before bounding returned identifiers",() => {
    expect(sensitive).toMatch(/rule\.status='active'[\s\S]+rule\.scopes @> array\[p_scope\]::text\[\]/i);
    expect(sensitive).toMatch(/matched_summary[\s\S]+count\(\*\)::bigint[\s\S]+bounded_ids[\s\S]+limit 100/i);
    expect(sensitive).not.toContain("limit 1000");
    expect(sensitive).toMatch(/md5\(rule\.normalized_term\)[\s\S]+policy_snapshot/i);
    expect(sensitive).not.toMatch(/returns table\([\s\S]*\bterm\s+text/i);
  });

  it("uses one fixed checked time and never returns private license evidence",() => {
    expect(rights).toMatch(/p_checked_at timestamptz[\s\S]+brand_registry[\s\S]+ip_license_grants/i);
    expect(rights).toMatch(/license\.evidence_object_path is not null as evidence_attached/i);
    expect(rights.split("language plpgsql")[0]).not.toMatch(/evidence|object_path/i);
    for (const reason of [
      "brand_not_active","brand_license_required","ip_license_not_active",
      "ip_license_evidence_missing","ip_license_not_effective",
      "ip_license_brand_mismatch","ip_license_category_mismatch",
    ]) expect(rights).toContain(`'${reason}'`);
  });

  it("keeps both versioned functions invoker-secured and service-role only",() => {
    expect(migration.match(/security invoker/g)).toHaveLength(2);
    expect(migration.match(/set search_path = ''/g)).toHaveLength(2);
    expect(migration).toMatch(/revoke all on function public\.evaluate_sensitive_policy_v1[\s\S]+from public,anon,authenticated,service_role/i);
    expect(migration).toMatch(/grant execute on function public\.evaluate_sensitive_policy_v1[\s\S]+to service_role/i);
    expect(migration).not.toMatch(/grant execute[\s\S]+to (?:anon|authenticated)/i);
    expect(migration).not.toMatch(/security definer/i);
  });
});
