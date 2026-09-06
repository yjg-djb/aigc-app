import { afterEach,describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission,type AgentSubmissionPort,type AgentSubmissionRepository } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";

const owner="a1000000-0000-4000-8000-000000000001",generation="a1000000-0000-4000-8000-000000000002";
const project="a1000000-0000-4000-8000-000000000003",key="a1000000-0000-4000-8000-000000000004",taskId="a1000000-0000-4000-8000-000000000005";
const scope="a".repeat(64),token="a1000000-0000-4000-8000-000000000006";
const record=():AgentSubmission=>({...captureAgentSubmission(scope,owner,{project_id:project,idempotency_key:key,creative:{text:"synthetic"}}),
  userId:owner,generationId:generation,projectId:project,state:"bound",dispatchToken:token,taskId,createdAt:"2026-09-06T02:00:00.000Z",updatedAt:"2026-09-06T02:00:00.000Z"});
const task=(status:CreativeAgentTask["status"]):CreativeAgentTask=>({taskId,status,providerStatus:status,result:null,error:null,createdAt:null,updatedAt:null});
function deferred<T>(){let resolve!:(value:T)=>void;let reject!:(reason:Error)=>void;const promise=new Promise<T>((done,fail)=>{resolve=done;reject=fail;});return{promise,resolve,reject};}
function harness(statuses:CreativeAgentTask["status"][]=["queued"],override?:AgentSubmissionPort) {
  let index=0;
  const find=vi.fn(async()=>record()),query=vi.fn(async()=>task(statuses[Math.min(index++,statuses.length-1)]!));
  const forbidden=vi.fn(async():Promise<never>=>{throw new Error("Observation cannot dispatch or write");});
  const repository:AgentSubmissionRepository={renewAttempt:forbidden,assertAttempt:forbidden,find,prepare:forbidden,claim:forbidden,bind:forbidden,markUnknown:forbidden,recordObservation:forbidden,findObservation:vi.fn(async()=>null)};
  const port:AgentSubmissionPort={submissionScope:scope,preflightSubmission:forbidden,createTask:forbidden,task:query};
  const service=createCreativeAgentSubmissionService(repository,override??port);
  return{service,find,query,forbidden};
}
function fakeClock(){vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});vi.setSystemTime(1_800_000_000_000);}
afterEach(()=>vi.useRealTimers());

describe("Creative Agent bounded original-task observation",()=>{
  it.each(["completed","failed"] as const)("observes queued → processing → %s without writes",async status=>{
    fakeClock();const h=harness(["queued","processing",status]);
    const pending=h.service.observe(owner,generation,{intervalMs:10});
    await vi.advanceTimersByTimeAsync(20);
    const result=await pending;
    expect(result).toMatchObject({reason:"terminal_observed",readCount:3,observation:{task:{taskId,status}}});
    expect(h.find.mock.calls).toEqual(Array.from({length:3},()=>[owner,generation]));
    expect(h.query).toHaveBeenCalledTimes(3);expect(h.query).toHaveBeenCalledWith(taskId,expect.any(AbortSignal));expect(h.forbidden).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
    expect(Object.isFrozen(result)).toBe(true);expect(Object.isFrozen(result.observation)).toBe(true);expect(Object.isFrozen(result.observation?.task)).toBe(true);
  });

  it.each(["completed","failed"] as const)("returns immediate terminal observation %s",async status=>{
    const h=harness([status]);await expect(h.service.observe(owner,generation)).resolves.toMatchObject({reason:"terminal_observed",readCount:1});expect(h.forbidden).not.toHaveBeenCalled();
  });

  it.each(["prepared","dispatching","outcome_unknown"] as const)("does not query or redispatch unbound %s",async state=>{
    const h=harness();h.find.mockResolvedValue({...record(),state,taskId:null,dispatchToken:state==="prepared"?null:token});
    await expect(h.service.observe(owner,generation)).resolves.toMatchObject({reason:state==="prepared"?"not_dispatched":"submission_unknown",readCount:1,observation:{task:null}});
    expect(h.query).not.toHaveBeenCalled();expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("stops at the read limit, retaining a pending observation",async()=>{
    fakeClock();const h=harness();const pending=h.service.observe(owner,generation,{maxReads:3,intervalMs:10});
    await vi.advanceTimersByTimeAsync(100);await expect(pending).resolves.toMatchObject({reason:"read_limit",readCount:3,observation:{task:{status:"queued"}}});
    expect(h.query).toHaveBeenCalledTimes(3);expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds a stuck first repository read and prevents a late row from starting a GET",async()=>{
    fakeClock();const h=harness(),late=deferred<AgentSubmission>();h.find.mockImplementation(()=>late.promise);
    const pending=h.service.observe(owner,generation,{timeoutMs:25});await vi.advanceTimersByTimeAsync(25);
    await expect(pending).resolves.toEqual({reason:"deadline",readCount:1,observation:null});
    late.resolve(record());await vi.advanceTimersByTimeAsync(0);
    expect(h.query).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
  });

  it("discards a late GET result and keeps the last accepted status",async()=>{
    fakeClock();const h=harness(),late=deferred<CreativeAgentTask>();
    h.query.mockResolvedValueOnce(task("processing")).mockImplementationOnce(()=>late.promise);
    const pending=h.service.observe(owner,generation,{intervalMs:10,timeoutMs:25});await vi.advanceTimersByTimeAsync(25);
    const result=await pending;expect(result).toMatchObject({reason:"deadline",readCount:2,observation:{task:{status:"processing"}}});
    late.resolve(task("completed"));await vi.advanceTimersByTimeAsync(100);
    expect(result.observation?.task?.status).toBe("processing");expect(h.query).toHaveBeenCalledTimes(2);expect(h.forbidden).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
  });

  it("expires during backoff without starting another recovery",async()=>{
    fakeClock();const h=harness();const pending=h.service.observe(owner,generation,{intervalMs:100,timeoutMs:25});await vi.advanceTimersByTimeAsync(25);
    await expect(pending).resolves.toMatchObject({reason:"deadline",readCount:1});expect(h.find).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start a task GET when shared manifest verification finishes after the observation deadline",async()=>{
    fakeClock();const late=deferred<Response>(),fetcher=vi.fn(async(url:unknown)=>{
      expect(String(url)).toContain("/mobile-contract/manifest");return late.promise;
    });
    const adapter=createAiEngineStagingAdapter({AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"},fetcher);
    const h=harness(["queued"],adapter);h.find.mockResolvedValue({...record(),scopeHash:adapter.submissionScope!});
    const pending=h.service.observe(owner,generation,{timeoutMs:25});await vi.advanceTimersByTimeAsync(25);
    await expect(pending).resolves.toEqual({reason:"deadline",readCount:1,observation:null});
    late.resolve(new Response(JSON.stringify({contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false})));await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledOnce();expect(String(fetcher.mock.calls[0]?.[0])).toContain("/mobile-contract/manifest");expect(vi.getTimerCount()).toBe(0);
  });

  it("does no work for an already aborted observation",async()=>{
    const h=harness(),controller=new AbortController();controller.abort();
    await expect(h.service.observe(owner,generation,{signal:controller.signal})).resolves.toEqual({reason:"aborted",readCount:0,observation:null});expect(h.find).not.toHaveBeenCalled();
  });

  it.each(["reading","backoff"])("stops during %s and removes its abort listener",async mode=>{
    fakeClock();const h=harness(),controller=new AbortController(),remove=vi.spyOn(controller.signal,"removeEventListener"),late=deferred<CreativeAgentTask>();
    if(mode==="reading")h.query.mockImplementation(()=>late.promise);
    const pending=h.service.observe(owner,generation,{signal:controller.signal,intervalMs:10});await vi.advanceTimersByTimeAsync(0);controller.abort();
    const result=await pending;expect(result).toMatchObject({reason:"aborted",readCount:1});expect(result.observation===null).toBe(mode==="reading");
    late.resolve(task("completed"));await vi.advanceTimersByTimeAsync(100);
    expect(h.query).toHaveBeenCalledOnce();expect(remove).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("does not publish a task when the signal aborts as its response is delivered",async()=>{
    const h=harness(),controller=new AbortController();h.query.mockImplementation(async()=>{controller.abort();return task("completed");});
    await expect(h.service.observe(owner,generation,{signal:controller.signal})).resolves.toEqual({reason:"aborted",readCount:1,observation:null});
  });

  it("rejects state regression and does not poll through the conflict",async()=>{
    fakeClock();const h=harness(["processing","queued"]);
    const checked=expect(h.service.observe(owner,generation,{intervalMs:10})).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_STATE_CONFLICT"});
    await vi.advanceTimersByTimeAsync(100);await checked;expect(h.query).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["projectId","idempotencyKey","requestBody","requestFingerprint","dispatchToken","createdAt"] as const)("rejects changed persisted %s between reads",async field=>{
    fakeClock();const h=harness();h.find.mockResolvedValueOnce(record()).mockResolvedValueOnce({...record(),[field]:"changed"});
    const checked=expect(h.service.observe(owner,generation,{intervalMs:10})).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_IDENTITY_CONFLICT"});
    await vi.advanceTimersByTimeAsync(10);await checked;expect(h.query).toHaveBeenCalledOnce();expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("rejects an external task ID substitution",async()=>{
    const h=harness();h.query.mockResolvedValue({...task("completed"),taskId:project});
    await expect(h.service.observe(owner,generation)).rejects.toMatchObject({code:"AI_AGENT_TASK_CONFLICT"});expect(h.query).toHaveBeenCalledOnce();
  });

  it("rejects a foreign repository row",async()=>{
    const h=harness();h.find.mockResolvedValue({...record(),userId:project});
    await expect(h.service.observe(owner,generation)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_IDENTITY_CONFLICT"});expect(h.query).not.toHaveBeenCalled();
  });

  it("preserves a query failure without retries or unknown-state writes",async()=>{
    fakeClock();const h=harness(),failure=Object.assign(new Error("synthetic query failure"),{code:"AI_ENGINE_UNAVAILABLE"});h.query.mockRejectedValue(failure);
    await expect(h.service.observe(owner,generation)).rejects.toBe(failure);expect(h.query).toHaveBeenCalledOnce();expect(h.forbidden).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);
  });

  it("captures mutable options before waiting",async()=>{
    fakeClock();const h=harness(),options={maxReads:2,intervalMs:10,timeoutMs:100};const pending=h.service.observe(owner.toUpperCase(),generation.toUpperCase(),options);
    options.maxReads=30;options.intervalMs=1000;options.timeoutMs=1;await vi.advanceTimersByTimeAsync(20);
    await expect(pending).resolves.toMatchObject({reason:"read_limit",readCount:2});expect(h.find).toHaveBeenCalledWith(owner,generation);
  });

  it("keeps two observers independent when one is aborted",async()=>{
    fakeClock();const h=harness(),controller=new AbortController();
    const first=h.service.observe(owner,generation,{signal:controller.signal,intervalMs:10});
    const second=h.service.observe(owner,generation,{maxReads:2,intervalMs:10});await vi.advanceTimersByTimeAsync(0);controller.abort();await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toMatchObject({reason:"aborted",readCount:1});await expect(second).resolves.toMatchObject({reason:"read_limit",readCount:2});expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    {maxReads:0},{maxReads:31},{maxReads:1.5},{maxReads:NaN},{intervalMs:0},{intervalMs:10_001},{intervalMs:Infinity},{timeoutMs:0},{timeoutMs:60_001},{timeoutMs:NaN},
  ])("rejects invalid observation options %# before reads",async options=>{
    const h=harness();await expect(h.service.observe(owner,generation,options)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_OPTIONS_INVALID"});expect(h.find).not.toHaveBeenCalled();
  });
});
