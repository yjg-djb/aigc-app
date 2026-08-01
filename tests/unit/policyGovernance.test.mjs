import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  matchSensitiveRules,
  normalizePolicyText,
  validateProductRights,
} from "../../server/services/policy-governance.mjs";

describe("brand, license, and sensitive policy governance", () => {
  it("normalizes Unicode and applies the strongest scoped exact/contains decision", () => {
    expect(normalizePolicyText("  ＩＤＯ   LoGo ")).toBe("ido logo");
    const result = matchSensitiveRules("这是 一比一复刻 商品", [
      { id:"monitor",term:"商品",normalized_term:"商品",match_mode:"contains",scopes:["product"],decision:"monitor",status:"active" },
      { id:"block",term:"一比一复刻",normalized_term:"一比一复刻",match_mode:"contains",scopes:["product","ai"],decision:"block",status:"active" },
      { id:"content-only",term:"复刻",normalized_term:"复刻",match_mode:"contains",scopes:["content"],decision:"review",status:"active" },
    ],"product");
    expect(result.decision).toBe("block");
    expect(result.ruleIds).toEqual(["block","monitor"]);
    expect(result).toMatchObject({matchedCount:2,ruleIdsTruncated:false});
    expect(result.policyVersion).toMatch(/^[a-f0-9]{32}$/u);
  });

  it("evaluates every applicable rule while bounding returned identifiers",() => {
    const rules=Array.from({length:1001},(_,index) => ({
      id:`rule-${String(index).padStart(4,"0")}`,
      term:`风险${index}`,
      normalized_term:`风险${index}`,
      match_mode:"contains",
      scopes:["product"],
      decision:index === 1000 ? "block" : "monitor",
      status:"active",
      version:1,
    }));
    const result=matchSensitiveRules(rules.map(rule => rule.term).join(" "),rules,"product");
    expect(result).toMatchObject({decision:"block",matchedCount:1001,ruleIdsTruncated:true});
    expect(result.ruleIds).toHaveLength(100);
    expect(result.ruleIds[0]).toBe("rule-1000");
  });

  it("rejects expired, cross-store, brand-mismatched, and category-mismatched licenses", () => {
    const product = {brand_id:"brand-a",ip_license_id:"license-a",category_id:"category-a"};
    const brand = {id:"brand-a",status:"active",owner_store_id:"store-a"};
    const valid = {id:"license-a",brand_id:"brand-a",licensee_store_id:"store-a",status:"active",starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z",category_ids:["category-a"],evidence_object_path:"ip-license-evidence/license-a/evidence.pdf"};
    expect(validateProductRights(product,"store-a",brand,valid,Date.parse("2026-07-29T00:00:00.000Z"))).toEqual({eligible:true,reason:"active_license"});
    expect(() => validateProductRights(product,"store-b",brand,valid,Date.parse("2026-07-29T00:00:00.000Z"))).toThrow("不属于当前店铺");
    expect(() => validateProductRights(product,"store-a",brand,{...valid,expires_at:"2026-02-01T00:00:00.000Z"},Date.parse("2026-07-29T00:00:00.000Z"))).toThrow("不属于当前店铺");
    expect(() => validateProductRights(product,"store-a",brand,{...valid,brand_id:"brand-b"},Date.parse("2026-07-29T00:00:00.000Z"))).toThrow("品牌与 IP 授权不匹配");
    expect(() => validateProductRights(product,"store-a",brand,{...valid,category_ids:["category-b"]},Date.parse("2026-07-29T00:00:00.000Z"))).toThrow("不覆盖当前商品类目");
    expect(() => validateProductRights({...product,ip_license_id:null},"store-b",brand,null,Date.parse("2026-07-29T00:00:00.000Z"))).toThrow("不是该品牌权利店铺");
  });

  it("keeps governance data server-only, immutable, idempotent, and blocks unsafe activation", () => {
    const migration = readFileSync(path.resolve(process.cwd(),"supabase/migrations/20260729152046_add_brand_ip_and_sensitive_policy_governance.sql"),"utf8");
    for (const table of ["brand_registry","ip_license_grants","sensitive_term_rules","policy_governance_events"]) {
      expect(migration).toContain(`alter table public.${table} enable row level security`);
    }
    expect(migration).toContain("evidence_object_path");
    expect(migration).not.toMatch(/evidence_(public_)?url\s+text/iu);
    expect(migration).toContain("create_policy_resource_idempotent");
    expect(migration).toContain("transition_policy_resource_idempotent");
    expect(migration).toContain("products_rights_activation_guard");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("char_length(btrim(p_source_event_key)) not between 8 and 200");
    expect(migration).toContain("[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}");
    expect(migration).not.toContain("[A-Za-z0-9._/-]{1,300}");
    expect(migration).toContain("to service_role");
    expect(migration).not.toMatch(/grant\s+(select|insert|update|delete|all)[\s\S]+to\s+(anon|authenticated)/iu);
    expect(migration).not.toContain("match_mode in ('exact','contains','regex')");
  });
});
