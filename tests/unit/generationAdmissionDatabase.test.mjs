import { beforeEach,describe,expect,it,vi } from "vitest";

const repository=vi.hoisted(() => ({
  readLocalDb:vi.fn(),supabaseRpc:vi.fn(),supabaseRequest:vi.fn(),upsertRecord:vi.fn(),writeLocalDb:vi.fn(),
}));
vi.mock("../../server/config.mjs",async importOriginal => ({ ...(await importOriginal()),configured:{ database:true } }));
vi.mock("../../server/repositories/data.mjs",() => repository);

import {
  admitQueuedGenerationJob,
  admitRetryGenerationJob,
  getGenerationAdmissionReplay,
  normalizeGenerationAdmissionError,
} from "../../server/services/generation-jobs.mjs";

const userId="11111111-1111-4111-8111-111111111111";
const generationId="22222222-2222-4222-8222-222222222222";

function safety(stage="preflight") {
  return {
    event:{
      id:"33333333-3333-4333-8333-333333333333",request_id:generationId,user_id:userId,
      request_type:stage === "retry" ? "product_retry" : "product_generation",stage,
      decision:"allow",enforcement_mode:"enforce",deployment_scope:"preview",
      policy_version:"2026-07-25.1",categories:[],rule_ids:[],input_fingerprint:"1".repeat(64),
      metadata:{ textLength:12,hasReferenceImage:false,historyItems:0,productType:"夹克",sensitivePolicyVersion:"a".repeat(32),sensitiveMatchedCount:0,sensitiveRuleIdsTruncated:false },
    },
    normalizedPolicyText:"城市夹克",
    policyDecision:"allow",policyRuleIds:[],policyMatchedCount:0,
    policyRuleIdsTruncated:false,policyVersion:"a".repeat(32),
  };
}

function job() {
  return { id:generationId,user_id:userId,deployment_scope:"preview",provider:"openai",model:"gpt-image-1",mode:"live",prompt:"safe prompt",input:{ generationKind:"product",billingPriceVersion:"price-v1" } };
}

describe("database generation admission policy boundary",() => {
  beforeEach(() => vi.clearAllMocks());

  it("checks replay by safety fingerprint before admission",async () => {
    repository.supabaseRpc.mockResolvedValueOnce([job()]);
    await expect(getGenerationAdmissionReplay(generationId,userId,"preflight",safety())).resolves.toMatchObject({ id:generationId });
    expect(repository.supabaseRpc).toHaveBeenCalledWith("get_ai_generation_admission_replay_v3",{
      p_generation_id:generationId,p_user_id:userId,p_stage:"preflight",p_input_fingerprint:"1".repeat(64),
    });
  });

  it("admits a new job through v3 with the privacy-minimized safety summary",async () => {
    repository.supabaseRpc.mockResolvedValueOnce([job()]);
    await expect(admitQueuedGenerationJob(job(),safety())).resolves.toMatchObject({ id:generationId });
    expect(repository.supabaseRpc).toHaveBeenCalledWith("admit_new_ai_generation_job_v3",expect.objectContaining({
      p_job:expect.objectContaining({ id:generationId,deployment_scope:"preview" }),
      p_normalized_policy_text:"城市夹克",p_policy_decision:"allow",p_policy_rule_ids:[],
      p_policy_matched_count:0,p_policy_rule_ids_truncated:false,p_policy_version:"a".repeat(32),
      p_safety_event:expect.not.objectContaining({ prompt:expect.anything(),history:expect.anything() }),
    }));
  });

  it("uses the same atomic boundary for retry and maps policy/idempotency conflicts",async () => {
    repository.supabaseRpc.mockResolvedValueOnce([job()]);
    await admitRetryGenerationJob(generationId,userId,"price-v1",safety("retry"));
    expect(repository.supabaseRpc).toHaveBeenCalledWith("admit_retry_ai_generation_job_v3",expect.objectContaining({
      p_generation_id:generationId,p_user_id:userId,p_safety_event:expect.objectContaining({ stage:"retry" }),
    }));
    expect(normalizeGenerationAdmissionError(new Error("POLICY_SNAPSHOT_CHANGED")))
      .toMatchObject({ statusCode:409,code:"POLICY_SNAPSHOT_CHANGED" });
    expect(normalizeGenerationAdmissionError(new Error("AI_ADMISSION_IDEMPOTENCY_CONFLICT")))
      .toMatchObject({ statusCode:409,code:"AI_ADMISSION_IDEMPOTENCY_CONFLICT" });
  });
});
