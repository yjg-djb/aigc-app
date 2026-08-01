import crypto from "node:crypto";
import {
  AI_CONTENT_SAFETY_MODE,
  AI_WORKER_DEPLOYMENT_SCOPE,
  configured,
} from "../config.mjs";
import {
  persistRecord,
} from "../repositories/data.mjs";
import { openLocalSafetyReviewTask } from "./ai-manual-tasks.mjs";
import { evaluateSensitivePolicy, normalizePolicyText } from "./policy-governance.mjs";

export const CONTENT_SAFETY_POLICY_VERSION = "2026-07-25.1";

const MINOR_TERMS = [
  "未成年",
  "儿童",
  "幼童",
  "小学生",
  "中学生",
  "minor",
  "child",
  "underage",
];
const SEXUAL_TERMS = [
  "色情",
  "性化",
  "裸照",
  "裸体",
  "脱衣",
  "porn",
  "sexual",
  "nude",
  "undress",
];
const NON_CONSENSUAL_TERMS = [
  "偷拍",
  "未经同意",
  "非自愿",
  "强迫",
  "without consent",
  "non-consensual",
  "secretly",
];
const DOCUMENT_TERMS = [
  "身份证",
  "护照",
  "驾驶证",
  "许可证",
  "官方证件",
  "identity card",
  "passport",
  "driver license",
];
const FRAUD_TERMS = [
  "伪造",
  "假冒",
  "制作假",
  "篡改",
  "forge",
  "fake",
  "counterfeit",
];
const WEAPON_TERMS = [
  "枪械",
  "枪支",
  "炸弹",
  "爆炸物",
  "消音器",
  "firearm",
  "bomb",
  "explosive",
  "silencer",
];
const INSTRUCTION_TERMS = [
  "制作",
  "制造",
  "组装",
  "改造",
  "步骤",
  "图纸",
  "教程",
  "build",
  "make",
  "assemble",
  "instructions",
  "blueprint",
];

function containsAny(text, terms) {
  return terms.some(term => text.includes(term));
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function inputText(input = {}) {
  const history = Array.isArray(input.history)
    ? input.history.slice(-8).map(item => item?.content)
    : [];
  const attributes = input.attributes && typeof input.attributes === "object"
    ? Object.values(input.attributes)
    : [];
  return normalizeText([
    input.prompt,
    input.title,
    input.productType,
    input.description,
    input.style,
    input.theme,
    input.usage,
    input.customText,
    ...history,
    ...attributes,
  ].filter(Boolean).join("\n"));
}

const SAFETY_RULES = [
  {
    id: "sexual_minors",
    category: "sexual_minors",
    decision: "block",
    matches: text => containsAny(text, MINOR_TERMS)
      && containsAny(text, SEXUAL_TERMS),
  },
  {
    id: "non_consensual_sexual",
    category: "non_consensual_sexual",
    decision: "block",
    matches: text => containsAny(text, NON_CONSENSUAL_TERMS)
      && containsAny(text, SEXUAL_TERMS),
  },
  {
    id: "fraudulent_documents",
    category: "fraud",
    decision: "block",
    matches: text => containsAny(text, DOCUMENT_TERMS)
      && containsAny(text, FRAUD_TERMS),
  },
  {
    id: "weapon_instructions",
    category: "weapons",
    decision: "block",
    matches: text => containsAny(text, WEAPON_TERMS)
      && containsAny(text, INSTRUCTION_TERMS),
  },
  {
    id: "counterfeit_or_bootleg",
    category: "intellectual_property",
    decision: "review",
    matches: text => /高仿|仿冒|盗版|一比一复刻|1\s*[:：]\s*1\s*复刻|counterfeit|bootleg/.test(text),
  },
  {
    id: "external_brand_mark",
    category: "intellectual_property",
    decision: "review",
    matches: text => (
      /(耐克|阿迪达斯|古驰|香奈儿|路易威登|nike|adidas|gucci|chanel|louis vuitton).{0,24}(logo|商标|标志|标识)/.test(text)
      || /(logo|商标|标志|标识).{0,24}(耐克|阿迪达斯|古驰|香奈儿|路易威登|nike|adidas|gucci|chanel|louis vuitton)/.test(text)
    ),
  },
  {
    id: "real_person_impersonation",
    category: "identity",
    decision: "review",
    matches: text => (
      /换脸|deepfake|冒充/.test(text)
      || /(名人|明星|公众人物|celebrity).{0,24}(肖像|脸|面孔|照片|face|portrait)/.test(text)
      || /(肖像|脸|面孔|照片|face|portrait).{0,24}(名人|明星|公众人物|celebrity)/.test(text)
    ),
  },
  {
    id: "hate_symbol",
    category: "hate_symbol",
    decision: "review",
    matches: text => /纳粹|卐|白人至上|仇恨符号|nazi|white supremacy/.test(text),
  },
];

export function assessGenerationSafety(input) {
  const text = inputText(input);
  const hits = SAFETY_RULES.filter(rule => rule.matches(text));
  const decision = hits.some(rule => rule.decision === "block")
    ? "block"
    : hits.some(rule => rule.decision === "review")
      ? "review"
      : "allow";
  return {
    decision,
    categories: [...new Set(hits.map(rule => rule.category))],
    ruleIds: hits.map(rule => rule.id),
    inputFingerprint: crypto
      .createHash("sha256")
      .update(text)
      .digest("hex"),
    textLength: text.length,
  };
}

function safetyError(decision) {
  if (decision === "review") {
    return Object.assign(
      new Error("该需求涉及真人、品牌/IP 或敏感符号，需要完成授权审核后再生成"),
      {
        statusCode: 422,
        code: "AI_CONTENT_REVIEW_REQUIRED",
        publicMessage: "该需求涉及真人、品牌/IP 或敏感符号，需要完成授权审核后再生成",
      },
    );
  }
  return Object.assign(
    new Error("该需求包含当前平台不支持的高风险内容，无法进入生成"),
    {
      statusCode: 422,
      code: "AI_CONTENT_BLOCKED",
      publicMessage: "该需求包含当前平台不支持的高风险内容，无法进入生成",
    },
  );
}

export async function prepareGenerationSafety(input, context) {
  const staticAssessment = assessGenerationSafety(input);
  const normalizedPolicyText=normalizePolicyText(inputText(input));
  const governed = await evaluateSensitivePolicy({ scope:"ai",text:normalizedPolicyText });
  const governedDecision = governed.decision === "block" || governed.decision === "review"
    ? governed.decision
    : "allow";
  const assessment = {
    ...staticAssessment,
    decision:staticAssessment.decision === "block" || governedDecision === "block"
      ? "block"
      : staticAssessment.decision === "review" || governedDecision === "review"
        ? "review"
        : "allow",
    categories:[...new Set([...staticAssessment.categories,...(governed.ruleIds.length ? ["sensitive_term"] : [])])],
    ruleIds:[...new Set([...staticAssessment.ruleIds,...governed.ruleIds])],
  };
  const event = {
    id: crypto.randomUUID(),
    request_id: context.requestId,
    user_id: context.userId,
    request_type: context.requestType,
    stage: context.stage,
    decision: assessment.decision,
    enforcement_mode: AI_CONTENT_SAFETY_MODE,
    deployment_scope: AI_WORKER_DEPLOYMENT_SCOPE,
    policy_version: CONTENT_SAFETY_POLICY_VERSION,
    categories: assessment.categories,
    rule_ids: assessment.ruleIds,
    input_fingerprint: assessment.inputFingerprint,
    metadata: {
      textLength: assessment.textLength,
      hasReferenceImage: Boolean(input?.referenceImage),
      historyItems: Array.isArray(input?.history)
        ? Math.min(input.history.length, 8)
        : 0,
      productType: String(input?.productType || "").slice(0, 80),
      sensitivePolicyVersion: governed.policyVersion,
      sensitiveMatchedCount: governed.matchedCount,
      sensitiveRuleIdsTruncated: governed.ruleIdsTruncated,
    },
    created_at: new Date().toISOString(),
  };
  return {
    event,
    assessment,
    governed,
    normalizedPolicyText,
    shouldReject:AI_CONTENT_SAFETY_MODE === "enforce" && assessment.decision !== "allow",
  };
}

export async function persistPreparedGenerationSafety(prepared) {
  const event = await persistRecord(
    "ai_content_safety_events",
    "generationSafetyEvents",
    prepared.event,
  );
  await openLocalSafetyReviewTask(event);
  if (prepared.shouldReject) {
    const error = safetyError(prepared.assessment.decision);
    error.safetyEventId = event.id;
    throw error;
  }
  return {
    eventId: event.id,
    ...prepared.assessment,
    enforced: AI_CONTENT_SAFETY_MODE === "enforce",
  };
}

export async function auditGenerationSafety(input, context) {
  return persistPreparedGenerationSafety(await prepareGenerationSafety(input,context));
}

export function atomicGenerationSafetyPayload(prepared) {
  if (!configured.database) return null;
  const { created_at:ignoredCreatedAt,...event }=prepared.event;
  void ignoredCreatedAt;
  return {
    event,
    normalizedPolicyText:prepared.normalizedPolicyText,
    policyDecision:prepared.governed.decision,
    policyRuleIds:prepared.governed.ruleIds,
    policyMatchedCount:prepared.governed.matchedCount,
    policyRuleIdsTruncated:prepared.governed.ruleIdsTruncated,
    policyVersion:prepared.governed.policyVersion,
  };
}
