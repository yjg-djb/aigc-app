import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe,expect,it } from "vitest";

const migration=readFileSync(resolve(process.cwd(),"supabase/migrations/20260731152505_add_policy_governance_read_models_v1.sql"),"utf8");

describe("policy governance database read models",() => {
  it("uses matching keyset indexes and bounded, offset-free list functions",() => {
    expect(migration).toMatch(/brand_registry_status_keyset_v1_idx[\s\S]+\(status,updated_at desc,id desc\)/i);
    expect(migration).toMatch(/ip_license_status_expiry_keyset_v1_idx[\s\S]+\(status,expires_at asc,id asc\)[\s\S]+include \(starts_at\)/i);
    expect(migration).toMatch(/sensitive_term_rule_status_keyset_v1_idx[\s\S]+\(status,updated_at desc,id desc\)/i);
    for (const name of ["list_brand_registry_v1","list_ip_license_grants_v1","list_sensitive_term_rules_v1"]) {
      const section=migration.split(`function public.${name}`)[1].split("create or replace function public.")[0];
      expect(section).toMatch(/p_limit integer[\s\S]+p_limit not between 1 and 51[\s\S]+limit p_limit/i);
      expect(section).not.toMatch(/\boffset\b|select\s+\*/i);
    }
  });

  it("never projects private evidence paths, normalized match keys, or actor ids",() => {
    const licenseList=migration.split("function public.list_ip_license_grants_v1")[1].split("create or replace function public.get_ip_license_grant_v1")[0];
    const returnedColumns=licenseList.split(") returns table(")[1].split(")\nlanguage")[0];
    expect(licenseList).toContain("license.evidence_object_path is not null");
    expect(returnedColumns).not.toMatch(/evidence_object_path/i);
    const allReturnedColumns=[...migration.matchAll(/returns table\(([\s\S]*?)\)\nlanguage/gi)].map(match => match[1]).join("\n");
    expect(allReturnedColumns).not.toMatch(/normalized_name|normalized_term|created_by|reviewed_by/i);
  });

  it("keeps all read functions invoker-only and executable only by the service role",() => {
    expect(migration.match(/stable\s+security invoker\s+set search_path = ''/gi)).toHaveLength(8);
    expect(migration).toMatch(/revoke all on function public\.get_policy_governance_summary_v1[\s\S]+public\.get_merchant_policy_options_v1\(uuid,timestamptz\)[\s\S]+from public,anon,authenticated,service_role/i);
    expect(migration).toMatch(/grant execute on function public\.get_policy_governance_summary_v1[\s\S]+to service_role/i);
    expect(migration).not.toMatch(/grant\s+(select|insert|update|delete|all)[\s\S]+to\s+(anon|authenticated)/i);
  });
});
