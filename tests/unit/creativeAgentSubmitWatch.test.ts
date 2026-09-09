import { afterEach,describe,expect,it,vi } from "vitest";
import type { GenerationAttemptFence } from "../../server/context/ai-generation.ts";
import { captureAgentSubmission,type AgentSubmission,type AgentSubmissionCommand,type AgentSubmissionRepository,type AgentTaskObservation } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";

const owner="a7000000-0000-4000-8000-000000000001",id="a7000000-0000-4000-8000-000000000002",project="a7000000-0000-4000-8000-000000000003",taskId="a7000000-0000-4000-8000-000000000004",scope="a".repeat(64);
const fence=():GenerationAttemptFence=>({generationId:id,userId:owner,attemptCount:1,workerId:"original-worker"});
const input=()=>({project_id:project,idempotency_key:id,creative:{text:"original"}});
function harness(state:AgentSubmission["state"]="prepared"){
  const events:string[]=[];
  let current:AgentSubmission={...captureAgentSubmission(scope,owner,input()),...fence(),projectId:project,state,taskId:state==="bound"?taskId:null,dispatchToken:state==="prepared"?null:project,createdAt:"2026-09-06T02:00:00Z",updatedAt:"2026-09-06T02:00:00Z"};
  let saved:AgentTaskObservation|null=null;
  const task=(status:CreativeAgentTask["status"]):CreativeAgentTask=>({taskId,status,providerStatus:status,result:null,error:null,createdAt:null,updatedAt:null});
  const prepare=vi.fn(async(_fence:GenerationAttemptFence,command:AgentSubmissionCommand)=>{events.push("prepare");current={...current,...command};return current;});
  const preflight=vi.fn(async()=>{events.push("preflight");});
  const claim=vi.fn(async()=>{events.push("claim");current={...current,state:"dispatching",dispatchToken:project};return{submission:current,dispatchToken:project};});
  const create=vi.fn<(owner:string,input:Record<string,unknown>)=>Promise<CreativeAgentTask>>(async()=>{events.push("create");return task("queued");});
  const bind=vi.fn(async()=>{events.push("bind");current={...current,state:"bound",taskId};return current;});
  const unknown=vi.fn(async()=>{current={...current,state:"outcome_unknown"};return current;});
  const verify=vi.fn(async()=>{events.push("verify");}),query=vi.fn(async()=>{events.push("query");return task("completed");});
  const record=vi.fn(async(value:GenerationAttemptFence,_scope:string,observed:CreativeAgentTask)=>{events.push("record");saved={...value,scopeHash:scope,taskId,status:observed.status,version:1,createdAt:current.createdAt,observedAt:current.createdAt};return saved;});
  const find=vi.fn(async():Promise<AgentSubmission|null>=>current);
  const renew=vi.fn<AgentSubmissionRepository["renewAttempt"]>(async value=>({...value,leaseUntil:"2026-09-06T02:05:00Z"}));
  const repository:AgentSubmissionRepository={renewAttempt:renew,prepare,claim,bind,markUnknown:unknown,assertAttempt:verify,find,findObservation:async()=>saved,recordObservation:record};
  const service=createCreativeAgentSubmissionService(repository,{submissionScope:scope,preflightSubmission:preflight,createTask:create,task:query});
  return{service,events,prepare,preflight,claim,create,bind,unknown,verify,query,record,task,find,renew};
}
afterEach(()=>vi.useRealTimers());
describe("Creative Agent submission followed by persisted observation",()=>{
  it("persists creation without display and dispatches using the claimed job owner",async()=>{
    const h=harness();
    await expect(h.service.submitDesign(fence(),{projectId:project,idempotencyKey:id,requestText:"滑雪服"})).resolves.toMatchObject({dispatched:true,submission:{state:"bound",taskId}});
    expect(JSON.parse(h.prepare.mock.calls[0]![1].requestBody)).toEqual({user_id:owner,project_id:project,creative:{text:"滑雪服",constraints:[]},skip_presentation:true});
    expect(h.create).toHaveBeenCalledWith(owner,expect.objectContaining({skip_presentation:true,idempotency_key:id}));
    expect(h.query).not.toHaveBeenCalled();
  });
  it("does not prepare or dispatch a design with invalid input",async()=>{
    const h=harness();
    await expect(h.service.submitDesign(fence(),{projectId:project,idempotencyKey:id,requestText:" "})).rejects.toMatchObject({code:"AI_AGENT_DESIGN_INPUT_INVALID"});
    expect(h.prepare).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();
  });
  it("does not resubmit a design after an unknown receipt",async()=>{
    const h=harness("outcome_unknown");
    await expect(h.service.submitDesign(fence(),{projectId:project,idempotencyKey:id,requestText:"滑雪服"})).resolves.toMatchObject({dispatched:false,submission:{state:"outcome_unknown"}});
    expect(h.create).not.toHaveBeenCalled();
  });
  it("keeps a lost design receipt unknown when the caller retries",async()=>{
    const h=harness(),draft={projectId:project,idempotencyKey:id,requestText:"滑雪服"};
    h.create.mockRejectedValueOnce(new Error("synthetic lost receipt"));
    await expect(h.service.submitDesign(fence(),draft)).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN"});
    await expect(h.service.submitDesign(fence(),draft)).resolves.toMatchObject({dispatched:false,submission:{state:"outcome_unknown"}});
    expect(h.create).toHaveBeenCalledOnce();expect(h.unknown).toHaveBeenCalledOnce();
  });
  it("binds a real create receipt before observing and returns separate immutable acknowledgements",async()=>{
    const h=harness(),result=await h.service.submitAndWatchAttempt(fence(),input());
    expect(result).toMatchObject({dispatched:true,submission:{state:"bound",taskId},watch:{reason:"terminal_observed",readCount:1,latest:{recorded:{status:"completed"}}}});
    expect(h.events).toEqual(["prepare","preflight","claim","create","bind","verify","query","record"]);expect(Object.isFrozen(result)).toBe(true);expect(Object.isFrozen(result.submission)).toBe(true);expect(h.unknown).not.toHaveBeenCalled();
  });
  it("observes a bound replay without creating another task",async()=>{
    const h=harness("bound");await expect(h.service.submitAndWatchAttempt(fence(),input())).resolves.toMatchObject({dispatched:false,watch:{reason:"terminal_observed"}});expect(h.create).not.toHaveBeenCalled();expect(h.preflight).not.toHaveBeenCalled();expect(h.query).toHaveBeenCalledOnce();
  });
  it.each(["dispatching","outcome_unknown"] as const)("returns unresolved %s without posting or querying an invented task",async state=>{
    const h=harness(state);await expect(h.service.submitAndWatchAttempt(fence(),input())).resolves.toMatchObject({dispatched:false,watch:{reason:"submission_unknown",latest:{recorded:null}}});expect(h.create).not.toHaveBeenCalled();expect(h.query).not.toHaveBeenCalled();expect(h.record).not.toHaveBeenCalled();
  });
  it.each([{maxReads:0},{maxReads:31},{intervalMs:0},{timeoutMs:0},{timeoutMs:60_001}])("rejects invalid observation options before any submission %#",async options=>{
    const h=harness();await expect(h.service.submitAndWatchAttempt(fence(),input(),options)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_OPTIONS_INVALID"});expect(h.prepare).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();
  });
  it("does no submission work for an already stopped caller",async()=>{
    const h=harness(),controller=new AbortController(),reason=new Error("stopped");controller.abort(reason);
    await expect(h.service.submitAndWatchAttempt(fence(),input(),{signal:controller.signal})).rejects.toBe(reason);expect(h.prepare).not.toHaveBeenCalled();
  });
  it.each(["prepare","preflight","claim"] as const)("propagates a %s failure without observing or creating",async phase=>{
    const h=harness(),failure=new Error("synthetic submission failure");h[phase].mockRejectedValue(failure);
    await expect(h.service.submitAndWatchAttempt(fence(),input())).rejects.toBe(failure);expect(h.query).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();
  });
  it.each(["create","bind"] as const)("preserves an unknown %s outcome without starting observation",async phase=>{
    const h=harness(),failure=new Error("synthetic lost receipt");h[phase].mockRejectedValue(failure);
    await expect(h.service.submitAndWatchAttempt(fence(),input())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",cause:failure});expect(h.unknown).toHaveBeenCalledOnce();expect(h.verify).not.toHaveBeenCalled();expect(h.query).not.toHaveBeenCalled();
  });
  it("does not classify an observation failure as a failed submission",async()=>{
    const h=harness(),failure=new Error("synthetic query failure");h.query.mockRejectedValue(failure);
    await expect(h.service.submitAndWatchAttempt(fence(),input())).rejects.toBe(failure);expect(h.bind).toHaveBeenCalledOnce();expect(h.create).toHaveBeenCalledOnce();expect(h.unknown).not.toHaveBeenCalled();
  });
  it("waits for a create receipt after a stop and returns it without starting observation",async()=>{
    const h=harness(),controller=new AbortController();let release!:(value:CreativeAgentTask)=>void;h.create.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
    const pending=h.service.submitAndWatchAttempt(fence(),input(),{signal:controller.signal});await vi.waitFor(()=>expect(h.create).toHaveBeenCalledOnce());controller.abort();release(h.task("queued"));
    await expect(pending).resolves.toMatchObject({dispatched:true,submission:{state:"bound"},watch:{reason:"aborted",readCount:0,latest:null}});expect(h.bind).toHaveBeenCalledOnce();expect(h.verify).not.toHaveBeenCalled();expect(h.query).not.toHaveBeenCalled();
  });
  it("preserves unknown submission failure even when the caller stops during creation",async()=>{
    const h=harness(),controller=new AbortController(),failure=new Error("synthetic lost POST");h.create.mockImplementation(async()=>{controller.abort();throw failure;});
    await expect(h.service.submitAndWatchAttempt(fence(),input(),{signal:controller.signal})).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_OUTCOME_UNKNOWN",cause:failure});expect(h.verify).not.toHaveBeenCalled();
  });
  it("captures command, fence and observation options before awaiting preparation",async()=>{
    const h=harness(),originalPrepare=h.prepare.getMockImplementation()!;let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
    h.prepare.mockImplementation(async(...args)=>{const row=await originalPrepare(...args);await gate;return row;});
    const body=input(),attempt={...fence()},options={maxReads:1,timeoutMs:1000},pending=h.service.submitAndWatchAttempt(attempt,body,options);body.creative.text="changed";attempt.workerId="changed";options.maxReads=0;options.timeoutMs=0;release();
    await pending;expect(h.create).toHaveBeenCalledExactlyOnceWith(owner,{user_id:owner,project_id:project,creative:{text:"original"},idempotency_key:id});expect(h.record).toHaveBeenCalledWith(fence(),scope,h.task("completed"));
  });
  it("starts the observation time budget only after submission has returned",async()=>{
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});const h=harness();let release!:(value:CreativeAgentTask)=>void;
    h.create.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));const pending=h.service.submitAndWatchAttempt(fence(),input(),{timeoutMs:25});await vi.advanceTimersByTimeAsync(1000);expect(h.create).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);release(h.task("queued"));
    await expect(pending).resolves.toMatchObject({watch:{reason:"terminal_observed"}});expect(vi.getTimerCount()).toBe(0);
  });
});
describe("Creative Agent worker continuation from the stored command",()=>{
  it("restores the original prepared body and key before dispatch and observation",async()=>{
    const h=harness();await expect(h.service.resumeStoredAttempt(fence())).resolves.toMatchObject({dispatched:true,watch:{reason:"terminal_observed"}});
    expect(h.prepare).toHaveBeenCalledExactlyOnceWith(fence(),captureAgentSubmission(scope,owner,input()));expect(h.create).toHaveBeenCalledExactlyOnceWith(owner,{user_id:owner,project_id:project,creative:{text:"original"},idempotency_key:id});expect(h.verify).toHaveBeenCalledTimes(2);
  });
  it.each(["bound","dispatching","outcome_unknown"] as const)("continues stored %s without another create",async state=>{
    const h=harness(state);await expect(h.service.resumeStoredAttempt(fence())).resolves.toMatchObject({dispatched:false,watch:{reason:state==="bound"?"terminal_observed":"submission_unknown"}});expect(h.create).not.toHaveBeenCalled();expect(h.preflight).not.toHaveBeenCalled();
  });
  it("refuses a missing stored command instead of preparing an invented one",async()=>{
    const h=harness();h.find.mockResolvedValue(null);await expect(h.service.resumeStoredAttempt(fence())).rejects.toMatchObject({code:"AI_AGENT_SUBMISSION_NOT_FOUND"});expect(h.prepare).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();
  });
  it("rejects stale authority before reading any persisted command",async()=>{
    const h=harness(),failure=new Error("synthetic stale fence");h.verify.mockRejectedValue(failure);await expect(h.service.resumeStoredAttempt(fence())).rejects.toBe(failure);expect(h.find).not.toHaveBeenCalled();expect(h.prepare).not.toHaveBeenCalled();
  });
  it("rejects invalid observation options before checking authority",async()=>{
    const h=harness();await expect(h.service.resumeStoredAttempt(fence(),{timeoutMs:0})).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_OPTIONS_INVALID"});expect(h.verify).not.toHaveBeenCalled();expect(h.prepare).not.toHaveBeenCalled();
  });
  it.each(["before","authority","read"] as const)("stops at %s without starting submission",async phase=>{
    const h=harness(),controller=new AbortController();
    if(phase==="before")controller.abort();
    if(phase==="authority")h.verify.mockImplementation(async()=>{controller.abort();});
    if(phase==="read"){const read=h.find.getMockImplementation()!;h.find.mockImplementation(async()=>{const row=await read();controller.abort();return row;});}
    await expect(h.service.resumeStoredAttempt(fence(),{signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});expect(h.prepare).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();if(phase!=="read")expect(h.find).not.toHaveBeenCalled();
  });
  it("rejects a corrupt persisted fingerprint before prepare or upstream work",async()=>{
    const h=harness(),row=await h.find();h.find.mockResolvedValue({...row!,requestFingerprint:"f".repeat(64)});
    await expect(h.service.resumeStoredAttempt(fence())).rejects.toMatchObject({code:"AI_AGENT_COMMAND_CONFLICT"});expect(h.prepare).not.toHaveBeenCalled();expect(h.preflight).not.toHaveBeenCalled();
  });
  it("preserves a command conflict detected by preparation after the initial read",async()=>{
    const h=harness(),failure=new Error("synthetic changed command");h.prepare.mockRejectedValue(failure);await expect(h.service.resumeStoredAttempt(fence())).rejects.toBe(failure);expect(h.create).not.toHaveBeenCalled();expect(h.unknown).not.toHaveBeenCalled();
  });
  it("captures the fence and options before the initial authority wait",async()=>{
    const h=harness();let release!:()=>void;h.verify.mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;}));
    const attempt={...fence()},options={maxReads:1,timeoutMs:1000},pending=h.service.resumeStoredAttempt(attempt,options);attempt.workerId="changed";options.maxReads=0;options.timeoutMs=0;release();
    await pending;expect(h.prepare).toHaveBeenCalledWith(fence(),captureAgentSubmission(scope,owner,input()));expect(h.record).toHaveBeenCalledWith(fence(),scope,h.task("completed"));
  });
});
describe("Creative Agent explicit attempt lease renewal",()=>{
  it("renews only the current fence and configured scope using the existing default duration",async()=>{
    const h=harness();await expect(h.service.renewAttempt(fence())).resolves.toEqual({...fence(),leaseUntil:"2026-09-06T02:05:00Z"});expect(h.renew).toHaveBeenCalledExactlyOnceWith(fence(),scope,300);expect(h.events).toEqual([]);expect(h.find).not.toHaveBeenCalled();
  });
  it.each([1,900])("accepts the explicit duration boundary %s",async seconds=>{
    const h=harness();await h.service.renewAttempt(fence(),seconds);expect(h.renew).toHaveBeenCalledExactlyOnceWith(fence(),scope,seconds);
  });
  it.each([0,-1,901,1.5,NaN,Infinity,"30",null,true])("rejects invalid renewal duration %s before calling storage",seconds=>{
    const h=harness();expect(()=>h.service.renewAttempt(fence(),seconds as number)).toThrow(expect.objectContaining({code:"AI_AGENT_LEASE_SECONDS_INVALID"}));expect(h.renew).not.toHaveBeenCalled();
  });
  it("captures the fence before a renewal write awaits its actual receipt",async()=>{
    const h=harness();let release!:(value:Awaited<ReturnType<AgentSubmissionRepository["renewAttempt"]>>)=>void;
    h.renew.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));const attempt={...fence()},pending=h.service.renewAttempt(attempt,60);attempt.workerId="changed";attempt.attemptCount=2;release({...fence(),leaseUntil:"2026-09-06T02:01:00Z"});
    await expect(pending).resolves.toMatchObject(fence());expect(h.renew).toHaveBeenCalledExactlyOnceWith(fence(),scope,60);expect(Object.isFrozen(h.renew.mock.calls[0]![0])).toBe(true);
  });
  it("preserves renewal failure without retrying or changing submission state",async()=>{
    const h=harness(),failure=new Error("synthetic lost renewal receipt");h.renew.mockRejectedValue(failure);await expect(h.service.renewAttempt(fence())).rejects.toBe(failure);expect(h.renew).toHaveBeenCalledOnce();expect(h.unknown).not.toHaveBeenCalled();expect(h.events).toEqual([]);
  });
  it("does not implicitly renew during submission, observation or stored continuation",async()=>{
    const h=harness();await h.service.submitAndWatchAttempt(fence(),input());await h.service.resumeStoredAttempt(fence());expect(h.renew).not.toHaveBeenCalled();
  });
});
