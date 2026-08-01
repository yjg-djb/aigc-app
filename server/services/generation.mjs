import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  AI_IMAGE_TIMEOUT_MS,
  AI_TEXT_TIMEOUT_MS,
  configured,
  DOUBAO_API_KEY,
  DOUBAO_IMAGE_ENDPOINT,
  DOUBAO_IMAGE_MODEL,
  DOUBAO_IMAGE_SIZE,
  DOUBAO_IMAGE_WATERMARK,
  DOUBAO_RESPONSES_ENDPOINT,
  DOUBAO_TEXT_MODEL,
  generatedDir,
  IMAGE_AI_PROVIDER,
  OPENAI_API_KEY,
  OPENAI_IMAGE_MODEL,
  OPENAI_IMAGE_QUALITY,
  PRODUCT_ASSET_BUCKET,
  rootDir,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "../config.mjs";
import {
  persistRecord,
  readLocalDb,
  supabaseRequest,
} from "../repositories/data.mjs";
import {
  canonicalAssetReference,
  downloadPrivateAsset,
  hydrateGeneratedAsset,
  parsePrivateAssetReference,
  storeGeneratedImage,
} from "./asset-storage.mjs";
import {
  admitQueuedGenerationJob,
  admitRetryGenerationJob,
  cancelRequestedGenerationJob,
  completeGenerationJob,
  failGenerationJob,
  getGenerationJob,
  getGenerationAdmissionReplay,
  isRetryableGenerationFailure,
  publicGenerationJob,
  requestGenerationCancellation,
  updateQueuedGenerationJob,
} from "./generation-jobs.mjs";
import {
  finishGenerationCostEvent,
  markGenerationProviderInvoked,
  startGenerationCostEvent,
} from "./generation-costs.mjs";
import {
  getGenerationBudget,
  recordCreativeTemplateUsage,
  settleGenerationCredits,
} from "./generation-billing.mjs";
import {
  atomicGenerationSafetyPayload,
  auditGenerationSafety,
  persistPreparedGenerationSafety,
  prepareGenerationSafety,
} from "./generation-safety.mjs";
import {
  apiLogger,
  serializeError,
  shouldIncludeErrorStack,
  workerLogger,
} from "../observability.mjs";
import { recordTrustedConversionEvent } from "./conversion-funnel-store.mjs";

const MAX_REFERENCE_IMAGE_BYTES = 10 * 1024 * 1024;
const SAFE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const configuredMediaHosts = String(process.env.MEDIA_FETCH_ALLOWED_HOSTS || "")
  .split(",")
  .map(host => host.trim().toLowerCase())
  .filter(Boolean);
const allowedMediaHosts = new Set(["images.unsplash.com", ...configuredMediaHosts]);
if (SUPABASE_URL) {
  try {
    allowedMediaHosts.add(new URL(SUPABASE_URL).hostname.toLowerCase());
  } catch {
    // Invalid Supabase configuration is reported by the caller that needs it.
  }
}

async function assertProjectOwner(projectId, userId) {
  if (!projectId || !configured.database) return;
  const rows = await supabaseRequest("creation_projects", {
    query: `?select=id&id=eq.${encodeURIComponent(projectId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
  });
  if (!rows?.length) {
    throw Object.assign(new Error("创作项目不存在或无权访问"), { statusCode: 403 });
  }
}

function assertSafeImageType(type) {
  const normalized = String(type || "").split(";")[0].trim().toLowerCase();
  if (!SAFE_IMAGE_TYPES.has(normalized)) {
    throw Object.assign(new Error("参考图片仅支持 JPG、PNG 或 WebP"), { statusCode: 415 });
  }
  return normalized;
}

function safeRemoteImageUrl(input) {
  try {
    const url = new URL(String(input || ""));
    return url.protocol === "https:" && allowedMediaHosts.has(url.hostname.toLowerCase())
      ? url
      : null;
  } catch {
    return null;
  }
}

async function readLimitedImageResponse(response) {
  const type = assertSafeImageType(response.headers.get("content-type"));
  const declaredSize = Number(response.headers.get("content-length") || 0);
  if (declaredSize > MAX_REFERENCE_IMAGE_BYTES) {
    throw Object.assign(new Error("参考图片不能超过 10MB"), { statusCode: 413 });
  }
  if (!response.body) throw new Error("参考图片响应为空");

  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_REFERENCE_IMAGE_BYTES) {
      throw Object.assign(new Error("参考图片不能超过 10MB"), { statusCode: 413 });
    }
    chunks.push(Buffer.from(chunk));
  }
  return { bytes: Buffer.concat(chunks), type };
}

async function assertPrivateAssetOwner(reference, userId) {
  const parsed = parsePrivateAssetReference(reference);
  if (!parsed) return;
  if (parsed.path.startsWith(`${userId}/`)) return;

  const canonical = canonicalAssetReference(reference);
  if (configured.database) {
    const encodedUserId = encodeURIComponent(userId);
    const encodedReference = encodeURIComponent(canonical);
    const [jobs, scenes] = await Promise.all([
      supabaseRequest("generation_jobs", {
        query: `?select=id&user_id=eq.${encodedUserId}&image_url=eq.${encodedReference}&limit=1`,
      }),
      supabaseRequest("display_scenes", {
        query: `?select=id&user_id=eq.${encodedUserId}&image_url=eq.${encodedReference}&limit=1`,
      }),
    ]);
    if (jobs?.length || scenes?.length) return;
  } else {
    const db = await readLocalDb();
    const owned = [...db.generations, ...db.scenes].some(
      item => item.user_id === userId
        && canonicalAssetReference(item.image_url) === canonical,
    );
    if (owned) return;
  }
  throw Object.assign(new Error("私有设计素材不存在或无权使用"), {
    statusCode: 403,
  });
}

async function resolveImage(input, userId) {
  if (!input) return null;
  if (parsePrivateAssetReference(input)) {
    await assertPrivateAssetOwner(input, userId);
    return downloadPrivateAsset(input);
  }
  if (input.startsWith("data:")) {
    const match = input.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) throw new Error("参考图片格式无效");
    const type = assertSafeImageType(match[1]);
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length > MAX_REFERENCE_IMAGE_BYTES) {
      throw Object.assign(new Error("参考图片不能超过 10MB"), { statusCode: 413 });
    }
    return { bytes, type, name: "reference.png" };
  }
  if (/^https?:\/\//i.test(input)) {
    const url = safeRemoteImageUrl(input);
    if (!url) {
      throw Object.assign(new Error("参考图片来源不在可信媒体域中"), { statusCode: 400 });
    }
    const response = await fetch(url, { redirect: "error" });
    if (!response.ok) throw new Error("无法读取模板图片");
    const image = await readLimitedImageResponse(response);
    return { ...image, name: "template.jpg" };
  }
  const localPath = path.resolve(rootDir, "public", input.replace(/^\/+/, ""));
  const publicRoot = path.resolve(rootDir, "public");
  if (!localPath.startsWith(publicRoot) || !existsSync(localPath)) throw new Error("模板图片不存在");
  return { bytes: await readFile(localPath), type: localPath.endsWith(".png") ? "image/png" : "image/jpeg", name: path.basename(localPath) };
}

async function resolveOptionalImage(input, userId) {
  try {
    return await resolveImage(input, userId);
  } catch (error) {
    if (error?.statusCode === 403) throw error;
    return null;
  }
}

function attributeText(attributes = {}) {
  return Object.entries(attributes).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`).join("; ");
}

function constraintText(constraints = {}) {
  const list = value => (Array.isArray(value) ? value : [])
    .map(item => typeof item === "string" ? item : item?.label || item?.value)
    .filter(Boolean)
    .join(", ");
  const rules = constraints.manufacturingRules || {};
  const profile = constraints.manufacturingProfile || {};
  return [
    `fixed attributes that must remain unchanged: ${list(constraints.fixedAttributes)}`,
    `editable attributes only: ${list(constraints.editableAttributes)}`,
    `allowed manufacturing processes: ${list(rules.allowedProcesses)}`,
    `forbidden changes: ${list(rules.forbiddenChanges)}`,
    `merchant limitations: ${list(profile.limitations)}`,
  ].filter(item => !item.endsWith(": ")).join("; ");
}

function productPrompt(input) {
  return `Create a premium, photorealistic product design based on the supplied template. Preserve the product category and functional structure. Product: ${input.title}; category: ${input.productType}; designer request: ${input.prompt || "refine the original design"}; selected attributes: ${attributeText(input.attributes)}; hard design constraints: ${constraintText(input.constraints)}. Clean studio lighting, true materials, centered product, high-end customization presentation, no text, no logo, no watermark.`;
}

function scenePrompt(input) {
  return `Create a premium lifestyle presentation scene for this exact product. Preserve its shape, colors, materials and recognizable design. Product: ${input.title}; category: ${input.productType}. ${input.prompt || "Show a realistic model or usage scene with natural light and restrained editorial styling."} Mobile portrait composition, full product visible, high-end lifestyle campaign, no text, no logo, no watermark.`;
}

function designerProfile(productType = "") {
  if (/服装|滑雪服|滑雪裤/.test(productType)) return {
    role: "专业服装设计师",
    focus: "从人物气质与使用场景出发，处理廓形比例、结构分割、面料垂感、配色节奏、功能细节与穿着完整性",
    elements: ["用廓形与比例表达人物气质", "以结构分割建立专属配色节奏", "把个人符号藏入袖口、领口或局部工艺"],
  };
  if (/戒指|项链|手链|耳饰|珠宝/.test(productType)) return {
    role: "专业珠宝设计师",
    focus: "处理佩戴比例、核心造型、宝石或金属关系、表面工艺、象征含义、舒适度与可制造性",
    elements: ["用主石或核心轮廓承载故事象征", "通过金属表面与层次控制佩戴气质", "把专属信息转化为克制的结构细节"],
  };
  if (/箱包/.test(productType)) return {
    role: "专业箱包设计师",
    focus: "处理包体结构、容量分区、背负比例、五金语言、面料组合与可识别的细节系统",
    elements: ["用包体比例建立独特轮廓", "让五金与肩带形成统一设计语言", "把专属符号融入包牌、内衬或结构接缝"],
  };
  if (/滑雪板|滑雪头盔|运动/.test(productType)) return {
    role: "专业运动装备设计师",
    focus: "在安全与性能约束内处理结构功能区、运动视认性、动态图形、材质耐久与个人识别系统",
    elements: ["用整体图形建立高速运动中的辨识度", "让视觉元素避开并顺应核心功能区", "以材质对比和编号系统形成个人装备语言"],
  };
  return {
    role: "专业工业产品设计师",
    focus: "从使用场景出发处理造型比例、CMF、功能结构、人机体验、识别细节与可生产性",
    elements: ["用整体造型建立第一眼识别度", "让个性化视觉顺应产品结构与功能区", "以材质对比和局部细节形成设计记忆点"],
  };
}

function fallbackDesignConcepts(input, combinedPrompt, colors = []) {
  const productType = String(input.productType || "");
  const title = input.title || "当前产品";
  const seeds = /服装|滑雪服|滑雪裤/.test(productType)
    ? [
        { title:"结构签名", summary:"用不对称廓形与结构分割表达克制的力量感。", keywords:["立体剪裁","不对称分割","克制力量"], palette:colors.length ? colors : ["雪白","炭黑"], moves:["建立不对称斜向分割", "用压胶线强化身体动势", "以微收侧缝改善穿着比例"] },
        { title:"故事暗纹", summary:"把重要经历变成近看才发现的面料纹理与工艺细节。", keywords:["叙事纹样","同色层次","低调纪念"], palette:colors.length ? colors : ["雾白","岩灰","深墨黑"], moves:["将故事转译为抽象暗纹", "用同色异材质建立层次", "把纪念符号藏入内衬或袖口"] },
        { title:"功能图腾", summary:"让功能结构、识别色与个人符号组成完整的运动视觉系统。", keywords:["机能模块","动态识别","个人图腾"], palette:colors.length ? colors : ["炭黑","冰蓝","反光银"], moves:["围绕功能区组织模块化色块", "用反光细节建立动态识别", "把专属符号发展为连续视觉系统"] },
      ]
    : /戒指|项链|手链|耳饰|珠宝/.test(productType)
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
  return seeds.map((concept, index) => ({
    id:`direction-${index + 1}`,
    title:concept.title,
    summary:concept.summary,
    keywords:concept.keywords,
    palette:concept.palette,
    designMoves:concept.moves,
    generationPrompt:`以“${concept.title}”为设计方向，将用户关于“${combinedPrompt}”的想法转化为${title}。${concept.moves.join("；")}。保留真实功能与产品结构，形成完整、鲜明、可生产的专业设计语言，避免简单换色和贴图。`,
  }));
}

function guideFallback(input = {}) {
  const prompt = String(input.prompt || "").trim();
  const userIdeas = [
    ...(Array.isArray(input.history)
      ? input.history.filter(item => item?.role === "user").map(item => String(item?.content || "").trim())
      : []),
    prompt,
  ].filter(Boolean);
  const combinedPrompt = userIdeas.join(" ");
  const title = input.title || "当前产品";
  const designer = designerProfile(input.productType);
  const colors = ["黑白", "白蓝", "冰蓝", "银色", "金色", "玫瑰金", "红色", "绿色", "大地色", "低饱和", "高对比"]
    .filter(color => combinedPrompt.includes(color));
  const personalization = ["名字", "缩写", "日期", "编号", "照片", "宠物", "故事", "纪念符号"]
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
  const hasFeeling = Boolean(style || colors.length);
  const hasMeaning = Boolean(useCase || personalization.length || combinedPrompt.length >= 28);
  const enoughDetail = userIdeas.length >= 2 || (hasFeeling && hasMeaning);
  const missingField = !useCase ? "use_case" : !hasFeeling ? "style" : "personalization";
  const lastIdea = userIdeas[userIdeas.length - 1] || "你的想法";
  const ideaSummary = lastIdea.length > 42 ? `${lastIdea.slice(0, 42)}…` : lastIdea;
  const nextQuestion = missingField === "use_case"
    ? "这件产品主要为谁而做，或者你希望在什么时刻使用它？"
    : missingField === "style"
      ? "如果把它当成一种气质，你希望它更温柔克制、轻松有趣，还是大胆有力量？"
      : "有没有一个名字、日期或只有你明白的符号，值得藏进设计里？";
  const concepts = fallbackDesignConcepts(input, combinedPrompt, colors);
  return {
    mode: "demo",
    status: enoughDetail ? "ready_to_generate" : "needs_clarification",
    reply: enoughDetail
      ? `我理解了：你想把“${ideaSummary}”变成一件真正属于你的「${title}」。我会保留实用结构，把故事和气质放进看得见的细节里。`
      : `我听见你最在意的是“${ideaSummary}”。先不急着谈专业参数，我们把它为什么重要说清楚，设计才会更像你。`,
    nextQuestion: enoughDetail ? "" : nextQuestion,
    missingFields: enoughDetail ? [] : [missingField],
    brief: {
      theme: ideaSummary,
      style: style || (enoughDetail ? "克制、耐看、有个人辨识度" : ""),
      colors,
      personalization,
      useCase,
      constraints: ["保留产品基础功能", "个性化细节需要可生产"],
      designElements: designer.elements,
    },
    concepts: enoughDetail ? concepts : [],
    generationPrompt: enoughDetail
      ? `将用户关于“${combinedPrompt}”的想法转化为${title}的个性化产品设计。保留产品品类、基础结构与真实使用功能；把情感含义转译为配色、材质、纹样和可生产细节；视觉克制、材质真实、主体完整、精品定制质感。`
      : "",
  };
}

export function extractResponseText(payload) {
  if (typeof payload?.output_text === "string") return payload.output_text;
  const chunks = [];
  for (const item of payload?.output || []) {
    for (const content of item?.content || []) {
      if (typeof content?.text === "string") chunks.push(content.text);
      if (typeof content?.output_text === "string") chunks.push(content.output_text);
    }
  }
  return chunks.join("\n").trim();
}

export function parseJsonObject(text) {
  const normalized = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = normalized.indexOf("{");
  const end = normalized.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI 未返回结构化引导结果");
  return JSON.parse(normalized.slice(start, end + 1));
}

export async function callStructuredLanguageModel({
  instruction,
  sourceImageUrl,
  maxOutputTokens = 2800,
  temperature = 0.35,
}) {
  if (!configured.language) return null;
  const content = [];
  const safeSourceImageUrl = safeRemoteImageUrl(sourceImageUrl);
  if (safeSourceImageUrl) {
    content.push({ type: "input_image", image_url: safeSourceImageUrl.toString() });
  }
  content.push({ type: "input_text", text: instruction });
  const response = await fetch(DOUBAO_RESPONSES_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${DOUBAO_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: DOUBAO_TEXT_MODEL,
      input: [{ role: "user", content }],
      thinking: { type: "disabled" },
      max_output_tokens: maxOutputTokens,
      temperature,
      store: false,
    }),
    signal: AbortSignal.timeout(AI_TEXT_TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error?.message || payload?.message || `Doubao language task failed (${response.status})`);
  }
  return {
    result: parseJsonObject(extractResponseText(payload)),
    responseId: payload?.id || undefined,
  };
}

function stringList(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === "string" && item.trim()).map(item => item.trim()).slice(0, 8) : [];
}

function normalizeDesignConcepts(value, fallbacks) {
  const normalized = Array.isArray(value) ? value.slice(0, 3).flatMap((concept, index) => {
    if (!concept || typeof concept !== "object") return [];
    const fallback = fallbacks[index] || fallbacks[0];
    const title = String(concept.title || "").trim();
    const summary = String(concept.summary || "").trim();
    if (!title || !summary) return [];
    const designMoves = stringList(concept.design_moves || concept.designMoves);
    return [{
      id:String(concept.id || `direction-${index + 1}`),
      title,
      summary,
      keywords:stringList(concept.keywords),
      palette:stringList(concept.palette),
      designMoves:designMoves.length ? designMoves : fallback.designMoves,
      generationPrompt:String(concept.generation_prompt || concept.generationPrompt || fallback.generationPrompt).trim(),
    }];
  }) : [];
  const usedIds = new Set(normalized.map(concept => concept.id));
  return [...normalized, ...fallbacks.filter(concept => !usedIds.has(concept.id))].slice(0, 3);
}

function normalizeGuideResult(result, input, responseId) {
  const fallback = guideFallback(input);
  const brief = result?.brief && typeof result.brief === "object" ? result.brief : {};
  const status = result?.status === "ready_to_generate" ? "ready_to_generate" : "needs_clarification";
  const designElements = stringList(brief.design_elements || brief.designElements);
  const concepts = normalizeDesignConcepts(result?.concepts, fallback.concepts);
  return {
    mode: "live",
    status,
    reply: String(result?.reply || fallback.reply).trim(),
    nextQuestion: status === "ready_to_generate" ? "" : String(result?.next_question || result?.nextQuestion || fallback.nextQuestion).trim(),
    missingFields: stringList(result?.missing_fields || result?.missingFields),
    brief: {
      theme: String(brief.theme || "").trim(),
      style: String(brief.style || "").trim(),
      colors: stringList(brief.colors),
      personalization: stringList(brief.personalization),
      useCase: String(brief.use_case || brief.useCase || "").trim(),
      constraints: stringList(brief.constraints),
      designElements: designElements.length ? designElements : fallback.brief.designElements,
    },
    concepts: status === "ready_to_generate" ? concepts : [],
    generationPrompt: status === "ready_to_generate" ? String(result?.generation_prompt || result?.generationPrompt || fallback.generationPrompt).trim() : "",
    responseId: responseId || undefined,
  };
}

export async function guideProductDesign(input = {}, userId = null) {
  await auditGenerationSafety(input, {
    requestId: crypto.randomUUID(),
    userId,
    requestType: "design_guide",
    stage: "intent",
  });
  if (!configured.language) return guideFallback(input);
  const designer = designerProfile(input.productType);
  const history = Array.isArray(input.history)
    ? input.history.slice(-10).map(item => `${item.role === "assistant" ? "AI" : "用户"}：${String(item.content || "").trim()}`).filter(Boolean).join("\n")
    : "";
  const instruction = `你是用户身边耐心、有审美、懂生产的个性化产品共创设计师。你的任务不是审问用户或输出设计报告，而是先理解这个想法为什么对用户重要，再把它逐步翻译成看得见、可修改、可生产的产品方向。

你的当前专业角色：${designer.role}
这个品类的专业工作重点：${designer.focus}

工作规则：
1. 每次先用一句自然的话复述你听到的真实意图、感受或故事，让用户确认“你理解我”，不要使用“已整理”“信息足够”“参数”等机械措辞。
2. 把用户的生活语言翻译为设计语言，写入 brief：theme 是核心表达，use_case 是为谁/何时使用，style 是希望呈现的气质，colors 和 personalization 是可见细节。
3. 只在缺少会明显改变成品方向的信息时追问；每轮最多问一个问题，不重复已回答内容。优先级依次为：为谁或使用场景、希望的感觉、专属符号/颜色。
4. 用户已经回答两轮，或已经表达“意义/场景”和“感觉/视觉偏好”时，应使用 ready_to_generate，不要让对话变成问卷。
5. 用户说“不知道”或表达模糊时，reply 要给出 2–3 个贴近其故事的可视化方向，next_question 让用户轻松选择。
6. brief.design_elements 必须给出 2–4 条针对当前品类的专业设计动作；不能只写“换颜色、加名字”，要体现结构、比例、材质、布局或工艺上的设计判断。
7. status 为 ready_to_generate 时必须输出恰好 3 个 concepts。三个概念要共享用户核心故事，但在结构方法、视觉语言或材质工艺上明显不同，不能只是换配色。每个概念包含名称、简述、3 个关键词、2–4 个配色、3 个专业设计动作，以及可独立生成图片的 generation_prompt。
8. 每个 concept.generation_prompt 必须把情感含义转译为具体的配色、材质、纹样、布局和至少三个有辨识度的设计细节，同时保留模板品类、基础结构与真实功能。方案应有鲜明个性和完整设计语言，避免普通电商款、简单换色或贴图感。
9. 回复使用简短、温暖、自然的中文，始终从“这件产品如何更像用户”出发，不替用户武断决定。
10. 只输出一个 JSON 对象，不要 Markdown，不要额外解释。

JSON 格式：
{"status":"needs_clarification|ready_to_generate","reply":"一句简洁总结","next_question":"缺失时只问一个问题，否则为空","missing_fields":[],"brief":{"theme":"","style":"","colors":[],"personalization":[],"use_case":"","constraints":[],"design_elements":[]},"concepts":[{"id":"direction-1","title":"4到8字名称","summary":"概念核心","keywords":[],"palette":[],"design_moves":[],"generation_prompt":"独立完整的生图提示"}],"generation_prompt":"三个概念的共同基础提示"}

当前模板：${input.title || "未命名模板"}
产品品类：${input.productType || "未指定"}
模板来源：${input.source || "平台模板"}
已选属性：${attributeText(input.attributes)}
历史对话：${history || "无"}
用户本轮输入：${String(input.prompt || "").trim() || "无"}`;
  try {
    const response = await callStructuredLanguageModel({
      instruction,
      sourceImageUrl: input.sourceImageUrl,
      maxOutputTokens: 2800,
      temperature: 0.45,
    });
    return normalizeGuideResult(response?.result, input, response?.responseId);
  } catch (error) {
    apiLogger.warn("generation_guide_fallback", {
      error: serializeError(error),
    });
    return guideFallback(input);
  }
}

async function callOpenAIImage({ prompt, images }) {
  if (!configured.openai) return null;
  let response;
  if (images.length) {
    const form = new FormData();
    form.set("model", OPENAI_IMAGE_MODEL);
    form.set("prompt", prompt);
    form.set("size", "1024x1536");
    form.set("quality", OPENAI_IMAGE_QUALITY);
    images.forEach((image, index) => form.append("image[]", new Blob([image.bytes], { type: image.type }), `${index}-${image.name}`));
    response = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(AI_IMAGE_TIMEOUT_MS),
    });
  } else {
    response = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: OPENAI_IMAGE_MODEL, prompt, size: "1024x1536", quality: OPENAI_IMAGE_QUALITY }),
      signal: AbortSignal.timeout(AI_IMAGE_TIMEOUT_MS),
    });
  }
  const payload = await response.json();
  const requestId = response.headers.get("x-request-id") || payload?.id || null;
  if (!response.ok) {
    throw Object.assign(
      new Error(payload?.error?.message || `AI 生成失败 (${response.status})`),
      {
        statusCode: response.status,
        providerRequestId: requestId,
      },
    );
  }
  const b64 = payload?.data?.[0]?.b64_json;
  if (!b64) {
    throw Object.assign(new Error("AI 未返回图片"), {
      providerRequestId: requestId,
    });
  }
  return {
    bytes: Buffer.from(b64, "base64"),
    contentType: "image/png",
    model: OPENAI_IMAGE_MODEL,
    provider: "openai",
    requestId,
  };
}

function imageDataUrl(image) {
  return `data:${image.type || "image/jpeg"};base64,${image.bytes.toString("base64")}`;
}

async function callDoubaoImage({ prompt, images }) {
  if (!configured.doubao) return null;
  const body = {
    model: DOUBAO_IMAGE_MODEL,
    prompt,
    response_format: "url",
    size: DOUBAO_IMAGE_SIZE,
    stream: false,
    watermark: DOUBAO_IMAGE_WATERMARK,
  };
  if (images.length === 1) body.image = imageDataUrl(images[0]);
  if (images.length > 1) body.image = images.map(imageDataUrl);

  const response = await fetch(DOUBAO_IMAGE_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${DOUBAO_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(AI_IMAGE_TIMEOUT_MS),
  });
  const responseText = await response.text();
  let payload;
  try {
    payload = JSON.parse(responseText);
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw Object.assign(
      new Error(payload?.error?.message || payload?.message || `Doubao image generation failed (${response.status})`),
      {
        statusCode: response.status,
        providerRequestId: response.headers.get("x-request-id")
          || payload?.request_id
          || payload?.id
          || null,
      },
    );
  }

  const item = payload?.data?.[0];
  const requestId = response.headers.get("x-request-id")
    || payload?.request_id
    || payload?.id
    || null;
  if (item?.b64_json) {
    return {
      bytes: Buffer.from(item.b64_json, "base64"),
      contentType: "image/jpeg",
      model: payload?.model || DOUBAO_IMAGE_MODEL,
      provider: "doubao",
      requestId,
    };
  }
  if (!item?.url || !/^https:\/\//i.test(item.url)) {
    throw Object.assign(
      new Error("Doubao image generation returned no usable image URL"),
      { providerRequestId: requestId },
    );
  }

  const imageResponse = await fetch(item.url);
  if (!imageResponse.ok) {
    throw Object.assign(
      new Error(`Unable to download generated image (${imageResponse.status})`),
      {
        statusCode: imageResponse.status,
        providerRequestId: requestId,
      },
    );
  }
  return {
    bytes: Buffer.from(await imageResponse.arrayBuffer()),
    contentType: imageResponse.headers.get("content-type") || "image/jpeg",
    model: payload?.model || DOUBAO_IMAGE_MODEL,
    provider: "doubao",
    requestId,
  };
}

async function callImageModel(input) {
  if (IMAGE_AI_PROVIDER === "doubao") return callDoubaoImage(input);
  if (IMAGE_AI_PROVIDER === "openai") return callOpenAIImage(input);
  throw new Error(`Unsupported image AI provider: ${IMAGE_AI_PROVIDER}`);
}

function imageFileInfo(contentType = "image/png") {
  const normalized = contentType.toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return { extension: "jpg", contentType: "image/jpeg" };
  if (normalized.includes("webp")) return { extension: "webp", contentType: "image/webp" };
  return { extension: "png", contentType: "image/png" };
}

function validateUploadedImage(bytes, contentType) {
  const isJpeg = contentType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = contentType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = contentType === "image/webp" && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  if (!isJpeg && !isPng && !isWebp) {
    throw Object.assign(new Error("图片内容与文件类型不匹配"), { statusCode: 400 });
  }
}

async function ensureProductAssetBucket() {
  const headers = { apikey:SUPABASE_SECRET_KEY, Authorization:`Bearer ${SUPABASE_SECRET_KEY}` };
  const current = await fetch(`${SUPABASE_URL}/storage/v1/bucket/${PRODUCT_ASSET_BUCKET}`, { headers });
  if (current.ok) return;
  if (current.status !== 404) throw new Error(`商品图片存储检查失败 (${current.status})`);

  const created = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: "POST",
    headers: { ...headers, "Content-Type":"application/json" },
    body: JSON.stringify({
      id: PRODUCT_ASSET_BUCKET,
      name: PRODUCT_ASSET_BUCKET,
      public: true,
      file_size_limit: 6 * 1024 * 1024,
      allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
    }),
  });
  if (!created.ok && created.status !== 409) throw new Error(`商品图片存储创建失败 (${created.status})`);
}

export async function storeProductImage({ dataBase64, contentType }, storeId) {
  const normalizedContentType = String(contentType || "").toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(normalizedContentType)) {
    throw Object.assign(new Error("仅支持 JPG、PNG 或 WebP 图片"), { statusCode: 400 });
  }
  if (!dataBase64 || !/^[a-z0-9+/]+={0,2}$/i.test(dataBase64)) {
    throw Object.assign(new Error("图片数据格式不正确"), { statusCode: 400 });
  }
  const bytes = Buffer.from(dataBase64, "base64");
  if (!bytes.length || bytes.length > 6 * 1024 * 1024) {
    throw Object.assign(new Error("商品图片不能超过 6 MB"), { statusCode: 413 });
  }
  validateUploadedImage(bytes, normalizedContentType);
  const file = imageFileInfo(normalizedContentType);
  const objectPath = `stores/${storeId}/products/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${file.extension}`;

  if (configured.database) {
    await ensureProductAssetBucket();
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${PRODUCT_ASSET_BUCKET}/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
        "Content-Type": file.contentType,
      },
      body: bytes,
    });
    if (!response.ok) throw new Error(`商品图片上传失败 (${response.status})`);
    return { path:objectPath, url:`${SUPABASE_URL}/storage/v1/object/public/${PRODUCT_ASSET_BUCKET}/${objectPath}` };
  }

  const localName = `product-${crypto.randomUUID()}.${file.extension}`;
  await mkdir(generatedDir, { recursive:true });
  await writeFile(path.join(generatedDir, localName), bytes);
  return { path:`generated/${localName}`, url:`/generated/${localName}` };
}

function redactedGenerationInput(input, kind) {
  const referenceImage = String(input.referenceImage || "");
  return {
    ...input,
    generationKind: kind,
    referenceImage: referenceImage.startsWith("data:")
      ? null
      : canonicalAssetReference(referenceImage),
    referenceImagePending: referenceImage.startsWith("data:"),
    sourceImageUrl: canonicalAssetReference(input.sourceImageUrl),
    productImageUrls: Array.isArray(input.productImageUrls)
      ? input.productImageUrls.map(canonicalAssetReference)
      : input.productImageUrls,
  };
}

async function prepareGenerationInput(input, kind, generationId, userId) {
  const prepared = redactedGenerationInput(input, kind);
  if (String(input.referenceImage || "").startsWith("data:")) {
    const reference = await resolveImage(input.referenceImage, userId);
    const storedReference = await storeGeneratedImage(
      reference.bytes,
      "references",
      `${generationId}-reference`,
      reference.type,
      userId,
    );
    prepared.referenceImage = storedReference.storedImageUrl;
    prepared.referenceImagePending = false;
  }
  return prepared;
}

async function executeImageGeneration(input, kind, userId, id, options = {}) {
  const projectId = input.projectId || input.project_id || null;
  await assertProjectOwner(projectId, userId);
  const images = [];
  const reference = await resolveOptionalImage(input.referenceImage, userId);
  if (reference) images.push(reference);
  const productImageUrls = kind === "scene" && Array.isArray(input.productImageUrls) && input.productImageUrls.length
    ? input.productImageUrls.slice(0, 4)
    : [input.sourceImageUrl];
  for (const imageUrl of productImageUrls) {
    const resolved = await resolveOptionalImage(imageUrl, userId);
    if (resolved) images.push(resolved);
  }
  const prompt = kind === "scene" ? scenePrompt(input) : productPrompt(input);
  if (configured.image) await options.onProviderCall?.();
  const generated = await callImageModel({ prompt, images });
  const mode = generated ? "live" : "demo";
  const storedAsset = generated
    ? await storeGeneratedImage(
        generated.bytes,
        kind === "scene" ? "scenes" : "products",
        id,
        generated.contentType,
        userId,
      )
    : await hydrateGeneratedAsset({
        imageUrl: canonicalAssetReference(
          input.referenceImage || input.sourceImageUrl,
        ),
      });
  return {
    id,
    projectId,
    prompt,
    mode,
    model: generated?.model || "demo-fallback",
    provider: generated?.provider || "demo",
    providerRequestId: generated?.requestId || null,
    storedAsset,
  };
}

function attachGenerationFailure(error, generationId) {
  const failure = error instanceof Error ? error : new Error("图片生成失败");
  failure.generationId = generationId;
  failure.retryable = isRetryableGenerationFailure(failure);
  failure.publicMessage = failure.retryable
    ? "图片生成服务暂时不可用，请稍后重试"
    : failure.message;
  if (failure.retryable && !failure.statusCode) failure.statusCode = 503;
  return failure;
}

function withInternalProviderRequestId(result, providerRequestId) {
  Object.defineProperty(result, "providerRequestId", {
    value: providerRequestId,
    enumerable: false,
  });
  return result;
}

async function processClaimedGeneration(input, kind, userId, id, costEvent) {
  try {
    const generated = await executeImageGeneration(
      input,
      kind,
      userId,
      id,
      {
        onProviderCall: () => markGenerationProviderInvoked(costEvent),
      },
    );
    const storedImageUrl = generated.storedAsset.storedImageUrl
      || canonicalAssetReference(generated.storedAsset.imageUrl);
    const latest = await getGenerationJob(id, userId);
    if (latest?.status === "cancel_requested") {
      await cancelRequestedGenerationJob(id, userId);
      return withInternalProviderRequestId({
        generationId: id,
        status: "cancelled",
        mode: generated.mode,
        provider: generated.provider,
      }, generated.providerRequestId);
    }
    await completeGenerationJob(id, userId, {
      mode: generated.mode,
      model: generated.model,
      prompt: generated.prompt,
      input,
      image_url: storedImageUrl,
    });
    await recordTrustedConversionEvent({
      eventName:"generation_succeeded",
      userId,
      sourceId:id,
      sourceType:"generation",
    }).catch(error => {
      workerLogger.warn("generation_conversion_funnel_persistence_failed", {
        error_code:error?.code || "unknown",
      });
    });
    const result = withInternalProviderRequestId({
      generationId: id,
      imageUrl: generated.storedAsset.imageUrl,
      imageExpiresAt: generated.storedAsset.imageExpiresAt,
      storedImageUrl,
      storageBucket: generated.storedAsset.storageBucket,
      storagePath: generated.storedAsset.storagePath,
      mode: generated.mode,
      provider: generated.provider,
      status: "completed",
    }, generated.providerRequestId);
    if (kind === "scene") {
      await persistRecord("display_scenes", "scenes", {
        id,
        user_id: userId,
        project_id: generated.projectId,
        status: "completed",
        mode: generated.mode,
        model: generated.model,
        prompt: generated.prompt,
        image_url: storedImageUrl,
        input,
        title: input.title || null,
        created_at: new Date().toISOString(),
      }).catch(error => {
        workerLogger.error("display_scene_persistence_failed", {
          generation_id: id,
          error: serializeError(error, {
            includeStack: shouldIncludeErrorStack(),
          }),
        });
      });
    }
    return result;
  } catch (error) {
    const latest = await getGenerationJob(id, userId).catch(() => null);
    if (latest?.status === "cancel_requested") {
      await cancelRequestedGenerationJob(id, userId).catch(() => undefined);
      return {
        generationId: id,
        status: "cancelled",
        mode: latest.mode,
      };
    }
    if (latest?.status === "cancelled") {
      return {
        generationId: id,
        status: "cancelled",
        mode: latest.mode,
      };
    }
    await failGenerationJob(id, userId, error).catch(() => undefined);
    throw attachGenerationFailure(error, id);
  }
}

async function enqueueGenerationAsset(input, kind, userId, options = {}) {
  const id = options.generationId || crypto.randomUUID();
  const preparedSafety=await prepareGenerationSafety(input, {
    requestId: id,
    userId,
    requestType: `${kind}_generation`,
    stage: "preflight",
  });
  const atomicSafety=atomicGenerationSafetyPayload(preparedSafety);
  let quotedBudget=null;
  if (!configured.database) {
    // Local persistence is not transactional. Validate the budget before
    // writing a safety event so a failed quote cannot leave orphan evidence.
    quotedBudget=await getGenerationBudget(userId, kind);
  }
  if (configured.database) {
    const replay=await getGenerationAdmissionReplay(id,userId,"preflight",atomicSafety);
    if (replay) return publicGenerationJob(replay);
    if (preparedSafety.shouldReject) await persistPreparedGenerationSafety(preparedSafety);
  } else {
    await persistPreparedGenerationSafety(preparedSafety);
  }
  if (!quotedBudget) quotedBudget=await getGenerationBudget(userId, kind);
  const billableInput = {
    ...input,
    billingPriceVersion: input.billingPriceVersion || quotedBudget.priceVersion,
  };
  const prompt = kind === "scene"
    ? scenePrompt(billableInput)
    : productPrompt(billableInput);
  await admitQueuedGenerationJob({
    id,
    user_id: userId,
    project_id: billableInput.projectId || billableInput.project_id || null,
    provider: IMAGE_AI_PROVIDER,
    mode: configured.image ? "live" : "demo",
    model: IMAGE_AI_PROVIDER === "doubao" ? DOUBAO_IMAGE_MODEL : OPENAI_IMAGE_MODEL,
    prompt,
    input: redactedGenerationInput(billableInput, kind),
    created_at: new Date().toISOString(),
  },atomicSafety);
  if (
    billableInput.templateId
    && billableInput.title
    && billableInput.productType
  ) {
    await recordCreativeTemplateUsage(userId, {
      templateKey: billableInput.templateId,
      templateTitle: billableInput.title,
      productType: billableInput.productType,
      sourceType: billableInput.sourceType || billableInput.source || "创作模板",
      previewUrl: billableInput.sourceImageUrl,
    }).catch(error => {
      apiLogger.warn("generation_template_usage_not_recorded", {
        generation_id: id,
        error: serializeError(error),
      });
    });
  }
  try {
    const prepared = await prepareGenerationInput(
      billableInput,
      kind,
      id,
      userId,
    );
    const queued = await updateQueuedGenerationJob(id, userId, {
      input: prepared,
      prompt: kind === "scene" ? scenePrompt(prepared) : productPrompt(prepared),
    });
    return publicGenerationJob(queued);
  } catch (error) {
    await failGenerationJob(id, userId, error).catch(() => undefined);
    await settleGenerationCredits({
      generationId: id,
      attemptCount: 1,
      providerInvoked: false,
      finalStatus: "failed",
    }).catch(settlementError => {
      apiLogger.error("generation_credit_release_failed", {
        generation_id: id,
        error: serializeError(settlementError, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
    });
    throw attachGenerationFailure(error, id);
  }
}

export function enqueueProductGeneration(input, userId, options = {}) {
  return enqueueGenerationAsset(input, "product", userId, options);
}

export function enqueueSceneGeneration(input, userId, options = {}) {
  return enqueueGenerationAsset(input, "scene", userId, options);
}

export async function processQueuedGenerationAsset(job) {
  if (!job || job.status !== "processing" || !job.user_id) {
    throw Object.assign(new Error("生成任务尚未被 Worker 认领"), {
      statusCode: 409,
    });
  }
  const kind = job.input?.generationKind;
  if (!["product", "scene"].includes(kind)) {
    throw Object.assign(new Error("Worker 收到不支持的生成任务类型"), {
      statusCode: 422,
    });
  }
  await auditGenerationSafety(job.input, {
    requestId: job.id,
    userId: job.user_id,
    requestType: `${kind}_worker`,
    stage: "worker",
  });
  const costEvent = await startGenerationCostEvent(job);
  try {
    const result = await processClaimedGeneration(
      job.input,
      kind,
      job.user_id,
      job.id,
      costEvent,
    );
    await finishGenerationCostEvent(
      costEvent,
      result.status === "cancelled" ? "cancelled" : "completed",
      { providerRequestId: result.providerRequestId },
    ).catch(error => {
      workerLogger.error("generation_cost_finalization_failed", {
        generation_id: job.id,
        cost_event_id: costEvent.id,
        error: serializeError(error, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
    });
    await settleGenerationCredits({
      generationId: job.id,
      attemptCount: Number(job.attempt_count),
      providerInvoked: Boolean(costEvent.provider_invoked),
      finalStatus: result.status === "cancelled" ? "cancelled" : "completed",
    }).catch(error => {
      workerLogger.error("generation_credit_settlement_failed", {
        generation_id: job.id,
        error: serializeError(error, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
    });
    return result;
  } catch (error) {
    const timedOut = error?.name === "TimeoutError"
      || [408, 504].includes(Number(error?.statusCode));
    await finishGenerationCostEvent(
      costEvent,
      timedOut ? "timeout" : "failed",
      {
        providerRequestId: error?.providerRequestId,
        errorCode: error?.code || error?.name,
      },
    ).catch(auditError => {
      workerLogger.error("generation_cost_finalization_failed", {
        generation_id: job.id,
        cost_event_id: costEvent.id,
        error: serializeError(auditError, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
    });
    await settleGenerationCredits({
      generationId: job.id,
      attemptCount: Number(job.attempt_count),
      providerInvoked: Boolean(costEvent.provider_invoked),
      finalStatus: timedOut ? "timeout" : "failed",
    }).catch(settlementError => {
      workerLogger.error("generation_credit_settlement_failed", {
        generation_id: job.id,
        error: serializeError(settlementError, {
          includeStack: shouldIncludeErrorStack(),
        }),
      });
    });
    throw error;
  }
}

export async function generateAsset(input, kind, userId, options = {}) {
  if (!["product", "scene"].includes(kind)) {
    throw Object.assign(new Error("不支持的生成任务类型"), {
      statusCode: 400,
    });
  }
  return enqueueGenerationAsset(input, kind, userId, options);
}

export async function retryGenerationAsset(
  generationId,
  userId,
  expectedPriceVersion,
) {
  const job = await getGenerationJob(generationId, userId);
  if (!job) {
    throw Object.assign(new Error("生成任务不存在或无权访问"), {
      statusCode: 404,
    });
  }
  const preparedSafety=await prepareGenerationSafety(job.input, {
    requestId: generationId,
    userId,
    requestType: "product_retry",
    stage: "retry",
  });
  const atomicSafety=atomicGenerationSafetyPayload(preparedSafety);
  if (configured.database) {
    const replay=await getGenerationAdmissionReplay(generationId,userId,"retry",atomicSafety);
    if (replay) return publicGenerationJob(replay);
  }
  if (job.status !== "failed" || job.input?.generationKind !== "product" || job.input?.retryable === false) {
    throw Object.assign(new Error("当前生成任务不能重试"), {
      statusCode: 409,
    });
  }
  if (configured.database) {
    if (preparedSafety.shouldReject) await persistPreparedGenerationSafety(preparedSafety);
  } else {
    await persistPreparedGenerationSafety(preparedSafety);
  }
  const queued = await admitRetryGenerationJob(
    generationId,
    userId,
    expectedPriceVersion,
    atomicSafety,
  );
  return publicGenerationJob(queued);
}

export async function getGenerationAssetStatus(generationId, userId) {
  const job = await getGenerationJob(generationId, userId);
  if (!job) {
    throw Object.assign(new Error("生成任务不存在或无权访问"), {
      statusCode: 404,
    });
  }
  const result = publicGenerationJob(job);
  if (!result.imageUrl) return result;
  const hydrated = await hydrateGeneratedAsset({ imageUrl: result.imageUrl });
  return {
    ...result,
    imageUrl: hydrated.imageUrl,
    imageExpiresAt: hydrated.imageExpiresAt,
  };
}

export async function cancelGenerationAsset(generationId, userId) {
  const job = await requestGenerationCancellation(generationId, userId);
  return publicGenerationJob(job);
}
