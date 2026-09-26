import { describe,expect,it } from "vitest";

import { createProviderAiEngine,type ProviderAiEngineDependencies } from "../../server/engines/provider-ai-engine.ts";
import { designerResponse } from "../fixtures/designer-guide.ts";

const generationId="fa000000-0000-4000-8000-000000000010";
const input={title:"纪念吊坠",productType:"首饰",prompt:"保留结构并使用银蓝色材质"};
const configuration={imageProvider:"doubao",imageModel:"test-image-v1",imageEndpoint:"https://ark.cn-beijing.volces.com/api/v3/images/generations",imageApiKey:"test-only",timeoutMs:1_000,allowDemo:false} as const;
const validGuide={status:"ready_to_generate",reply:"我已理解这次设计。",nextQuestion:"",missingFields:[],brief:{theme:"纪念远行",style:"克制",colors:["银色"],personalization:["日期"],useCase:"日常佩戴",constraints:["保留功能"],designElements:["结构比例"]},concepts:[{id:"direction-1",title:"结构表达",summary:"以结构承载故事",keywords:["结构"],palette:["银色"],designMoves:["调整比例"],generationPrompt:"保留结构并强化比例"}],generationPrompt:"生成一个保留功能的银色纪念吊坠"};

function json(value:unknown,status=200):Response{return new Response(JSON.stringify(value),{status,headers:{"content-type":"application/json"}});}
function harness(responses:readonly Response[],addresses:readonly string[]=["8.8.8.8"]):{readonly runtime:ProviderAiEngineDependencies;readonly calls:readonly {readonly url:string;readonly init:RequestInit|undefined}[];readonly resolved:readonly string[]}{
  const remaining=[...responses],calls:{url:string;init:RequestInit|undefined}[]=[],resolved:string[]=[];
  return{calls,resolved,runtime:{fetch:async(request,init)=>{calls.push({url:request instanceof Request?request.url:String(request),init});const response=remaining.shift();if(!response)throw new Error("Unexpected Provider fetch");return response;},resolveHostname:async hostname=>{resolved.push(hostname);return addresses;}}};
}
async function generate(responses:readonly Response[],addresses?:readonly string[]){const value=harness(responses,addresses),engine=createProviderAiEngine(configuration,value.runtime);return{value,result:engine.generate(input,"product","user",generationId)};}

describe("Provider AI engine response boundaries",()=>{
  it("accepts one bounded base64 image without a remote fetch",async()=>{
    const jpeg="/9j/AA==",{value,result}=await generate([json({id:"provider-request",data:[{b64_json:jpeg}]})]);
    await expect(result).resolves.toMatchObject({imageUrl:`data:image/jpeg;base64,${jpeg}`,providerRequestId:"provider-request",mode:"live"});
    expect(value.calls).toHaveLength(1);expect(value.calls[0]?.init?.redirect).toBe("error");expect(value.resolved).toHaveLength(0);
  });

  it("downloads a public HTTPS image through bounded manually validated redirects",async()=>{
    const bytes=new Uint8Array([0x52,0x49,0x46,0x46,0,0,0,0,0x57,0x45,0x42,0x50]),redirect=new Response(null,{status:302,headers:{location:"https://assets.provider-cdn.com/final.webp"}}),image=new Response(bytes,{headers:{"content-type":"image/webp","content-length":String(bytes.length)}}),{value,result}=await generate([json({data:[{url:"https://assets.provider.com/start"}]}),redirect,image]);
    await expect(result).resolves.toMatchObject({imageUrl:`data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`});
    expect(value.calls.map(call=>call.url)).toEqual(["https://ark.cn-beijing.volces.com/api/v3/images/generations","https://assets.provider.com/start","https://assets.provider-cdn.com/final.webp"]);
    expect(value.calls.slice(1).every(call=>call.init?.redirect==="manual")).toBe(true);
    expect(value.resolved).toEqual(["assets.provider.com","assets.provider-cdn.com"]);
  });

  it("rejects local, private-DNS and unsafe redirect targets before fetching them",async()=>{
    const local=await generate([json({data:[{url:"https://127.0.0.1/private"}]})]);
    await expect(local.result).rejects.toMatchObject({statusCode:502,code:"AI_PROVIDER_ASSET_TARGET_REJECTED"});expect(local.value.calls).toHaveLength(1);
    const privateDns=await generate([json({data:[{url:"https://assets.provider.com/private"}]})],["10.0.0.8"]);
    await expect(privateDns.result).rejects.toMatchObject({code:"AI_PROVIDER_ASSET_TARGET_REJECTED"});expect(privateDns.value.calls).toHaveLength(1);
    const redirected=await generate([json({data:[{url:"https://assets.provider.com/start"}]}),new Response(null,{status:307,headers:{location:"http://169.254.169.254/latest"}})]);
    await expect(redirected.result).rejects.toMatchObject({code:"AI_PROVIDER_ASSET_TARGET_REJECTED"});expect(redirected.value.calls).toHaveLength(2);
  });

  it("rejects missing, excessive and unsupported asset metadata before buffering",async()=>{
    const oversized=await generate([json({data:[{url:"https://assets.provider.com/image"}]}),new Response(new Uint8Array([1]),{headers:{"content-type":"image/png","content-length":String(12*1024*1024+1)}})]);
    await expect(oversized.result).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_ASSET"});
    const missingType=await generate([json({data:[{url:"https://assets.provider.com/image"}]}),new Response(new Uint8Array([1]))]);
    await expect(missingType.result).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_ASSET"});
    const unsupported=await generate([json({data:[{url:"https://assets.provider.com/image"}]}),new Response(new Uint8Array([1]),{headers:{"content-type":"image/svg+xml"}})]);
    await expect(unsupported.result).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_ASSET"});
    const mislabeled=await generate([json({data:[{url:"https://assets.provider.com/image"}]}),new Response(new TextEncoder().encode("not an image"),{headers:{"content-type":"image/png"}})]);
    await expect(mislabeled.result).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_ASSET"});
  });

  it("stops an unknown-length stream as soon as it exceeds twelve MiB",async()=>{
    const body=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new Uint8Array(8*1024*1024));controller.enqueue(new Uint8Array(5*1024*1024));controller.close();}}),{result}=await generate([json({data:[{url:"https://assets.provider.com/image"}]}),new Response(body,{headers:{"content-type":"image/png"}})]);
    await expect(result).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_ASSET"});
  });

  it("rejects too many redirects and invalid base64 results explicitly",async()=>{
    const redirects=Array.from({length:4},(_,index)=>new Response(null,{status:302,headers:{location:`https://assets-${index}.provider.com/image`}})),tooMany=await generate([json({data:[{url:"https://assets.provider.com/image"}]}),...redirects]);
    await expect(tooMany.result).rejects.toMatchObject({code:"AI_PROVIDER_ASSET_REDIRECT_INVALID"});expect(tooMany.value.calls).toHaveLength(5);
    const invalidBase64=await generate([json({data:[{b64_json:"not base64"}]})]);
    await expect(invalidBase64.result).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_ASSET"});
  });

  it("rejects malformed Provider JSON instead of manufacturing a result",async()=>{
    const {result}=await generate([new Response("not-json",{headers:{"content-type":"application/json"}})]);
    await expect(result).rejects.toMatchObject({statusCode:502,code:"AI_PROVIDER_INVALID_RESPONSE"});
  });

  it("fails startup before sending a key to an unapproved endpoint or model",()=>{
    expect(()=>createProviderAiEngine({...configuration,imageEndpoint:"http://127.0.0.1/generate"},harness([]).runtime)).toThrowError(expect.objectContaining({statusCode:500,code:"AI_PROVIDER_ENDPOINT_INVALID"}));
    expect(()=>createProviderAiEngine({...configuration,textEndpoint:"https://example.com/responses",textModel:"text-v1",textApiKey:"text-key"},harness([]).runtime)).toThrowError(expect.objectContaining({code:"AI_PROVIDER_ENDPOINT_INVALID"}));
    expect(()=>createProviderAiEngine({...configuration,imageModel:" "},harness([]).runtime)).toThrowError(expect.objectContaining({code:"AI_PROVIDER_CONFIGURATION_INVALID"}));
    expect(createProviderAiEngine({...configuration,imageApiKey:"   "},harness([]).runtime).configured).toBe(false);
  });

  it("fails configured guide parsing and permits unconfigured fallback only in explicit demo",async()=>{
    const textConfiguration={...configuration,textEndpoint:"https://ark.cn-beijing.volces.com/api/v3/responses",textModel:"test-text-v1",textApiKey:"test-only"},malformed=harness([json(designerResponse("not-json"))]),configured=createProviderAiEngine(textConfiguration,malformed.runtime);
    await expect(configured.guide(input)).rejects.toMatchObject({statusCode:502,code:"AI_PROVIDER_INVALID_RESPONSE"});
    const nonObject=harness([json(designerResponse("[]"))]),nonObjectEngine=createProviderAiEngine(textConfiguration,nonObject.runtime);
    await expect(nonObjectEngine.guide(input)).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_RESPONSE"});
    const unconfigured=createProviderAiEngine({...configuration,textApiKey:undefined,allowDemo:true},harness([]).runtime);
    await expect(unconfigured.guide(input)).resolves.toMatchObject({mode:"demo",status:"ready_to_generate"});
  });

  it("returns only a bounded live guide schema and rejects inconsistent states",async()=>{
    const textConfiguration={...configuration,textEndpoint:"https://ark.cn-beijing.volces.com/api/v3/responses",textModel:"test-text-v1",textApiKey:"test-only"},success=harness([json(designerResponse(JSON.stringify({...validGuide,mode:"demo",ignored:"private"}),"guide-response-1"))]),engine=createProviderAiEngine(textConfiguration,success.runtime);
    await expect(engine.guide(input)).resolves.toEqual({...validGuide,mode:"live",responseId:"guide-response-1"});
    const inconsistent=harness([json(designerResponse(JSON.stringify({...validGuide,nextQuestion:"还需要什么？"})))]),inconsistentEngine=createProviderAiEngine(textConfiguration,inconsistent.runtime);
    await expect(inconsistentEngine.guide(input)).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_RESPONSE"});
    const oversized=harness([json(designerResponse(JSON.stringify({...validGuide,reply:"x".repeat(2_001)})))]),oversizedEngine=createProviderAiEngine(textConfiguration,oversized.runtime);
    await expect(oversizedEngine.guide(input)).rejects.toMatchObject({code:"AI_PROVIDER_INVALID_RESPONSE"});
  });
});
