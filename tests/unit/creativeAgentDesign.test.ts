import { describe,expect,it,vi } from "vitest";
import { captureCreativeAgentDesignInput } from "../../server/context/creative-agent-design.ts";
import { createAiEngineStagingAdapter } from "../../server/integrations/ai-engine-staging-adapter.ts";

const projectId="a7000000-0000-4000-8000-000000000003",idempotencyKey="a7000000-0000-4000-8000-000000000002";
const owner="a7000000-0000-4000-8000-000000000001";
const draft=()=>({projectId,idempotencyKey,requestText:"  蓝色滑雪服  ",productType:"滑雪服",constraints:["保留原有口袋"]});
describe("text-first Agent design command",()=>{
  it("uses the actual production schema and stops before presentation",async()=>{
    const calls:{url:string;init:RequestInit|undefined}[]=[];
    const adapter=createAiEngineStagingAdapter({AI_ENGINE_ENABLED:"true",AI_ENGINE_BASE_URL:"https://agent.example.test/api/v1"},async(url,init)=>{
      calls.push({url:String(url),init});
      return new Response(JSON.stringify(String(url).endsWith("manifest")
        ?{contract_version:"1.0.0",release_scope:"pre_integration_only",real_user_traffic_allowed:false}
        :{task_id:idempotencyKey,status:"queued"}));
    });
    await adapter.createTask(owner,captureCreativeAgentDesignInput(draft()));
    expect(calls.map(call=>call.url)).toEqual(["https://agent.example.test/api/v1/mobile-contract/manifest","https://agent.example.test/api/v1/production/tasks"]);
    expect(JSON.parse(String(calls[1]!.init!.body))).toEqual({user_id:owner,project_id:projectId,creative:{text:"蓝色滑雪服",product_type:"滑雪服",constraints:["保留原有口袋"]},skip_presentation:true});
    expect(new Headers(calls[1]!.init!.headers).get("Idempotency-Key")).toBe(idempotencyKey);
  });
  it("captures immutable input and retains Unicode code-point limits",()=>{
    const input=draft(),command=captureCreativeAgentDesignInput(input);
    input.constraints[0]="changed";input.requestText="changed";
    expect(command.creative).toEqual({text:"蓝色滑雪服",product_type:"滑雪服",constraints:["保留原有口袋"]});
    expect(Object.isFrozen(command.creative)).toBe(true);
    expect(()=>captureCreativeAgentDesignInput({...draft(),requestText:"😀".repeat(5_000)})).not.toThrow();
  });
  it.each([
    {requestText:" "},{requestText:"x".repeat(5_001)},{productType:"x".repeat(121)},
    {constraints:Array(31).fill("x")},{constraints:[null]},{constraints:[" "]},{constraints:["x".repeat(1_001)]},
    {constraints:new Array(1)},{projectId:"bad"},{idempotencyKey:"bad"},
    {user_id:owner},{skip_presentation:false},{presentation:{}},{reference_images:["https://example.test/image.png"]},
  ])("rejects unsupported or invalid draft %#",change=>{
    expect(()=>captureCreativeAgentDesignInput({...draft(),...change})).toThrow();
  });
  it("rejects getters without evaluating them",()=>{
    const getter=vi.fn(()=>"injected"),input=Object.defineProperty(draft(),"requestText",{enumerable:true,get:getter});
    expect(()=>captureCreativeAgentDesignInput(input)).toThrow();
    const constraints=Object.defineProperty(["x"],"0",{enumerable:true,get:getter});
    expect(()=>captureCreativeAgentDesignInput({...draft(),constraints})).toThrow();
    expect(getter).not.toHaveBeenCalled();
  });
});
