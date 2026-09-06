import { describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission,type AgentSubmissionRepository,type AgentTaskObservation } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";

const owner="a3000000-0000-4000-8000-000000000001",id="a3000000-0000-4000-8000-000000000002",project="a3000000-0000-4000-8000-000000000003",taskId="a3000000-0000-4000-8000-000000000004",scope="a".repeat(64);
const submission=():AgentSubmission=>({...captureAgentSubmission(scope,owner,{project_id:project,idempotency_key:id,creative:{text:"synthetic"}}),generationId:id,userId:owner,projectId:project,state:"bound",taskId,dispatchToken:project,createdAt:"2026-09-06T02:00:00Z",updatedAt:"2026-09-06T02:00:00Z"});
const stored=(status:CreativeAgentTask["status"]="processing",version=1):AgentTaskObservation=>({generationId:id,userId:owner,scopeHash:scope,taskId,status,version,attemptCount:1,workerId:"original-worker",createdAt:"2026-09-06T02:00:00Z",observedAt:"2026-09-06T02:01:00Z"});
const task=(status:CreativeAgentTask["status"]="processing"):CreativeAgentTask=>({taskId,status,providerStatus:status,result:{opaque:"not verified"},error:null,createdAt:null,updatedAt:null});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}
function harness(){
  const find=vi.fn(async():Promise<AgentSubmission|null>=>submission()),history=vi.fn(async():Promise<AgentTaskObservation|null>=>stored()),query=vi.fn(async()=>task());
  const forbidden=vi.fn(async():Promise<never>=>{throw new Error("read-only recovery must not mutate");});
  const repository:AgentSubmissionRepository={renewAttempt:forbidden,assertAttempt:forbidden,find,findObservation:history,recordObservation:forbidden,prepare:forbidden,claim:forbidden,bind:forbidden,markUnknown:forbidden};
  const service=createCreativeAgentSubmissionService(repository,{submissionScope:scope,preflightSubmission:forbidden,task:query,createTask:forbidden});
  return{service,find,history,query,forbidden};
}

describe("Creative Agent persisted and live recovery consistency",()=>{
  it("returns an explicitly historical checkpoint without querying an unavailable upstream",async()=>{
    const h=harness();h.query.mockRejectedValue(new Error("upstream unavailable"));
    const checkpoint=await h.service.checkpoint(owner,id);
    expect(checkpoint).toEqual({source:"persisted_observation",submission:submission(),recorded:stored()});
    expect(Object.isFrozen(checkpoint)).toBe(true);expect(Object.isFrozen(checkpoint.recorded)).toBe(true);expect(h.query).not.toHaveBeenCalled();expect(h.forbidden).not.toHaveBeenCalled();
  });
  it.each(["prepared","dispatching","outcome_unknown","bound"] as const)("reports missing history for %s without inventing progress",async state=>{
    const h=harness();h.find.mockResolvedValue({...submission(),state,taskId:state==="bound"?taskId:null});h.history.mockResolvedValue(null);
    await expect(h.service.checkpoint(owner,id)).resolves.toMatchObject({source:"persisted_observation",recorded:null});expect(h.query).not.toHaveBeenCalled();
  });
  it.each([
    ["processing","queued"],["completed","queued"],["completed","processing"],["completed","failed"],["failed","processing"],["failed","completed"],
  ] as const)("rejects live %s → %s regression across a fresh recovery call",async(previous,current)=>{
    const h=harness();h.history.mockResolvedValue(stored(previous));h.query.mockResolvedValue(task(current));
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});expect(h.history).toHaveBeenCalledTimes(2);expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("accepts live progress ahead of the checkpoint without writing it",async()=>{
    const h=harness();h.history.mockResolvedValue(stored("queued"));h.query.mockResolvedValue(task("completed"));
    await expect(h.service.recover(owner,id)).resolves.toMatchObject({task:{status:"completed"}});expect(h.forbidden).not.toHaveBeenCalled();
    await expect(h.service.checkpoint(owner,id)).resolves.toMatchObject({recorded:{status:"queued",version:1}});
  });
  it("rechecks a checkpoint advanced while the GET was pending",async()=>{
    const h=harness();h.history.mockResolvedValueOnce(stored("queued")).mockResolvedValueOnce(stored("completed",2));h.query.mockResolvedValue(task("processing"));
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});expect(h.history).toHaveBeenCalledTimes(2);
  });
  it("checks a checkpoint first created during the GET",async()=>{
    const h=harness();h.history.mockResolvedValueOnce(null).mockResolvedValueOnce(stored("completed"));h.query.mockResolvedValue(task("processing"));
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
  });
  it.each([null,stored("queued",1),{...stored("processing",2),workerId:"changed"},{...stored("completed",3),attemptCount:0}])("rejects disappeared, older, same-version changed or invalid reread %#",async latest=>{
    const h=harness();h.history.mockResolvedValueOnce(stored("processing",2)).mockResolvedValueOnce(latest);
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});expect(h.forbidden).not.toHaveBeenCalled();
  });
  it.each([
    {userId:project},{generationId:project},{taskId:project},{scopeHash:"b".repeat(64)},
    {version:0},{version:1.5},{attemptCount:0},{workerId:" "},{createdAt:"invalid"},{observedAt:"invalid"},
  ])("rejects invalid stored identity or metadata %# before GET",async changed=>{
    const h=harness();h.history.mockResolvedValue({...stored(),...changed});
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});expect(h.query).not.toHaveBeenCalled();
  });
  it("rejects a stored checkpoint for an unbound submission",async()=>{
    const h=harness();h.find.mockResolvedValue({...submission(),state:"prepared",taskId:null});
    await expect(h.service.checkpoint(owner,id)).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});expect(h.query).not.toHaveBeenCalled();
  });
  it("does not leak another owner's checkpoint or read observations when the submission is absent",async()=>{
    const h=harness();h.find.mockResolvedValue(null);
    await expect(h.service.checkpoint(project,id)).rejects.toMatchObject({statusCode:404});expect(h.history).not.toHaveBeenCalled();expect(h.query).not.toHaveBeenCalled();
  });
  it("rejects scope changes before reading history",async()=>{
    const h=harness();h.find.mockResolvedValue({...submission(),scopeHash:"b".repeat(64)});
    await expect(h.service.checkpoint(owner,id)).rejects.toMatchObject({code:"AI_AGENT_SCOPE_CONFLICT"});expect(h.history).not.toHaveBeenCalled();
  });
  it("propagates database and upstream failures without substituting historical success",async()=>{
    const h=harness(),failure=new Error("synthetic read failure");h.history.mockRejectedValueOnce(failure);
    await expect(h.service.recover(owner,id)).rejects.toBe(failure);expect(h.query).not.toHaveBeenCalled();
    h.history.mockResolvedValue(stored("completed"));h.query.mockRejectedValue(failure);
    await expect(h.service.recover(owner,id)).rejects.toBe(failure);expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("captures the task response while the final database read is pending",async()=>{
    const h=harness(),arrived=deferred<void>(),late=deferred<AgentTaskObservation|null>(),mutable={...task("queued")};
    h.history.mockResolvedValueOnce(null).mockImplementationOnce(()=>{arrived.resolve();return late.promise;});h.query.mockResolvedValue(mutable);
    const pending=h.service.recover(owner,id);await arrived.promise;mutable.status="completed";mutable.taskId=project;late.resolve(null);
    await expect(pending).resolves.toMatchObject({task:{taskId,status:"queued"}});
  });
  it("honors cancellation during the preflight checkpoint read",async()=>{
    const h=harness(),controller=new AbortController(),arrived=deferred<void>(),late=deferred<AgentTaskObservation|null>();
    h.history.mockImplementation(()=>{arrived.resolve();return late.promise;});
    const checked=expect(h.service.recover(owner,id,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});
    await arrived.promise;controller.abort();late.resolve(stored());await checked;expect(h.query).not.toHaveBeenCalled();
  });
  it("honors cancellation during the final checkpoint read",async()=>{
    const h=harness(),controller=new AbortController(),arrived=deferred<void>(),late=deferred<AgentTaskObservation|null>();
    h.history.mockResolvedValueOnce(stored()).mockImplementationOnce(()=>{arrived.resolve();return late.promise;});
    const checked=expect(h.service.recover(owner,id,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});
    await arrived.promise;controller.abort();late.resolve(stored());await checked;expect(h.forbidden).not.toHaveBeenCalled();
  });
});
