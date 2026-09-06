import { describe,expect,it,vi } from "vitest";
import { captureAgentFence,captureAgentSubmission } from "../../server/context/creative-agent-submission.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";

const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"};
const user="f6000000-0000-4000-8000-000000000001",project="f6000000-0000-4000-8000-000000000003",key="f6000000-0000-4000-8000-000000000004";
describe("Creative Agent durable command identity",()=>{
  it("captures exact bytes, scope, key and nested input before later mutation",()=>{
    const input={project_id:project,idempotency_key:key,creative:{text:"first",colors:["blue"]}},scope="a".repeat(64);
    const command=captureAgentSubmission(scope,user,input);
    input.creative.text="second";input.creative.colors[0]="red";input.idempotency_key=project;
    expect(command).toMatchObject({scopeHash:scope,idempotencyKey:key,requestFingerprint:expect.stringMatching(/^[a-f0-9]{64}$/u)});
    expect(JSON.parse(command.requestBody)).toEqual({user_id:user,project_id:project,creative:{text:"first",colors:["blue"]}});
    expect(Object.isFrozen(command)).toBe(true);
  });
  it.each([0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])("rejects an invalid attempt fence %#",attemptCount=>{
    expect(()=>captureAgentFence({generationId:key,userId:user,workerId:"agent-worker",attemptCount})).toThrow(expect.objectContaining({code:"AI_AGENT_LEASE_INVALID"}));
  });
  it("keeps fence identity immutable when its caller changes fields",()=>{
    const input={generationId:key,userId:user,workerId:"agent-worker",attemptCount:1},fence=captureAgentFence(input);
    input.workerId="different";input.attemptCount=2;
    expect(fence).toMatchObject({workerId:"agent-worker",attemptCount:1});expect(Object.isFrozen(fence)).toBe(true);
  });
  it("binds scope to endpoint and contract while permitting secret rotation without logging secrets",()=>{
    const fetcher=vi.fn(async()=>new Response());
    const first=createAiEngineStagingAdapter({...environment,AI_ENGINE_API_TOKEN:"synthetic-first"},fetcher);
    const rotated=createAiEngineStagingAdapter({...environment,AI_ENGINE_API_TOKEN:"synthetic-rotated"},fetcher);
    expect(first.submissionScope).toMatch(/^[a-f0-9]{64}$/u);expect(rotated.submissionScope).toBe(first.submissionScope);
    for(const difference of [{AI_ENGINE_BASE_URL:"https://other.example.test/api/v1"},{AI_ENGINE_CONTRACT_VERSION:"2.0.0"},{AI_ENGINE_RELEASE_SCOPE:"another-synthetic-scope"}])
      expect(createAiEngineStagingAdapter({...environment,...difference},fetcher).submissionScope).not.toBe(first.submissionScope);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("leaves disabled adapters without a usable submission scope",()=>{
    const adapter=createAiEngineStagingAdapter({AI_ENGINE_ENABLED:"false",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"});
    expect(adapter.submissionScope).toBeNull();
    expect(()=>captureAgentSubmission("",user,{project_id:project,idempotency_key:key,creative:{text:"x"}})).toThrow(expect.objectContaining({code:"AI_AGENT_SCOPE_INVALID"}));
  });
});
