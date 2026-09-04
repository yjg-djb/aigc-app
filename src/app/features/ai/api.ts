import { presentationDemoEnabled } from "../../runtime/runtimeMode";
import { ApiRequestError,apiRequest,apiRequestWithMetadata } from "../../services/httpClient";
import { decodeAiGuideResponse,normalizeAiGuideRequest } from "./guideContract";
import type { AiDesignConcept, AiGenerationBudget, AiGuideResponse, DesignSessionDetail, DisplayGenerationSession, GenerateProductInput, GeneratedAsset, GenerationJobStatus, GenerateSceneInput, GuideProductInput, RecentCreativeTemplate } from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const GENERATION_STATUSES=new Set(["queued","processing","completed","failed","cancel_requested","cancelled"]);
function generationProtocolError(message:string,requestId:string|null):Error{return new Error(requestId?`${message}（Trace ID：${requestId}）`:message);}
function aiIdentifier(value:string,label:string):string{const normalized=value.trim().toLowerCase();if(!UUID.test(normalized))throw new Error(`${label}无效`);return normalized;}
function generationKey(value:string):string{return aiIdentifier(value,"AI 生成幂等键");}
function assertGenerationMediaReferences(input:GenerateProductInput|GenerateSceneInput):void{
  const references=[input.sourceImageUrl,input.referenceImage,...("productImageUrls" in input?input.productImageUrls??[]:[])];
  if(references.some(reference=>typeof reference==="string"&&/^(?:data|blob):/iu.test(reference.trim())))throw new ApiRequestError("真实 AI 生成不接受未上传的本地媒体，本次未发送任何请求",0,"AI_EMBEDDED_MEDIA_FORBIDDEN",null);
}
function decodeGenerationJob(value:unknown,requestId:string|null):GenerationJobStatus{
  if(!value||typeof value!=="object"||Array.isArray(value))throw generationProtocolError("AI 生成权威响应格式无效",requestId);
  const source=value as Record<string,unknown>,generationId=String(source.generationId||"").trim().toLowerCase(),status=String(source.status||""),mode=String(source.mode||""),model=String(source.model||""),billing=source.billing;
  if(!UUID.test(generationId)||!GENERATION_STATUSES.has(status)||!(["live","demo"] as string[]).includes(mode)||!model||typeof source.retryable!=="boolean"||typeof source.createdAt!=="string"||!Number.isFinite(Date.parse(source.createdAt))||source.imageUrl!=null&&typeof source.imageUrl!=="string"||!billing||typeof billing!=="object"||Array.isArray(billing))throw generationProtocolError("AI 生成权威响应字段无效",requestId);
  const price=billing as Record<string,unknown>,estimatedCredits=Number(price.estimatedCredits),priceVersion=String(price.priceVersion||"");
  if(!Number.isFinite(estimatedCredits)||estimatedCredits<0||!priceVersion||price.failurePolicy!=="provider_invoked")throw generationProtocolError("AI 生成计费权威字段无效",requestId);
  return{...source,generationId,status:status as GenerationJobStatus["status"],mode:mode as GenerationJobStatus["mode"],model,retryable:source.retryable,createdAt:source.createdAt,billing:{estimatedCredits,priceVersion,failurePolicy:"provider_invoked"}} as GenerationJobStatus;
}
export async function getGenerationStatus(generationId:string):Promise<GenerationJobStatus>{const key=generationKey(generationId),response=await apiRequestWithMetadata<unknown>(`/api/ai/generations/${encodeURIComponent(key)}`);return decodeGenerationJob(response.data,response.requestId);}
async function waitForGeneration(initial:GenerationJobStatus):Promise<GeneratedAsset>{let job=initial;const deadline=Date.now()+180_000;while(["queued","processing","cancel_requested"].includes(job.status)){if(Date.now()>=deadline)throw new Error("AI 生成仍在处理中，请稍后在作品中查看");await new Promise(resolve=>window.setTimeout(resolve,700));job=await getGenerationStatus(job.generationId);}if(job.status!=="completed"||!job.imageUrl)throw new Error(job.errorMessage|| (job.status==="cancelled"?"AI 生成已取消":"AI 生成失败，请稍后重试"));return{generationId:job.generationId,imageUrl:job.imageUrl,mode:job.mode,status:"completed"};}

function sameBilling(left:GenerationJobStatus["billing"],right:GenerationJobStatus["billing"]):boolean{return left===null&&right===null||Boolean(left&&right&&left.estimatedCredits===right.estimatedCredits&&left.priceVersion===right.priceVersion&&left.failurePolicy===right.failurePolicy);}
async function admitGeneration(task:"product-generation"|"display-generation",input:GenerateProductInput|GenerateSceneInput,idempotencyKey:string):Promise<GenerationJobStatus>{
  assertGenerationMediaReferences(input);
  const key=generationKey(idempotencyKey),response=await apiRequestWithMetadata<unknown>("/api/ai/orchestrate",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({task,input:{...input,idempotency_key:key}})});
  if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("AI 生成写入缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const receipt=decodeGenerationJob(response.data,response.requestId);
  if(receipt.generationId!==key)throw generationProtocolError("AI 生成回执未绑定当前生成意图",response.requestId);
  const authority=await getGenerationStatus(key);
  if(authority.generationId!==receipt.generationId||authority.mode!==receipt.mode||authority.model!==receipt.model||!sameBilling(authority.billing,receipt.billing))throw generationProtocolError("AI 生成权威状态与写入回执不一致，请保留当前意图并重试读取",response.requestId);
  const expectedPriceVersion="billingPriceVersion" in input?input.billingPriceVersion:undefined;
  if(expectedPriceVersion&&authority.billing?.priceVersion!==expectedPriceVersion)throw generationProtocolError("AI 生成价格版本与当前预算不一致，请刷新预算后重试",response.requestId);
  return authority;
}

export async function generateProductDesign(input: GenerateProductInput, idempotencyKey: string): Promise<GeneratedAsset> {
  try {
    const queued=await admitGeneration("product-generation",input,idempotencyKey);
    return waitForGeneration(queued);
  } catch (error) {
    if(error instanceof ApiRequestError&&error.code==="AI_EMBEDDED_MEDIA_FORBIDDEN")throw error;
    if (presentationDemoEnabled && input.sourceImageUrl) {
      return {
        generationId: `demo-${Date.now()}`,
        imageUrl: input.referenceImage || input.sourceImageUrl,
        mode: "demo",
        status: "completed",
      };
    }
    throw error;
  }
}

export function shouldRetainGuideIntent(error:unknown):boolean{const code=String((error as {code?:unknown}|null)?.code||"");return!code||code==="AI_GUIDE_IN_PROGRESS"||code==="AI_GUIDE_OUTCOME_UNKNOWN"||code==="AI_GUIDE_COMMAND_CONFLICT";}

export async function guideProductDesign(input: GuideProductInput,idempotencyKey:string): Promise<AiGuideResponse> {
  try {
    const key=generationKey(idempotencyKey),normalized=normalizeAiGuideRequest(input);
    const response=await apiRequestWithMetadata<unknown>("/api/ai/orchestrate", {
      method: "POST",
      headers:{"Idempotency-Key":key},
      body: JSON.stringify({ task: "guide", input:{...normalized,idempotency_key:key} }),
    });
    if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("AI 引导写入缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
    const receipt=decodeAiGuideResponse(response.data,response.requestId),authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/guides/${encodeURIComponent(key)}`),authority=decodeAiGuideResponse(authorityResponse.data,authorityResponse.requestId);
    if(!sameDesignValue(receipt,authority))throw generationProtocolError("AI 引导权威结果与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);
    return authority;
  } catch (error) {
    if (!presentationDemoEnabled) throw error;
    const userIdeas = [
      ...input.history.filter(item => item.role === "user").map(item => item.content),
      input.prompt,
    ].map(item => item.trim()).filter(Boolean);
    const combinedPrompt = userIdeas.join(" ");
    const colors = ["黑白", "白蓝", "冰蓝", "银色", "金色", "玫瑰金", "红色", "绿色", "大地色", "低饱和", "高对比"]
      .filter(color => combinedPrompt.includes(color));
    const personalizations = ["名字", "缩写", "日期", "编号", "照片", "宠物", "故事", "纪念符号"]
      .filter(detail => combinedPrompt.includes(detail.replace("符号", "")));
    const useCase = /送|礼物/.test(combinedPrompt)
      ? "送给重要的人"
      : /纪念|故事|经历/.test(combinedPrompt)
        ? "纪念一段重要经历"
        : /滑雪|运动|户外/.test(combinedPrompt)
          ? "运动与户外使用"
          : /日常|通勤|每天/.test(combinedPrompt)
            ? "日常使用"
            : "";
    const styleMatches = ["极简", "复古", "机能", "温柔", "克制", "大胆", "有力量", "轻松", "有趣", "高级", "街头"]
      .filter(style => combinedPrompt.includes(style));
    const style = styleMatches.join("、");
    const designElements = /服装|滑雪服|滑雪裤/.test(input.productType)
      ? ["用廓形与比例表达人物气质", "以结构分割建立专属配色节奏", "把个人符号藏入袖口、领口或局部工艺"]
      : /戒指|项链|手链|耳饰|珠宝/.test(input.productType)
        ? ["用主石或核心轮廓承载故事象征", "通过金属表面与层次控制佩戴气质", "把专属信息转化为克制的结构细节"]
        : ["用整体图形语言建立远距离辨识度", "让个性化视觉顺应产品结构与功能区", "以材质对比和局部细节形成设计记忆点"];
    const conceptSeeds = /服装|滑雪服|滑雪裤/.test(input.productType)
      ? [
          { title:"结构签名", summary:"用不对称廓形与结构分割表达克制的力量感。", keywords:["立体剪裁","不对称分割","克制力量"], palette:colors.length ? colors : ["雪白","炭黑"], moves:["建立不对称斜向分割", "用压胶线强化身体动势", "以微收侧缝改善穿着比例"] },
          { title:"故事暗纹", summary:"把重要经历变成近看才发现的面料纹理与工艺细节。", keywords:["叙事纹样","同色层次","低调纪念"], palette:colors.length ? colors : ["雾白","岩灰","深墨黑"], moves:["将故事转译为抽象暗纹", "用同色异材质建立层次", "把纪念符号藏入内衬或袖口"] },
          { title:"功能图腾", summary:"让功能结构、识别色与个人符号组成完整的运动视觉系统。", keywords:["机能模块","动态识别","个人图腾"], palette:colors.length ? colors : ["炭黑","冰蓝","反光银"], moves:["围绕功能区组织模块化色块", "用反光细节建立动态识别", "把专属符号发展为连续视觉系统"] },
        ]
      : /戒指|项链|手链|耳饰|珠宝/.test(input.productType)
        ? [
            { title:"隐喻轮廓", summary:"把故事提炼成一眼可识别、但不直白的核心造型。", keywords:["抽象象征","雕塑轮廓","克制留白"], palette:colors.length ? colors : ["月光银","暖金"], moves:["以核心轮廓承载故事隐喻", "用负空间形成视觉记忆", "控制佩戴比例保持日常舒适"] },
            { title:"材质叙事", summary:"通过金属、宝石或表面肌理的关系表达情绪变化。", keywords:["材质对话","细腻层次","情绪光泽"], palette:colors.length ? colors : ["雾银","香槟金","夜蓝"], moves:["用两种表面工艺形成明暗对话", "以局部宝石色承载情绪重点", "让触感细节参与故事表达"] },
            { title:"私密印记", summary:"把名字、日期或共同记忆藏进结构，成为只有佩戴者知道的细节。", keywords:["隐藏信息","结构刻印","私人纪念"], palette:colors.length ? colors : ["黑银","玫瑰金"], moves:["将文字转译为结构节奏", "把日期藏入内圈或背面", "以可触摸细节强化私人连接"] },
          ]
        : [
            { title:"结构识别", summary:"用整体造型和结构比例建立第一眼辨识度。", keywords:["独特轮廓","结构秩序","精密感"], palette:colors.length ? colors : ["雾白","炭黑"], moves:["重组主次结构比例", "用连续线条统一外观", "在操作区域保留清晰层级"] },
            { title:"材质对比", summary:"通过软硬、哑光与光泽的材料关系形成高级个性。", keywords:["CMF设计","触感层次","高级克制"], palette:colors.length ? colors : ["岩灰","银色","深黑"], moves:["建立主辅材质对比", "用表面工艺划分功能层级", "控制高光区域形成视觉焦点"] },
            { title:"个人系统", summary:"把专属符号发展成贯穿产品的完整识别系统。", keywords:["专属符号","视觉系统","细节记忆"], palette:colors.length ? colors : ["深墨黑","冰蓝","亮银"], moves:["将个人符号模块化", "沿产品结构重复视觉节奏", "在关键交互点设置记忆细节"] },
          ];
    const concepts: AiDesignConcept[] = conceptSeeds.map((concept, index) => ({
      id:`direction-${index + 1}`,
      title:concept.title,
      summary:concept.summary,
      keywords:concept.keywords,
      palette:concept.palette,
      designMoves:concept.moves,
      generationPrompt:`以“${concept.title}”为设计方向，将用户关于“${combinedPrompt}”的想法转化为${input.title}。${concept.moves.join("；")}。保留真实功能与产品结构，形成完整、鲜明、可生产的专业设计语言，避免简单换色和贴图。`,
    }));
    const hasFeeling = Boolean(style || colors.length);
    const hasMeaning = Boolean(useCase || personalizations.length || combinedPrompt.length >= 28);
    const detailReady = userIdeas.length >= 2 || (hasFeeling && hasMeaning);
    const missingField = !useCase ? "use_case" : !hasFeeling ? "style" : "personalization";
    const lastIdea = userIdeas[userIdeas.length - 1] || "你的想法";
    const ideaSummary = lastIdea.length > 42 ? `${lastIdea.slice(0, 42)}…` : lastIdea;
    const nextQuestion = missingField === "use_case"
      ? "这件产品主要为谁而做，或者你希望在什么时刻使用它？"
      : missingField === "style"
        ? "如果把它当成一种气质，你希望它更温柔克制、轻松有趣，还是大胆有力量？"
        : "有没有一个名字、日期或只有你明白的符号，值得藏进设计里？";
    return {
      mode: "demo",
      status: detailReady ? "ready_to_generate" : "needs_clarification",
      reply: detailReady
        ? `我理解了：你想把“${ideaSummary}”变成一件真正属于你的「${input.title}」。我会保留它的实用结构，把故事和气质放进看得见的细节里。`
        : `我听见你最在意的是“${ideaSummary}”。先不急着谈专业参数，我们把它为什么重要说清楚，设计才会更像你。`,
      nextQuestion: detailReady ? "" : nextQuestion,
      missingFields: detailReady ? [] : [missingField],
      brief: {
        theme: ideaSummary,
        style: style || (detailReady ? "克制、耐看、有个人辨识度" : ""),
        colors,
        personalization: personalizations,
        useCase,
        constraints: ["保留产品基础功能", "个性化细节需要可生产"],
        designElements,
      },
      concepts: detailReady ? concepts : [],
      generationPrompt: detailReady
        ? `将用户关于“${combinedPrompt}”的想法转化为${input.title}的个性化产品设计。保留产品品类、基础结构与真实使用功能；把情感含义转译为配色、材质、纹样和可生产细节；视觉克制、材质真实、主体完整、精品定制质感。`
        : "",
    };
  }
}

export async function generateDisplayScene(input: GenerateSceneInput, idempotencyKey: string): Promise<GeneratedAsset> {
  const queued=await admitGeneration("display-generation",input,idempotencyKey);
  return waitForGeneration(queued);
}

export function getGenerationBudget(kind:"product"|"scene"="product"):Promise<AiGenerationBudget>{return apiRequest(`/api/ai/budget?kind=${kind}`);}
export async function listRecentCreativeTemplates(limit=8):Promise<RecentCreativeTemplate[]>{return(await apiRequest<{items:RecentCreativeTemplate[]}>(`/api/ai/templates/recent?limit=${Math.max(1,Math.min(12,limit))}`)).items;}
type RecentTemplateInput={templateKey:string;templateTitle:string;productType:string;sourceType:string;previewUrl?:string|null};
function templateText(value:unknown,label:string,maximum:number):string{const normalized=String(value??"").trim();if(!normalized||normalized.length>maximum)throw new Error(`${label}不能为空且不能超过 ${maximum} 个字符`);return normalized;}
function normalizeRecentTemplate(input:RecentTemplateInput):Required<RecentTemplateInput>{const templateKey=templateText(input.templateKey,"模板标识",200),templateTitle=templateText(input.templateTitle,"模板名称",160),productType=templateText(input.productType,"产品类型",120),sourceType=templateText(input.sourceType,"模板来源",120),previewUrl=input.previewUrl===undefined||input.previewUrl===null||String(input.previewUrl).trim()===""?null:String(input.previewUrl).trim();if(previewUrl&&(previewUrl.length>2048||/^(?:data|javascript):/iu.test(previewUrl)||!(/^(?:https?:\/\/|\/)/iu.test(previewUrl))))throw new Error("模板预览地址无效");return{templateKey,templateTitle,productType,sourceType,previewUrl};}
function verifyRecentTemplate(value:unknown,input:Required<RecentTemplateInput>,fresh:boolean,requestId:string|null):RecentCreativeTemplate{const source=designRecord(value,"模板使用记录"),usage={templateKey:String(source.templateKey||""),templateTitle:String(source.templateTitle||""),productType:String(source.productType||""),sourceType:String(source.sourceType||""),previewUrl:source.previewUrl===null?null:String(source.previewUrl||""),useCount:Number(source.useCount),lastUsedAt:String(source.lastUsedAt||"")};if(usage.templateKey!==input.templateKey||!Number.isSafeInteger(usage.useCount)||usage.useCount<1||!Number.isFinite(Date.parse(usage.lastUsedAt))||fresh&&(!sameDesignValue({...usage,useCount:undefined,lastUsedAt:undefined},{...input,useCount:undefined,lastUsedAt:undefined})))throw generationProtocolError("模板使用回执与当前意图不一致",requestId);return usage;}
export function getRecentCreativeTemplate(templateKey:string):Promise<RecentCreativeTemplate>{return apiRequest(`/api/ai/templates/recent/${encodeURIComponent(templateText(templateKey,"模板标识",200))}`);}
export async function recordRecentCreativeTemplate(inputValue:RecentTemplateInput,idempotencyKey:string):Promise<RecentCreativeTemplate>{const key=generationKey(idempotencyKey),input=normalizeRecentTemplate(inputValue),response=await apiRequestWithMetadata<unknown>("/api/ai/templates/recent",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("模板使用写入缺少可验证的幂等回执",response.requestId);const receipt=verifyRecentTemplate(response.data,input,!response.idempotencyReplayed,response.requestId),authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/templates/recent/${encodeURIComponent(input.templateKey)}`),authority=verifyRecentTemplate(authorityResponse.data,input,false,authorityResponse.requestId);if(authority.useCount<receipt.useCount||authority.useCount===receipt.useCount&&!sameDesignValue(authority,receipt))throw generationProtocolError("模板使用权威状态与写入回执不一致",authorityResponse.requestId);return authority;}
export async function cancelGeneration(generationId:string,expectedStatus:"queued"|"processing",expectedAttemptCount:number,idempotencyKey:string):Promise<GenerationJobStatus>{
  const id=aiIdentifier(generationId,"生成任务标识"),key=generationKey(idempotencyKey);if(expectedStatus!=="queued"&&expectedStatus!=="processing")throw new Error("生成任务状态无效，请重新读取后再取消");if(!Number.isSafeInteger(expectedAttemptCount)||expectedAttemptCount<0||expectedAttemptCount>3)throw new Error("生成任务代次无效，请重新读取后再取消");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/generations/${encodeURIComponent(id)}/cancel`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({expected_status:expectedStatus,expected_attempt_count:expectedAttemptCount,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("AI 生成取消缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const receipt=decodeGenerationJob(response.data,response.requestId),expectedResult=expectedStatus==="queued"?"cancelled":"cancel_requested";if(receipt.generationId!==id||receipt.attemptCount!==expectedAttemptCount||receipt.status!==expectedResult)throw generationProtocolError("AI 生成取消回执未绑定当前任务状态和代次",response.requestId);
  const authority=await getGenerationStatus(id);if(authority.generationId!==receipt.generationId||authority.attemptCount!==receipt.attemptCount||authority.mode!==receipt.mode||authority.model!==receipt.model||!sameBilling(authority.billing,receipt.billing)||!(authority.status===receipt.status||receipt.status==="cancel_requested"&&authority.status==="cancelled"))throw generationProtocolError("AI 生成取消权威状态与写入回执不一致，请保留当前意图并重试读取",response.requestId);return authority;
}
function designRecord(value:unknown,label:string):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw new Error(`${label}格式无效`);return value as Record<string,unknown>;}
function designText(value:unknown,label:string,maximum:number):string{const normalized=typeof value==="string"?value.trim():"";if(!normalized||normalized.length>maximum)throw new Error(`${label}不能为空且不能超过 ${maximum} 个字符`);return normalized;}
function canonicalDesignValue(value:unknown):unknown{if(Array.isArray(value))return value.map(canonicalDesignValue);if(!value||typeof value!=="object")return value;const source=value as Record<string,unknown>;return Object.fromEntries(Object.keys(source).sort().filter(key=>source[key]!==undefined).map(key=>[key,canonicalDesignValue(source[key])]));}
function sameDesignValue(left:unknown,right:unknown):boolean{return JSON.stringify(canonicalDesignValue(left))===JSON.stringify(canonicalDesignValue(right));}
function normalizeDesignCreateInput(value:Record<string,unknown>):{template:Record<string,unknown>;manufacturingProfile:Record<string,unknown>}{const source=designRecord(value,"设计会话"),templateSource=designRecord(source.template,"设计模板"),manufacturingProfile=source.manufacturingProfile===undefined?{}:designRecord(source.manufacturingProfile,"制造约束"),prompt=templateSource.prompt,template={...templateSource,title:designText(templateSource.title,"作品名称",160),productType:designText(templateSource.productType,"产品类型",120),...(prompt===undefined?{}:{prompt:designText(prompt,"设计要求",5000)})};let serialized:string;try{serialized=JSON.stringify({template,manufacturingProfile});}catch{throw new Error("设计会话无法序列化");}if(/data:(?:image|video|audio)\//iu.test(serialized))throw new Error("设计会话不能包含 Base64 媒体，请使用服务端素材引用");if(serialized.length>256*1024)throw new Error("设计会话输入过大，请改用服务端素材引用");return{template,manufacturingProfile};}
function verifyDesignCreate(value:unknown,input:{template:Record<string,unknown>;manufacturingProfile:Record<string,unknown>},fresh:boolean,requestId:string|null):Record<string,unknown>{const session=designRecord(value,"设计会话创建响应"),sessionId=String(session.sessionId||"").trim().toLowerCase(),intent=designRecord(session.intent,"设计意图"),strategies=Array.isArray(session.strategies)?session.strategies:null,finalDesign=designRecord(session.finalDesign,"最终设计");if(!UUID.test(sessionId)||!sameDesignValue(session.template,input.template)||!sameDesignValue(session.manufacturingProfile,input.manufacturingProfile)||typeof session.createdAt!=="string"||!Number.isFinite(Date.parse(session.createdAt))||typeof session.updatedAt!=="string"||!Number.isFinite(Date.parse(session.updatedAt))||fresh&&(Number(session.version)!==1||session.status!=="active"||session.currentStage!=="intent"||Object.keys(intent).length!==0||strategies?.length!==0||Object.keys(finalDesign).length!==0||session.generationJob!==null))throw generationProtocolError("设计会话创建结果未绑定当前输入或合法初始状态",requestId);return{...session,sessionId};}
export async function createDesignSession(inputValue:Record<string,unknown>,idempotencyKey:string):Promise<DesignSessionDetail>{const key=generationKey(idempotencyKey),input=normalizeDesignCreateInput(inputValue),response=await apiRequestWithMetadata<unknown>("/api/ai/design/sessions",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计会话创建缺少可验证的幂等回执，当前结果尚未确认",response.requestId);const receipt=verifyDesignCreate(response.data,input,!response.idempotencyReplayed,response.requestId),authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(String(receipt.sessionId))}`),authority=verifyDesignCreate(authorityResponse.data,input,false,authorityResponse.requestId);if(!sameDesignValue(authority,receipt))throw generationProtocolError("设计会话权威状态与创建回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);return authority as unknown as DesignSessionDetail;}
export function getDesignSession(sessionId:string):Promise<DesignSessionDetail>{return apiRequest(`/api/ai/design/sessions/${encodeURIComponent(sessionId)}`);}
export async function analyzeDesignIntent(sessionId:string,input:Record<string,unknown>,expectedVersion:number,idempotencyKey:string):Promise<DesignSessionDetail>{
  const id=aiIdentifier(sessionId,"设计会话标识"),key=generationKey(idempotencyKey),prompt=String(input.prompt||"").slice(0,5000),history=Array.isArray(input.history)?input.history.slice(-10):[];if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再更新意图");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/intent`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({prompt,history,expected_version:expectedVersion,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计意图更新缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw))throw generationProtocolError("设计意图回执格式无效",response.requestId);const receipt=raw as Record<string,unknown>,receiptIntent=receipt.intent&&typeof receipt.intent==="object"&&!Array.isArray(receipt.intent)?receipt.intent as Record<string,unknown>:{},receiptStrategies=Array.isArray(receipt.strategies)?receipt.strategies:[],receiptFinal=receipt.finalDesign&&typeof receipt.finalDesign==="object"&&!Array.isArray(receipt.finalDesign)?receipt.finalDesign as Record<string,unknown>:{};
  if(String(receipt.sessionId)!==id||Number(receipt.version)!==expectedVersion+1||receipt.status!=="active"||receipt.currentStage!=="strategy_generation"||receiptStrategies.length!==0||Object.keys(receiptFinal).length!==0||receipt.generationJob!==null||receiptIntent.prompt!==prompt||JSON.stringify(receiptIntent.history)!==JSON.stringify(history)||typeof receiptIntent.updatedAt!=="string"||!Number.isFinite(Date.parse(receiptIntent.updatedAt)))throw generationProtocolError("设计意图回执未绑定当前会话版本、输入或清空后的派生状态",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authorityRaw=authorityResponse.data;if(!authorityRaw||typeof authorityRaw!=="object"||Array.isArray(authorityRaw))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);const authority=authorityRaw as Record<string,unknown>,authorityIntent=authority.intent&&typeof authority.intent==="object"&&!Array.isArray(authority.intent)?authority.intent as Record<string,unknown>:{},authorityStrategies=Array.isArray(authority.strategies)?authority.strategies:[],authorityFinal=authority.finalDesign&&typeof authority.finalDesign==="object"&&!Array.isArray(authority.finalDesign)?authority.finalDesign as Record<string,unknown>:{};
  if(String(authority.sessionId)!==id||Number(authority.version)!==expectedVersion+1||authority.status!=="active"||authority.currentStage!=="strategy_generation"||authorityStrategies.length!==0||Object.keys(authorityFinal).length!==0||authority.generationJob!==null||JSON.stringify(authorityIntent)!==JSON.stringify(receiptIntent))throw generationProtocolError("设计意图权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);return authority as unknown as DesignSessionDetail;
}
export async function generateDesignStrategies(sessionId:string,expectedVersion:number,idempotencyKey:string):Promise<DesignSessionDetail>{
  const id=aiIdentifier(sessionId,"设计会话标识"),key=generationKey(idempotencyKey);if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再生成策略");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/strategies`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({expected_version:expectedVersion,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计策略写入缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw))throw generationProtocolError("设计策略回执格式无效",response.requestId);const receipt=raw as Record<string,unknown>,receiptIntent=receipt.intent&&typeof receipt.intent==="object"&&!Array.isArray(receipt.intent)?receipt.intent as Record<string,unknown>:{},receiptStrategies=Array.isArray(receipt.strategies)?receipt.strategies:[],receiptFinal=receipt.finalDesign&&typeof receipt.finalDesign==="object"&&!Array.isArray(receipt.finalDesign)?receipt.finalDesign as Record<string,unknown>:{},strategyIds=receiptStrategies.map(value=>value&&typeof value==="object"&&!Array.isArray(value)?String((value as Record<string,unknown>).id||""):"");
  if(String(receipt.sessionId)!==id||Number(receipt.version)!==expectedVersion+1||receipt.status!=="active"||receipt.currentStage!=="strategy_generation"||receiptStrategies.length!==3||strategyIds.some(value=>!value)||new Set(strategyIds).size!==strategyIds.length||Object.keys(receiptFinal).length!==0||receipt.generationJob!==null)throw generationProtocolError("设计策略回执未绑定当前会话版本或完整策略集合",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authorityRaw=authorityResponse.data;if(!authorityRaw||typeof authorityRaw!=="object"||Array.isArray(authorityRaw))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);const authority=authorityRaw as Record<string,unknown>,authorityIntent=authority.intent&&typeof authority.intent==="object"&&!Array.isArray(authority.intent)?authority.intent as Record<string,unknown>:{},authorityStrategies=Array.isArray(authority.strategies)?authority.strategies:[],authorityFinal=authority.finalDesign&&typeof authority.finalDesign==="object"&&!Array.isArray(authority.finalDesign)?authority.finalDesign as Record<string,unknown>:{};
  if(String(authority.sessionId)!==id||Number(authority.version)!==expectedVersion+1||authority.status!=="active"||authority.currentStage!=="strategy_generation"||Object.keys(authorityFinal).length!==0||authority.generationJob!==null||JSON.stringify(authorityIntent)!==JSON.stringify(receiptIntent)||JSON.stringify(authorityStrategies)!==JSON.stringify(receiptStrategies))throw generationProtocolError("设计策略权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);return authority as unknown as DesignSessionDetail;
}
export async function generateDesignCandidate(sessionId:string,input:Record<string,unknown>,expectedVersion:number,idempotencyKey:string):Promise<GenerationJobStatus>{
  const id=aiIdentifier(sessionId,"设计会话标识"),key=generationKey(idempotencyKey),strategyId=String(input.strategyId||input.strategy_id||"").trim();if(!strategyId)throw new Error("设计方向无效，请重新选择后再生成");if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再生成");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/generate`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,expected_version:expectedVersion,idempotency_key:key})});
  if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计生成写入缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw))throw generationProtocolError("设计生成回执格式无效",response.requestId);const receiptSource=raw as Record<string,unknown>,receiptStrategy=receiptSource.strategy&&typeof receiptSource.strategy==="object"&&!Array.isArray(receiptSource.strategy)?receiptSource.strategy as Record<string,unknown>:{};if(String(receiptSource.sessionId)!==id||Number(receiptSource.sessionVersion)!==expectedVersion+1||String(receiptStrategy.id)!==strategyId)throw generationProtocolError("设计生成回执与预期会话版本或方向不一致",response.requestId);
  const receipt=decodeGenerationJob(raw,response.requestId);if(receipt.generationId!==key)throw generationProtocolError("设计生成回执未绑定当前意图",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authority=authorityResponse.data;
  if(!authority||typeof authority!=="object"||Array.isArray(authority))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);
  const session=authority as Record<string,unknown>,finalDesign=session.finalDesign&&typeof session.finalDesign==="object"&&!Array.isArray(session.finalDesign)?session.finalDesign as Record<string,unknown>:{},authorityJob=decodeGenerationJob(session.generationJob,authorityResponse.requestId);
  if(String(session.sessionId)!==id||Number(session.version)!==expectedVersion+1||String(finalDesign.activeGenerationId)!==key||String(finalDesign.pendingStrategyId)!==strategyId||authorityJob.generationId!==receipt.generationId||authorityJob.mode!==receipt.mode||authorityJob.model!==receipt.model||!sameBilling(authorityJob.billing,receipt.billing))throw generationProtocolError("设计生成权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);
  return authorityJob;
}
export async function retryDesignCandidate(sessionId:string,generationId:string,billingPriceVersion:string,expectedVersion:number,idempotencyKey:string):Promise<GenerationJobStatus>{
  const id=aiIdentifier(sessionId,"设计会话标识"),target=aiIdentifier(generationId,"设计生成任务标识"),key=generationKey(idempotencyKey),priceVersion=billingPriceVersion.trim();if(!priceVersion)throw new Error("AI 价格版本无效，请刷新预算后重试");if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再重试");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/retry`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({generationId:target,billingPriceVersion:priceVersion,expected_version:expectedVersion,idempotency_key:key})});
  if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计重试缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw)||String((raw as Record<string,unknown>).sessionId)!==id||Number((raw as Record<string,unknown>).sessionVersion)!==expectedVersion+1)throw generationProtocolError("设计重试回执未绑定当前会话版本",response.requestId);
  const receipt=decodeGenerationJob(raw,response.requestId);if(receipt.generationId!==target||receipt.billing?.priceVersion!==priceVersion)throw generationProtocolError("设计重试回执未绑定当前任务或价格版本",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authority=authorityResponse.data;if(!authority||typeof authority!=="object"||Array.isArray(authority))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);
  const session=authority as Record<string,unknown>,finalDesign=session.finalDesign&&typeof session.finalDesign==="object"&&!Array.isArray(session.finalDesign)?session.finalDesign as Record<string,unknown>:{},authorityJob=decodeGenerationJob(session.generationJob,authorityResponse.requestId);
  if(String(session.sessionId)!==id||Number(session.version)!==expectedVersion+1||String(finalDesign.activeGenerationId)!==target||authorityJob.generationId!==receipt.generationId||authorityJob.mode!==receipt.mode||authorityJob.model!==receipt.model||!sameBilling(authorityJob.billing,receipt.billing))throw generationProtocolError("设计重试权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);
  return authorityJob;
}
export async function cancelDesignCandidate(sessionId:string,generationId:string,expectedVersion:number,idempotencyKey:string):Promise<DesignSessionDetail>{
  const id=aiIdentifier(sessionId,"设计会话标识"),target=aiIdentifier(generationId,"设计生成任务标识"),key=generationKey(idempotencyKey);if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再取消");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/cancel`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({generationId:target,expected_version:expectedVersion,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计取消缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw))throw generationProtocolError("设计取消回执格式无效",response.requestId);const receipt=raw as Record<string,unknown>,receiptFinal=receipt.finalDesign&&typeof receipt.finalDesign==="object"&&!Array.isArray(receipt.finalDesign)?receipt.finalDesign as Record<string,unknown>:{},receiptJob=decodeGenerationJob(receipt.generationJob,response.requestId),terminal=receiptJob.status==="cancelled",expectedSessionStatus=terminal?"cancelled":"cancelling";if(!terminal&&receiptJob.status!=="cancel_requested"||String(receipt.sessionId)!==id||Number(receipt.version)!==expectedVersion+1||receiptFinal.status!==expectedSessionStatus||String(receiptFinal.cancelledGenerationId)!==target||(terminal?receiptFinal.activeGenerationId!=null:String(receiptFinal.activeGenerationId)!==target))throw generationProtocolError("设计取消回执未绑定当前会话、任务或状态",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authorityRaw=authorityResponse.data;if(!authorityRaw||typeof authorityRaw!=="object"||Array.isArray(authorityRaw))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);const authority=authorityRaw as Record<string,unknown>,authorityFinal=authority.finalDesign&&typeof authority.finalDesign==="object"&&!Array.isArray(authority.finalDesign)?authority.finalDesign as Record<string,unknown>:{},authorityJob=decodeGenerationJob(authority.generationJob,authorityResponse.requestId);if(String(authority.sessionId)!==id||Number(authority.version)!==expectedVersion+1||authorityFinal.status!==expectedSessionStatus||String(authorityFinal.cancelledGenerationId)!==target||authorityJob.generationId!==receiptJob.generationId||authorityJob.status!==receiptJob.status||authorityJob.mode!==receiptJob.mode||authorityJob.model!==receiptJob.model||!sameBilling(authorityJob.billing,receiptJob.billing))throw generationProtocolError("设计取消权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);
  return authority as unknown as DesignSessionDetail;
}
export async function applyDesignCandidate(sessionId:string,generationId:string,expectedVersion:number,idempotencyKey:string):Promise<DesignSessionDetail>{
  const id=aiIdentifier(sessionId,"设计会话标识"),target=aiIdentifier(generationId,"设计生成任务标识"),key=generationKey(idempotencyKey);if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再应用");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/apply`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({generationId:target,expected_version:expectedVersion,idempotency_key:key})});
  if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计应用缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw))throw generationProtocolError("设计应用回执格式无效",response.requestId);const receiptSession=raw as Record<string,unknown>,receiptFinal=receiptSession.finalDesign&&typeof receiptSession.finalDesign==="object"&&!Array.isArray(receiptSession.finalDesign)?receiptSession.finalDesign as Record<string,unknown>:{},receiptJob=decodeGenerationJob(receiptSession.generationJob,response.requestId);
  if(String(receiptSession.sessionId)!==id||Number(receiptSession.version)!==expectedVersion+1||receiptSession.status!=="completed"||String(receiptFinal.appliedGenerationId)!==target||String(receiptFinal.generationId)!==target||String(receiptFinal.imageUrl||"")!==String(receiptJob.imageUrl||"")||receiptFinal.activeGenerationId!=null||receiptJob.generationId!==target||receiptJob.status!=="completed"||!receiptJob.imageUrl)throw generationProtocolError("设计应用回执未绑定当前会话、任务或结果",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authorityRaw=authorityResponse.data;if(!authorityRaw||typeof authorityRaw!=="object"||Array.isArray(authorityRaw))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);const authority=authorityRaw as Record<string,unknown>,authorityFinal=authority.finalDesign&&typeof authority.finalDesign==="object"&&!Array.isArray(authority.finalDesign)?authority.finalDesign as Record<string,unknown>:{},authorityJob=decodeGenerationJob(authority.generationJob,authorityResponse.requestId);
  if(String(authority.sessionId)!==id||Number(authority.version)!==expectedVersion+1||authority.status!=="completed"||String(authorityFinal.appliedGenerationId)!==target||String(authorityFinal.generationId)!==target||String(authorityFinal.imageUrl||"")!==String(receiptJob.imageUrl)||authorityFinal.activeGenerationId!=null||authorityJob.generationId!==receiptJob.generationId||authorityJob.status!=="completed"||authorityJob.imageUrl!==receiptJob.imageUrl||authorityJob.mode!==receiptJob.mode||authorityJob.model!==receiptJob.model||!sameBilling(authorityJob.billing,receiptJob.billing))throw generationProtocolError("设计应用权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);
  return authority as unknown as DesignSessionDetail;
}
export async function resetDesignCandidate(sessionId:string,generationId:string|null,expectedVersion:number,idempotencyKey:string):Promise<DesignSessionDetail>{
  const id=aiIdentifier(sessionId,"设计会话标识"),target=generationId===null?null:aiIdentifier(generationId,"设计重置目标标识"),key=generationKey(idempotencyKey);if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("设计会话版本无效，请重新读取后再重置");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}/reset`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({generationId:target,expected_version:expectedVersion,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("设计重置缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const raw=response.data;if(!raw||typeof raw!=="object"||Array.isArray(raw))throw generationProtocolError("设计重置回执格式无效",response.requestId);const receipt=raw as Record<string,unknown>,receiptFinal=receipt.finalDesign&&typeof receipt.finalDesign==="object"&&!Array.isArray(receipt.finalDesign)?receipt.finalDesign as Record<string,unknown>:{},receiptStatus=receipt.resetFromGenerationStatus;if(String(receipt.sessionId)!==id||Number(receipt.version)!==expectedVersion+1||receipt.status!=="active"||receipt.currentStage!=="strategy_generation"||Object.keys(receiptFinal).length!==0||receipt.generationJob!==null||(receipt.resetFromGenerationId??null)!==target||(target===null?receiptStatus!==null:!['completed','failed','cancelled'].includes(String(receiptStatus))))throw generationProtocolError("设计重置回执未绑定当前会话版本、目标或终态",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/design/sessions/${encodeURIComponent(id)}`),authorityRaw=authorityResponse.data;if(!authorityRaw||typeof authorityRaw!=="object"||Array.isArray(authorityRaw))throw generationProtocolError("设计会话权威响应格式无效",authorityResponse.requestId);const authority=authorityRaw as Record<string,unknown>,authorityFinal=authority.finalDesign&&typeof authority.finalDesign==="object"&&!Array.isArray(authority.finalDesign)?authority.finalDesign as Record<string,unknown>:{};if(String(authority.sessionId)!==id||Number(authority.version)!==expectedVersion+1||authority.status!=="active"||authority.currentStage!=="strategy_generation"||Object.keys(authorityFinal).length!==0||authority.generationJob!==null)throw generationProtocolError("设计重置权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);
  return authority as unknown as DesignSessionDetail;
}
const DISPLAY_ANGLES=["front","side","back"] as const;
const DISPLAY_SUBJECT_KINDS=["person","vehicle","device","sport","scene"] as const;
type DisplaySessionCreateInput={workKey:string;title:string;productType:string;subjectKind:DisplayGenerationSession["subjectKind"];scenePreset:string;generationInput:GenerateSceneInput};
function normalizeDisplayCreateInput(input:DisplaySessionCreateInput):DisplaySessionCreateInput{
  if(!DISPLAY_SUBJECT_KINDS.includes(input.subjectKind))throw new Error("展示主体类型无效");
  const generationSource=designRecord(input.generationInput,"展示生成参数"),generationInput={...generationSource,title:templateText(generationSource.title,"展示生成名称",160),productType:templateText(generationSource.productType,"展示生成品类",120),prompt:templateText(generationSource.prompt,"展示生成要求",5000)} as GenerateSceneInput;
  assertGenerationMediaReferences(generationInput);
  let serialized:string;try{serialized=JSON.stringify(generationInput);}catch{throw new Error("展示生成参数无法序列化");}if(serialized.length>14*1024*1024)throw new Error("展示生成参数过大");
  return{workKey:templateText(input.workKey,"展示作品标识",200),title:templateText(input.title,"展示名称",160),productType:templateText(input.productType,"产品类型",120),subjectKind:input.subjectKind,scenePreset:templateText(input.scenePreset,"场景预设",120),generationInput};
}
function decodeDisplayGenerationSession(value:unknown,requestId:string|null):DisplayGenerationSession{
  if(!value||typeof value!=="object"||Array.isArray(value))throw generationProtocolError("展示会话权威响应格式无效",requestId);
  const source=value as Record<string,unknown>,sessionId=String(source.sessionId||"").trim().toLowerCase(),version=Number(source.version),status=String(source.status||""),workKey=String(source.workKey||""),title=String(source.title||""),productType=String(source.productType||""),subjectKind=String(source.subjectKind||""),scenePreset=String(source.scenePreset||""),generationIdsRaw=source.generationIds,anglesRaw=source.angles,generationInput=source.generationInput,createdAt=String(source.createdAt||""),updatedAt=String(source.updatedAt||""),completedAt=source.completedAt,expiresAt=String(source.expiresAt||"");
  if(!UUID.test(sessionId)||!Number.isSafeInteger(version)||version<1||!["active","completed","partial","failed","cancelled"].includes(status)||!workKey||!title||!productType||!DISPLAY_SUBJECT_KINDS.includes(subjectKind as DisplayGenerationSession["subjectKind"])||!scenePreset||!generationIdsRaw||typeof generationIdsRaw!=="object"||Array.isArray(generationIdsRaw)||!anglesRaw||typeof anglesRaw!=="object"||Array.isArray(anglesRaw)||!generationInput||typeof generationInput!=="object"||Array.isArray(generationInput)||!Number.isFinite(Date.parse(createdAt))||!Number.isFinite(Date.parse(updatedAt))||completedAt!==null&&completedAt!==undefined&&(typeof completedAt!=="string"||!Number.isFinite(Date.parse(completedAt)))||!Number.isFinite(Date.parse(expiresAt)))throw generationProtocolError("展示会话权威响应字段无效",requestId);
  const generationIds:Partial<Record<(typeof DISPLAY_ANGLES)[number],string>>={},angles:Partial<Record<(typeof DISPLAY_ANGLES)[number],GenerationJobStatus|null>>={},ids=generationIdsRaw as Record<string,unknown>,jobs=anglesRaw as Record<string,unknown>;
  for(const angle of DISPLAY_ANGLES){if(ids[angle]!==undefined){const id=String(ids[angle]||"").trim().toLowerCase();if(!UUID.test(id))throw generationProtocolError("展示会话任务绑定无效",requestId);generationIds[angle]=id;}if(jobs[angle]!==undefined)angles[angle]=jobs[angle]===null?null:decodeGenerationJob(jobs[angle],requestId);}
  for(const angle of DISPLAY_ANGLES){const id=generationIds[angle],bound=angles[angle];if(id?(!bound||bound.generationId!==id):bound!=null)throw generationProtocolError("展示会话任务与角度绑定不一致",requestId);}
  return{...source,sessionId,workKey,title,productType,subjectKind:subjectKind as DisplayGenerationSession["subjectKind"],scenePreset,version,status:status as DisplayGenerationSession["status"],generationIds,angles,generationInput:generationInput as GenerateSceneInput,createdAt,updatedAt,completedAt:completedAt as string|null|undefined,expiresAt} as DisplayGenerationSession;
}
function sameDisplayAdmission(receipt:DisplayGenerationSession,authority:DisplayGenerationSession):boolean{
  if(authority.sessionId!==receipt.sessionId||authority.version<receipt.version||authority.workKey!==receipt.workKey||authority.title!==receipt.title||authority.productType!==receipt.productType||authority.subjectKind!==receipt.subjectKind||authority.scenePreset!==receipt.scenePreset||authority.expiresAt!==receipt.expiresAt||!sameDesignValue(authority.generationInput,receipt.generationInput))return false;
  return DISPLAY_ANGLES.every(angle=>{const receiptId=receipt.generationIds[angle];if(!receiptId)return true;if(authority.generationIds[angle]!==receiptId)return false;const left=receipt.angles[angle],right=authority.angles[angle];return Boolean(left&&right&&left.generationId===right.generationId&&left.mode===right.mode&&left.model===right.model&&sameBilling(left.billing,right.billing));});
}
function verifyDisplayAdmission(value:unknown,sessionId:string|null,angle:(typeof DISPLAY_ANGLES)[number],idempotencyKey:string,requestId:string|null):DisplayGenerationSession{const session=decodeDisplayGenerationSession(value,requestId),job=session.angles[angle];if(sessionId&&session.sessionId!==sessionId||session.generationIds[angle]!==idempotencyKey||!job||job.generationId!==idempotencyKey)throw generationProtocolError("展示准入回执未绑定当前会话、角度和生成意图",requestId);return session;}
async function exactDisplayAdmission(receipt:DisplayGenerationSession,angle:(typeof DISPLAY_ANGLES)[number],idempotencyKey:string):Promise<DisplayGenerationSession>{const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/display/sessions/${encodeURIComponent(receipt.sessionId)}`),authority=verifyDisplayAdmission(authorityResponse.data,receipt.sessionId,angle,idempotencyKey,authorityResponse.requestId);if(!sameDisplayAdmission(receipt,authority))throw generationProtocolError("展示准入权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);return authority;}
export async function createDisplayGenerationSession(inputValue:DisplaySessionCreateInput,idempotencyKey:string):Promise<DisplayGenerationSession>{const key=generationKey(idempotencyKey),input=normalizeDisplayCreateInput(inputValue),response=await apiRequestWithMetadata<unknown>("/api/ai/display/sessions",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("展示会话创建缺少可验证的幂等回执，当前结果尚未确认",response.requestId);const receipt=verifyDisplayAdmission(response.data,null,"front",key,response.requestId);if(!response.idempotencyReplayed&&(receipt.version!==1||receipt.workKey!==input.workKey||receipt.title!==input.title||receipt.productType!==input.productType||receipt.subjectKind!==input.subjectKind||receipt.scenePreset!==input.scenePreset||!sameDesignValue(receipt.generationInput,input.generationInput)))throw generationProtocolError("展示会话创建回执未绑定当前输入或初始版本",response.requestId);return exactDisplayAdmission(receipt,"front",key);}
export async function getDisplayGenerationSession(sessionId:string):Promise<DisplayGenerationSession>{const id=aiIdentifier(sessionId,"展示会话标识"),response=await apiRequestWithMetadata<unknown>(`/api/ai/display/sessions/${encodeURIComponent(id)}`),session=decodeDisplayGenerationSession(response.data,response.requestId);if(session.sessionId!==id)throw generationProtocolError("展示会话权威响应未绑定当前目标",response.requestId);return session;}
export async function getLatestDisplayGenerationSession(workKey:string):Promise<DisplayGenerationSession|null>{const key=templateText(workKey,"展示作品标识",200),response=await apiRequestWithMetadata<unknown>(`/api/ai/display/sessions/latest?workKey=${encodeURIComponent(key)}`);if(response.data===null)return null;const session=decodeDisplayGenerationSession(response.data,response.requestId);if(session.workKey!==key)throw generationProtocolError("最新展示会话权威响应未绑定当前作品",response.requestId);return session;}
export async function queueDisplayGenerationAngle(sessionId:string,angle:"front"|"side"|"back",idempotencyKey:string):Promise<DisplayGenerationSession>{const id=aiIdentifier(sessionId,"展示会话标识"),key=generationKey(idempotencyKey);if(!DISPLAY_ANGLES.includes(angle))throw new Error("展示角度无效");const response=await apiRequestWithMetadata<unknown>(`/api/ai/display/sessions/${encodeURIComponent(id)}/angles/${angle}`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("展示角度准入缺少可验证的幂等回执，当前结果尚未确认",response.requestId);return exactDisplayAdmission(verifyDisplayAdmission(response.data,id,angle,key,response.requestId),angle,key);}
function validDisplayCancellation(session:DisplayGenerationSession):boolean{return DISPLAY_ANGLES.every(angle=>{const id=session.generationIds[angle],job=session.angles[angle];return id?Boolean(job&&job.generationId===id&&["completed","failed","cancel_requested","cancelled"].includes(job.status)):job==null;});}
function sameDisplayCancellation(receipt:DisplayGenerationSession,authority:DisplayGenerationSession):boolean{return DISPLAY_ANGLES.every(angle=>{if(receipt.generationIds[angle]!==authority.generationIds[angle])return false;const left=receipt.angles[angle],right=authority.angles[angle];if(!left&&!right)return true;return Boolean(left&&right&&left.generationId===right.generationId&&left.mode===right.mode&&left.model===right.model&&sameBilling(left.billing,right.billing)&&(left.status===right.status||left.status==="cancel_requested"&&right.status==="cancelled"));});}
export async function cancelDisplayGenerationSession(sessionId:string,expectedVersion:number,idempotencyKey:string):Promise<DisplayGenerationSession>{
  const id=aiIdentifier(sessionId,"展示会话标识"),key=generationKey(idempotencyKey);if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new Error("展示会话版本无效，请重新读取后再取消");
  const response=await apiRequestWithMetadata<unknown>(`/api/ai/display/sessions/${encodeURIComponent(id)}/cancel`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({expected_version:expectedVersion,idempotency_key:key})});if(response.idempotencyKey!==key||response.idempotencyReplayed===null)throw generationProtocolError("展示取消缺少可验证的幂等回执，当前结果尚未确认",response.requestId);
  const receipt=decodeDisplayGenerationSession(response.data,response.requestId);if(receipt.sessionId!==id||receipt.version!==expectedVersion+1||receipt.status!=="cancelled"||!validDisplayCancellation(receipt))throw generationProtocolError("展示取消回执未绑定当前会话版本和全部角度任务",response.requestId);
  const authorityResponse=await apiRequestWithMetadata<unknown>(`/api/ai/display/sessions/${encodeURIComponent(id)}`),authority=decodeDisplayGenerationSession(authorityResponse.data,authorityResponse.requestId);if(authority.sessionId!==id||authority.version!==receipt.version||authority.status!=="cancelled"||!sameDisplayCancellation(receipt,authority))throw generationProtocolError("展示取消权威状态与写入回执不一致，请保留当前意图并重试读取",authorityResponse.requestId);return authority;
}
