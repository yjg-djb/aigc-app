import crypto from "node:crypto";
import { configured } from "../config.mjs";
import {
  readLocalDb,
  supabaseRequest,
  upsertRecord,
} from "../repositories/data.mjs";
import {
  callStructuredLanguageModel,
  enqueueProductGeneration,
  getGenerationAssetStatus,
  processQueuedGenerationAsset,
  retryGenerationAsset,
} from "./generation.mjs";
import {
  getGenerationJob,
  requestGenerationCancellation,
} from "./generation-jobs.mjs";
import {
  hydrateFinalDesign,
  hydrateGeneratedAsset,
} from "./asset-storage.mjs";
import {
  auditGenerationSafety,
} from "./generation-safety.mjs";
import {
  apiLogger,
  serializeError,
} from "../observability.mjs";

const ephemeralSessions = new Map();
let warnedAboutMissingSchema = false;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function requireDesignGenerationIdempotencyKey(value) {
  const key = String(value || "").trim().toLowerCase();
  if (UUID_PATTERN.test(key)) return key;
  throw Object.assign(
    new Error("生成请求标识无效，请刷新创作页后重试"),
    {
      statusCode:400,
      code:"DESIGN_GENERATION_IDEMPOTENCY_KEY_INVALID",
      expose:true,
    },
  );
}

const uniqueStrings = values => Array.from(new Set(
  (Array.isArray(values) ? values : [])
    .filter(value => typeof value === "string" && value.trim())
    .map(value => value.trim()),
));

const stringList = (value, limit = 8) => uniqueStrings(value).slice(0, limit);

const isSkiApparel = productType => /滑雪服|滑雪裤|雪服/.test(productType);
const isApparel = productType => /服装|滑雪服|滑雪裤|T恤|长袖|裤|裙|睡衣|外套|冲锋衣/.test(productType);
const isJewelry = productType => /戒指|项链|手链|耳饰|吊坠|珠宝/.test(productType);

function isMissingDesignSchema(error) {
  return /product_templates|manufacturing_profiles|design_sessions|schema cache|does not exist/i
    .test(String(error?.message || ""));
}

function warnMissingSchemaOnce() {
  if (warnedAboutMissingSchema) return;
  warnedAboutMissingSchema = true;
  apiLogger.warn("design_schema_fallback_enabled", {
    storage_mode: "process_memory",
  });
}

function allowDevelopmentSchemaFallback(error) {
  if (process.env.NODE_ENV === "production") {
    throw Object.assign(
      new Error("产品设计数据迁移尚未应用，生产环境已拒绝临时内存降级"),
      { statusCode: 503, cause: error },
    );
  }
  warnMissingSchemaOnce();
}

function boundary(key, label, value, options) {
  return {
    key,
    label,
    ...(value ? { value } : {}),
    ...(options?.length ? { options } : {}),
  };
}

function templateFallback(input = {}) {
  const productType = String(input.productType || "产品");
  const selectedAttributes = input.attributes && typeof input.attributes === "object"
    ? input.attributes
    : {};
  const material = String(selectedAttributes.material || "");
  const size = String(selectedAttributes.size || "");
  const color = String(selectedAttributes.color || "");
  const templateKey = String(input.templateId || input.templateKey || `type:${productType}`);
  const common = {
    id: undefined,
    templateKey,
    title: String(input.title || "当前产品模板"),
    category: productType,
    source: "platform_default",
    storeId: undefined,
    productId: input.productId || undefined,
  };

  if (isSkiApparel(productType)) {
    return {
      ...common,
      baseModel: "防水运动服装基础版型",
      fixedAttributes: [
        boundary("silhouette", "基础版型", "保留现有运动版型"),
        boundary("waterproof_structure", "防水结构", "保留压胶与防雪结构"),
        boundary("shell_material", "面料类型", material || "三层防水复合面料"),
        boundary("functional_structure", "功能结构", "保留透气、安全与活动功能区"),
        boundary("size_system", "尺寸体系", size || "S / M / L / XL"),
      ],
      editableAttributes: [
        boundary("color", "颜色", undefined, uniqueStrings([color, "炭黑", "雪白", "冰蓝", "信号橙"])),
        boundary("pattern", "图案", undefined, ["几何切面", "低对比暗纹", "动态线条"]),
        boundary("logo", "LOGO", undefined, ["胸前", "上臂", "后领"]),
        boundary("local_visual", "局部视觉元素", undefined, ["胸前", "袖口", "后背", "下摆"]),
        boundary("decoration", "装饰细节", undefined, ["反光条", "织唛", "刺绣章"]),
      ],
      manufacturingRules: {
        allowedProcesses: ["数码印花", "激光切割", "刺绣", "反光热贴"],
        forbiddenChanges: ["改变整体版型", "改变核心结构", "取消防水结构", "遮挡安全功能区"],
        requiredMaterials: uniqueStrings([material, "三层防水复合面料"]),
        qualityChecks: ["图案避开压胶线", "装饰不得遮挡透气与安全结构"],
      },
    };
  }

  if (isApparel(productType)) {
    return {
      ...common,
      baseModel: "标准服装基础版型",
      fixedAttributes: [
        boundary("silhouette", "基础版型", "保留现有廓形与结构线"),
        boundary("construction", "功能结构", "保留开合、口袋与穿着结构"),
        boundary("size_system", "尺寸体系", size || "标准尺码体系"),
      ],
      editableAttributes: [
        boundary("color", "颜色", undefined, uniqueStrings([color])),
        boundary("pattern", "图案", undefined, ["定位印花", "满版纹样", "同色暗纹"]),
        boundary("local_visual", "局部视觉元素", undefined, ["胸前", "袖口", "后背", "下摆"]),
        boundary("decoration", "装饰细节", undefined, ["刺绣", "织唛", "热贴"]),
      ],
      manufacturingRules: {
        allowedProcesses: ["数码印花", "刺绣", "热转印", "激光切割"],
        forbiddenChanges: ["改变整体版型", "改变核心结构", "改变尺码体系"],
        requiredMaterials: uniqueStrings([material]),
        qualityChecks: ["印花不跨越关键接缝", "装饰不影响穿着活动"],
      },
    };
  }

  if (isJewelry(productType)) {
    return {
      ...common,
      baseModel: "标准珠宝佩戴结构",
      fixedAttributes: [
        boundary("wearing_structure", "佩戴结构", "保留基础受力与佩戴结构"),
        boundary("material_safety", "材料标准", material || "饰品级安全材料"),
        boundary("size_system", "尺寸体系", size || "标准珠宝尺寸"),
      ],
      editableAttributes: [
        boundary("color", "金属色", undefined, uniqueStrings([color])),
        boundary("surface", "表面纹理", undefined, ["镜面", "拉丝", "喷砂"]),
        boundary("engraving", "刻字", undefined, ["名字", "日期", "编号", "抽象符号"]),
        boundary("local_visual", "局部造型", undefined, ["正面", "内圈", "吊牌", "背面"]),
      ],
      manufacturingRules: {
        allowedProcesses: ["激光刻字", "精密铸造", "珐琅", "表面拉丝"],
        forbiddenChanges: ["破坏佩戴受力结构", "使用未认证接触材料", "超出模具基础尺寸"],
        requiredMaterials: uniqueStrings([material]),
        qualityChecks: ["边缘圆滑无锐角", "刻字深度符合材料限制"],
      },
    };
  }

  return {
    ...common,
    baseModel: "标准工业产品基础结构",
    fixedAttributes: [
      boundary("core_structure", "核心结构", "保留现有安全与功能结构"),
      boundary("fit", "适配体系", size || "保留现有适配范围"),
      boundary("material", "基础材料", material || "原模板材料"),
    ],
    editableAttributes: [
      boundary("color", "颜色", undefined, uniqueStrings([color])),
      boundary("pattern", "图案", undefined, ["定位图形", "连续纹样", "编号系统"]),
      boundary("logo", "标识", undefined, ["正面", "侧面", "背面"]),
      boundary("decoration", "装饰细节", undefined, ["铭牌", "贴花", "激光刻字"]),
    ],
    manufacturingRules: {
      allowedProcesses: ["UV数码印刷", "激光刻字", "贴花", "局部喷涂"],
      forbiddenChanges: ["改变核心结构", "改变安全结构", "改变适配尺寸"],
      requiredMaterials: uniqueStrings([material]),
      qualityChecks: ["视觉元素避开操作区", "装饰不干扰安全与装配"],
    },
  };
}

function normalizeBoundaryList(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const key = String(item.key || "").trim();
    const label = String(item.label || "").trim();
    if (!key || !label) return [];
    return [{
      key,
      label,
      ...(item.value ? { value: String(item.value) } : {}),
      ...(Array.isArray(item.options) ? { options: stringList(item.options, 20) } : {}),
    }];
  });
}

function normalizeRules(value = {}) {
  return {
    allowedProcesses: stringList(value.allowed_processes || value.allowedProcesses, 20),
    forbiddenChanges: stringList(value.forbidden_changes || value.forbiddenChanges, 20),
    requiredMaterials: stringList(value.required_materials || value.requiredMaterials, 20),
    qualityChecks: stringList(value.quality_checks || value.qualityChecks, 20),
  };
}

function normalizeTemplateRow(row) {
  return {
    id: row.id,
    templateKey: row.template_key,
    title: row.title,
    category: row.category,
    baseModel: row.base_model,
    fixedAttributes: normalizeBoundaryList(row.fixed_attributes),
    editableAttributes: normalizeBoundaryList(row.editable_attributes),
    manufacturingRules: normalizeRules(row.manufacturing_rules),
    source: "database",
    storeId: row.store_id || undefined,
    productId: row.product_id || undefined,
  };
}

async function resolveTemplate(input) {
  if (!configured.database) return templateFallback(input);
  const templateKey = String(input.templateId || input.templateKey || "");
  const productId = String(input.productId || "");
  const category = String(input.productType || "");
  const selectors = [
    templateKey ? `template_key=eq.${encodeURIComponent(templateKey)}` : "",
    /^[0-9a-f-]{36}$/i.test(productId) ? `product_id=eq.${encodeURIComponent(productId)}` : "",
    category ? `category=eq.${encodeURIComponent(category)}` : "",
  ].filter(Boolean);
  try {
    for (const selector of selectors) {
      const rows = await supabaseRequest("product_templates", {
        query: `?select=*&${selector}&status=eq.active&order=version.desc&limit=1`,
      });
      if (rows?.[0]) return normalizeTemplateRow(rows[0]);
    }
  } catch (error) {
    if (!isMissingDesignSchema(error)) throw error;
    allowDevelopmentSchemaFallback(error);
  }
  return templateFallback(input);
}

function defaultManufacturingProfile(template) {
  return {
    id: undefined,
    shopId: undefined,
    equipment: template.manufacturingRules.allowedProcesses.map(process => `${process}设备`),
    materials: template.manufacturingRules.requiredMaterials,
    process: template.manufacturingRules.allowedProcesses,
    limitations: template.manufacturingRules.forbiddenChanges,
    source: "platform_default",
  };
}

function missingManufacturingProfile(template) {
  return {
    id: undefined,
    shopId: template.storeId,
    equipment: [],
    materials: [],
    process: [],
    limitations: ["店铺制造能力档案尚未启用"],
    source: "missing",
  };
}

async function resolveManufacturingProfile(template) {
  if (!configured.database || !template.storeId) return defaultManufacturingProfile(template);
  try {
    const rows = await supabaseRequest("manufacturing_profiles", {
      query: `?select=*&shop_id=eq.${encodeURIComponent(template.storeId)}&status=eq.active&limit=1`,
    });
    const profile = rows?.[0];
    if (!profile) return missingManufacturingProfile(template);
    return {
      id: profile.id,
      shopId: profile.shop_id,
      equipment: stringList(profile.equipment, 30),
      materials: stringList(profile.materials, 30),
      process: stringList(profile.process, 30),
      limitations: stringList(profile.limitations, 30),
      source: "merchant",
    };
  } catch (error) {
    if (!isMissingDesignSchema(error)) throw error;
    allowDevelopmentSchemaFallback(error);
    return defaultManufacturingProfile(template);
  }
}

function sessionTemplate(session) {
  return session.template_snapshot?.template || {};
}

function sessionManufacturingProfile(session) {
  return session.template_snapshot?.manufacturingProfile || {};
}

export function designVersionHistory(finalDesign = {}) {
  const versions = Array.isArray(finalDesign?.versions)
    ? finalDesign.versions.filter(version => version?.generationId && version?.imageUrl)
    : [];
  if (versions.length || !finalDesign?.generationId || !finalDesign?.imageUrl) return versions;
  return [{
    generationId: finalDesign.generationId,
    imageUrl: finalDesign.imageUrl,
    mode: finalDesign.mode,
    provider: finalDesign.provider,
    strategyId: finalDesign.strategyId,
    strategyTitle: finalDesign.strategyTitle,
    manufacturingValidation: finalDesign.manufacturingValidation,
    applicationStatus: finalDesign.appliedGenerationId === finalDesign.generationId ? "applied" : "candidate",
    createdAt: finalDesign.createdAt || finalDesign.completedAt,
  }];
}

export function resetAppliedDesignState(session, resetAt = new Date().toISOString()) {
  const versions = designVersionHistory(session.final_design).map(version => ({
    ...version,
    applicationStatus: version.applicationStatus === "applied"
      ? "candidate"
      : version.applicationStatus,
  }));
  return {
    ...session,
    final_design: {
      versions,
      appliedGenerationId: null,
      appliedAt: null,
      resetAt,
    },
    manufacturing_validation: null,
    current_stage: "strategy_generation",
    status: "active",
    completed_at: null,
  };
}

function appendDesignVersion(finalDesign, version) {
  return [
    ...designVersionHistory(finalDesign).filter(item => item.generationId !== version.generationId),
    version,
  ].slice(-12);
}

async function saveSession(session) {
  const next = { ...session, updated_at: new Date().toISOString() };
  ephemeralSessions.set(next.id, next);
  try {
    await upsertRecord("design_sessions", "designSessions", next);
  } catch (error) {
    if (!configured.database || !isMissingDesignSchema(error)) throw error;
    allowDevelopmentSchemaFallback(error);
  }
  return next;
}

async function loadSession(sessionId, userId) {
  const cached = ephemeralSessions.get(sessionId);
  if (configured.database) {
    try {
      const rows = await supabaseRequest("design_sessions", {
        query: `?select=*&id=eq.${encodeURIComponent(sessionId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
      });
      if (rows?.[0]) {
        ephemeralSessions.set(rows[0].id, rows[0]);
        return rows[0];
      }
    } catch (error) {
      if (!isMissingDesignSchema(error)) throw error;
      allowDevelopmentSchemaFallback(error);
    }
  } else {
    const db = await readLocalDb();
    const local = db.designSessions.find(item => item.id === sessionId && item.user_id === userId);
    if (local) {
      ephemeralSessions.set(local.id, local);
      return local;
    }
  }
  if (cached?.user_id === userId) return cached;
  throw Object.assign(new Error("设计会话不存在或无权访问"), { statusCode: 404 });
}

function publicContext(session) {
  return {
    sessionId: session.id,
    currentStage: session.current_stage,
    status: session.status,
    template: sessionTemplate(session),
    manufacturingProfile: sessionManufacturingProfile(session),
  };
}

export async function createDesignSession(input, userId) {
  const template = await resolveTemplate(input);
  const manufacturingProfile = await resolveManufacturingProfile(template);
  const now = new Date().toISOString();
  const session = {
    id: crypto.randomUUID(),
    user_id: userId,
    template_id: template.id || null,
    manufacturing_profile_id: manufacturingProfile.id || null,
    input: {
      templateId: String(input.templateId || ""),
      title: String(input.title || template.title),
      productType: String(input.productType || template.category),
      source: String(input.source || ""),
      sourceImageUrl: String(input.sourceImageUrl || ""),
      productId: input.productId || null,
      storeId: input.storeId || null,
      attributes: input.attributes && typeof input.attributes === "object" ? input.attributes : {},
    },
    template_snapshot: { template, manufacturingProfile },
    design_intent: {},
    template_match: {},
    ai_strategy: [],
    final_design: {},
    manufacturing_validation: {},
    current_stage: "template_analysis",
    status: "active",
    created_at: now,
    updated_at: now,
    completed_at: null,
  };
  const saved = await saveSession(session);
  return { ...publicContext(saved), persistence: configured.database && template.source === "database" ? "database" : "fallback" };
}

export async function previewDesignContext(input) {
  const template = await resolveTemplate(input);
  const manufacturingProfile = await resolveManufacturingProfile(template);
  return {
    template,
    manufacturingProfile,
    persistence: configured.database && template.source === "database" ? "database" : "fallback",
  };
}

function fallbackIntent(prompt) {
  const normalized = String(prompt || "").trim();
  const styles = ["未来科技", "赛博", "极简", "机能", "复古", "街头", "自然", "浪漫"]
    .filter(style => normalized.includes(style.replace("未来", "")) || normalized.includes(style));
  const colors = ["黑色", "炭黑", "白色", "银色", "冰蓝", "红色", "绿色", "橙色", "紫色"]
    .filter(color => normalized.includes(color.replace("色", "")));
  if (!colors.length && /未来|科技|赛博/.test(normalized)) colors.push("炭黑", "银色");
  const emotion = /高级|克制|质感/.test(normalized)
    ? "高级克制"
    : /力量|酷|赛博|未来/.test(normalized)
      ? "先锋力量"
      : /温柔|浪漫/.test(normalized)
        ? "温柔细腻"
        : "鲜明且耐看";
  const usage = /滑雪|雪场|户外/.test(normalized)
    ? "城市户外与滑雪场景"
    : /通勤|日常/.test(normalized)
      ? "日常通勤"
      : /礼物|送给/.test(normalized)
        ? "纪念与赠礼"
        : "日常使用与展示";
  const requestedChanges = uniqueStrings([
    /颜色|配色|黑|白|银|蓝|红|绿|橙|紫/.test(normalized) ? "调整颜色" : "",
    /图案|纹样|视觉|科技|未来|赛博/.test(normalized) ? "调整图案与视觉语言" : "",
    /logo|LOGO|标识|名字|编号/.test(normalized) ? "增加个性标识" : "",
    /版型|廓形/.test(normalized) ? "改变整体版型" : "",
    /结构|防水|口袋|拉链/.test(normalized) ? "改变核心结构" : "",
  ]);
  return {
    style: styles.join("、") || (/未来|科技/.test(normalized) ? "未来科技" : "现代个性化"),
    colors,
    emotion,
    usage,
    keywords: uniqueStrings([...styles, ...colors, emotion]).slice(0, 6),
    requestedChanges,
    summary: normalized || "基于当前模板进行个性化设计",
  };
}

function normalizeIntent(value, fallback) {
  if (!value || typeof value !== "object") return fallback;
  return {
    style: String(value.style || fallback.style).trim(),
    colors: stringList(value.colors, 6),
    emotion: String(value.emotion || fallback.emotion).trim(),
    usage: String(value.usage || fallback.usage).trim(),
    keywords: stringList(value.keywords, 8),
    requestedChanges: stringList(value.requested_changes || value.requestedChanges, 8),
    summary: String(value.summary || fallback.summary).trim(),
  };
}

export async function analyzeDesignIntent(sessionId, input, userId) {
  const session = await loadSession(sessionId, userId);
  const prompt = String(input.prompt || "").trim();
  if (!prompt) throw Object.assign(new Error("请先描述设计需求"), { statusCode: 400 });
  if (prompt.length > 2_000) {
    throw Object.assign(new Error("设计需求不能超过 2000 个字符"), { statusCode: 400 });
  }
  await auditGenerationSafety({
    prompt,
    history: input.history,
    productType: session.input.productType,
  }, {
    requestId: session.id,
    userId,
    requestType: "design_intent",
    stage: "intent",
  });
  const template = sessionTemplate(session);
  const fallback = fallbackIntent(prompt);
  let intent = fallback;
  let mode = "demo";

  if (configured.language) {
    const instruction = `你是产品设计团队的 Design Intent Analyzer。只分析用户真正想要的风格、配色、情绪、用途和要求，不提出设计方案。

当前产品：${template.title}
品类：${template.category}
固定边界：${template.fixedAttributes.map(item => item.label).join("、")}
可编辑范围：${template.editableAttributes.map(item => item.label).join("、")}
历史对话：${Array.isArray(input.history) ? input.history.slice(-8).map(item => `${item.role}:${item.content}`).join("\n") : "无"}
本轮需求：${prompt}

只输出 JSON：
{"style":"","colors":[],"emotion":"","usage":"","keywords":[],"requested_changes":[],"summary":""}`;
    try {
      const response = await callStructuredLanguageModel({
        instruction,
        sourceImageUrl: session.input.sourceImageUrl,
        maxOutputTokens: 900,
        temperature: 0.2,
      });
      intent = normalizeIntent(response?.result, fallback);
      mode = "live";
    } catch (error) {
      apiLogger.warn("design_intent_analyzer_fallback", {
        error: serializeError(error),
      });
    }
  }

  const saved = await saveSession({
    ...session,
    input: {
      ...session.input,
      prompt,
      attributes: input.attributes && typeof input.attributes === "object"
        ? input.attributes
        : session.input.attributes,
    },
    design_intent: intent,
    current_stage: "template_matching",
  });
  return {
    ...publicContext(saved),
    mode,
    intent,
    needsClarification: false,
    nextQuestion: "",
  };
}

function matchTemplate(intent, template) {
  const unsupported = intent.requestedChanges.filter(change =>
    template.manufacturingRules.forbiddenChanges.some(rule =>
      change.includes(rule.replace(/改变|取消/, ""))
      || rule.includes(change.replace("改变", "")),
    ),
  );
  const supported = intent.requestedChanges.filter(change => !unsupported.includes(change));
  if (!supported.length) {
    supported.push(...template.editableAttributes.slice(0, 3).map(item => `可调整${item.label}`));
  }
  return {
    feasible: unsupported.length === 0,
    supported,
    unsupported,
    appliedConstraints: [
      ...template.fixedAttributes.slice(0, 4).map(item => `保留${item.label}`),
      ...template.manufacturingRules.qualityChecks,
    ],
  };
}

function matchesRestrictedMove(move, rule) {
  const moveText = String(move || "");
  if (/保留|不改变|不取消|不破坏|避开/.test(moveText)) return false;
  if (!/改变|取消|破坏|移除|删除|重构|改造|替换|扩大|缩小|拆除|增加|新增|使用/.test(moveText)) {
    return false;
  }
  const simplify = value => String(value || "")
    .replace(/不可|不得|禁止|不能|改变|取消|破坏|移除|删除|重构|改造|替换|扩大|缩小|拆除|增加|新增|使用|整体|核心/g, "")
    .trim();
  const normalizedMove = simplify(moveText);
  const normalizedRule = simplify(rule);
  return Boolean(
    normalizedMove
    && normalizedRule
    && (
      normalizedMove.includes(normalizedRule)
      || normalizedRule.includes(normalizedMove)
    )
  );
}

function validateStrategy(
  designMoves,
  processes,
  template,
  profile,
  materialSuggestions = [],
  source = "rules",
) {
  const unsupportedProcesses = processes.filter(process => !profile.process.includes(process));
  const unsupportedMaterials = materialSuggestions
    .filter(material => !profile.materials.includes(material));
  const forbiddenMoves = designMoves.filter(move =>
    template.manufacturingRules.forbiddenChanges.some(rule =>
      matchesRestrictedMove(move, rule),
    ),
  );
  const profileForbiddenMoves = designMoves.filter(move =>
    profile.limitations.some(rule => matchesRestrictedMove(move, rule)),
  );
  const risks = uniqueStrings([
    ...(profile.source === "missing" ? ["店铺尚未启用制造能力档案，无法确认量产可行性"] : []),
    ...unsupportedProcesses.map(process => `店铺工艺档案未声明支持：${process}`),
    ...unsupportedMaterials.map(material => `店铺材料档案未声明支持：${material}`),
    ...forbiddenMoves.map(move => `设计动作触碰固定边界：${move}`),
    ...profileForbiddenMoves.map(move => `设计动作触碰店铺生产限制：${move}`),
  ]);
  return {
    producible: risks.length === 0,
    confidence: profile.source === "missing"
      ? "low"
      : profile.source === "merchant" && risks.length === 0
        ? "high"
        : "medium",
    passedChecks: [
      "未改变模板基础品类",
      "保留固定功能与结构",
      ...processes.filter(process => profile.process.includes(process)).map(process => `已匹配${process}`),
    ],
    risks,
    requiredActions: profile.source === "merchant"
      ? []
      : profile.source === "missing"
        ? ["请店铺先维护并启用制造能力档案"]
        : ["量产前由商家确认材料库存、色差与最小起订量"],
    source,
  };
}

function fallbackStrategies(intent, template, profile) {
  const skiSeeds = [
    {
      title: "Urban Future",
      summary: "以城市夜行装备为灵感，用克制反光结构建立高级科技感。",
      keywords: ["城市机能", "反光结构", "低饱和"],
      palette: intent.colors.length ? intent.colors : ["炭黑", "银灰", "冰蓝"],
      designMoves: ["保留原版型并建立斜向数码印花分区", "在安全可视区域增加反光热贴", "以上臂小面积刺绣形成个人标识"],
      processSuggestions: ["数码印花", "反光热贴", "刺绣"],
    },
    {
      title: "Cyber Alpine",
      summary: "把高山地形转译为赛博等高线，形成运动中的远距离辨识度。",
      keywords: ["赛博高山", "动态线条", "雪场识别"],
      palette: intent.colors.length ? intent.colors : ["夜幕黑", "电光蓝", "信号橙"],
      designMoves: ["用数码印花构建不跨压胶线的等高线纹样", "在袖口与后背设置连续动态线条", "用激光切割织章承载编号系统"],
      processSuggestions: ["数码印花", "激光切割", "刺绣"],
    },
    {
      title: "Minimal Tech",
      summary: "减少图形噪音，以同色材质层次和精密细节表现安静科技感。",
      keywords: ["极简科技", "同色层次", "精密细节"],
      palette: intent.colors.length ? intent.colors : ["石墨黑", "雾银", "雪白"],
      designMoves: ["保留原结构并用同色暗纹区分功能区域", "仅在胸前加入小尺度刺绣标识", "沿既有结构线设置低亮度反光热贴"],
      processSuggestions: ["数码印花", "刺绣", "反光热贴"],
    },
  ];
  const genericSeeds = [
    {
      title: "结构识别",
      summary: "在模板边界内用局部结构节奏建立第一眼辨识度。",
      keywords: ["结构秩序", "局部识别", intent.emotion],
      palette: intent.colors.length ? intent.colors : ["炭黑", "雾白", "银色"],
      designMoves: ["保留固定结构并重组可编辑区域的视觉比例", "用局部色块建立主次节奏", "把个人符号放在不影响功能的位置"],
      processSuggestions: profile.process.slice(0, 2),
    },
    {
      title: "材质叙事",
      summary: "通过真实材料与表面工艺的对比表达用户希望呈现的情绪。",
      keywords: ["材质层次", "触感对比", intent.style],
      palette: intent.colors.length ? intent.colors : ["岩灰", "暖银", "深黑"],
      designMoves: ["只在模板允许区域建立材质对比", "用可量产表面工艺控制光泽", "让细节服务于真实使用场景"],
      processSuggestions: profile.process.slice(0, 3),
    },
    {
      title: "个人系统",
      summary: "把名字、故事或符号发展为贯穿产品的克制识别系统。",
      keywords: ["专属符号", "完整系统", "细节记忆"],
      palette: intent.colors.length ? intent.colors : ["深墨黑", "冰蓝", "亮银"],
      designMoves: ["将个人符号模块化而非直接贴图", "沿可编辑区域重复视觉节奏", "在关键细节设置近看可见的私人信息"],
      processSuggestions: profile.process.slice(0, 2),
    },
  ];
  const seeds = isSkiApparel(template.category) ? skiSeeds : genericSeeds;
  return seeds.map((seed, index) => {
    const materialSuggestions = uniqueStrings([
      ...template.manufacturingRules.requiredMaterials,
      ...profile.materials,
    ]).slice(0, 3);
    const feasibility = validateStrategy(
      seed.designMoves,
      seed.processSuggestions,
      template,
      profile,
      materialSuggestions,
    );
    return {
      id: `direction-${index + 1}`,
      ...seed,
      materialSuggestions,
      feasibility,
      generationPrompt: [
        `以“${seed.title}”为方向，为${template.title}生成真实商品效果图。`,
        `用户意图：${intent.summary}。`,
        `设计动作：${seed.designMoves.join("；")}。`,
        `材料：${materialSuggestions.join("、")}；工艺：${seed.processSuggestions.join("、")}。`,
        `必须保留：${template.fixedAttributes.map(item => item.label).join("、")}。`,
        `禁止：${template.manufacturingRules.forbiddenChanges.join("、")}。`,
        "呈现可制造的真实材料、完整产品和高级商品摄影，不添加水印与无关文字。",
      ].join(" "),
    };
  });
}

function normalizeStrategy(value, fallback, template, profile, index) {
  if (!value || typeof value !== "object") return fallback;
  const designMoves = stringList(value.design_moves || value.designMoves, 5);
  const processSuggestions = stringList(value.process_suggestions || value.processSuggestions, 5)
    .filter(process => profile.process.includes(process));
  const materials = stringList(value.material_suggestions || value.materialSuggestions, 5)
    .filter(material => !profile.materials.length || profile.materials.includes(material));
  const normalized = {
    id: String(value.id || `direction-${index + 1}`),
    title: String(value.title || fallback.title).trim(),
    summary: String(value.summary || fallback.summary).trim(),
    keywords: stringList(value.keywords, 5),
    palette: stringList(value.palette, 5),
    designMoves: designMoves.length ? designMoves : fallback.designMoves,
    materialSuggestions: materials.length ? materials : fallback.materialSuggestions,
    processSuggestions: processSuggestions.length ? processSuggestions : fallback.processSuggestions,
    generationPrompt: String(value.generation_prompt || value.generationPrompt || fallback.generationPrompt).trim(),
  };
  return {
    ...normalized,
    feasibility: validateStrategy(
      normalized.designMoves,
      normalized.processSuggestions,
      template,
      profile,
      normalized.materialSuggestions,
    ),
  };
}

export async function createDesignStrategies(sessionId, userId) {
  const session = await loadSession(sessionId, userId);
  const template = sessionTemplate(session);
  const profile = sessionManufacturingProfile(session);
  const intent = session.design_intent;
  if (!intent?.summary) {
    throw Object.assign(new Error("请先完成需求理解阶段"), { statusCode: 409 });
  }
  const templateMatch = matchTemplate(intent, template);
  const fallbacks = fallbackStrategies(intent, template, profile);
  let strategies = fallbacks;
  let mode = "demo";

  if (configured.language) {
    const instruction = `你是产品设计团队的 Design Strategy Agent。基于已完成的需求分析、产品模板边界和店铺真实制造能力，输出恰好三个彼此明显不同、且可制造的设计方向。

用户意图：${JSON.stringify(intent)}
产品模板：${JSON.stringify(template)}
制造能力：${JSON.stringify(profile)}
模板匹配：
- 可以实现：${templateMatch.supported.join("、")}
- 不可实现：${templateMatch.unsupported.join("、") || "无"}

强制规则：
1. 不得改变 fixedAttributes。
2. 只能使用 editableAttributes。
3. process_suggestions 只能从制造能力 process 中选择。
4. material_suggestions 只能从制造能力 materials 或模板 requiredMaterials 中选择。
5. 不可实现的要求必须转换为可生产的替代设计动作，不得偷偷保留。
6. 三个方案不能只是换颜色。

只输出 JSON：
{"strategies":[{"id":"direction-1","title":"","summary":"","keywords":[],"palette":[],"design_moves":[],"material_suggestions":[],"process_suggestions":[],"generation_prompt":""}]}`;
    try {
      const response = await callStructuredLanguageModel({
        instruction,
        sourceImageUrl: session.input.sourceImageUrl,
        maxOutputTokens: 2600,
        temperature: 0.4,
      });
      const proposed = Array.isArray(response?.result?.strategies)
        ? response.result.strategies.slice(0, 3)
        : [];
      strategies = fallbacks.map((fallback, index) =>
        normalizeStrategy(proposed[index], fallback, template, profile, index));
      mode = "live";
    } catch (error) {
      apiLogger.warn("design_strategy_agent_fallback", {
        error: serializeError(error),
      });
    }
  }

  const saved = await saveSession({
    ...session,
    template_match: templateMatch,
    ai_strategy: strategies,
    current_stage: "strategy_generation",
  });
  return {
    ...publicContext(saved),
    mode,
    templateMatch,
    strategies,
  };
}

function normalizeValidation(value, fallback) {
  if (!value || typeof value !== "object") return fallback;
  const aiProducible = value.producible !== false;
  return {
    producible: fallback.producible && aiProducible,
    confidence: ["high", "medium", "low"].includes(value.confidence)
      ? value.confidence
      : fallback.confidence,
    passedChecks: uniqueStrings([
      ...fallback.passedChecks,
      ...stringList(value.passed_checks || value.passedChecks, 8),
    ]),
    risks: uniqueStrings([
      ...fallback.risks,
      ...stringList(value.risks, 8),
    ]),
    requiredActions: uniqueStrings([
      ...fallback.requiredActions,
      ...stringList(value.required_actions || value.requiredActions, 8),
    ]),
    source: "ai_review",
  };
}

async function validateGeneratedCandidate(strategy, template, profile) {
  let validation = validateStrategy(
    strategy.designMoves,
    strategy.processSuggestions,
    template,
    profile,
    strategy.materialSuggestions,
  );
  if (configured.language) {
    const instruction = `你是制造可行性复核 Agent。只根据产品模板、店铺制造能力和已选设计方案复核量产可行性。不得因为视觉好看而忽略结构、材料或工艺限制。

产品模板：${JSON.stringify(template)}
制造能力：${JSON.stringify(profile)}
已选方案：${JSON.stringify(strategy)}

只输出 JSON：
{"producible":true,"confidence":"high|medium|low","passed_checks":[],"risks":[],"required_actions":[]}`;
    try {
      const response = await callStructuredLanguageModel({
        instruction,
        maxOutputTokens: 1000,
        temperature: 0.1,
      });
      validation = normalizeValidation(response?.result, validation);
    } catch (error) {
      apiLogger.warn("manufacturing_validator_fallback", {
        error: serializeError(error),
      });
    }
  }
  return validation;
}

async function completeDesignCandidate(
  activeSession,
  template,
  profile,
  strategy,
  asset,
) {
  const validation = await validateGeneratedCandidate(strategy, template, profile);

  const now = new Date().toISOString();
  const persistedAsset = {
    ...asset,
    imageUrl: asset.storedImageUrl || asset.imageUrl,
    imageExpiresAt: null,
  };
  const designVersion = {
    ...persistedAsset,
    strategyId: strategy.id,
    strategyTitle: strategy.title,
    manufacturingValidation: validation,
    applicationStatus: "candidate",
    createdAt: now,
  };
  const versions = appendDesignVersion(activeSession.final_design, designVersion);
  const saved = await saveSession({
    ...activeSession,
    final_design: {
      ...persistedAsset,
      strategyId: strategy.id,
      strategyTitle: strategy.title,
      manufacturingValidation: validation,
      versions,
      status: "completed",
      activeGenerationId: null,
      failedGenerationId: null,
      appliedGenerationId: activeSession.final_design?.appliedGenerationId || null,
      appliedAt: activeSession.final_design?.appliedAt || null,
    },
    manufacturing_validation: validation,
    current_stage: "completed",
    status: validation.producible ? "completed" : "failed",
    completed_at: now,
  });
  const hydratedAsset = await hydrateGeneratedAsset(persistedAsset);
  return {
    ...hydratedAsset,
    sessionId: saved.id,
    strategy,
    manufacturingValidation: validation,
    designVersion: {
      ...designVersion,
      imageUrl: hydratedAsset.imageUrl,
      imageExpiresAt: hydratedAsset.imageExpiresAt,
    },
  };
}

async function failDesignCandidate(activeSession, strategy, error) {
  const failedGenerationId = error?.generationId
    || activeSession.final_design?.activeGenerationId
    || null;
  return saveSession({
    ...activeSession,
    final_design: {
      ...activeSession.final_design,
      status: "failed",
      activeGenerationId: null,
      failedGenerationId,
      pendingStrategyId: strategy.id,
      pendingStrategyTitle: strategy.title,
      retryable: Boolean(failedGenerationId && error?.retryable),
    },
    manufacturing_validation: {
      producible: false,
      confidence: "low",
      passedChecks: [],
      risks: ["商品效果图尚未成功生成，不能进入生产复核"],
      requiredActions: ["保留当前设计方案并重试效果图生成"],
      source: "system",
    },
    current_stage: "visual_generation",
    status: "failed",
    completed_at: new Date().toISOString(),
  });
}

async function cancelDesignCandidateSession(activeSession, strategy, generationId) {
  return saveSession({
    ...activeSession,
    final_design: {
      ...activeSession.final_design,
      status: "cancelled",
      activeGenerationId: null,
      failedGenerationId: null,
      pendingStrategyId: strategy?.id || activeSession.final_design?.pendingStrategyId || null,
      pendingStrategyTitle: strategy?.title || activeSession.final_design?.pendingStrategyTitle || null,
      retryable: false,
      cancelledGenerationId: generationId,
      cancelledAt: new Date().toISOString(),
    },
    manufacturing_validation: {},
    current_stage: "visual_generation",
    status: "active",
    completed_at: null,
  });
}

export async function generateDesignCandidate(sessionId, input, userId) {
  const session = await loadSession(sessionId, userId);
  const template = sessionTemplate(session);
  const profile = sessionManufacturingProfile(session);
  const strategy = session.ai_strategy.find(item => item.id === input.strategyId);
  if (!strategy) throw Object.assign(new Error("请选择有效的设计方案"), { statusCode: 400 });
  if (!strategy.feasibility?.producible) {
    throw Object.assign(new Error("该方案尚未通过制造约束检查，不能进入生图"), { statusCode: 422 });
  }

  const generationId = requireDesignGenerationIdempotencyKey(input?.idempotencyKey);
  const existingJob = await getGenerationJob(generationId, userId);
  if (existingJob) {
    const matchesRequest = existingJob.input?.designSessionId === session.id
      && existingJob.input?.strategyId === strategy.id;
    const replayVersion = designVersionHistory(session.final_design)
      .find(version => version.generationId === generationId);
    const trackedBySession = replayVersion
      || (
        [
          session.final_design?.activeGenerationId,
          session.final_design?.failedGenerationId,
          session.final_design?.cancelledGenerationId,
        ].includes(generationId)
        && session.final_design?.pendingStrategyId === strategy.id
      );
    if (!matchesRequest || !trackedBySession) {
      throw Object.assign(
        new Error("该生成请求标识已用于其他内容，请刷新创作页后重试"),
        {
          statusCode:409,
          code:"DESIGN_GENERATION_IDEMPOTENCY_CONFLICT",
          expose:true,
        },
      );
    }
    const replay = await getGenerationAssetStatus(generationId, userId);
    if (replay.status === "failed") {
      throw Object.assign(
        new Error(replay.errorMessage || "商品效果图生成失败"),
        {
          statusCode:503,
          code:"DESIGN_GENERATION_FAILED",
          expose:true,
          generationId,
          retryable:replay.retryable,
        },
      );
    }
    if (["cancel_requested", "cancelled"].includes(replay.status)) {
      throw Object.assign(
        new Error("原生成任务已取消，请重新选择方案生成"),
        {
          statusCode:409,
          code:"DESIGN_GENERATION_CANCELLED",
          expose:true,
        },
      );
    }
    return {
      ...replay,
      sessionId:session.id,
      strategy,
      ...(replay.status === "completed"
        ? {
            manufacturingValidation:replayVersion?.manufacturingValidation
              || session.manufacturing_validation,
          }
        : {}),
    };
  }
  const activeSession = await saveSession({
    ...session,
    current_stage: "visual_generation",
    status: "active",
    final_design: {
      ...session.final_design,
      status: "generating",
      activeGenerationId: generationId,
      failedGenerationId: null,
      pendingStrategyId: strategy.id,
      pendingStrategyTitle: strategy.title,
      retryable: false,
    },
    completed_at: null,
  });
  try {
    const job = await enqueueProductGeneration({
      designSessionId: session.id,
      strategyId: strategy.id,
      templateId: template.templateKey,
      title: template.title,
      productType: template.category,
      source: session.input.source,
      sourceImageUrl: session.input.sourceImageUrl,
      referenceImage: input.referenceImage || undefined,
      billingPriceVersion: input.billingPriceVersion,
      prompt: strategy.generationPrompt,
      attributes: session.input.attributes,
      constraints: {
        fixedAttributes: template.fixedAttributes,
        editableAttributes: template.editableAttributes,
        manufacturingRules: template.manufacturingRules,
        manufacturingProfile: profile,
      },
    }, userId, { generationId });
    return {
      ...job,
      sessionId: activeSession.id,
      strategy,
    };
  } catch (error) {
    await failDesignCandidate(activeSession, strategy, error);
    throw error;
  }
}

export async function retryDesignCandidate(sessionId, input, userId) {
  const session = await loadSession(sessionId, userId);
  const generationId = String(
    input?.generationId || session.final_design?.failedGenerationId || "",
  ).trim();
  if (
    !generationId
    || session.final_design?.failedGenerationId !== generationId
    || session.final_design?.status !== "failed"
  ) {
    throw Object.assign(new Error("当前没有可重试的设计生成任务"), {
      statusCode: 409,
    });
  }
  const strategy = session.ai_strategy.find(
    item => item.id === session.final_design?.pendingStrategyId,
  );
  if (!strategy) {
    throw Object.assign(new Error("原设计方案已失效，请重新选择方案"), {
      statusCode: 409,
    });
  }
  const activeSession = await saveSession({
    ...session,
    current_stage: "visual_generation",
    status: "active",
    final_design: {
      ...session.final_design,
      status: "generating",
      activeGenerationId: generationId,
      retryable: false,
    },
    completed_at: null,
  });
  try {
    const job = await retryGenerationAsset(
      generationId,
      userId,
      input.billingPriceVersion,
    );
    return {
      ...job,
      sessionId: activeSession.id,
      strategy,
    };
  } catch (error) {
    await failDesignCandidate(activeSession, strategy, error);
    throw error;
  }
}

export async function cancelDesignCandidate(sessionId, userId) {
  const session = await loadSession(sessionId, userId);
  const generationId = session.final_design?.activeGenerationId;
  if (!generationId || !["generating", "cancelling"].includes(session.final_design?.status)) {
    throw Object.assign(new Error("当前没有可取消的设计生成任务"), {
      statusCode: 409,
    });
  }
  const strategy = session.ai_strategy.find(
    item => item.id === session.final_design?.pendingStrategyId,
  );
  const job = await requestGenerationCancellation(generationId, userId);
  if (job.status === "cancelled") {
    const saved = await cancelDesignCandidateSession(
      session,
      strategy,
      generationId,
    );
    return {
      ...publicContext(saved),
      finalDesign: saved.final_design,
      generationJob: await getGenerationAssetStatus(generationId, userId),
    };
  }
  const saved = await saveSession({
    ...session,
    final_design: {
      ...session.final_design,
      status: "cancelling",
      retryable: false,
    },
  });
  return {
    ...publicContext(saved),
    finalDesign: saved.final_design,
    generationJob: await getGenerationAssetStatus(generationId, userId),
  };
}

export async function processDesignGenerationJob(job) {
  const sessionId = String(job?.input?.designSessionId || "").trim();
  if (!sessionId) return null;
  const session = await loadSession(sessionId, job.user_id);
  const strategyId = job.input?.strategyId
    || session.final_design?.pendingStrategyId;
  const strategy = session.ai_strategy.find(item => item.id === strategyId);
  if (!strategy) {
    throw Object.assign(new Error("生成任务关联的设计方案已失效"), {
      statusCode: 409,
    });
  }
  if (session.final_design?.activeGenerationId !== job.id) {
    throw Object.assign(new Error("生成任务已不属于当前活动设计版本"), {
      statusCode: 409,
    });
  }
  const template = sessionTemplate(session);
  const profile = sessionManufacturingProfile(session);
  try {
    const asset = await processQueuedGenerationAsset(job);
    if (asset.status === "cancelled") {
      const saved = await cancelDesignCandidateSession(
        session,
        strategy,
        job.id,
      );
      return {
        sessionId: saved.id,
        generationId: job.id,
        status: "cancelled",
      };
    }
    return completeDesignCandidate(session, template, profile, strategy, asset);
  } catch (error) {
    const failure = error instanceof Error
      ? error
      : new Error("商品效果图生成失败");
    failure.generationId = failure.generationId || job.id;
    await failDesignCandidate(session, strategy, failure);
    throw failure;
  }
}

export async function reconcileRecoveredDesignGeneration(job) {
  const sessionId = String(job?.input?.designSessionId || "").trim();
  if (!sessionId) return null;
  const session = await loadSession(sessionId, job.user_id);
  if (session.final_design?.activeGenerationId !== job.id) return null;
  const strategy = session.ai_strategy.find(
    item => item.id === (
      job.input?.strategyId || session.final_design?.pendingStrategyId
    ),
  );
  if (job.status === "cancelled") {
    return cancelDesignCandidateSession(session, strategy, job.id);
  }
  const error = Object.assign(
    new Error(job.error_message || "生成任务处理超时"),
    {
      generationId: job.id,
      retryable: job.input?.retryable !== false,
      statusCode: 504,
    },
  );
  return failDesignCandidate(session, strategy || {
    id: session.final_design?.pendingStrategyId,
    title: session.final_design?.pendingStrategyTitle,
  }, error);
}

export async function applyDesignCandidate(sessionId, input, userId) {
  const session = await loadSession(sessionId, userId);
  const generationId = String(input?.generationId || "").trim();
  if (!generationId) {
    throw Object.assign(new Error("请选择要应用的设计版本"), { statusCode: 400 });
  }
  const versions = designVersionHistory(session.final_design);
  const selected = versions.find(version => version.generationId === generationId);
  if (!selected) {
    throw Object.assign(new Error("设计版本不存在或不属于当前会话"), { statusCode: 404 });
  }
  const validation = selected.manufacturingValidation || (
    session.final_design?.generationId === generationId
      ? session.manufacturing_validation
      : null
  );
  if (!validation?.producible) {
    throw Object.assign(new Error("该设计版本尚未通过制造复核，不能应用到产品"), { statusCode: 422 });
  }

  const appliedAt = new Date().toISOString();
  const appliedVersions = versions.map(version => ({
    ...version,
    applicationStatus: version.generationId === generationId
      ? "applied"
      : version.applicationStatus === "applied"
        ? "superseded"
        : version.applicationStatus,
    ...(version.generationId === generationId ? { appliedAt } : {}),
  }));
  const selectedDesign = Object.fromEntries(
    Object.entries(selected).filter(([key]) => (
      key !== "applicationStatus" && key !== "manufacturingValidation"
    )),
  );
  const saved = await saveSession({
    ...session,
    final_design: {
      ...selectedDesign,
      status: "completed",
      manufacturingValidation: validation,
      versions: appliedVersions,
      appliedGenerationId: generationId,
      appliedAt,
    },
    manufacturing_validation: validation,
    current_stage: "completed",
    status: "completed",
    completed_at: appliedAt,
  });
  const finalDesign = await hydrateFinalDesign(saved.final_design);
  return {
    ...publicContext(saved),
    finalDesign,
    manufacturingValidation: saved.manufacturing_validation,
  };
}

export async function resetAppliedDesignCandidate(sessionId, userId) {
  const session = await loadSession(sessionId, userId);
  const saved = await saveSession(resetAppliedDesignState(session));
  return {
    ...publicContext(saved),
    finalDesign: await hydrateFinalDesign(saved.final_design),
    manufacturingValidation: null,
  };
}

export async function getAppliedDesignEvidence(sessionId, userId) {
  const session = await loadSession(sessionId, userId);
  const generationId = session.final_design?.appliedGenerationId;
  const selected = designVersionHistory(session.final_design)
    .find(version => version.generationId === generationId);
  const validation = selected?.manufacturingValidation || session.manufacturing_validation;
  if (!selected || !validation?.producible) {
    throw Object.assign(new Error("请先应用一个已通过制造复核的设计版本"), { statusCode: 409 });
  }
  return {
    session,
    design: selected,
    manufacturingValidation: validation,
  };
}

export async function getDesignSession(sessionId, userId) {
  const session = await loadSession(sessionId, userId);
  const generationId = session.final_design?.activeGenerationId
    || session.final_design?.failedGenerationId
    || null;
  const generationJob = generationId
    ? await getGenerationAssetStatus(generationId, userId).catch(error => {
        if (error?.statusCode === 404) return null;
        throw error;
      })
    : null;
  return {
    ...publicContext(session),
    intent: session.design_intent,
    templateMatch: session.template_match,
    strategies: session.ai_strategy,
    finalDesign: await hydrateFinalDesign(session.final_design),
    generationJob,
    manufacturingValidation: session.manufacturing_validation,
  };
}
