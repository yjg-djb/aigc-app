import { describe,expect,it } from "vitest";

import {
  brandRegistryRecord,
  buildPolicyGovernanceSummary,
  ipLicenseGrantRecord,
  normalizePolicyGovernanceScope,
  paginatePolicyLicenses,
  policyGovernanceMatchesScope,
  sensitiveTermRuleRecord,
} from "../../server/services/policy-governance-read-model.mjs";

const checkedAt="2026-07-31T08:00:00.000Z";

function license(id,expiresAt,status="active") {
  return ipLicenseGrantRecord({
    id,brand_id:"51000000-0000-4000-8000-000000000001",ip_name:`授权 ${id.at(-1)}`,
    licensor_name:"品牌权利主体",licensee_store_id:"21000000-0000-4000-8000-000000000001",
    territories:["中国大陆"],channels:["IDO APP"],category_ids:[],starts_at:"2026-01-01T00:00:00.000Z",
    expires_at:expiresAt,status,evidence_object_path:"ip-license-evidence/private/secret.pdf",
    license_reference:`LIC-${id.at(-1)}`,review_note:null,created_at:"2026-01-01T00:00:00.000Z",
    updated_at:"2026-07-31T07:00:00.000Z",created_by:"must-not-leak",reviewed_by:"must-not-leak",
  });
}

describe("policy governance read model",() => {
  it("whitelists projections and turns the private evidence path into a boolean",() => {
    const brand=brandRegistryRecord({
      id:"brand-1",name:"IDO",normalized_name:"ido",aliases:["享你所想"],logo_url:null,
      owner_entity_name:"权利主体",owner_store_id:"store-1",status:"active",verification_note:null,
      created_at:checkedAt,updated_at:checkedAt,created_by:"must-not-leak",reviewed_by:"must-not-leak",
    });
    const grant=license("license-1","2026-12-31T00:00:00.000Z");
    const rule=sensitiveTermRuleRecord({
      id:"rule-1",term:"一比一复刻",normalized_term:"一比一复刻",match_mode:"contains",
      scopes:["product","ai"],decision:"block",status:"active",note:null,version:2,
      created_at:checkedAt,updated_at:checkedAt,created_by:"must-not-leak",reviewed_by:"must-not-leak",
    });

    expect(JSON.stringify({brand,grant,rule})).not.toMatch(/normalized_name|normalized_term|created_by|reviewed_by|evidence_object_path|secret\.pdf/);
    expect(grant.evidence_attached).toBe(true);
  });

  it("uses exact full-collection counts at one checked time",() => {
    const summary=buildPolicyGovernanceSummary({
      brands:[{status:"active"},{status:"pending"},{status:"pending"}],
      licenses:[
        {status:"active",starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2026-08-05T00:00:00.000Z"},
        {status:"active",starts_at:"2026-08-01T00:00:00.000Z",expires_at:"2027-01-01T00:00:00.000Z"},
      ],
      rules:[{status:"active"},{status:"disabled"}],
    },checkedAt);
    expect(summary).toEqual({checkedAt,activeBrands:1,pendingBrands:2,activeLicenses:1,expiringLicenses:1,activeRules:1});
  });

  it("keeps license status scopes and ascending expiry/id cursors stable",() => {
    const first=license("license-1","2026-08-05T00:00:00.000Z");
    const second=license("license-2","2026-08-05T00:00:00.000Z");
    const third=license("license-3","2026-12-31T00:00:00.000Z");
    expect(policyGovernanceMatchesScope("licenses",first,"expiring",checkedAt)).toBe(true);
    expect(policyGovernanceMatchesScope("licenses",third,"expiring",checkedAt)).toBe(false);
    const page=paginatePolicyLicenses([third,second,first],{limit:1});
    expect(page.items.map(item => item.id)).toEqual(["license-1"]);
    expect(page.hasMore).toBe(true);
    const next=paginatePolicyLicenses([third,second,first],{limit:2,cursor:{at:first.expires_at,id:first.id}});
    expect(next.items.map(item => item.id)).toEqual(["license-2","license-3"]);
  });

  it("rejects unsupported collection scopes before a database call",() => {
    expect(() => normalizePolicyGovernanceScope("rules","regex")).toThrowError(expect.objectContaining({code:"POLICY_GOVERNANCE_SCOPE_INVALID",statusCode:400}));
  });
});
