import { afterEach,describe,expect,it,vi } from "vitest";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",AI_ENGINE_TIMEOUT_MS:"1000"};
const manifest={contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false},id="d1000000-0000-4000-8000-000000000001";
const json=(value:unknown)=>new Response(JSON.stringify(value));
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}
function clock(){vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});vi.setSystemTime(1_800_000_000_000);}
function fixture(){
  const late=deferred<Response>(),signals:(AbortSignal|null|undefined)[]=[];
  const fetcher=vi.fn(async(url:unknown,init?:RequestInit)=>{signals.push(init?.signal);return String(url).endsWith("manifest")?late.promise:json({task_id:id,status:"completed"});});
  return{late,signals,fetcher,adapter:createAiEngineStagingAdapter(environment,fetcher)};
}
afterEach(()=>vi.useRealTimers());
describe("Creative Agent independent shared-manifest waiters",()=>{
  it("rejects a cancelled waiter before the manifest returns and preserves its reason",async()=>{
    clock();const h=fixture(),controller=new AbortController(),reason=new Error("synthetic stop");let failure:unknown;
    const pending=h.adapter.task(id,controller.signal).catch(error=>{failure=error;});controller.abort(reason);await vi.advanceTimersByTimeAsync(0);
    expect(failure).toBe(reason);expect(h.signals[0]?.aborted).toBe(false);expect(h.fetcher).toHaveBeenCalledOnce();await pending;
    h.late.resolve(json(manifest));await vi.advanceTimersByTimeAsync(0);expect(h.fetcher).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });
  it("allows a second waiter to use the same manifest after the first exits",async()=>{
    clock();const h=fixture(),controller=new AbortController();let stopped=false;
    const first=h.adapter.task(id,controller.signal).catch(()=>{stopped=true;}),second=h.adapter.task(id);controller.abort();await vi.advanceTimersByTimeAsync(0);expect(stopped).toBe(true);await first;
    h.late.resolve(json(manifest));await expect(second).resolves.toMatchObject({taskId:id,status:"completed"});expect(h.fetcher).toHaveBeenCalledTimes(2);
  });
  it("retains a successful shared manifest after all current waiters leave",async()=>{
    clock();const h=fixture(),controllers=[new AbortController(),new AbortController()];let stopped=0;
    const pending=controllers.map(controller=>h.adapter.task(id,controller.signal).catch(()=>{stopped++;}));controllers.forEach(controller=>controller.abort());await vi.advanceTimersByTimeAsync(0);expect(stopped).toBe(2);await Promise.all(pending);
    h.late.resolve(json(manifest));await vi.advanceTimersByTimeAsync(0);expect(h.fetcher).toHaveBeenCalledOnce();await h.adapter.task(id);expect(h.fetcher).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
  });
  it("clears a failed shared manifest after its waiter exits so a later call can reverify",async()=>{
    clock();const h=fixture(),controller=new AbortController();let stopped=false;
    const first=h.adapter.task(id,controller.signal).catch(()=>{stopped=true;});controller.abort();await vi.advanceTimersByTimeAsync(0);expect(stopped).toBe(true);await first;
    h.late.resolve(json({...manifest,contract_version:"wrong"}));await vi.advanceTimersByTimeAsync(0);
    h.fetcher.mockImplementation(async url=>json(String(url).endsWith("manifest")?manifest:{task_id:id,status:"queued"}));
    await expect(h.adapter.task(id)).resolves.toMatchObject({status:"queued"});expect(h.fetcher).toHaveBeenCalledTimes(3);
  });
  it("does no manifest work for an already stopped caller",async()=>{
    const h=fixture(),controller=new AbortController();controller.abort();await expect(h.adapter.task(id,controller.signal)).rejects.toMatchObject({name:"AbortError"});expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("removes the waiter listener when shared contract validation fails",async()=>{
    const h=fixture(),controller=new AbortController(),remove=vi.spyOn(controller.signal,"removeEventListener");
    const checked=expect(h.adapter.task(id,controller.signal)).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});h.late.resolve(json({...manifest,contract_version:"wrong"}));await checked;
    expect(remove).toHaveBeenCalledExactlyOnceWith("abort",expect.any(Function));expect(h.fetcher).toHaveBeenCalledOnce();
  });
  it("handles cancellation triggered as shared fetch starts without losing the signal",async()=>{
    clock();const controller=new AbortController(),late=deferred<Response>();let stopped=false;
    const fetcher=vi.fn(async()=>{controller.abort();return late.promise;}),adapter=createAiEngineStagingAdapter(environment,fetcher);
    const pending=adapter.task(id,controller.signal).catch(()=>{stopped=true;});await vi.advanceTimersByTimeAsync(0);expect(stopped).toBe(true);await pending;late.resolve(json(manifest));await vi.advanceTimersByTimeAsync(0);expect(fetcher).toHaveBeenCalledOnce();
  });
  it("retains the manifest deadline and cleans the waiter listener on timeout",async()=>{
    clock();const h=fixture(),controller=new AbortController(),remove=vi.spyOn(controller.signal,"removeEventListener");
    const checked=expect(h.adapter.task(id,controller.signal)).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});await vi.advanceTimersByTimeAsync(1000);await checked;
    expect(remove).toHaveBeenCalledOnce();expect(h.signals[0]?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
  });
});
