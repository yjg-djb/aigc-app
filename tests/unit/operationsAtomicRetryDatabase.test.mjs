import { beforeEach,describe,expect,it,vi } from "vitest";

const repository=vi.hoisted(() => ({
  readLocalDb:vi.fn(),supabaseRpc:vi.fn(),supabaseRequest:vi.fn(),writeLocalDb:vi.fn(),
}));
const billing=vi.hoisted(() => ({ getGenerationBudget:vi.fn() }));
const safety=vi.hoisted(() => ({
  atomicGenerationSafetyPayload:vi.fn(),
  persistPreparedGenerationSafety:vi.fn(),
  prepareGenerationSafety:vi.fn(),
}));

vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),configured:{ database:true },
}));
vi.mock("../../server/repositories/data.mjs",() => repository);
vi.mock("../../server/services/generation-billing.mjs",() => billing);
vi.mock("../../server/services/generation-safety.mjs",() => safety);

import { transitionAiManualTask } from "../../server/services/operations.mjs";

const taskId="11111111-1111-4111-8111-111111111111";
const actorId="22222222-2222-4222-8222-222222222222";
const generationId="33333333-3333-4333-8333-333333333333";
const userId="44444444-4444-4444-8444-444444444444";

describe("database operator generation retry",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    safety.prepareGenerationSafety.mockResolvedValue({ shouldReject:false });
    safety.atomicGenerationSafetyPayload.mockReturnValue({
      normalizedPolicyText:"城市夹克",policyDecision:"allow",policyRuleIds:[],
      policyMatchedCount:0,policyRuleIdsTruncated:false,policyVersion:"a".repeat(32),
      event:{ id:"55555555-5555-4555-8555-555555555555",stage:"retry" },
    });
    billing.getGenerationBudget.mockResolvedValue({ priceVersion:"credits-v1-product" });
    repository.supabaseRpc.mockResolvedValue(taskId);
  });

  it("uses the atomic v2 task retry contract and current safety snapshot",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id:taskId,task_type:"generation_failure",generation_id:generationId,status:"open" }])
      .mockResolvedValueOnce([{ id:generationId,user_id:userId,status:"failed",input:{ generationKind:"product",prompt:"safe" },deployment_scope:"preview" }])
      .mockResolvedValueOnce([{ id:taskId,status:"resolved" }])
      .mockResolvedValueOnce([]);

    await transitionAiManualTask({
      taskId,actorId,action:"retry_generation",reason:"已核查供应商状态",
      sourceEventKey:"ai-operations:retry-1",
    });

    expect(safety.prepareGenerationSafety).toHaveBeenCalledWith(
      expect.objectContaining({ generationKind:"product" }),
      expect.objectContaining({ requestId:generationId,userId,stage:"retry" }),
    );
    expect(repository.supabaseRpc).toHaveBeenCalledWith(
      "retry_ai_generation_from_task_idempotent_v2",
      expect.objectContaining({
        p_task_id:taskId,p_actor_id:actorId,
        p_expected_price_version:"credits-v1-product",
        p_policy_version:"a".repeat(32),
        p_safety_event:expect.objectContaining({ stage:"retry" }),
      }),
    );
  });

  it("returns an existing matching operator event before reevaluating policy",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([{ task_id:taskId,action:"retry_generation" }])
      .mockResolvedValueOnce([{ id:taskId,status:"resolved" }])
      .mockResolvedValueOnce([]);

    await transitionAiManualTask({
      taskId,actorId,action:"retry_generation",reason:"重复请求",
      sourceEventKey:"ai-operations:retry-1",
    });

    expect(safety.prepareGenerationSafety).not.toHaveBeenCalled();
    expect(repository.supabaseRpc).not.toHaveBeenCalled();
  });
});
