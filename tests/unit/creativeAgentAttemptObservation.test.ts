import { describe,expect,it,vi } from "vitest";
import type { GenerationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission,type AgentSubmission,type AgentSubmissionRepository,type AgentTaskObservation } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";

const owner="a2000000-0000-4000-8000-000000000001",id="a2000000-0000-4000-8000-000000000002",project="a2000000-0000-4000-8000-000000000003",taskId="a2000000-0000-4000-8000-000000000004",scope="a".repeat(64);
const fence=():GenerationAttemptFence=>({generationId:id,userId:owner,attemptCount:1,workerId:"original-worker"});
const submission=():AgentSubmission=>({...captureAgentSubmission(scope,owner,{project_id:project,idempotency_key:id,creative:{text:"synthetic"}}),generationId:id,userId:owner,projectId:project,state:"bound",taskId,dispatchToken:project,createdAt:"2026-09-06T02:00:00Z",updatedAt:"2026-09-06T02:00:00Z"});
const task=():CreativeAgentTask=>({taskId,status:"completed",providerStatus:"completed",result:{opaque:"not owned media"},error:null,createdAt:null,updatedAt:null});
const recorded:AgentTaskObservation={...fence(),scopeHash:scope,taskId,status:"completed",version:1,createdAt:"2026-09-06T02:00:00Z",observedAt:"2026-09-06T02:00:00Z"};
function harness(){
  const verify=vi.fn(async()=>{}),find=vi.fn(async()=>submission()),query=vi.fn(async()=>task()),record=vi.fn(async()=>recorded);
  const forbidden=vi.fn(async():Promise<never>=>{throw new Error("not an observation operation");});
  const repository:AgentSubmissionRepository={assertAttempt:verify,find,recordObservation:record,findObservation:vi.fn(async()=>null),prepare:forbidden,claim:forbidden,bind:forbidden,markUnknown:forbidden};
  const service=createCreativeAgentSubmissionService(repository,{submissionScope:scope,preflightSubmission:forbidden,task:query,createTask:forbidden});
  return{service,verify,find,query,record,forbidden};
}
describe("Creative Agent attempt observation orchestration",()=>{
  it("verifies the current attempt before any recovery and still checks the write fence",async()=>{
    const h=harness(),events:string[]=[];h.verify.mockImplementation(async()=>{events.push("verify");});h.find.mockImplementation(async()=>{events.push("find");return submission();});h.query.mockImplementation(async()=>{events.push("query");return task();});h.record.mockImplementation(async()=>{events.push("record");return recorded;});
    await h.service.observeAttempt(fence());expect(events).toEqual(["verify","find","query","record"]);expect(h.verify).toHaveBeenCalledExactlyOnceWith(fence());expect(h.record).toHaveBeenCalledWith(fence(),scope,task());
  });
  it("stops before recovery when the current-attempt check fails",async()=>{
    const h=harness(),error=new Error("synthetic stale worker");h.verify.mockRejectedValue(error);
    await expect(h.service.observeAttempt(fence())).rejects.toBe(error);expect(h.find).not.toHaveBeenCalled();expect(h.query).not.toHaveBeenCalled();expect(h.record).not.toHaveBeenCalled();
  });
  it("captures the attempt before waiting for its precheck",async()=>{
    const h=harness();let release!:()=>void;h.verify.mockImplementation(()=>new Promise<void>(resolve=>{release=resolve;}));
    const original={...fence()},pending=h.service.observeAttempt(original);original.attemptCount=9;original.workerId="changed";
    expect(h.verify).toHaveBeenCalledWith(fence());release();await pending;expect(h.record).toHaveBeenCalledWith(fence(),scope,task());
  });
  it("leaves owner-only historical and live recovery independent of worker leases",async()=>{
    const h=harness();h.verify.mockRejectedValue(new Error("worker verification forbidden for owner reads"));
    await h.service.checkpoint(owner,id);await h.service.recover(owner,id);await h.service.observe(owner,id);expect(h.verify).not.toHaveBeenCalled();expect(h.record).not.toHaveBeenCalled();
  });
  it("captures the original fence before waiting for recovery",async()=>{
    const h=harness();let release!:(value:AgentSubmission)=>void,ready!:()=>void;const started=new Promise<void>(resolve=>{ready=resolve;});
    h.find.mockImplementation(()=>new Promise(resolve=>{release=resolve;ready();}));
    const original={...fence()},pending=h.service.observeAttempt(original);
    original.attemptCount=2;original.workerId="new-worker";original.userId=project;await started;release(submission());
    await expect(pending).resolves.toMatchObject({recorded});
    expect(h.record).toHaveBeenCalledWith(fence(),scope,task());expect(h.forbidden).not.toHaveBeenCalled();
  });
  it.each(["prepared","dispatching","outcome_unknown"] as const)("does not record or dispatch unbound %s",async state=>{
    const h=harness();h.find.mockResolvedValue({...submission(),state,taskId:null,dispatchToken:state==="prepared"?null:project});
    await expect(h.service.observeAttempt(fence())).resolves.toMatchObject({recorded:null,observation:{task:null}});
    expect(h.query).not.toHaveBeenCalled();expect(h.record).not.toHaveBeenCalled();expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("surfaces persistence failure without changing submission uncertainty",async()=>{
    const h=harness(),failure=new Error("synthetic observation persistence failure");h.record.mockRejectedValue(failure);
    await expect(h.service.observeAttempt(fence())).rejects.toBe(failure);expect(h.record).toHaveBeenCalledOnce();expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("does not record a failed query",async()=>{
    const h=harness(),failure=new Error("synthetic query failure");h.query.mockRejectedValue(failure);
    await expect(h.service.observeAttempt(fence())).rejects.toBe(failure);expect(h.record).not.toHaveBeenCalled();expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("does not record another task's response",async()=>{
    const h=harness();h.query.mockResolvedValue({...task(),taskId:project});
    await expect(h.service.observeAttempt(fence())).rejects.toMatchObject({code:"AI_AGENT_TASK_CONFLICT"});expect(h.record).not.toHaveBeenCalled();
  });
  it.each([0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])("rejects invalid attempt %# before recovery",async attemptCount=>{
    const h=harness();await expect(h.service.observeAttempt({...fence(),attemptCount})).rejects.toMatchObject({code:"AI_AGENT_LEASE_INVALID"});expect(h.find).not.toHaveBeenCalled();
  });
});
