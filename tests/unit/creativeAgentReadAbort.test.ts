import { afterEach,describe,expect,it,vi } from "vitest";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",AI_ENGINE_TIMEOUT_MS:"1000"};
const manifest={contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false},taskId="d1000000-0000-4000-8000-000000000001";
const json=(value:unknown)=>new Response(JSON.stringify(value));
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}
function clock(){vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});vi.setSystemTime(1_800_000_000_000);}
afterEach(()=>vi.useRealTimers());
describe("Creative Agent task GET transport cancellation",()=>{
  it("aborts an in-flight GET even when fetch ignores its signal",async()=>{
    clock();const controller=new AbortController(),late=deferred<Response>(),started=deferred<void>();let signal:AbortSignal|null|undefined;
    const adapter=createAiEngineStagingAdapter(environment,async(url,init)=>{if(String(url).endsWith("manifest"))return json(manifest);signal=init?.signal;started.resolve();return late.promise;});
    const checked=expect(adapter.task(taskId,controller.signal)).rejects.toMatchObject({name:"AbortError"});await started.promise;controller.abort();
    await vi.advanceTimersByTimeAsync(0);expect(signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);await checked;
    const cancel=vi.fn();late.resolve(new Response(new ReadableStream<Uint8Array>({cancel})));await vi.advanceTimersByTimeAsync(0);expect(cancel).toHaveBeenCalledOnce();
  });
  it.each([false,true])("cancels a stalled body without waiting for cancellation completion (%s)",async neverSettles=>{
    clock();const controller=new AbortController(),cancel=vi.fn(()=>neverSettles?new Promise<void>(()=>undefined):Promise.resolve()),ready=deferred<void>();
    const adapter=createAiEngineStagingAdapter(environment,async url=>String(url).endsWith("manifest")?json(manifest):new Response(new ReadableStream<Uint8Array>({pull(){ready.resolve();},cancel})));
    const checked=expect(adapter.task(taskId,controller.signal)).rejects.toMatchObject({name:"AbortError"});await ready.promise;await vi.advanceTimersByTimeAsync(0);controller.abort();
    await vi.advanceTimersByTimeAsync(0);expect(cancel).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);await checked;
  });
  it("preserves an explicit caller abort reason instead of reporting an upstream failure",async()=>{
    clock();const controller=new AbortController(),reason=new Error("synthetic caller stopped"),started=deferred<void>();
    const adapter=createAiEngineStagingAdapter(environment,async url=>{if(String(url).endsWith("manifest"))return json(manifest);started.resolve();return new Promise<Response>(()=>undefined);});
    const checked=expect(adapter.task(taskId,controller.signal)).rejects.toBe(reason);await started.promise;controller.abort(reason);await vi.advanceTimersByTimeAsync(0);expect(vi.getTimerCount()).toBe(0);await checked;
  });
  it("leaves another task read on the same adapter running",async()=>{
    clock();const controller=new AbortController(),first=deferred<Response>(),second=deferred<Response>(),firstStarted=deferred<void>(),started=deferred<void>();let reads=0;const signals:(AbortSignal|null|undefined)[]=[];
    const adapter=createAiEngineStagingAdapter(environment,async(url,init)=>{if(String(url).endsWith("manifest"))return json(manifest);signals.push(init?.signal);if(++reads===1)firstStarted.resolve();if(reads===2)started.resolve();return reads===1?first.promise:second.promise;});
    const stopped=expect(adapter.task(taskId,controller.signal)).rejects.toMatchObject({name:"AbortError"});await firstStarted.promise;const other=adapter.task(taskId);await started.promise;controller.abort();
    await vi.advanceTimersByTimeAsync(0);expect(signals[0]?.aborted).toBe(true);expect(signals[1]?.aborted).toBe(false);await stopped;
    second.resolve(json({task_id:taskId,status:"completed"}));await expect(other).resolves.toMatchObject({status:"completed"});expect(vi.getTimerCount()).toBe(0);
  });
  it("does not cancel shared manifest verification or start the stopped caller's GET",async()=>{
    const controller=new AbortController(),late=deferred<Response>();let manifestSignal:AbortSignal|null|undefined;const paths:string[]=[];
    const adapter=createAiEngineStagingAdapter(environment,async(url,init)=>{paths.push(String(url));if(String(url).endsWith("manifest")){manifestSignal=init?.signal;return late.promise;}return json({task_id:taskId,status:"queued"});});
    const stopped=expect(adapter.task(taskId,controller.signal)).rejects.toMatchObject({name:"AbortError"}),other=adapter.task(taskId);controller.abort();expect(manifestSignal?.aborted).toBe(false);
    late.resolve(json(manifest));await stopped;await expect(other).resolves.toMatchObject({status:"queued"});expect(paths).toHaveLength(2);
  });
  it("cleans up the caller listener after a successful GET",async()=>{
    clock();const controller=new AbortController(),remove=vi.spyOn(controller.signal,"removeEventListener");
    const adapter=createAiEngineStagingAdapter(environment,async url=>json(String(url).endsWith("manifest")?manifest:{task_id:taskId,status:"queued"}));
    await adapter.task(taskId,controller.signal);expect(remove).toHaveBeenCalledTimes(2);expect(remove).toHaveBeenCalledWith("abort",expect.any(Function));expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps timeout as the first failure when the caller aborts later",async()=>{
    clock();const controller=new AbortController(),ready=deferred<void>(),remove=vi.spyOn(controller.signal,"removeEventListener");
    const adapter=createAiEngineStagingAdapter(environment,async url=>{if(String(url).endsWith("manifest"))return json(manifest);ready.resolve();return new Promise<Response>(()=>undefined);});
    const checked=expect(adapter.task(taskId,controller.signal)).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});await ready.promise;await vi.advanceTimersByTimeAsync(1000);controller.abort();await checked;expect(remove).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
  });
});
