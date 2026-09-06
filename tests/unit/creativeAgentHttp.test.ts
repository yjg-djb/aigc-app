import { afterEach,describe,expect,it,vi } from "vitest";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";

const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false",AI_ENGINE_TIMEOUT_MS:"1000",AI_ENGINE_API_TOKEN:"synthetic-token"};
const manifest={contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false};
const user="a1000000-0000-4000-8000-000000000001",project="b1000000-0000-4000-8000-000000000001";
const key="c1000000-0000-4000-8000-000000000001",task="d1000000-0000-4000-8000-000000000001";
const command=()=>({project_id:project,idempotency_key:key,creative:{text:"synthetic"}});
const json=(value:unknown)=>new Response(JSON.stringify(value));
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};}
function fakeClock(){vi.useFakeTimers({toFake:["Date","setTimeout","clearTimeout"]});vi.setSystemTime(1_800_000_000_000);}
afterEach(()=>vi.useRealTimers());

describe("Creative Agent bounded transport",()=>{
  it("bounds a fetch that ignores abort and discards its late manifest without dispatching",async()=>{
    fakeClock();
    const late=deferred<Response>(),cancel=vi.fn();
    let signal:AbortSignal|null|undefined;
    const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>{signal=init?.signal;return late.promise;});
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    const checked=expect(adapter.createTask(user,command())).rejects.toMatchObject({statusCode:504,code:"AI_ENGINE_TIMEOUT"});
    await vi.advanceTimersByTimeAsync(1000);await checked;
    expect(signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
    late.resolve(new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify(manifest)));},cancel})));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledOnce();expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockImplementation(async()=>json(manifest));
    await expect(adapter.contract()).resolves.toMatchObject({realUserTrafficAllowed:false});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("bounds a stalled body even when its cancellation never resolves",async()=>{
    fakeClock();const cancel=vi.fn(()=>new Promise<void>(()=>undefined));
    const fetcher=vi.fn(async()=>new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(new TextEncoder().encode('{"partial":'));},cancel})));
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    const checked=expect(adapter.contract()).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});
    await vi.advanceTimersByTimeAsync(1000);await checked;
    expect(cancel).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
  });

  it("times out POST once and never automatically retries after a late success",async()=>{
    fakeClock();const late=deferred<Response>();
    const fetcher=vi.fn(async(url:unknown)=>String(url).endsWith("manifest")?json(manifest):late.promise);
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    await adapter.contract();
    const checked=expect(adapter.createTask(user,command())).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});
    await vi.advanceTimersByTimeAsync(1000);await checked;
    late.resolve(json({task_id:task,status:"queued"}));await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("applies the deadline to task GET as well as manifest and POST",async()=>{
    fakeClock();
    const fetcher=vi.fn(async(url:unknown)=>String(url).endsWith("manifest")?json(manifest):new Promise<Response>(()=>undefined));
    const adapter=createAiEngineStagingAdapter(environment,fetcher);await adapter.contract();
    const checked=expect(adapter.task(task)).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});
    await vi.advanceTimersByTimeAsync(1000);await checked;expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([undefined,"1","not-a-length"])("bounds actual UTF-8 bytes despite content-length %s",async declared=>{
    const cancel=vi.fn(),bytes=new TextEncoder().encode("字".repeat(180_000));
    const fetcher=vi.fn(async()=>new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(bytes);c.enqueue(bytes);},cancel}),{headers:declared?{"content-length":declared}:{}}));
    await expect(createAiEngineStagingAdapter(environment,fetcher).contract()).rejects.toMatchObject({code:"AI_ENGINE_RESPONSE_TOO_LARGE"});
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects an oversized declared body before pulling it",async()=>{
    const pull=vi.fn(),cancel=vi.fn();
    const body=new ReadableStream<Uint8Array>({pull,cancel},{highWaterMark:0});
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(body,{headers:{"content-length":"1048577"}})).contract()).rejects.toMatchObject({code:"AI_ENGINE_RESPONSE_TOO_LARGE"});
    expect(pull).not.toHaveBeenCalled();expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds continuously available empty chunks without waiting for timer scheduling",async()=>{
    const pull=vi.fn((c:ReadableStreamDefaultController<Uint8Array>)=>c.enqueue(new Uint8Array())),cancel=vi.fn();
    const body=new ReadableStream<Uint8Array>({pull,cancel},{highWaterMark:0});
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(body)).contract()).rejects.toMatchObject({code:"AI_ENGINE_RESPONSE_TOO_LARGE"});
    expect(pull).toHaveBeenCalledTimes(4097);expect(cancel).toHaveBeenCalledOnce();
  });

  it("accepts a body at the exact byte limit with split multibyte UTF-8",async()=>{
    const prefix=JSON.stringify({...manifest,note:"字"});
    const bytes=new TextEncoder().encode(prefix+" ".repeat(1_048_576-Buffer.byteLength(prefix)));
    const split=bytes.indexOf(0xe5)+1;
    const body=new ReadableStream<Uint8Array>({start(c){c.enqueue(bytes.slice(0,split));c.enqueue(bytes.slice(split));c.close();}});
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(body)).contract()).resolves.toMatchObject({contractVersion:"1.0.0"});
  });

  it.each(["", "{broken", new Uint8Array([0xff,0xfe])])("rejects invalid JSON or UTF-8 %#",async body=>{
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(body)).contract()).rejects.toMatchObject({code:"AI_ENGINE_INVALID_RESPONSE"});
  });

  it("rejects an absent successful body",async()=>{
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(null,{status:204})).contract()).rejects.toMatchObject({code:"AI_ENGINE_INVALID_RESPONSE"});
  });

  it.each([
    [400,422,"AI_ENGINE_REQUEST_REJECTED"],[409,422,"AI_ENGINE_REQUEST_REJECTED"],[422,422,"AI_ENGINE_REQUEST_REJECTED"],
    [401,502,"AI_ENGINE_AUTH_FAILED"],[403,502,"AI_ENGINE_AUTH_FAILED"],[404,404,"AI_ENGINE_TASK_NOT_FOUND"],
    [429,503,"AI_ENGINE_RATE_LIMITED"],[500,502,"AI_ENGINE_UPSTREAM_FAILED"],[302,502,"AI_ENGINE_UPSTREAM_FAILED"],
  ])("maps HTTP %s without reading or exposing its error body",async(status,statusCode,code)=>{
    const cancel=vi.fn(),pull=vi.fn();
    const body=new ReadableStream<Uint8Array>({pull,cancel},{highWaterMark:0});
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(body,{status:Number(status)})).contract()).rejects.toMatchObject({statusCode,code});
    expect(pull).not.toHaveBeenCalled();expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not trust a transport exception's public status or message",async()=>{
    const injected=Object.assign(new Error("private upstream diagnostic"),{statusCode:200,code:"FAKE_SUCCESS"});
    const adapter=createAiEngineStagingAdapter(environment,async()=>{throw injected;});
    await expect(adapter.contract()).rejects.toMatchObject({statusCode:502,code:"AI_ENGINE_UNAVAILABLE",message:"无法连接 Creative Agent"});
  });

  it("maps body read failure and clears the deadline",async()=>{
    fakeClock();const body=new ReadableStream<Uint8Array>({pull(c){c.error(new Error("private stream failure"));}});
    await expect(createAiEngineStagingAdapter(environment,async()=>new Response(body)).contract()).rejects.toMatchObject({code:"AI_ENGINE_UNAVAILABLE"});
    expect(vi.getTimerCount()).toBe(0);
  });

  it("disallows redirect following and preserves authentication and original POST identity",async()=>{
    fakeClock();const calls:RequestInit[]=[];
    const fetcher=vi.fn(async(url:unknown,init?:RequestInit)=>{calls.push(init!);return json(String(url).endsWith("manifest")?manifest:{task_id:task,status:"queued"});});
    const adapter=createAiEngineStagingAdapter(environment,fetcher);await adapter.createTask(user,command());
    for(const init of calls){expect(init.redirect).toBe("error");expect(new Headers(init.headers).get("Authorization")).toBe("Bearer synthetic-token");}
    expect(new Headers(calls[1]!.headers).get("Idempotency-Key")).toBe(key);
    expect(JSON.parse(String(calls[1]!.body))).toEqual({user_id:user,project_id:project,creative:{text:"synthetic"}});
    expect(vi.getTimerCount()).toBe(0);
  });

  it("also rejects an already redirected injected response",async()=>{
    const response=json(manifest);Object.defineProperty(response,"redirected",{value:true});
    await expect(createAiEngineStagingAdapter(environment,async()=>response).contract()).rejects.toMatchObject({code:"AI_ENGINE_UPSTREAM_FAILED"});
  });

  it.each(["https://user:password@agent.example.test/api/v1","http://agent.example.test","https://agent.example.test/?x=1","https://agent.example.test/#fragment"])("rejects unsafe configured base %s",base=>{
    const fetcher=vi.fn();expect(()=>createAiEngineStagingAdapter({...environment,AI_ENGINE_BASE_URL:base},fetcher)).toThrowError(expect.objectContaining({code:"AI_ENGINE_CONFIGURATION_INVALID"}));
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("Creative Agent manifest validation and cache",()=>{
  it.each([
    {contract_version:["1.0.0"]},{release_scope:["pre_integration_only"]},{real_user_traffic_allowed:"false"},
    {real_user_traffic_allowed:0},{real_user_traffic_allowed:null},{contract_version:1},{release_scope:null},
    {contract_version:"1.0.1"},{real_user_traffic_allowed:true},
  ])("rejects mismatched or coercible manifest %# before POST",async override=>{
    const fetcher=vi.fn(async()=>json({...manifest,...override}));
    await expect(createAiEngineStagingAdapter(environment,fetcher).createTask(user,command())).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([null,[],"manifest",{}])("rejects invalid manifest root %#",async payload=>{
    await expect(createAiEngineStagingAdapter(environment,async()=>json(payload)).contract()).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
  });

  it("shares verification, releases a failed cache for a later caller, and freezes successful capabilities",async()=>{
    const first=deferred<Response>();const fetcher=vi.fn(async()=>first.promise);
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    const calls=Array.from({length:8},()=>adapter.contract());
    const results=Promise.allSettled(calls);expect(fetcher).toHaveBeenCalledOnce();first.resolve(json({...manifest,real_user_traffic_allowed:true}));
    expect((await results).every(result=>result.status==="rejected")).toBe(true);
    fetcher.mockImplementation(async()=>json(manifest));
    const accepted=await Promise.all(Array.from({length:8},()=>adapter.contract()));
    expect(fetcher).toHaveBeenCalledTimes(2);expect(accepted.every(value=>value===accepted[0])).toBe(true);
    expect(Object.isFrozen(accepted[0])).toBe(true);expect(Object.isFrozen(accepted[0]!.capabilities)).toBe(true);
    expect(accepted[0]!.capabilities).toEqual({create:true,query:true,cancel:false,resume:false});
    await adapter.contract();expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("a timed-out response cannot populate or invalidate a newer verification",async()=>{
    fakeClock();const first=deferred<Response>(),second=deferred<Response>();
    const fetcher=vi.fn().mockImplementationOnce(()=>first.promise).mockImplementationOnce(()=>second.promise);
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    const rejected=expect(adapter.contract()).rejects.toMatchObject({code:"AI_ENGINE_TIMEOUT"});
    await vi.advanceTimersByTimeAsync(1000);await rejected;
    const newer=adapter.contract();first.resolve(json(manifest));await vi.advanceTimersByTimeAsync(0);
    const checked=expect(newer).rejects.toMatchObject({code:"AI_ENGINE_CONTRACT_MISMATCH"});
    second.resolve(json({...manifest,contract_version:"wrong"}));await checked;
    fetcher.mockImplementation(async()=>json(manifest));await adapter.contract();expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
