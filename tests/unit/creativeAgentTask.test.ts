import { describe,expect,it,vi } from "vitest";

import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";
import { captureCreativeAgentCommand,normalizeCreativeAgentTask } from "../../server/integrations/creative-agent-task.ts";

const user="a1000000-0000-4000-8000-000000000001",project="b1000000-0000-4000-8000-000000000001";
const key="c1000000-0000-4000-8000-000000000001",task="d1000000-0000-4000-8000-000000000001",other="d1000000-0000-4000-8000-000000000002";
const environment={AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1",AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED:"false"};
const manifest={contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false};
const input=()=>({project_id:project,idempotency_key:key,creative:{text:"original",options:{colors:["blue"]}}});

describe("upstream task snapshot version",()=>{
  it("preserves actual versions without inventing one for legacy tasks",()=>{
    expect(normalizeCreativeAgentTask({task_id:task,status:"completed",task_version:4})).toMatchObject({taskVersion:4});
    expect(normalizeCreativeAgentTask({task_id:task,status:"completed"})).not.toHaveProperty("taskVersion");
  });
  it.each([null,0,-1,1.5,"4",Number.MAX_SAFE_INTEGER+1])("rejects invalid version %s",task_version=>{
    expect(()=>normalizeCreativeAgentTask({task_id:task,status:"completed",task_version})).toThrow();
  });
  it("rejects conflicting aliases",()=>{
    expect(()=>normalizeCreativeAgentTask({task_id:task,status:"completed",task_version:4,taskVersion:5})).toThrow();
  });
});

describe("Creative Agent command capture before asynchronous verification",()=>{
  it("retains the original key, project, nested creative fields and flags while manifest loading is pending",async()=>{
    let release!:(value:Response)=>void;
    const ready=new Promise<Response>(resolve=>{release=resolve;});
    const requests:{url:string;init:RequestInit|undefined}[]=[];
    const adapter=createAiEngineStagingAdapter(environment,async(url,init)=>{
      requests.push({url:String(url),init});
      if(String(url).endsWith("manifest")) return ready;
      return new Response(JSON.stringify({task_id:task,status:"queued"}));
    });
    const command={...input(),skip_presentation:false,image:{url:"synthetic-original"}};
    const pending=adapter.createTask(user,command);
    command.project_id=other;command.idempotency_key=other;command.creative.options.colors[0]="red";
    command.creative.text="changed";command.skip_presentation=true;command.image.url="changed";
    release(new Response(JSON.stringify(manifest)));
    await expect(pending).resolves.toMatchObject({taskId:task,status:"queued"});
    expect(requests).toHaveLength(2);
    expect(new Headers(requests[1]!.init?.headers).get("Idempotency-Key")).toBe(key);
    expect(JSON.parse(String(requests[1]!.init?.body))).toEqual({user_id:user,project_id:project,creative:input().creative,skip_presentation:false,image:{url:"synthetic-original"}});
  });

  it.each([
    {project_id:[project]}, {projectId:other}, {idempotency_key:[key]}, {creative:[]}, {creative:{}},
    {image:null}, {presentation:[]}, {skip_presentation:"false"}, {creative:{number:NaN}}, {creative:{number:Infinity}},
    {creative:{value:undefined}}, {creative:{value:BigInt(1)}}, {creative:{value:new Date()}},
  ])("rejects invalid command %# before fetching a manifest or posting",async override=>{
    const fetcher=vi.fn(async()=>new Response(JSON.stringify(manifest)));
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    await expect(adapter.createTask(user,{...input(),...override})).rejects.toMatchObject({statusCode:400});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects cycles, sparse arrays, accessors and serialization hooks without invoking them",()=>{
    const cycle:Record<string,unknown>={};cycle.self=cycle;
    const getter=vi.fn(()=>"wrong"),toJSON=vi.fn(()=>({text:"wrong"}));
    const accessor=Object.defineProperty({},"text",{enumerable:true,get:getter});
    for(const creative of [cycle,{items:new Array(2)},accessor,{toJSON}]) {
      expect(()=>captureCreativeAgentCommand(user,{...input(),creative})).toThrow();
    }
    expect(getter).not.toHaveBeenCalled();expect(toJSON).not.toHaveBeenCalled();
  });

  it("bounds nesting, node count and encoded UTF-8 bytes",()=>{
    let nested:Record<string,unknown>={text:"end"};
    for(let index=0;index<35;index++) nested={child:nested};
    for(const creative of [nested,{values:Array.from({length:20_001},()=>0)},{text:"字".repeat(90_000)}]) {
      expect(()=>captureCreativeAgentCommand(user,{...input(),creative})).toThrow();
    }
  });

  it("preserves accepted aliases, null JSON values, false and zero",()=>{
    const captured=captureCreativeAgentCommand(user.toUpperCase(),{projectId:project.toUpperCase(),idempotency_key:key,creative:{text:"x",value:null,enabled:false,count:0},presentation:{},skip_presentation:false});
    expect(JSON.parse(captured.body)).toEqual({user_id:user,project_id:project,creative:{text:"x",value:null,enabled:false,count:0},presentation:{},skip_presentation:false});
    expect(Object.isFrozen(captured)).toBe(true);
  });

  it("does not automatically repeat a POST whose response was lost",async()=>{
    const requests:string[]=[];
    const adapter=createAiEngineStagingAdapter(environment,async url=>{
      requests.push(String(url));
      if(String(url).endsWith("manifest"))return new Response(JSON.stringify(manifest));
      throw new TypeError("connection lost after dispatch");
    });
    await expect(adapter.createTask(user,input())).rejects.toMatchObject({code:"AI_ENGINE_UNAVAILABLE"});
    expect(requests).toEqual([`${environment.AI_ENGINE_BASE_URL}/mobile-contract/manifest`,`${environment.AI_ENGINE_BASE_URL}/production/tasks`]);
  });
});

describe("Creative Agent typed task observations",()=>{
  it.each([['queued','queued'],['pending','queued'],['running','processing'],['processing','processing'],['completed','completed'],['succeeded','completed'],['failed','failed'],['error','failed']])("maps %s to %s without implying local settlement",(upstream,expected)=>{
    const observation=normalizeCreativeAgentTask({task:{task_id:task,status:upstream,result:{unvalidatedArtifact:"opaque"}}},task);
    expect(observation).toMatchObject({taskId:task,status:expected,result:{unvalidatedArtifact:"opaque"}});
    expect(Object.isFrozen(observation)).toBe(true);
  });

  it.each(["constructor","__proto__","toString",["completed"],{},null,"unknown"])("rejects malformed or inherited status %#",status=>{
    expect(()=>normalizeCreativeAgentTask({task_id:task,status})).toThrow(expect.objectContaining({statusCode:502,code:"AI_ENGINE_INVALID_RESPONSE"}));
  });

  it.each([null,[],{task:[]},{task:null,data:{task_id:task,status:"queued"}},{task_id:[task],status:"queued"},{status:"queued"},{task_id:"bad",status:"queued"},{task_id:task,id:other,status:"queued"},{task_id:task,status:"queued",created_at:42},{task_id:task,status:"queued",updated_at:"bad"}])("rejects malformed envelopes, conflicting IDs and dates %#",response=>{
    expect(()=>normalizeCreativeAgentTask(response)).toThrow(expect.objectContaining({statusCode:502,code:"AI_ENGINE_INVALID_RESPONSE"}));
  });

  it("normalizes compatible ID aliases and timestamps",()=>{
    expect(normalizeCreativeAgentTask({data:{taskId:task.toUpperCase(),id:task,status:"RUNNING",createdAt:"2026-09-06T01:00:00Z"}},task)).toMatchObject({taskId:task,status:"processing",createdAt:"2026-09-06T01:00:00Z",updatedAt:null});
  });

  it("rejects a query response for another task and never follows or creates that task",async()=>{
    const requests:string[]=[];
    const adapter=createAiEngineStagingAdapter(environment,async url=>{
      requests.push(String(url));
      return new Response(JSON.stringify(String(url).endsWith("manifest")?manifest:{task_id:other,status:"completed",result:{}}));
    });
    await expect(adapter.task(task.toUpperCase())).rejects.toMatchObject({statusCode:502,code:"AI_ENGINE_INVALID_RESPONSE"});
    expect(requests).toEqual([`${environment.AI_ENGINE_BASE_URL}/mobile-contract/manifest`,`${environment.AI_ENGINE_BASE_URL}/tasks/${task}`]);
  });

  it("rejects invalid task IDs before any network request and keeps unavailable controls offline",async()=>{
    const fetcher=vi.fn(async()=>new Response(JSON.stringify(manifest)));
    const adapter=createAiEngineStagingAdapter(environment,fetcher);
    await expect(adapter.task("bad")).rejects.toMatchObject({statusCode:400});
    for(const action of ["cancel","resume"] as const) await expect(adapter.control(task,action)).rejects.toMatchObject({code:"AI_ENGINE_CAPABILITY_UNAVAILABLE"});
    expect(fetcher).not.toHaveBeenCalled();
  });
});
