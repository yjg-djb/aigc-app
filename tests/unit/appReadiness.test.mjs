import { describe,expect,it } from "vitest";

import {
  APP_READINESS_EXPECTED_SCHEMA,
  evaluateAppReadiness,
  verifyAppReadinessFile,
} from "../../scripts/verify-app-readiness.mjs";

function validPayload() {
  return JSON.parse(JSON.stringify({
    schema_version:1,
    environment:"local",
    release_sha:"0123456789abcdef0123456789abcdef01234567",
    expected_schema:APP_READINESS_EXPECTED_SCHEMA,
    recorded_at:"2026-08-01T04:20:00.000Z",
    verifications:{
      typecheck:"passed",eslint:"passed",unit:"passed",e2e:"passed",build:"passed",
      bundle_budget:"passed",supabase_static_contract:"passed",supabase_local_compile:"blocked_external",
    },
    journeys:[
      {id:"consumer_purchase_and_account",status:"passed",evidence:"tests/e2e/release-role-journeys.spec.ts"},
      {id:"merchant_catalog_fulfillment",status:"passed",evidence:"tests/e2e/release-role-journeys.spec.ts"},
      {id:"platform_governance_operations",status:"passed",evidence:"tests/e2e/release-role-journeys.spec.ts"},
      {id:"role_isolation",status:"passed",evidence:"tests/e2e/release-role-journeys.spec.ts"},
    ],
    blockers:[
      "generation_policy","ai_pricing","content_ip_policy","trademark_clearance","independent_staging",
      "password_protection","production_smtp","production_domain","payment_adapters","alerting_provider",
      "backup_recovery","legal_protocols","real_auth_mfa_e2e","github_quality_gate","physical_device_acceptance",
    ].map(id => ({id,owner:"owner",status:"open",blocks_public_launch:true,resolution:"完成处理",evidence_required:"提供验收证据"})),
    conclusion:"blocked",
  }));
}

describe("APP release readiness contract",() => {
  it("accepts the repository example and keeps public launch blocked",() => {
    expect(verifyAppReadinessFile()).toEqual({
      conclusion:"blocked",
      openBlockerCount:15,
      passedJourneyCount:4,
      passedVerificationCount:7,
      externalVerificationCount:1,
    });
  });

  it("rejects an omitted required blocker",() => {
    const payload=validPayload();
    payload.blockers.pop();
    expect(() => evaluateAppReadiness(payload,{verifyEvidence:false})).toThrow(/blockers 不完整/u);
  });

  it("rejects a ready conclusion while launch blockers remain",() => {
    const payload=validPayload();
    payload.conclusion="ready";
    expect(() => evaluateAppReadiness(payload,{verifyEvidence:false})).toThrow(/conclusion 必须为 blocked/u);
  });

  it("rejects sensitive fields and credential-like values",() => {
    const payload=validPayload();
    payload.service_role_key="forbidden";
    expect(() => evaluateAppReadiness(payload,{verifyEvidence:false})).toThrow(/禁止保存敏感字段/u);
    delete payload.service_role_key;
    payload.blockers[0].resolution="sb_secret_abcdefghijklmnop";
    expect(() => evaluateAppReadiness(payload,{verifyEvidence:false})).toThrow(/疑似包含真实敏感值/u);
  });
});
