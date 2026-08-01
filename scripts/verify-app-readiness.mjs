import { existsSync,readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const APP_READINESS_SCHEMA_VERSION=1;
export const APP_READINESS_EXPECTED_SCHEMA="20260801060925";
export const REQUIRED_VERIFICATIONS=[
  "typecheck",
  "eslint",
  "unit",
  "e2e",
  "build",
  "bundle_budget",
  "supabase_static_contract",
  "supabase_local_compile",
];
export const REQUIRED_JOURNEYS=[
  "consumer_purchase_and_account",
  "merchant_catalog_fulfillment",
  "platform_governance_operations",
  "role_isolation",
];
export const REQUIRED_PUBLIC_LAUNCH_BLOCKERS=[
  "generation_policy",
  "ai_pricing",
  "content_ip_policy",
  "trademark_clearance",
  "independent_staging",
  "password_protection",
  "production_smtp",
  "production_domain",
  "payment_adapters",
  "alerting_provider",
  "backup_recovery",
  "legal_protocols",
  "real_auth_mfa_e2e",
  "github_quality_gate",
  "physical_device_acceptance",
];

const VERIFICATION_STATUSES=new Set(["passed","blocked_external"]);
const BLOCKER_STATUSES=new Set(["open","blocked_external","complete","not_required"]);
const SHA_PATTERN=/^[0-9a-f]{40}$/u;
const SENSITIVE_KEY_PATTERN=/(?:password|secret|private[_-]?key|service[_-]?role|access[_-]?token|refresh[_-]?token|credential)/iu;
const SENSITIVE_VALUE_PATTERNS=[
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/u,
  /\b(?:sb_secret|sk_live|sk_test)_[A-Za-z0-9_-]{12,}\b/u,
];

function assertObject(value,label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} 必须是对象`);
  }
  return value;
}

function requiredText(value,label) {
  const normalized=String(value || "").trim();
  if (!normalized) throw new Error(`${label} 不能为空`);
  return normalized;
}

function assertExactIds(items,requiredIds,label) {
  const ids=items.map(item => requiredText(item.id,`${label}.id`));
  if (new Set(ids).size !== ids.length) throw new Error(`${label} 存在重复 id`);
  const missing=requiredIds.filter(id => !ids.includes(id));
  const unknown=ids.filter(id => !requiredIds.includes(id));
  if (missing.length || unknown.length) {
    throw new Error(`${label} 不完整：缺少 ${missing.join(",") || "无"}；未知 ${unknown.join(",") || "无"}`);
  }
}

function scanSensitive(value,path="root") {
  if (Array.isArray(value)) {
    value.forEach((item,index) => scanSensitive(item,`${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key,item] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) throw new Error(`${path}.${key} 禁止保存敏感字段`);
      scanSensitive(item,`${path}.${key}`);
    }
    return;
  }
  if (typeof value === "string" && SENSITIVE_VALUE_PATTERNS.some(pattern => pattern.test(value))) {
    throw new Error(`${path} 疑似包含真实敏感值`);
  }
}

export function evaluateAppReadiness(payload,{ rootDir=process.cwd(),verifyEvidence=true }={}) {
  const document=assertObject(payload,"APP 就绪清单");
  scanSensitive(document);
  if (document.schema_version !== APP_READINESS_SCHEMA_VERSION) {
    throw new Error(`schema_version 必须为 ${APP_READINESS_SCHEMA_VERSION}`);
  }
  if (document.expected_schema !== APP_READINESS_EXPECTED_SCHEMA) {
    throw new Error(`expected_schema 必须为 ${APP_READINESS_EXPECTED_SCHEMA}`);
  }
  if (!SHA_PATTERN.test(String(document.release_sha || ""))) {
    throw new Error("release_sha 必须是完整 40 位十六进制提交标识");
  }
  if (!Number.isFinite(new Date(document.recorded_at).getTime())) {
    throw new Error("recorded_at 必须是有效时间");
  }
  if (!new Set(["local","preview","staging","production"]).has(document.environment)) {
    throw new Error("environment 不正确");
  }

  const verifications=assertObject(document.verifications,"verifications");
  const verificationKeys=Object.keys(verifications);
  const missingVerifications=REQUIRED_VERIFICATIONS.filter(key => !verificationKeys.includes(key));
  const unknownVerifications=verificationKeys.filter(key => !REQUIRED_VERIFICATIONS.includes(key));
  if (missingVerifications.length || unknownVerifications.length) {
    throw new Error(`verifications 不完整：缺少 ${missingVerifications.join(",") || "无"}；未知 ${unknownVerifications.join(",") || "无"}`);
  }
  for (const [key,value] of Object.entries(verifications)) {
    if (!VERIFICATION_STATUSES.has(value)) throw new Error(`verifications.${key} 状态不正确`);
  }
  if (verifications.supabase_local_compile !== "blocked_external") {
    throw new Error("示例清单必须如实保留 supabase_local_compile=blocked_external");
  }
  for (const key of REQUIRED_VERIFICATIONS.filter(item => item !== "supabase_local_compile")) {
    if (verifications[key] !== "passed") throw new Error(`verifications.${key} 必须通过`);
  }

  if (!Array.isArray(document.journeys)) throw new Error("journeys 必须是数组");
  assertExactIds(document.journeys,REQUIRED_JOURNEYS,"journeys");
  for (const journey of document.journeys) {
    if (journey.status !== "passed") throw new Error(`journeys.${journey.id} 必须通过`);
    const evidence=requiredText(journey.evidence,`journeys.${journey.id}.evidence`);
    if (verifyEvidence && !existsSync(resolve(rootDir,evidence))) {
      throw new Error(`journeys.${journey.id}.evidence 不存在：${evidence}`);
    }
  }

  if (!Array.isArray(document.blockers)) throw new Error("blockers 必须是数组");
  assertExactIds(document.blockers,REQUIRED_PUBLIC_LAUNCH_BLOCKERS,"blockers");
  for (const blocker of document.blockers) {
    if (!BLOCKER_STATUSES.has(blocker.status)) throw new Error(`blockers.${blocker.id}.status 不正确`);
    if (blocker.blocks_public_launch !== true) throw new Error(`blockers.${blocker.id} 必须标记为公开上线阻断`);
    requiredText(blocker.owner,`blockers.${blocker.id}.owner`);
    requiredText(blocker.resolution,`blockers.${blocker.id}.resolution`);
    requiredText(blocker.evidence_required,`blockers.${blocker.id}.evidence_required`);
  }
  const openBlockers=document.blockers.filter(item => !["complete","not_required"].includes(item.status));
  const expectedConclusion=openBlockers.length ? "blocked" : "ready";
  if (document.conclusion !== expectedConclusion) {
    throw new Error(`conclusion 必须为 ${expectedConclusion}`);
  }
  return {
    conclusion:expectedConclusion,
    openBlockerCount:openBlockers.length,
    passedJourneyCount:document.journeys.length,
    passedVerificationCount:Object.values(verifications).filter(status => status === "passed").length,
    externalVerificationCount:Object.values(verifications).filter(status => status === "blocked_external").length,
  };
}

export function verifyAppReadinessFile(filePath=resolve(process.cwd(),"ops/app-readiness.example.json")) {
  const absolutePath=resolve(filePath);
  const payload=JSON.parse(readFileSync(absolutePath,"utf8"));
  return evaluateAppReadiness(payload,{ rootDir:process.cwd(),verifyEvidence:true });
}

function run() {
  const result=verifyAppReadinessFile(process.argv[2]);
  console.log(`APP 就绪合同通过：${result.passedVerificationCount} 项自动验证通过，${result.externalVerificationCount} 项需外部环境，${result.passedJourneyCount} 条角色旅程通过，${result.openBlockerCount} 项公开上线阻断；结论 ${result.conclusion.toUpperCase()}。`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { run(); } catch (error) {
    console.error(`APP 就绪合同失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode=1;
  }
}
