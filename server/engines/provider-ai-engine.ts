import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { aiGenerationError,requireAiImageProvider,requireAiImageTimeoutMs,type AiProviderEngine,type GenerationKind } from "../context/ai-generation.ts";

interface Configuration{readonly imageProvider:"doubao"|"openai";readonly imageModel:string;readonly imageEndpoint?:string;readonly imageApiKey?:string;readonly imageSize?:string;readonly imageWatermark?:boolean;readonly openAiQuality?:string;readonly textEndpoint?:string;readonly textModel?:string;readonly textApiKey?:string;readonly timeoutMs?:number;readonly allowDemo:boolean;}
export interface ProviderAiEngineDependencies{fetch(input:Parameters<typeof fetch>[0],init?:Parameters<typeof fetch>[1]):ReturnType<typeof fetch>;resolveHostname(hostname:string):Promise<readonly string[]>;}

const MAX_PROVIDER_JSON_BYTES=20*1024*1024;
const MAX_PRIVATE_IMAGE_BYTES=12*1024*1024;
const MAX_RESPONSE_CHUNKS=4_096;
const MAX_ASSET_REDIRECTS=3;
const REDIRECT_STATUSES=new Set([301,302,303,307,308]);
const DOUBAO_IMAGE_ENDPOINT="https://ark.cn-beijing.volces.com/api/v3/images/generations";
const DOUBAO_TEXT_ENDPOINT="https://ark.cn-beijing.volces.com/api/v3/responses";
const OPENAI_IMAGE_ENDPOINT="https://api.openai.com/v1/images/generations";
const dependencies:ProviderAiEngineDependencies={fetch:(input,init)=>globalThis.fetch(input,init),resolveHostname:async hostname=>(await lookup(hostname,{all:true,verbatim:true})).map(item=>item.address)};

function providerImage(value:unknown):string|null{const source=String(value||"");return /^(?:data:image\/(?:jpeg|png|webp);base64,|https:\/\/)/iu.test(source)?source:null;}
function references(input:Readonly<Record<string,unknown>>):string[]{const values=[input.referenceImage,...(Array.isArray(input.productImageUrls)?input.productImageUrls:[input.sourceImageUrl])];return values.map(providerImage).filter((value):value is string=>Boolean(value)).slice(0,4);}
function providerFailure(message:string,code:string):Error{return aiGenerationError(message,502,code);}
function configurationFailure(message:string,code="AI_PROVIDER_CONFIGURATION_INVALID"):Error{return aiGenerationError(message,500,code);}
function timeoutFailure():Error{return Object.assign(new Error("AI Provider 请求超时"),{name:"TimeoutError",statusCode:504,code:"AI_PROVIDER_TIMEOUT",expose:true});}
function providerModel(value:unknown,label:string):string{const model=String(value||"").trim(),hasControl=Array.from(model).some(character=>{const code=character.charCodeAt(0);return code<32||code===127;});if(!model||model.length>200||hasControl)throw configurationFailure(`${label}无效`);return model;}
function exactProviderEndpoint(value:unknown,expected:string,label:string):string{const source=String(value||expected).trim();let parsed:URL;try{parsed=new URL(source);}catch{throw configurationFailure(`${label}无效`,"AI_PROVIDER_ENDPOINT_INVALID");}const authority=new URL(expected);if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.port||parsed.origin!==authority.origin||parsed.pathname!==authority.pathname||parsed.search||parsed.hash)throw configurationFailure(`${label}必须使用受控的官方 HTTPS 地址`,"AI_PROVIDER_ENDPOINT_INVALID");return authority.toString();}
function providerRequestId(value:unknown):string|null{if(value===undefined||value===null||value==="")return null;if(typeof value!=="string")throw providerFailure("AI Provider 请求标识类型无效","AI_PROVIDER_INVALID_RESPONSE");const id=value.trim();if(!id||id.length>200)throw providerFailure("AI Provider 请求标识长度无效","AI_PROVIDER_INVALID_RESPONSE");return id;}

function publicIpv4(address:string):boolean{
  const parts=address.split(".").map(Number);if(parts.length!==4||parts.some(value=>!Number.isInteger(value)||value<0||value>255))return false;
  const[first,second]=parts;if(first===undefined||second===undefined)return false;
  if(first===0||first===10||first===127||first>=224)return false;
  if(first===100&&second>=64&&second<=127)return false;
  if(first===169&&second===254)return false;
  if(first===172&&second>=16&&second<=31)return false;
  if(first===192&&(second===0||second===168))return false;
  if(first===198&&(second===18||second===19||second===51))return false;
  if(first===203&&second===0)return false;
  return true;
}

function publicAddress(address:string):boolean{
  const normalized=address.trim().toLowerCase().replace(/^\[|\]$/gu,"");
  const family=isIP(normalized);
  if(family===4)return publicIpv4(normalized);
  if(family!==6)return false;
  if(normalized.startsWith("::ffff:"))return false;
  const first=Number.parseInt(normalized.split(":")[0]||"0",16);
  if(first<0x2000||first>0x3fff)return false;
  return !normalized.startsWith("2001:db8:");
}

function assetUrl(value:string,base?:URL):URL{
  let parsed:URL;try{parsed=new URL(value,base);}catch{throw providerFailure("AI Provider 返回了无效的图片地址","AI_PROVIDER_ASSET_TARGET_REJECTED");}
  const hostname=parsed.hostname.toLowerCase().replace(/^\[|\]$/gu,"").replace(/[.]$/u,"");
  if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.port||!hostname||hostname.length>253)throw providerFailure("AI Provider 图片地址不是受支持的公网 HTTPS 目标","AI_PROVIDER_ASSET_TARGET_REJECTED");
  if(hostname==="localhost"||hostname.endsWith(".localhost")||hostname.endsWith(".local")||hostname.endsWith(".internal")||hostname.endsWith(".home")||hostname.endsWith(".lan")||hostname.endsWith(".test")||hostname.endsWith(".invalid"))throw providerFailure("AI Provider 图片地址不是受支持的公网 HTTPS 目标","AI_PROVIDER_ASSET_TARGET_REJECTED");
  if(isIP(hostname)&&!publicAddress(hostname))throw providerFailure("AI Provider 图片地址解析到非公网目标","AI_PROVIDER_ASSET_TARGET_REJECTED");
  if(!isIP(hostname)&&hostname.split(".").some(label=>!label||label.length>63||!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label)))throw providerFailure("AI Provider 图片地址主机名无效","AI_PROVIDER_ASSET_TARGET_REJECTED");
  parsed.hash="";return parsed;
}

async function withinDeadline<T>(operation:Promise<T>,deadline:number):Promise<T>{
  const remaining=deadline-Date.now();if(remaining<=0)throw timeoutFailure();
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([operation,new Promise<T>((_resolve,reject)=>{timer=setTimeout(()=>reject(timeoutFailure()),remaining);})]);}
  finally{if(timer)clearTimeout(timer);}
}

async function verifiedAssetUrl(value:string,resolver:ProviderAiEngineDependencies["resolveHostname"],deadline:number,base?:URL):Promise<URL>{
  const parsed=assetUrl(value,base),hostname=parsed.hostname.toLowerCase().replace(/^\[|\]$/gu,"");if(isIP(hostname))return parsed;
  let addresses:readonly string[];try{addresses=await withinDeadline(resolver(hostname),deadline);}catch(error){if((error as Error).name==="TimeoutError")throw error;throw providerFailure("AI Provider 图片主机无法验证","AI_PROVIDER_ASSET_TARGET_REJECTED");}
  if(!addresses.length||addresses.some(address=>!publicAddress(address)))throw providerFailure("AI Provider 图片地址解析到非公网目标","AI_PROVIDER_ASSET_TARGET_REJECTED");
  return parsed;
}

async function boundedBytes(response:Response,maximum:number,message:string,code:string):Promise<Buffer>{
  const header=response.headers.get("content-length");if(header!==null){const length=Number(header);if(!Number.isSafeInteger(length)||length<0||length>maximum){await response.body?.cancel();throw providerFailure(message,code);}}
  if(!response.body)throw providerFailure(message,code);
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  try{
    while(true){const next=await reader.read();if(next.done)break;if(!next.value.length)continue;total+=next.value.length;if(total>maximum||chunks.length>=MAX_RESPONSE_CHUNKS){await reader.cancel();throw providerFailure(message,code);}chunks.push(next.value);}
  }finally{reader.releaseLock();}
  if(!total)throw providerFailure(message,code);
  return Buffer.concat(chunks.map(chunk=>Buffer.from(chunk.buffer,chunk.byteOffset,chunk.byteLength)),total);
}

async function providerPayload(response:Response):Promise<Record<string,unknown>>{
  const bytes=await boundedBytes(response,MAX_PROVIDER_JSON_BYTES,"AI Provider 响应大小无效","AI_PROVIDER_INVALID_RESPONSE");
  let value:unknown;try{value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{throw providerFailure("AI Provider 返回了无法解析的响应","AI_PROVIDER_INVALID_RESPONSE");}
  if(!value||typeof value!=="object"||Array.isArray(value))throw providerFailure("AI Provider 返回了无效的响应结构","AI_PROVIDER_INVALID_RESPONSE");return value as Record<string,unknown>;
}

function detectedImageType(bytes:Buffer):"image/jpeg"|"image/png"|"image/webp"|null{
  if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return"image/jpeg";
  if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))return"image/png";
  if(bytes.length>=12&&bytes.subarray(0,4).toString("ascii")==="RIFF"&&bytes.subarray(8,12).toString("ascii")==="WEBP")return"image/webp";
  return null;
}

function base64Image(value:unknown):string|null{
  const encoded=typeof value==="string"?value:"";if(!encoded)return null;
  if(encoded.length>Math.ceil(MAX_PRIVATE_IMAGE_BYTES/3)*4+4||encoded.length%4!==0||!/^[a-z0-9+/]+={0,2}$/iu.test(encoded))throw providerFailure("AI Provider 返回的图片编码无效","AI_PROVIDER_INVALID_ASSET");
  const bytes=Buffer.from(encoded,"base64"),contentType=detectedImageType(bytes);if(!bytes.length||bytes.length>MAX_PRIVATE_IMAGE_BYTES||!contentType)throw providerFailure("AI Provider 返回的图片内容无效","AI_PROVIDER_INVALID_ASSET");
  return`data:${contentType};base64,${encoded}`;
}

async function privateImageData(value:string,timeout:number,runtime:ProviderAiEngineDependencies):Promise<string>{
  const deadline=Date.now()+timeout;let current=await verifiedAssetUrl(value,runtime.resolveHostname,deadline);
  for(let redirects=0;redirects<=MAX_ASSET_REDIRECTS;redirects+=1){
    const remaining=deadline-Date.now();if(remaining<=0)throw timeoutFailure();
    const response=await runtime.fetch(current.toString(),{headers:{Accept:"image/jpeg,image/png,image/webp"},redirect:"manual",signal:AbortSignal.timeout(remaining)});
    if(REDIRECT_STATUSES.has(response.status)){
      const location=response.headers.get("location");await response.body?.cancel();
      if(!location||redirects===MAX_ASSET_REDIRECTS)throw providerFailure("AI Provider 图片重定向无效或过多","AI_PROVIDER_ASSET_REDIRECT_INVALID");
      current=await verifiedAssetUrl(location,runtime.resolveHostname,deadline,current);continue;
    }
    if(!response.ok)throw providerFailure("无法保存 AI 生成结果","AI_PROVIDER_ASSET_DOWNLOAD_FAILED");
    const contentType=String(response.headers.get("content-type")||"").split(";",1)[0]?.trim().toLowerCase();if(!contentType||!["image/jpeg","image/png","image/webp"].includes(contentType)){await response.body?.cancel();throw providerFailure("AI 生成结果不是受支持的图片","AI_PROVIDER_INVALID_ASSET");}
    const bytes=await boundedBytes(response,MAX_PRIVATE_IMAGE_BYTES,"AI 生成结果大小无效","AI_PROVIDER_INVALID_ASSET");if(detectedImageType(bytes)!==contentType)throw providerFailure("AI 生成结果的图片签名无效","AI_PROVIDER_INVALID_ASSET");return`data:${contentType};base64,${bytes.toString("base64")}`;
  }
  throw providerFailure("AI Provider 图片重定向无效或过多","AI_PROVIDER_ASSET_REDIRECT_INVALID");
}

function guideRecord(value:unknown,label:string):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw providerFailure(`${label}结构无效`,"AI_PROVIDER_INVALID_RESPONSE");return value as Record<string,unknown>;}
function guideText(value:unknown,label:string,maximum:number,allowEmpty=false):string{if(typeof value!=="string")throw providerFailure(`${label}类型无效`,"AI_PROVIDER_INVALID_RESPONSE");const text=value.trim();if(text.length>maximum||!allowEmpty&&!text)throw providerFailure(`${label}长度无效`,"AI_PROVIDER_INVALID_RESPONSE");return text;}
function guideList(value:unknown,label:string,maximumItems:number,maximumText:number):string[]{if(!Array.isArray(value)||value.length>maximumItems)throw providerFailure(`${label}数量无效`,"AI_PROVIDER_INVALID_RESPONSE");const items=value.map(item=>guideText(item,label,maximumText));if(new Set(items).size!==items.length)throw providerFailure(`${label}包含重复项`,"AI_PROVIDER_INVALID_RESPONSE");return items;}
function guideMissingFields(value:unknown):string[]{const fields=guideList(value,"AI 引导缺失字段",10,64);if(fields.some(field=>!/^[a-z][a-z0-9_]*$/u.test(field)))throw providerFailure("AI 引导缺失字段格式无效","AI_PROVIDER_INVALID_RESPONSE");return fields;}
function guideBrief(value:unknown):Record<string,unknown>{const brief=guideRecord(value,"AI 引导摘要");return{theme:guideText(brief.theme,"AI 引导主题",1_000,true),style:guideText(brief.style,"AI 引导风格",300,true),colors:guideList(brief.colors,"AI 引导颜色",12,100),personalization:guideList(brief.personalization,"AI 引导个性化信息",12,200),useCase:guideText(brief.useCase,"AI 引导使用场景",500,true),constraints:guideList(brief.constraints,"AI 引导约束",12,300),designElements:guideList(brief.designElements,"AI 引导设计元素",12,300)};}
function guideConcept(value:unknown):Record<string,unknown>{const concept=guideRecord(value,"AI 设计方向"),id=guideText(concept.id,"AI 设计方向标识",64);if(!/^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/u.test(id))throw providerFailure("AI 设计方向标识格式无效","AI_PROVIDER_INVALID_RESPONSE");return{id,title:guideText(concept.title,"AI 设计方向标题",160),summary:guideText(concept.summary,"AI 设计方向摘要",1_000),keywords:guideList(concept.keywords,"AI 设计方向关键词",12,100),palette:guideList(concept.palette,"AI 设计方向配色",12,100),designMoves:guideList(concept.designMoves,"AI 设计动作",12,300),generationPrompt:guideText(concept.generationPrompt,"AI 设计生成提示",8_000)};}
function normalizedGuide(value:unknown,responseId:unknown):Record<string,unknown>{
  const source=guideRecord(value,"AI 引导结果"),status=source.status;if(status!=="needs_clarification"&&status!=="ready_to_generate")throw providerFailure("AI 引导状态无效","AI_PROVIDER_INVALID_RESPONSE");
  const reply=guideText(source.reply,"AI 引导回复",2_000),nextQuestion=guideText(source.nextQuestion,"AI 引导下一问题",500,true),missingFields=guideMissingFields(source.missingFields),brief=guideBrief(source.brief),conceptValues=source.concepts;if(!Array.isArray(conceptValues)||conceptValues.length>3)throw providerFailure("AI 设计方向数量无效","AI_PROVIDER_INVALID_RESPONSE");const concepts=conceptValues.map(guideConcept),conceptIds=concepts.map(item=>String(item.id)),generationPrompt=guideText(source.generationPrompt,"AI 引导生成提示",8_000,true);
  if(new Set(conceptIds).size!==conceptIds.length)throw providerFailure("AI 设计方向标识重复","AI_PROVIDER_INVALID_RESPONSE");
  if(status==="needs_clarification"&&(!nextQuestion||!missingFields.length||concepts.length||generationPrompt))throw providerFailure("AI 澄清引导字段不一致","AI_PROVIDER_INVALID_RESPONSE");
  if(status==="ready_to_generate"&&(nextQuestion||missingFields.length||!concepts.length||!generationPrompt))throw providerFailure("AI 可生成引导字段不一致","AI_PROVIDER_INVALID_RESPONSE");
  const providerResponseId=providerRequestId(responseId);
  return{mode:"live",status,reply,nextQuestion,missingFields,brief,concepts,generationPrompt,...(providerResponseId?{responseId:providerResponseId}:{})};
}

function guideFallback(input:Readonly<Record<string,unknown>>):Record<string,unknown>{const prompt=String(input.prompt||"").trim(),ready=prompt.length>=12;return{mode:"demo",status:ready?"ready_to_generate":"needs_clarification",reply:ready?"我已经抓到这次设计最重要的表达，会保留产品功能并把它转化为可生产的结构与材质细节。":"先说说这件产品为谁使用、你最希望它传达什么感觉。",nextQuestion:ready?"":"这件产品主要为谁使用，或想纪念怎样的故事？",missingFields:ready?[]:["use_case"],brief:{theme:prompt,style:"克制、耐看",colors:[],personalization:[],useCase:"",constraints:["保留产品功能"],designElements:["调整结构比例","建立材质层次","加入专属识别细节"]},concepts:ready?[{id:"direction-1",title:"结构表达",summary:"用结构比例承载主题",keywords:["结构","比例"],palette:["原材色"],designMoves:["保留功能骨架","强化结构识别","控制装饰层级"],generationPrompt:`${prompt}；保留功能骨架，通过结构比例形成鲜明识别。`}]:[],generationPrompt:ready?`${prompt}；保留产品品类、功能结构和真实材料，形成可生产的个性化设计。`:""};}

export function createProviderAiEngine(configuration:Configuration,runtime:ProviderAiEngineDependencies=dependencies):AiProviderEngine{
  const imageProvider=requireAiImageProvider(configuration.imageProvider),imageApiKey=String(configuration.imageApiKey||"").trim(),configured=Boolean(imageApiKey),timeout=requireAiImageTimeoutMs(configuration.timeoutMs),imageModel=providerModel(configuration.imageModel,"AI 图片模型"),imageEndpoint=imageProvider==="doubao"&&configured?exactProviderEndpoint(configuration.imageEndpoint,DOUBAO_IMAGE_ENDPOINT,"豆包图片 Endpoint"):DOUBAO_IMAGE_ENDPOINT,textApiKey=String(configuration.textApiKey||"").trim(),textModel=textApiKey?providerModel(configuration.textModel,"AI 文本模型"):null,textEndpoint=textApiKey?exactProviderEndpoint(configuration.textEndpoint,DOUBAO_TEXT_ENDPOINT,"豆包文本 Endpoint"):null;
  return{configured,provider:imageProvider,model:imageModel,
    async generate(input,kind:GenerationKind,_userId,generationId){
      if(!configured){if(!configuration.allowDemo)throw aiGenerationError("AI 图片生成服务尚未配置",503,"AI_PROVIDER_NOT_CONFIGURED");const fallback=String(input.referenceImage||input.sourceImageUrl||"");if(!fallback)throw aiGenerationError("演示生成缺少参考图片",422);return{imageUrl:fallback,storagePath:null,provider:"demo",model:"demo-fallback",mode:"demo"};}
      const prompt=kind==="scene"?`Create a realistic lifestyle scene and preserve the exact product. ${String(input.prompt)}`:`Create a production-feasible product design. ${String(input.prompt)}`;
      if(imageProvider==="doubao"){
        const body:Record<string,unknown>={model:imageModel,prompt,response_format:"url",size:configuration.imageSize||"2K",stream:false,watermark:configuration.imageWatermark===true},images=references(input);if(images.length===1)body.image=images[0];else if(images.length>1)body.image=images;
        const response=await runtime.fetch(imageEndpoint,{method:"POST",headers:{Authorization:`Bearer ${imageApiKey}`,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(timeout)}),payload=await providerPayload(response);
        if(!response.ok)throw Object.assign(new Error(String((payload.error as Record<string,unknown>|undefined)?.message||payload.message||`Doubao image failed (${response.status})`)),{statusCode:response.status,code:"AI_PROVIDER_FAILED"});
        const item=Array.isArray(payload.data)?payload.data[0] as Record<string,unknown>:undefined,b64=base64Image(item?.b64_json),remote=String(item?.url||""),imageUrl=b64??(remote?await privateImageData(remote,timeout,runtime):"");if(!imageUrl)throw providerFailure("AI Provider 未返回可用图片","AI_PROVIDER_INVALID_RESPONSE");return{imageUrl,storagePath:`database://ai_generation_jobs/${generationId}`,provider:"doubao",model:imageModel,mode:"live",providerRequestId:providerRequestId(payload.id)};
      }
      const response=await runtime.fetch(OPENAI_IMAGE_ENDPOINT,{method:"POST",headers:{Authorization:`Bearer ${imageApiKey}`,"Content-Type":"application/json"},body:JSON.stringify({model:imageModel,prompt,size:"1024x1536",quality:configuration.openAiQuality||"low"}),redirect:"error",signal:AbortSignal.timeout(timeout)}),payload=await providerPayload(response);
      if(!response.ok)throw Object.assign(new Error(String((payload.error as Record<string,unknown>|undefined)?.message||`OpenAI image failed (${response.status})`)),{statusCode:response.status,code:"AI_PROVIDER_FAILED"});
      const item=Array.isArray(payload.data)?payload.data[0] as Record<string,unknown>:undefined,b64=base64Image(item?.b64_json),remote=String(item?.url||""),imageUrl=b64??(remote?await privateImageData(remote,timeout,runtime):"");if(!imageUrl)throw providerFailure("AI Provider 未返回可用图片","AI_PROVIDER_INVALID_RESPONSE");return{imageUrl,storagePath:`database://ai_generation_jobs/${generationId}`,provider:"openai",model:imageModel,mode:"live"};
    },
    async guide(input){
      if(!textApiKey||!textEndpoint||!textModel)return guideFallback(input);
      const response=await runtime.fetch(textEndpoint,{method:"POST",headers:{Authorization:`Bearer ${textApiKey}`,"Content-Type":"application/json"},body:JSON.stringify({model:textModel,input:[{role:"user",content:[{type:"input_text",text:`请作为产品共创设计师，根据以下 JSON 用中文给出简洁设计引导。只返回 JSON，必须包含 status、reply、nextQuestion、missingFields、brief、concepts、generationPrompt：${JSON.stringify(input)}`}]}],thinking:{type:"disabled"},max_output_tokens:1800,store:false}),redirect:"error",signal:AbortSignal.timeout(Math.min(timeout,60_000))}),payload=await providerPayload(response);
      if(!response.ok)throw Object.assign(new Error(String((payload.error as Record<string,unknown>|undefined)?.message||"AI guide failed")),{statusCode:response.status,code:"AI_PROVIDER_FAILED"});
      const output=Array.isArray(payload.output)?payload.output:[],text=output.flatMap(item=>Array.isArray((item as Record<string,unknown>).content)?(item as Record<string,unknown>).content as Record<string,unknown>[]:[]).map(item=>String(item.text||"")).join("").trim();if(text.length>128*1024)throw providerFailure("AI 文本 Provider 引导结果过大","AI_PROVIDER_INVALID_RESPONSE");let result:unknown;try{result=JSON.parse(text);}catch{throw providerFailure("AI 文本 Provider 返回了无法解析的引导结果","AI_PROVIDER_INVALID_RESPONSE");}return normalizedGuide(result,payload.id);
    },
  };
}
