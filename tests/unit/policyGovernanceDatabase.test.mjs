import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";

const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),configured:{ database:true },
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import {
  assertProductRightsEligibility,
  evaluateSensitivePolicy,
  productRightsAssessmentRecord,
  sensitivePolicyAssessmentRecord,
} from "../../server/services/policy-governance.mjs";

function id(index) {
  return `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`;
}

const checkedAt="2026-08-01T08:00:00.000Z";

describe("database-backed runtime policy enforcement",() => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(checkedAt);
    repository.readLocalDb.mockReset();
    repository.supabaseRequest.mockReset();
  });

  afterEach(() => vi.useRealTimers());

  it("normalizes Unicode and accepts a complete decision with bounded rule identifiers",async () => {
    const ruleIds=Array.from({length:100},(_,index) => id(index + 1));
    repository.supabaseRequest.mockResolvedValueOnce([{
      decision:"block",rule_ids:ruleIds,matched_count:"1001",
      rule_ids_truncated:true,policy_version:"a".repeat(32),
    }]);

    const result=await evaluateSensitivePolicy({scope:"product",text:"  ＩＤＯ   风险  "});

    expect(repository.supabaseRequest).toHaveBeenCalledTimes(1);
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/evaluate_sensitive_policy_v1",{
      method:"POST",body:{p_scope:"product",p_normalized_text:"ido 风险"},
    });
    expect(result).toMatchObject({decision:"block",matchedCount:1001,ruleIdsTruncated:true,ruleIds});
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });

  it("evaluates brand and license eligibility with one fixed-time RPC and maps denial codes",async () => {
    const product={brand_id:id(1),ip_license_id:id(2),category_id:id(3)};
    repository.supabaseRequest.mockResolvedValueOnce([{
      eligible:false,reason:"ip_license_not_effective",checked_at:checkedAt,
    }]);

    await expect(assertProductRightsEligibility(product,id(4))).rejects.toMatchObject({
      statusCode:409,code:"IP_LICENSE_NOT_EFFECTIVE",
    });
    expect(repository.supabaseRequest).toHaveBeenCalledTimes(1);
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/evaluate_product_rights_v1",{
      method:"POST",body:{
        p_store_id:id(4),p_brand_id:id(1),p_license_id:id(2),p_category_id:id(3),p_checked_at:checkedAt,
      },
    });
    expect(JSON.stringify(repository.supabaseRequest.mock.calls[0])).not.toMatch(/evidence_object_path|private|term/iu);
  });

  it("rejects permissive or inconsistent database assessment payloads",() => {
    expect(() => sensitivePolicyAssessmentRecord({
      decision:"allow",rule_ids:[id(1)],matched_count:1,rule_ids_truncated:false,policy_version:"a".repeat(32),
    })).toThrowError(expect.objectContaining({statusCode:503,code:"POLICY_ENFORCEMENT_READ_MODEL_INVALID"}));
    expect(() => productRightsAssessmentRecord({
      eligible:true,reason:"active_license",checked_at:checkedAt,
    },{product:{brand_id:id(1)},checkedAt})).toThrowError(expect.objectContaining({statusCode:503,code:"POLICY_ENFORCEMENT_READ_MODEL_INVALID"}));
  });

  it("fails closed without falling back when a versioned database function is unavailable",async () => {
    repository.supabaseRequest.mockRejectedValue(Object.assign(new Error("function missing from schema cache"),{code:"PGRST202"}));
    await expect(evaluateSensitivePolicy({scope:"content",text:"测试"})).rejects.toMatchObject({
      statusCode:503,code:"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE",expose:true,
    });
    await expect(assertProductRightsEligibility({brand_id:id(1)},id(2))).rejects.toMatchObject({
      statusCode:503,code:"POLICY_ENFORCEMENT_SCHEMA_UNAVAILABLE",expose:true,
    });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });
});
