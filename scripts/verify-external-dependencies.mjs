import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";
import {
  currentGitSha,
  latestLocalMigrationVersion,
} from "./release-evidence.mjs";
import { findSensitiveEvidence } from "./verify-policy-enforcement-evidence.mjs";

const projectRoot = resolve(process.cwd());
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RECOVERY_AGE_MS = 90 * DAY_MS;
const MAX_ROTATION_WINDOW_MS = 366 * DAY_MS;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const CODE_PATTERN = /^[a-z][a-z0-9-]{1,79}$/u;
const PLACEHOLDER_PATTERN = /(?:^|-)\b(?:todo|tbd|replace|unknown|unassigned|not-selected|pending|none)\b(?:-|$)/iu;
const CREDENTIAL_SOURCES = Object.freeze([
  "deployment-vault",
  "managed-provider",
  "supabase-vault",
]);
const TOP_LEVEL_FIELDS = Object.freeze([
  "formatVersion",
  "environment",
  "projectRef",
  "releaseSha",
  "schemaVersion",
  "recordedAt",
  "unresolvedDecisionIds",
  "exceptionIds",
  "dependencies",
]);
const DEPENDENCY_FIELDS = Object.freeze([
  "id",
  "required",
  "status",
  "ownerRole",
  "providerCode",
  "decisionHash",
  "stopConditionCode",
  "credential",
  "recovery",
  "checks",
]);
const CREDENTIAL_FIELDS = Object.freeze([
  "source",
  "referenceHash",
  "verifiedAt",
  "rotationDueAt",
  "rotationRunbookHash",
]);
const RECOVERY_FIELDS = Object.freeze([
  "status",
  "completedAt",
  "evidenceHash",
]);
const CHECK_FIELDS = Object.freeze([
  "id",
  "status",
  "completedAt",
  "evidenceHash",
]);

export const EXTERNAL_DEPENDENCY_DEFINITIONS = Object.freeze([
  {
    id: "payment-wechat",
    optional: true,
    credentialRequired: true,
    stopConditionCode: "WECHAT_PAYMENT_NOT_READY",
    checks: [
      "merchant-account",
      "signature-verification",
      "webhook-replay",
      "refund",
      "reconciliation",
      "runtime-config",
    ],
  },
  {
    id: "payment-alipay",
    optional: true,
    credentialRequired: true,
    stopConditionCode: "ALIPAY_PAYMENT_NOT_READY",
    checks: [
      "merchant-account",
      "signature-verification",
      "webhook-replay",
      "refund",
      "reconciliation",
      "runtime-config",
    ],
  },
  {
    id: "smtp-auth",
    credentialRequired: true,
    stopConditionCode: "AUTH_EMAIL_NOT_READY",
    checks: [
      "sender-domain",
      "spf-dkim-dmarc",
      "delivery",
      "bounce",
      "rate-limit",
      "runtime-config",
    ],
  },
  {
    id: "ai-provider",
    credentialRequired: true,
    stopConditionCode: "AI_PROVIDER_NOT_READY",
    checks: [
      "pricing-version",
      "model-availability",
      "safety",
      "timeout-retry",
      "cost-limit",
      "runtime-config",
    ],
  },
  {
    id: "alerting",
    credentialRequired: true,
    stopConditionCode: "ALERTING_NOT_READY",
    checks: [
      "receiver",
      "severity-routing",
      "outbox-idempotency",
      "lease-recovery",
      "rate-limit",
      "dead-letter",
      "delivery",
      "escalation",
      "silence-expiry",
      "runtime-config",
    ],
  },
  {
    id: "database-backup",
    credentialRequired: true,
    stopConditionCode: "DATABASE_RECOVERY_NOT_READY",
    checks: [
      "backup",
      "restore",
      "rpo-rto",
      "encryption",
      "retention",
      "runtime-config",
    ],
  },
  {
    id: "storage-backup",
    credentialRequired: true,
    stopConditionCode: "STORAGE_RECOVERY_NOT_READY",
    checks: [
      "object-backup",
      "restore",
      "encryption",
      "retention",
      "orphan-reconciliation",
      "runtime-config",
    ],
  },
  {
    id: "compliance",
    credentialRequired: false,
    stopConditionCode: "COMPLIANCE_APPROVAL_NOT_READY",
    checks: [
      "terms",
      "privacy",
      "content-policy",
      "merchant-agreement",
      "copyright",
      "runtime-config",
    ],
  },
].map(definition => Object.freeze({
  ...definition,
  optional: Boolean(definition.optional),
  checks: Object.freeze([...definition.checks]),
})));

export const EXTERNAL_DEPENDENCY_IDS = Object.freeze(
  EXTERNAL_DEPENDENCY_DEFINITIONS.map(definition => definition.id),
);

function validDate(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : null;
}

function hasExactIds(items, expectedIds) {
  if (!Array.isArray(items) || items.length !== expectedIds.length) return false;
  const ids = items.map(item => item?.id);
  return new Set(ids).size === expectedIds.length
    && expectedIds.every(id => ids.includes(id));
}

function hasExactKeys(value, expectedKeys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === expectedKeys.length
    && expectedKeys.every(key => keys.includes(key));
}

function validOperationalCode(value) {
  return CODE_PATTERN.test(value || "") && !PLACEHOLDER_PATTERN.test(value);
}

export function validateExternalDependencies(evidence, {
  now = Date.now(),
  expectedEnvironment,
  expectedProjectRef,
  expectedReleaseSha,
  expectedSchemaVersion,
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };

  const environment = evidence?.environment;
  const recordedAt = validDate(evidence?.recordedAt);

  add(
    hasExactKeys(evidence, TOP_LEVEL_FIELDS),
    "EXTERNAL_DEPENDENCY_FIELDS_INVALID",
    "外部依赖矩阵包含缺失或未声明的顶层字段",
  );
  add(
    evidence?.formatVersion === 1,
    "UNSUPPORTED_EXTERNAL_DEPENDENCY_FORMAT",
    "外部依赖矩阵 formatVersion 必须为 1",
  );
  add(
    ["staging", "production"].includes(environment),
    "INVALID_EXTERNAL_DEPENDENCY_ENVIRONMENT",
    "外部依赖矩阵环境必须为 staging 或 production",
  );
  add(
    expectedEnvironment === undefined || environment === expectedEnvironment,
    "EXTERNAL_DEPENDENCY_ENVIRONMENT_MISMATCH",
    "外部依赖矩阵与发布目标环境不一致",
  );
  add(
    /^[a-z0-9]{20}$/u.test(evidence?.projectRef || ""),
    "INVALID_EXTERNAL_DEPENDENCY_PROJECT",
    "外部依赖矩阵 projectRef 无效",
  );
  add(
    expectedProjectRef === undefined || evidence?.projectRef === expectedProjectRef,
    "EXTERNAL_DEPENDENCY_PROJECT_MISMATCH",
    "外部依赖矩阵与发布目标项目不一致",
  );
  add(
    /^[a-f0-9]{40}$/u.test(evidence?.releaseSha || ""),
    "INVALID_EXTERNAL_DEPENDENCY_RELEASE",
    "外部依赖矩阵 releaseSha 必须是完整 Git SHA",
  );
  add(
    expectedReleaseSha === undefined || evidence?.releaseSha === expectedReleaseSha,
    "EXTERNAL_DEPENDENCY_RELEASE_MISMATCH",
    "外部依赖矩阵未绑定待发布 Git 提交",
  );
  add(
    /^\d{14}$/u.test(evidence?.schemaVersion || ""),
    "INVALID_EXTERNAL_DEPENDENCY_SCHEMA",
    "外部依赖矩阵 schemaVersion 必须是 14 位迁移版本",
  );
  add(
    expectedSchemaVersion === undefined
      || evidence?.schemaVersion === expectedSchemaVersion,
    "EXTERNAL_DEPENDENCY_SCHEMA_MISMATCH",
    "外部依赖矩阵未绑定待发布数据库版本",
  );
  add(
    recordedAt !== null
      && recordedAt <= now + FUTURE_TOLERANCE_MS
      && now - recordedAt <= DAY_MS,
    "EXTERNAL_DEPENDENCY_EVIDENCE_EXPIRED",
    "外部依赖矩阵必须在 24 小时内重新确认",
  );
  add(
    Array.isArray(evidence?.unresolvedDecisionIds)
      && evidence.unresolvedDecisionIds.length === 0,
    "EXTERNAL_DEPENDENCY_DECISIONS_OPEN",
    "外部依赖矩阵仍有未完成的业务或供应商决策",
  );
  add(
    Array.isArray(evidence?.exceptionIds) && evidence.exceptionIds.length === 0,
    "EXTERNAL_DEPENDENCY_EXCEPTIONS_OPEN",
    "外部依赖矩阵不接受绕过上线阻断项的例外",
  );
  add(
    hasExactIds(evidence?.dependencies, EXTERNAL_DEPENDENCY_IDS),
    "EXTERNAL_DEPENDENCY_SET_INVALID",
    "外部依赖矩阵必须且只能包含 8 类规定依赖",
  );

  const dependencies = Array.isArray(evidence?.dependencies)
    ? evidence.dependencies
    : [];
  add(
    dependencies.some(item => item?.id === "payment-wechat" && item?.required === true)
      || dependencies.some(item => item?.id === "payment-alipay" && item?.required === true),
    "EXTERNAL_PAYMENT_CHANNEL_REQUIRED",
    "微信支付和支付宝至少必须选择一个作为上线渠道",
  );
  for (const definition of EXTERNAL_DEPENDENCY_DEFINITIONS) {
    const dependency = dependencies.find(item => item?.id === definition.id);
    if (!dependency) continue;

    add(
      hasExactKeys(dependency, DEPENDENCY_FIELDS),
      "EXTERNAL_DEPENDENCY_FIELDS_INVALID",
      `外部依赖 ${definition.id} 包含缺失或未声明字段`,
    );
    add(
      typeof dependency.required === "boolean",
      "EXTERNAL_DEPENDENCY_REQUIRED_FLAG_INVALID",
      `外部依赖 ${definition.id} 必须明确 required 布尔值`,
    );
    add(
      definition.optional || dependency.required === true,
      "EXTERNAL_DEPENDENCY_CANNOT_BE_DISABLED",
      `外部依赖 ${definition.id} 是生产必需项，不允许标记为非必需`,
    );
    if (definition.optional && dependency.required === false) {
      add(
        dependency.status === "not-required"
          && dependency.providerCode === "not-required-by-launch-scope"
          && HASH_PATTERN.test(dependency.decisionHash || "")
          && dependency.stopConditionCode === definition.stopConditionCode
          && dependency.credential === null
          && dependency.recovery === null
          && Array.isArray(dependency.checks)
          && dependency.checks.length === 0,
        "EXTERNAL_DEPENDENCY_OPT_OUT_INVALID",
        `外部依赖 ${definition.id} 的非必需决定缺少固定状态、决策哈希或空运行材料`,
      );
      continue;
    }
    add(
      dependency.status === "ready",
      "EXTERNAL_DEPENDENCY_NOT_READY",
      `外部依赖 ${definition.id} 尚未达到 ready`,
    );
    add(
      validOperationalCode(dependency.ownerRole),
      "EXTERNAL_DEPENDENCY_OWNER_INVALID",
      `外部依赖 ${definition.id} 必须绑定非占位的责任角色`,
    );
    add(
      validOperationalCode(dependency.providerCode),
      "EXTERNAL_DEPENDENCY_PROVIDER_INVALID",
      `外部依赖 ${definition.id} 必须绑定已决定的供应商或内部方案`,
    );
    add(
      HASH_PATTERN.test(dependency.decisionHash || ""),
      "EXTERNAL_DEPENDENCY_DECISION_HASH_MISSING",
      `外部依赖 ${definition.id} 缺少脱敏决策记录哈希`,
    );
    add(
      dependency.stopConditionCode === definition.stopConditionCode,
      "EXTERNAL_DEPENDENCY_STOP_CONDITION_INVALID",
      `外部依赖 ${definition.id} 的停止条件代码不正确`,
    );

    if (definition.credentialRequired) {
      const credential = dependency.credential;
      const verifiedAt = validDate(credential?.verifiedAt);
      const rotationDueAt = validDate(credential?.rotationDueAt);
      add(
        hasExactKeys(credential, CREDENTIAL_FIELDS),
        "EXTERNAL_DEPENDENCY_CREDENTIAL_FIELDS_INVALID",
        `外部依赖 ${definition.id} 的凭据引用结构不符合白名单`,
      );
      add(
        CREDENTIAL_SOURCES.includes(credential?.source),
        "EXTERNAL_DEPENDENCY_CREDENTIAL_SOURCE_INVALID",
        `外部依赖 ${definition.id} 的凭据来源必须是受控保管位置`,
      );
      add(
        HASH_PATTERN.test(credential?.referenceHash || ""),
        "EXTERNAL_DEPENDENCY_CREDENTIAL_REFERENCE_MISSING",
        `外部依赖 ${definition.id} 只能记录凭据引用的 SHA-256`,
      );
      add(
        verifiedAt !== null
          && verifiedAt <= now + FUTURE_TOLERANCE_MS
          && now - verifiedAt <= DAY_MS,
        "EXTERNAL_DEPENDENCY_CREDENTIAL_NOT_VERIFIED",
        `外部依赖 ${definition.id} 的凭据可用性须在 24 小时内复核`,
      );
      add(
        rotationDueAt !== null
          && rotationDueAt > now
          && rotationDueAt - now <= MAX_ROTATION_WINDOW_MS,
        "EXTERNAL_DEPENDENCY_ROTATION_INVALID",
        `外部依赖 ${definition.id} 缺少未来 366 天内的轮换期限`,
      );
      add(
        HASH_PATTERN.test(credential?.rotationRunbookHash || ""),
        "EXTERNAL_DEPENDENCY_ROTATION_RUNBOOK_MISSING",
        `外部依赖 ${definition.id} 缺少脱敏轮换手册哈希`,
      );
    } else {
      add(
        dependency.credential === null,
        "EXTERNAL_DEPENDENCY_CREDENTIAL_NOT_APPLICABLE",
        `外部依赖 ${definition.id} 不应记录凭据对象`,
      );
    }

    const recovery = dependency.recovery;
    const recoveryCompletedAt = validDate(recovery?.completedAt);
    add(
      hasExactKeys(recovery, RECOVERY_FIELDS),
      "EXTERNAL_DEPENDENCY_RECOVERY_FIELDS_INVALID",
      `外部依赖 ${definition.id} 的恢复证据结构不符合白名单`,
    );
    add(
      recovery?.status === "passed"
        && recoveryCompletedAt !== null
        && recoveryCompletedAt <= now + FUTURE_TOLERANCE_MS
        && now - recoveryCompletedAt <= MAX_RECOVERY_AGE_MS
        && HASH_PATTERN.test(recovery?.evidenceHash || ""),
      "EXTERNAL_DEPENDENCY_RECOVERY_NOT_PASSED",
      `外部依赖 ${definition.id} 缺少 90 天内的恢复或应急演练证据`,
    );
    add(
      hasExactIds(dependency.checks, definition.checks),
      "EXTERNAL_DEPENDENCY_CHECK_SET_INVALID",
      `外部依赖 ${definition.id} 的验收检查集合不完整`,
    );
    if (Array.isArray(dependency.checks)) {
      for (const check of dependency.checks) {
        const completedAt = validDate(check?.completedAt);
        add(
          hasExactKeys(check, CHECK_FIELDS),
          "EXTERNAL_DEPENDENCY_CHECK_FIELDS_INVALID",
          `外部依赖 ${definition.id} 的检查 ${check?.id || "unknown"} 包含未声明字段`,
        );
        add(
          definition.checks.includes(check?.id)
            && check?.status === "passed"
            && completedAt !== null
            && completedAt <= now + FUTURE_TOLERANCE_MS
            && now - completedAt <= DAY_MS
            && HASH_PATTERN.test(check?.evidenceHash || ""),
          "EXTERNAL_DEPENDENCY_CHECK_NOT_PASSED",
          `外部依赖 ${definition.id} 的检查 ${check?.id || "unknown"} 未通过或已过期`,
        );
      }
    }
  }

  const sensitivePath = findSensitiveEvidence(evidence, "externalDependencies");
  add(
    sensitivePath === null,
    "EXTERNAL_DEPENDENCY_SENSITIVE_MATERIAL_REJECTED",
    sensitivePath
      ? `外部依赖矩阵包含禁止保存的敏感材料：${sensitivePath}`
      : "外部依赖矩阵不得包含密钥、连接串或原始业务内容",
  );

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      environment: environment || null,
      projectRef: evidence?.projectRef || null,
      dependencyCount: dependencies.length,
      readyCount: dependencies.filter(item => item?.status === "ready").length,
    },
  };
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(
      projectRoot,
      "scripts",
      "verify-external-dependencies.mjs",
    );
}

if (isMainModule()) {
  const [evidencePath] = positionalArgs();
  if (!evidencePath) {
    console.error("用法：pnpm run verify:external-dependencies -- <外部依赖矩阵 JSON 路径>");
    process.exitCode = 1;
  } else {
    try {
      const evidence = JSON.parse(readFileSync(resolve(evidencePath), "utf8"));
      const result = validateExternalDependencies(evidence, {
        expectedReleaseSha: currentGitSha(),
        expectedSchemaVersion: latestLocalMigrationVersion(),
      });
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
    } catch (error) {
      console.error(JSON.stringify({
        ok: false,
        errors: [{
          code: "EXTERNAL_DEPENDENCY_READ_FAILED",
          message: error instanceof Error ? error.message : String(error),
        }],
      }, null, 2));
      process.exitCode = 1;
    }
  }
}
