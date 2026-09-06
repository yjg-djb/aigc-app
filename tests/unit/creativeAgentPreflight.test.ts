import { describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission,type AgentSubmissionRepository } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";

const owner="a4000000-0000-4000-8000-000000000001",id="a4000000-0000-4000-8000-000000000002",project="a4000000-0000-4000-8000-000000000003",taskId="a4000000-0000-4000-8000-000000000004",scope="a".repeat(64),token="a4000000-0000-4000-8000-000000000005";
const input=()=>({project_id:project,idempotency_key:id,creative:{text:"original"}}),fence=()=>({generationId:id,userId:owner,attemptCount:1,workerId:"original-worker"});
const row=(state:AgentSubmission["state"]="prepared"):AgentSubmission=>({...captureAgentSubmission(scope,owner,input()),generationId:id,userId:owner,projectId:project,state,taskId:state==="bound"?taskId:null,dispatchToken:state==="prepared"?null:token,createdAt:"2026-09-06T02:00:00Z",updatedAt:"2026-09-06T02:00:00Z"});
function harness(){
  const events:string[]=[];
  const prepare=vi.fn(async()=>{events.push("prepare");return row();});
  const preflight=vi.fn(async()=>{events.push("preflight");});
  const claim=vi.fn(async()=>{events.push("claim");return{submission:row("dispatching"),dispatchToken:token as string|null};});
  const create=vi.fn(async():Promise<CreativeAgentTask>=>{events.push("create");return{taskId,status:"queued",providerStatus:"queued",result:null,error:null,createdAt:null,updatedAt:null};});
  const bind=vi.fn(async()=>{events.push("bind");return row("bound");});
  const unknown=vi.fn(async()=>{events.push("unknown");return row("outcome_unknown");});
  const forbidden=vi.fn(async():Promise<never>=>{throw new Error("unexpected observation operation");});
  const repository:AgentSubmissionRepository={renewAttempt:forbidden,assertAttempt:forbidden,prepare,claim,bind,markUnknown:unknown,find:forbidden,recordObservation:forbidden,findObservation:forbidden};
  const service=createCreativeAgentSubmissionService(repository,{submissionScope:scope,preflightSubmission:preflight,createTask:create,task:forbidden});
  return{events,prepare,preflight,claim,create,bind,unknown,service};
}
describe("Creative Agent preflight before dispatch ownership",()=>{
  it("prepares the durable command and verifies the contract before claiming or posting",async()=>{
    const h=harness();await expect(h.service.submit(fence(),input())).resolves.toMatchObject({dispatched:true,submission:{state:"bound"}});
    expect(h.events).toEqual(["prepare","preflight","claim","create","bind"]);expect(h.unknown).not.toHaveBeenCalled();
  });
  it("preserves a preflight error without claiming or recording an unknown dispatch",async()=>{
    const h=harness(),failure=new Error("synthetic contract rejection");h.preflight.mockRejectedValue(failure);
    await expect(h.service.submit(fence(),input())).rejects.toBe(failure);expect(h.claim).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();expect(h.unknown).not.toHaveBeenCalled();
  });
  it("does not contact upstream when preparation fails",async()=>{
    const h=harness(),failure=new Error("synthetic prepare failure");h.prepare.mockRejectedValue(failure);
    await expect(h.service.submit(fence(),input())).rejects.toBe(failure);expect(h.preflight).not.toHaveBeenCalled();expect(h.claim).not.toHaveBeenCalled();
  });
  it("does not post or mark uncertainty if the authoritative claim fails after preflight",async()=>{
    const h=harness(),failure=new Error("synthetic expired lease");h.claim.mockRejectedValue(failure);
    await expect(h.service.submit(fence(),input())).rejects.toBe(failure);expect(h.preflight).toHaveBeenCalledOnce();expect(h.create).not.toHaveBeenCalled();expect(h.unknown).not.toHaveBeenCalled();
  });
  it.each(["dispatching","outcome_unknown","bound"] as const)("does not reverify or redispatch an already owned %s submission",async state=>{
    const h=harness();h.prepare.mockResolvedValue(row(state));
    await expect(h.service.submit(fence(),input())).resolves.toEqual({submission:row(state),dispatched:false});
    expect(h.preflight).not.toHaveBeenCalled();expect(h.claim).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();expect(h.unknown).not.toHaveBeenCalled();
  });
  it("does not post when another worker claims while preflight is pending",async()=>{
    const h=harness();h.claim.mockResolvedValue({submission:row("bound"),dispatchToken:null});
    await expect(h.service.submit(fence(),input())).resolves.toMatchObject({dispatched:false});expect(h.create).not.toHaveBeenCalled();expect(h.unknown).not.toHaveBeenCalled();
  });
  it("retains uncertainty when create fails after dispatch ownership",async()=>{
    const h=harness();h.create.mockRejectedValue(new Error("synthetic lost POST response"));
    await expect(h.service.submit(fence(),input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});expect(h.unknown).toHaveBeenCalledOnce();expect(h.claim).toHaveBeenCalledOnce();
  });
  it("retains uncertainty when binding fails after a successful create",async()=>{
    const h=harness();h.bind.mockRejectedValue(new Error("synthetic bind failure"));
    await expect(h.service.submit(fence(),input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});expect(h.unknown).toHaveBeenCalledOnce();expect(h.create).toHaveBeenCalledOnce();
  });
  it("preserves the original dispatch failure in the unknown outcome error",async()=>{
    const h=harness(),failure=new Error("synthetic private transport diagnostic");h.create.mockRejectedValue(failure);
    await expect(h.service.submit(fence(),input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",statusCode:503,recoveryWriteFailed:false,cause:failure});
    expect(h.create).toHaveBeenCalledOnce();expect(h.unknown).toHaveBeenCalledExactlyOnceWith(owner,id,token);
  });
  it.each(["create","bind"] as const)("preserves both failures when %s and the recovery write fail",async phase=>{
    const h=harness(),primary=new Error("synthetic private primary"),secondary=new Error("synthetic private SQL diagnostic");h[phase].mockRejectedValue(primary);h.unknown.mockRejectedValue(secondary);
    const error=await h.service.submit(fence(),input()).catch((value:unknown)=>value);
    expect(error).toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",statusCode:503,recoveryWriteFailed:true});
    expect(error).toBeInstanceOf(Error);const cause=(error as Error).cause;
    expect(cause).toBeInstanceOf(AggregateError);expect((cause as AggregateError).errors).toEqual([primary,secondary]);
    expect(JSON.stringify(error)).not.toContain("private");expect(Object.keys(error as object)).not.toContain("cause");
    expect(h.create).toHaveBeenCalledOnce();expect(h.unknown).toHaveBeenCalledOnce();
  });
  it.each([null,undefined,"synthetic rejection"])("retains non-Error recovery rejection %# without treating it as a successful write",async secondary=>{
    const h=harness(),primary=new Error("synthetic create failure");h.create.mockRejectedValue(primary);h.unknown.mockRejectedValue(secondary);
    const error=await h.service.submit(fence(),input()).catch((value:unknown)=>value);
    expect(error).toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",recoveryWriteFailed:true});expect(((error as Error).cause as AggregateError).errors).toEqual([primary,secondary]);
  });
  it("classifies invalid stored JSON after dispatch ownership without calling create",async()=>{
    const h=harness();h.claim.mockResolvedValue({submission:{...row("dispatching"),requestBody:"{"},dispatchToken:token});
    await expect(h.service.submit(fence(),input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",recoveryWriteFailed:false,cause:expect.any(SyntaxError)});
    expect(h.create).not.toHaveBeenCalled();expect(h.unknown).toHaveBeenCalledOnce();
  });
  it("uses the original fence, key and body after a delayed preflight",async()=>{
    const h=harness();let ready!:()=>void,release!:()=>void;
    const waiting=new Promise<void>(resolve=>{ready=resolve;});h.preflight.mockImplementation(()=>{ready();return new Promise<void>(resolve=>{release=resolve;});});
    const original=fence(),body=input(),pending=h.service.submit(original,body);await waiting;
    original.workerId="changed";original.attemptCount=2;body.creative.text="changed";body.idempotency_key=project;release();await pending;
    expect(h.claim).toHaveBeenCalledWith(fence(),scope);expect(h.create).toHaveBeenCalledWith(owner,{user_id:owner,project_id:project,creative:{text:"original"},idempotency_key:id});
  });
  it("allows an explicit same-command retry after a preflight failure without an automatic retry",async()=>{
    const h=harness();h.preflight.mockRejectedValueOnce(new Error("synthetic unavailable manifest"));
    await expect(h.service.submit(fence(),input())).rejects.toThrow("synthetic unavailable manifest");expect(h.preflight).toHaveBeenCalledOnce();expect(h.claim).not.toHaveBeenCalled();
    await expect(h.service.submit(fence(),input())).resolves.toMatchObject({dispatched:true});expect(h.create).toHaveBeenCalledOnce();
  });
  it("uses the adapter's shared manifest verification and does not repeat it during create",async()=>{
    const requests:string[]=[],adapter=createAiEngineStagingAdapter({AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"},async url=>{
      requests.push(String(url));return new Response(JSON.stringify(String(url).endsWith("manifest")?{contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false}:{task_id:taskId,status:"queued"}));
    });
    await adapter.preflightSubmission();await adapter.createTask(owner,input());expect(requests).toEqual(["https://agent.example.test/api/v1/mobile-contract/manifest","https://agent.example.test/api/v1/production/tasks"]);
  });
  it("keeps disabled preflight explicit and network-free",async()=>{
    const fetcher=vi.fn(),adapter=createAiEngineStagingAdapter({AI_ENGINE_ENABLED:"false",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"},fetcher);
    await expect(adapter.preflightSubmission()).rejects.toMatchObject({code:"AI_ENGINE_DISABLED"});expect(fetcher).not.toHaveBeenCalled();
  });
});
