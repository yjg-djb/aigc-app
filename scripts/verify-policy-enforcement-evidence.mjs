import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";
import {
  currentGitSha,
  latestLocalMigrationVersion,
} from "./release-evidence.mjs";

const projectRoot = resolve(process.cwd());
const preflightSqlPath = resolve(
  projectRoot,
  "ops",
  "sql",
  "policy-enforcement-preflight.sql",
);
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export const POLICY_ENFORCEMENT_MIGRATIONS = Object.freeze([
  "20260731161303",
  "20260731163743",
  "20260731170548",
]);

export const POLICY_ENFORCEMENT_FUNCTION_SIGNATURES = Object.freeze([
  "public.evaluate_sensitive_policy_v1(text,text)",
  "public.evaluate_product_rights_v1(uuid,uuid,uuid,uuid,timestamp with time zone)",
  "public.lock_policy_governance_mutation_v2()",
  "public.assert_sensitive_policy_snapshot_v2(text,text,text,uuid[],integer,boolean,text)",
  "public.assert_product_rights_v2(uuid,uuid,uuid,uuid,timestamp with time zone)",
  "public.evaluate_sensitive_policy_batch_v1(text,jsonb)",
  "public.get_product_review_policy_inputs_v1(jsonb)",
  "public.build_product_review_snapshot(uuid)",
  "public.get_merchant_product_mutation_replay_v2(uuid,uuid,text,uuid,text)",
  "public.create_merchant_product_idempotent_v2(uuid,uuid,uuid,text,jsonb,text)",
  "public.update_merchant_product_idempotent_v2(uuid,uuid,uuid,uuid,text,timestamp with time zone,jsonb,text)",
  "public.review_product_version_v2(uuid,uuid,text,text,uuid,text,text,uuid[],integer,boolean,text)",
  "public.review_product_versions_batch_idempotent_v2(uuid,text,text,jsonb,uuid,text)",
  "public.upsert_content_publication_idempotent_v2(uuid,uuid,integer,jsonb,text,text,uuid[],integer,boolean,text,text,text)",
  "public.assert_sensitive_policy_snapshot_match_v3(text,text,text,uuid[],integer,boolean,text)",
  "public.create_content_comment_idempotent_v2(uuid,uuid,uuid,text,text,text,uuid[],integer,boolean,text,text,text)",
  "public.validate_atomic_ai_safety_event_v3(jsonb,uuid,uuid,text,text,text,integer,boolean)",
  "public.insert_atomic_ai_safety_event_v3(jsonb,uuid)",
  "public.get_ai_generation_admission_replay_v3(uuid,uuid,text,text)",
  "public.admit_new_ai_generation_job_v3(jsonb,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)",
  "public.admit_retry_ai_generation_job_v3(uuid,uuid,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)",
  "public.retry_ai_generation_from_task_idempotent_v2(uuid,uuid,text,text,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)",
]);

export const POLICY_ENFORCEMENT_CONSTRAINTS = Object.freeze([
  "public.products.products_policy_summary_v2_check",
  "public.creation_projects.creation_publication_policy_summary_v2_check",
  "public.content_publication_events.content_event_policy_summary_v2_check",
  "public.content_comments.content_comments_policy_summary_v2_check",
]);

export const POLICY_ENFORCEMENT_FUNCTION_COUNT = POLICY_ENFORCEMENT_FUNCTION_SIGNATURES.length;
export const POLICY_ENFORCEMENT_CONSTRAINT_COUNT = POLICY_ENFORCEMENT_CONSTRAINTS.length;

export const POLICY_ENFORCEMENT_SCENARIOS = Object.freeze([
  "policy-vs-product-submit",
  "policy-vs-product-batch-review",
  "policy-vs-content-publish",
  "policy-vs-comment-create",
  "policy-vs-ai-new-admission",
  "policy-vs-ai-retry-admission",
  "repeated-operator-ai-retry",
]);

export const POLICY_ENFORCEMENT_PLAN_CASES = Object.freeze([
  "sensitive-policy-empty",
  "sensitive-policy-1000-plus-rules",
  "product-rights-expiry-boundary",
  "product-review-batch-50",
]);

const EMPTY_CONTRACT_ARRAYS = Object.freeze([
  "missingMigrationVersions",
  "missingSignatures",
  "securityDefinerSignatures",
  "unsafeSearchPathSignatures",
  "publicExecutableSignatures",
  "anonExecutableSignatures",
  "authenticatedExecutableSignatures",
  "serviceRoleMissingSignatures",
  "missingConstraints",
  "unvalidatedConstraints",
]);

const FORBIDDEN_EVIDENCE_KEY = /(?:secret|password|token|apikey|privatekey|signingkey|clientsecret|accesskey|databaseurl|connectionstring|rawsql|querytext|prompt|normalizedtext|commentbody|ruleterm)/iu;
const FORBIDDEN_EVIDENCE_VALUE = /(?:postgres(?:ql)?:\/\/|sb_secret_|eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,})/u;

function validDate(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function hasExactIds(items, expectedIds) {
  if (!Array.isArray(items) || items.length !== expectedIds.length) return false;
  const ids = items.map(item => item?.id);
  return new Set(ids).size === expectedIds.length
    && expectedIds.every(id => ids.includes(id));
}

export function findSensitiveEvidence(value, path = "evidence") {
  if (typeof value === "string") {
    return FORBIDDEN_EVIDENCE_VALUE.test(value) ? path : null;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const match = findSensitiveEvidence(value[index], `${path}[${index}]`);
      if (match) return match;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_EVIDENCE_KEY.test(key)) return `${path}.${key}`;
    const match = findSensitiveEvidence(nested, `${path}.${key}`);
    if (match) return match;
  }
  return null;
}

export function sha256File(path = preflightSqlPath) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function validatePolicyEnforcementEvidence(evidence, {
  now = Date.now(),
  releaseSha,
  migrationVersion,
  preflightSqlSha256,
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };

  add(
    evidence?.environment === "staging",
    "STAGING_REQUIRED",
    "策略原子边界必须先在独立预发布环境验收",
  );
  add(
    /^[a-z0-9]{20}$/u.test(evidence?.projectRef || ""),
    "INVALID_PROJECT_REF",
    "projectRef 不是有效的 Supabase 项目标识",
  );
  add(
    /^[a-z0-9]{20}$/u.test(evidence?.productionProjectRef || "")
      && evidence?.productionProjectRef !== evidence?.projectRef,
    "STAGING_NOT_ISOLATED",
    "预发布项目必须与生产项目使用不同的 projectRef",
  );
  add(
    evidence?.releaseSha === releaseSha,
    "RELEASE_SHA_MISMATCH",
    "证据必须绑定当前待发布 Git 提交",
  );
  add(
    evidence?.schemaVersion === migrationVersion,
    "LOCAL_SCHEMA_MISMATCH",
    "证据 schemaVersion 必须等于本地最新迁移版本",
  );

  const recordedAt = validDate(evidence?.recordedAt);
  add(
    recordedAt !== null
      && recordedAt <= now + FUTURE_TOLERANCE_MS
      && now - recordedAt <= DAY_MS,
    "EVIDENCE_EXPIRED",
    "策略验收证据必须有效且在 24 小时内生成",
  );
  add(
    evidence?.preflightSqlSha256 === preflightSqlSha256,
    "PREFLIGHT_SQL_MISMATCH",
    "证据必须绑定当前只读预检 SQL 的 SHA-256",
  );

  const migrationReplay = evidence?.migrationReplay;
  add(
    migrationReplay?.status === "passed" && migrationReplay?.fromScratch === true,
    "MIGRATION_REPLAY_NOT_PASSED",
    "迁移 80–82 必须在空白预发布数据库从零重放通过",
  );
  add(
    migrationReplay?.observedMigrationVersion === migrationVersion,
    "REMOTE_SCHEMA_MISMATCH",
    "预发布数据库版本必须等于本地最新迁移版本",
  );
  add(
    JSON.stringify(migrationReplay?.appliedMigrations) === JSON.stringify(POLICY_ENFORCEMENT_MIGRATIONS),
    "MIGRATION_SET_MISMATCH",
    "迁移证据必须明确包含顺序正确的 80–82 三条迁移",
  );

  const contract = evidence?.databaseContract;
  add(
    contract?.expectedFunctionCount === POLICY_ENFORCEMENT_FUNCTION_COUNT
      && contract?.discoveredFunctionCount === POLICY_ENFORCEMENT_FUNCTION_COUNT,
    "FUNCTION_DISCOVERY_INCOMPLETE",
    "22 个策略关键函数必须全部被数据库发现",
  );
  add(
    contract?.expectedConstraintCount === POLICY_ENFORCEMENT_CONSTRAINT_COUNT
      && contract?.discoveredConstraintCount === POLICY_ENFORCEMENT_CONSTRAINT_COUNT,
    "CONSTRAINT_DISCOVERY_INCOMPLETE",
    "4 个策略摘要约束必须全部存在",
  );
  for (const field of EMPTY_CONTRACT_ARRAYS) {
    const source = field === "missingMigrationVersions" ? migrationReplay : contract;
    add(
      Array.isArray(source?.[field]) && source[field].length === 0,
      `DATABASE_CONTRACT_${field.replace(/([A-Z])/gu, "_$1").toUpperCase()}`,
      `${field} 必须为空`,
    );
  }

  const postgrest = evidence?.postgrest;
  add(
    postgrest?.schemaReloaded === true
      && postgrest?.functionDiscoveryPassed === true
      && postgrest?.browserDeniedPassed === true
      && postgrest?.serviceRoleAllowedPassed === true,
    "POSTGREST_CONTRACT_NOT_PASSED",
    "PostgREST 刷新、函数发现及浏览器/服务端权限正反向必须全部通过",
  );

  const concurrency = evidence?.concurrency;
  add(
    /^[a-f0-9]{64}$/u.test(concurrency?.markerHash || ""),
    "TEST_MARKER_HASH_MISSING",
    "并发测试只可记录隔离标记的 SHA-256，不得记录原始标记",
  );
  add(
    concurrency?.cleanupRemainingRows === 0,
    "TEST_DATA_NOT_CLEANED",
    "隔离并发测试结束后不得残留测试数据",
  );
  add(
    isNonNegativeInteger(concurrency?.deadlocksBefore)
      && concurrency?.deadlocksAfter === concurrency?.deadlocksBefore,
    "DEADLOCK_DETECTED",
    "并发验收期间 deadlocks 计数不得增加",
  );
  add(
    Number.isFinite(concurrency?.lockWaitBudgetMs)
      && concurrency.lockWaitBudgetMs > 0
      && concurrency.lockWaitBudgetMs <= 10_000
      && Number.isFinite(concurrency?.maxObservedLockWaitMs)
      && concurrency.maxObservedLockWaitMs >= 0
      && concurrency.maxObservedLockWaitMs <= concurrency.lockWaitBudgetMs,
    "LOCK_WAIT_BUDGET_EXCEEDED",
    "最大锁等待必须处于明确且不超过 10 秒的预算内",
  );
  add(
    hasExactIds(concurrency?.scenarios, POLICY_ENFORCEMENT_SCENARIOS),
    "CONCURRENCY_SCENARIOS_INCOMPLETE",
    "并发验收场景集合不完整或存在重复项",
  );
  if (Array.isArray(concurrency?.scenarios)) {
    for (const scenario of concurrency.scenarios) {
      add(
        POLICY_ENFORCEMENT_SCENARIOS.includes(scenario?.id)
          && scenario?.status === "passed"
          && Number.isInteger(scenario?.attempts)
          && scenario.attempts >= 5
          && scenario?.consistencyViolations === 0,
        "CONCURRENCY_SCENARIO_FAILED",
        `并发场景 ${scenario?.id || "unknown"} 未通过至少 5 次一致性验证`,
      );
    }
  }

  const performance = evidence?.performance;
  add(
    hasExactIds(performance?.plans, POLICY_ENFORCEMENT_PLAN_CASES),
    "PLAN_CASES_INCOMPLETE",
    "查询计划证据集合不完整或存在重复项",
  );
  if (Array.isArray(performance?.plans)) {
    for (const plan of performance.plans) {
      add(
        POLICY_ENFORCEMENT_PLAN_CASES.includes(plan?.id)
          && plan?.status === "passed"
          && plan?.analyze === true
          && plan?.buffers === true
          && /^[a-f0-9]{64}$/u.test(plan?.planHash || "")
          && Number.isFinite(plan?.budgetMs)
          && plan.budgetMs > 0
          && plan.budgetMs <= 5_000
          && Number.isFinite(plan?.executionTimeMs)
          && plan.executionTimeMs >= 0
          && plan.executionTimeMs <= plan.budgetMs,
        "PLAN_BUDGET_FAILED",
        `查询计划 ${plan?.id || "unknown"} 缺失、超预算或未脱敏`,
      );
    }
  }
  add(
    performance?.pgStatStatementsReviewed === true
      && performance?.regressions === 0,
    "PERFORMANCE_REVIEW_NOT_PASSED",
    "pg_stat_statements 复核必须完成且不得保留性能回退",
  );

  const typeGeneration = evidence?.typeGeneration;
  const generatedAt = validDate(typeGeneration?.generatedAt);
  add(
    typeGeneration?.status === "passed"
      && typeGeneration?.drift === false
      && generatedAt !== null
      && generatedAt <= now + FUTURE_TOLERANCE_MS
      && now - generatedAt <= DAY_MS,
    "TYPE_GENERATION_NOT_PASSED",
    "远程类型必须在 24 小时内重新生成且无漂移",
  );
  add(
    evidence?.securityAdvisor?.errors === 0
      && evidence?.securityAdvisor?.unreviewedWarnings === 0,
    "SECURITY_ADVISOR_NOT_CLEAN",
    "安全顾问不得存在错误或未复核警告",
  );

  const sensitivePath = findSensitiveEvidence(evidence);
  add(
    sensitivePath === null,
    "SENSITIVE_EVIDENCE_REJECTED",
    sensitivePath
      ? `证据包含禁止保存的密钥、原始文本或查询内容：${sensitivePath}`
      : "证据不得包含密钥、原始文本或查询内容",
  );

  return { ok: errors.length === 0, errors };
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(
      projectRoot,
      "scripts",
      "verify-policy-enforcement-evidence.mjs",
    );
}

if (isMainModule()) {
  const [evidencePath] = positionalArgs();
  if (!evidencePath) {
    console.error("用法：pnpm run verify:policy-enforcement-evidence -- <证据 JSON 路径>");
    process.exitCode = 1;
  } else {
    try {
      const evidence = JSON.parse(readFileSync(resolve(evidencePath), "utf8"));
      const result = validatePolicyEnforcementEvidence(evidence, {
        releaseSha: currentGitSha(),
        migrationVersion: latestLocalMigrationVersion(),
        preflightSqlSha256: sha256File(),
      });
      console.log(JSON.stringify({
        ...result,
        environment: evidence.environment || null,
        projectRef: evidence.projectRef || null,
        releaseSha: evidence.releaseSha || null,
        schemaVersion: evidence.schemaVersion || null,
      }, null, 2));
      if (!result.ok) process.exitCode = 1;
    } catch (error) {
      console.error(JSON.stringify({
        ok: false,
        errors: [{
          code: "EVIDENCE_READ_FAILED",
          message: error instanceof Error ? error.message : String(error),
        }],
      }, null, 2));
      process.exitCode = 1;
    }
  }
}
