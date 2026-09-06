import { afterEach,describe,expect,it,vi } from "vitest";
import { captureAgentSubmission,type AgentSubmission,type AgentTaskObservation } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createCreativeAgentAttemptWatcher,type AgentAttemptWatchOptions } from "../../server/orchestration/creative-agent-attempt-watch.ts";
const owner="a6000000-0000-4000-8000-000000000001",id="a6000000-0000-4000-8000-000000000002",project="a6000000-0000-4000-8000-000000000003",taskId="a6000000-0000-4000-8000-000000000004",scope="a".repeat(64);
const fence=()=>({generationId:id,userId:owner,attemptCount:1,workerId:"original-worker"});
function value(status:CreativeAgentTask["status"]="processing",version=1){
  const submission:AgentSubmission={...captureAgentSubmission(scope,owner,{project_id:project,idempotency_key:id,creative:{text:"synthetic"}}),generationId:id,userId:owner,projectId:project,state:"bound",taskId,dispatchToken:project,createdAt:"2026-09-06T02:00:00Z",updatedAt:"2026-09-06T02:00:00Z"};
  const task:CreativeAgentTask={taskId,status,providerStatus:status,result:null,error:null,createdAt:null,updatedAt:null};
  const recorded:AgentTaskObservation={...fence(),scopeHash:scope,taskId,status,version,createdAt:"2026-09-06T02:00:00Z",observedAt:"2026-09-06T02:01:00Z"};
  return{observation:{submission,task:task as CreativeAgentTask|null},recorded:recorded as AgentTaskObservation|null};
}
function clock(){vi.useFakeTimers({toFake:["setTimeout","clearTimeout","performance"]});}
afterEach(()=>vi.useRealTimers());
describe("Creative Agent bounded persisted attempt watch",()=>{
  it.each(["completed","failed"] as const)("records sequential progress until %s",async terminal=>{
    clock();const read=vi.fn().mockResolvedValueOnce(value("queued",1)).mockResolvedValueOnce(value("processing",2)).mockResolvedValueOnce(value(terminal,3));
    const pending=createCreativeAgentAttemptWatcher(read)(fence(),{intervalMs:10});await vi.advanceTimersByTimeAsync(20);
    const result=await pending;expect(result).toMatchObject({reason:"terminal_observed",readCount:3,latest:{recorded:{status:terminal,version:3}}});expect(read).toHaveBeenCalledTimes(3);expect(Object.isFrozen(result.latest?.recorded)).toBe(true);expect(vi.getTimerCount()).toBe(0);
  });
  it("returns the last acknowledged progress at the read limit",async()=>{
    clock();const read=vi.fn(async()=>value());const pending=createCreativeAgentAttemptWatcher(read)(fence(),{maxReads:2,intervalMs:10});await vi.advanceTimersByTimeAsync(10);
    await expect(pending).resolves.toMatchObject({reason:"read_limit",readCount:2,latest:{recorded:{status:"processing"}}});expect(read).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["prepared","dispatching","outcome_unknown"] as const)("stops on unbound %s without another call",async state=>{
    const next=value();next.observation.submission={...next.observation.submission,state,taskId:null,dispatchToken:state==="prepared"?null:project};next.observation.task=null;next.recorded=null;
    const read=vi.fn(async()=>next);await expect(createCreativeAgentAttemptWatcher(read)(fence())).resolves.toMatchObject({reason:state==="prepared"?"not_dispatched":"submission_unknown",readCount:1});expect(read).toHaveBeenCalledOnce();
  });
  it("does no work when stopped before the watch starts",async()=>{
    const controller=new AbortController(),read=vi.fn();controller.abort();await expect(createCreativeAgentAttemptWatcher(read)(fence(),{signal:controller.signal})).resolves.toEqual({reason:"aborted",readCount:0,latest:null});expect(read).not.toHaveBeenCalled();
  });
  it("stops in backoff and retains the last committed observation",async()=>{
    clock();const controller=new AbortController(),read=vi.fn(async()=>value()),remove=vi.spyOn(controller.signal,"removeEventListener");
    const pending=createCreativeAgentAttemptWatcher(read)(fence(),{signal:controller.signal});await vi.advanceTimersByTimeAsync(0);controller.abort();await expect(pending).resolves.toMatchObject({reason:"aborted",readCount:1,latest:{recorded:{version:1}}});expect(read).toHaveBeenCalledOnce();expect(remove).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it("waits for and retains a real write acknowledgement after a stop",async()=>{
    const controller=new AbortController();let release!:(next:ReturnType<typeof value>)=>void;const read=vi.fn(()=>new Promise<ReturnType<typeof value>>(resolve=>{release=resolve;}));
    const pending=createCreativeAgentAttemptWatcher(read)(fence(),{signal:controller.signal});controller.abort();release(value("completed"));await expect(pending).resolves.toMatchObject({reason:"aborted",latest:{recorded:{status:"completed"}}});expect(read).toHaveBeenCalledOnce();
  });
  it("propagates a failed call even when its error is the stopped signal reason",async()=>{
    const controller=new AbortController(),failure=new Error("synthetic database failure"),read=vi.fn(async()=>{controller.abort(failure);throw failure;});
    await expect(createCreativeAgentAttemptWatcher(read)(fence(),{signal:controller.signal})).rejects.toBe(failure);expect(read).toHaveBeenCalledOnce();
  });
  it.each([{version:0},{status:"queued" as const},{workerId:"replacement"},{attemptCount:2},{taskId:project}])("rejects invalid or mismatched recorded progress %#",async changed=>{
    const next=value();next.recorded={...next.recorded!,...changed};const read=vi.fn(async()=>next);await expect(createCreativeAgentAttemptWatcher(read)(fence())).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});expect(read).toHaveBeenCalledOnce();
  });
  it("rejects an older durable version on the next read",async()=>{
    clock();const read=vi.fn().mockResolvedValueOnce(value("processing",2)).mockResolvedValueOnce(value("processing",1));
    const checked=expect(createCreativeAgentAttemptWatcher(read)(fence(),{intervalMs:10})).rejects.toMatchObject({code:"AI_AGENT_CHECKPOINT_CONFLICT"});await vi.advanceTimersByTimeAsync(10);await checked;expect(read).toHaveBeenCalledTimes(2);
  });
  it.each([{maxReads:0},{maxReads:31},{maxReads:1.5},{intervalMs:0},{intervalMs:10_001}])("rejects invalid watch budgets before calling the service %#",async options=>{
    const read=vi.fn();await expect(createCreativeAgentAttemptWatcher(read)(fence(),options)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_OPTIONS_INVALID"});expect(read).not.toHaveBeenCalled();
  });
  it("captures fence and watch options before the first awaited observation",async()=>{
    clock();let release!:(next:ReturnType<typeof value>)=>void;const read=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;})).mockResolvedValue(value());
    const original=fence(),options={maxReads:2,intervalMs:10},pending=createCreativeAgentAttemptWatcher(read)(original,options);original.workerId="changed";options.maxReads=1;options.intervalMs=1000;release(value());await vi.advanceTimersByTimeAsync(10);
    await expect(pending).resolves.toMatchObject({reason:"read_limit",readCount:2});expect(read).toHaveBeenNthCalledWith(2,fence(),{signal:expect.any(AbortSignal)});
  });
  it("ends backoff at the deadline with the last durable acknowledgement",async()=>{
    clock();const read=vi.fn(async()=>value()),pending=createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs:25,intervalMs:100});
    await vi.advanceTimersByTimeAsync(25);await expect(pending).resolves.toMatchObject({reason:"deadline",readCount:1,latest:{recorded:{version:1}}});expect(read).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps a late successful write after the deadline and makes no next call",async()=>{
    clock();let release!:(next:ReturnType<typeof value>)=>void;let signal:AbortSignal|undefined;const read=vi.fn((_fence,options)=>{signal=options.signal;return new Promise<ReturnType<typeof value>>(resolve=>{release=resolve;});});
    const pending=createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs:25});let settled=false;void pending.then(()=>{settled=true;});
    await vi.advanceTimersByTimeAsync(25);expect(signal?.aborted).toBe(true);expect(settled).toBe(false);release(value("completed"));
    await expect(pending).resolves.toMatchObject({reason:"deadline",readCount:1,latest:{recorded:{status:"completed"}}});expect(read).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it.each([false,true])("preserves a late write failure, including the deadline error itself (%s)",async sameReason=>{
    clock();let reject!:(error:unknown)=>void;let signal:AbortSignal|undefined;const failure=new Error("synthetic write failure"),read=vi.fn((_fence,options)=>{signal=options.signal;return new Promise<ReturnType<typeof value>>((_resolve,fail)=>{reject=fail;});});
    const pending=createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs:25}),checked=expect(pending).rejects.toSatisfy((error:unknown)=>error===(sameReason?signal?.reason:failure));
    await vi.advanceTimersByTimeAsync(25);reject(sameReason?signal?.reason:failure);await checked;expect(read).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels an active read with the deadline error and propagates it",async()=>{
    clock();const read=vi.fn((_fence,options)=>new Promise<ReturnType<typeof value>>((_resolve,reject)=>options.signal.addEventListener("abort",()=>reject(options.signal.reason),{once:true})));
    const checked=expect(createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs:25})).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_DEADLINE"});await vi.advanceTimersByTimeAsync(25);await checked;expect(read).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["aborted","deadline"] as const)("retains the first stop cause when %s happens first",async first=>{
    clock();const controller=new AbortController(),reason=new Error("caller stop");let release!:(next:ReturnType<typeof value>)=>void;let signal:AbortSignal|undefined;
    const read=vi.fn((_fence,options)=>{signal=options.signal;return new Promise<ReturnType<typeof value>>(resolve=>{release=resolve;});}),pending=createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs:25,signal:controller.signal});
    if(first==="aborted")controller.abort(reason);await vi.advanceTimersByTimeAsync(25);controller.abort(reason);release(value());
    await expect(pending).resolves.toMatchObject({reason:first});if(first==="aborted")expect(signal?.reason).toBe(reason);else expect(signal?.reason).toMatchObject({code:"AI_AGENT_OBSERVATION_DEADLINE"});expect(vi.getTimerCount()).toBe(0);
  });
  it("captures the timeout and clears resources when a terminal result arrives early",async()=>{
    clock();const controller=new AbortController(),remove=vi.spyOn(controller.signal,"removeEventListener");let release!:(next:ReturnType<typeof value>)=>void;
    const read=vi.fn(()=>new Promise<ReturnType<typeof value>>(resolve=>{release=resolve;})),options={timeoutMs:25,signal:controller.signal},pending=createCreativeAgentAttemptWatcher(read)(fence(),options);options.timeoutMs=1;
    await vi.advanceTimersByTimeAsync(2);release(value("completed"));await expect(pending).resolves.toMatchObject({reason:"terminal_observed"});expect(remove).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it("checks the monotonic deadline even before a delayed timer callback can run",async()=>{
    clock();const read=vi.fn(async()=>{vi.advanceTimersByTime(0);vi.spyOn(performance,"now").mockReturnValue(100);return value();});
    try{await expect(createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs:25})).resolves.toMatchObject({reason:"deadline",readCount:1});expect(read).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);}finally{vi.restoreAllMocks();}
  });
  it.each([0,60_001,1.5,NaN,Infinity,null])("rejects invalid timeout %s before observing",async timeoutMs=>{
    const read=vi.fn();await expect(createCreativeAgentAttemptWatcher(read)(fence(),{timeoutMs} as unknown as AgentAttemptWatchOptions)).rejects.toMatchObject({code:"AI_AGENT_OBSERVATION_OPTIONS_INVALID"});expect(read).not.toHaveBeenCalled();
  });
});
