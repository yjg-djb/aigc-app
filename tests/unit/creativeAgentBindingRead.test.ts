import { describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission,type AgentSubmissionRepository,type AgentTaskObservation } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";

const owner="a4000000-0000-4000-8000-000000000001",id="a4000000-0000-4000-8000-000000000002",project="a4000000-0000-4000-8000-000000000003",taskId="a4000000-0000-4000-8000-000000000004",scope="a".repeat(64);
function submission(state:AgentSubmission["state"]="bound"):AgentSubmission{return {...captureAgentSubmission(scope,owner,{project_id:project,idempotency_key:id,creative:{text:"synthetic"}}),generationId:id,userId:owner,projectId:project,state,taskId:state==="bound"?taskId:null,dispatchToken:state==="prepared"?null:project,createdAt:"2026-09-06T02:00:00Z",updatedAt:"2026-09-06T02:01:00Z"};}
const stored=():AgentTaskObservation=>({generationId:id,userId:owner,scopeHash:scope,taskId,status:"processing",version:1,attemptCount:1,workerId:"original-worker",createdAt:"2026-09-06T02:01:00Z",observedAt:"2026-09-06T02:01:00Z"});
const task:CreativeAgentTask={taskId,status:"completed",providerStatus:"completed",result:null,error:null,createdAt:null,updatedAt:null};
function harness(state:AgentSubmission["state"]="dispatching"){
  const find=vi.fn(async():Promise<AgentSubmission|null>=>submission()).mockResolvedValueOnce(submission(state));
  const history=vi.fn(async():Promise<AgentTaskObservation|null>=>stored()),query=vi.fn(async()=>task);
  const forbidden=vi.fn(async():Promise<never>=>{throw new Error("read must not write or create");});
  const repository:AgentSubmissionRepository={renewAttempt:forbidden,assertAttempt:forbidden,find,findObservation:history,recordObservation:forbidden,prepare:forbidden,claim:forbidden,bind:forbidden,markUnknown:forbidden};
  return{find,history,query,forbidden,service:createCreativeAgentSubmissionService(repository,{submissionScope:scope,preflightSubmission:forbidden,createTask:forbidden,task:query})};
}
describe("Creative Agent binding committed between checkpoint reads",()=>{
  it.each(["prepared","dispatching","outcome_unknown"] as const)("accepts a newer bound checkpoint after reading %s",async state=>{
    const h=harness(state),result=await h.service.checkpoint(owner,id);
    expect(result).toMatchObject({source:"persisted_observation",submission:{state:"bound",taskId},recorded:stored()});
    expect(h.find).toHaveBeenCalledTimes(2);expect(h.history).toHaveBeenCalledTimes(1);expect(h.query).not.toHaveBeenCalled();expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("recovers the newly bound task and still performs the final progress read",async()=>{
    const h=harness();await expect(h.service.recover(owner,id)).resolves.toMatchObject({submission:{state:"bound",taskId},task});
    expect(h.query).toHaveBeenCalledExactlyOnceWith(taskId,undefined);expect(h.history).toHaveBeenCalledTimes(2);expect(h.forbidden).not.toHaveBeenCalled();
  });
  it("keeps the durable progress floor after resolving the binding race",async()=>{
    const h=harness();h.query.mockResolvedValue({...task,status:"queued"});
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});expect(h.forbidden).not.toHaveBeenCalled();
  });
  it.each([{userId:project},{generationId:project},{projectId:id},{scopeHash:"b".repeat(64)},{idempotencyKey:project},{requestBody:"{}"},{requestFingerprint:"b".repeat(64)},{createdAt:"2026-09-05T02:00:00Z"},{dispatchToken:id}])("rejects replaced immutable identity on the binding reread %#",async changed=>{
    const h=harness();h.find.mockResolvedValue({...submission(),...changed});
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_IDENTITY_CONFLICT"});expect(h.query).not.toHaveBeenCalled();
  });
  it.each([null,submission("prepared"),submission("dispatching"),submission("outcome_unknown"),{...submission(),taskId:null},{...submission(),dispatchToken:null}])("rejects a missing or still inconsistent binding after one reread %#",async latest=>{
    const h=harness();h.find.mockResolvedValue(latest);
    await expect(h.service.checkpoint(owner,id)).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});expect(h.find).toHaveBeenCalledTimes(2);expect(h.query).not.toHaveBeenCalled();
  });
  it("checks the newly bound task against the observed task identity",async()=>{
    const h=harness();h.find.mockResolvedValue({...submission(),taskId:project});
    await expect(h.service.recover(owner,id)).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});expect(h.query).not.toHaveBeenCalled();
  });
  it("does not reread an unbound submission when there is no observation",async()=>{
    const h=harness();h.history.mockResolvedValue(null);
    await expect(h.service.recover(owner,id)).resolves.toMatchObject({submission:{state:"dispatching"},task:null});expect(h.find).toHaveBeenCalledTimes(1);expect(h.query).not.toHaveBeenCalled();
  });
  it("does not reread an already bound submission",async()=>{
    const h=harness("bound");await h.service.checkpoint(owner,id);expect(h.find).toHaveBeenCalledTimes(1);
  });
  it("propagates reread failure instead of returning the mixed checkpoint",async()=>{
    const h=harness(),error=new Error("synthetic reread unavailable");h.find.mockRejectedValue(error);
    await expect(h.service.checkpoint(owner,id)).rejects.toBe(error);expect(h.query).not.toHaveBeenCalled();
  });
  it("honors abort after the binding reread before starting any task GET",async()=>{
    const h=harness(),controller=new AbortController();h.find.mockImplementation(async()=>{controller.abort();return submission();});
    await expect(h.service.recover(owner,id,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});expect(h.query).not.toHaveBeenCalled();
  });
  it("captures the observation before awaiting the binding reread",async()=>{
    const h=harness(),mutable={...stored()};h.history.mockResolvedValue(mutable);h.find.mockImplementation(async()=>{mutable.status="failed";mutable.taskId=project;return submission();});
    await expect(h.service.checkpoint(owner,id)).resolves.toMatchObject({recorded:{status:"processing",taskId}});
  });
  it("checks abort again when control returns from the checkpoint helper",async()=>{
    const h=harness(),controller=new AbortController();h.find.mockImplementation(async()=>{queueMicrotask(()=>queueMicrotask(()=>controller.abort()));return submission();});
    await expect(h.service.recover(owner,id,{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});expect(h.query).not.toHaveBeenCalled();
  });
});
