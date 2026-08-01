import { createHash } from "node:crypto";
import {
  lstatSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import {
  dirname,
  isAbsolute,
  relative,
  resolve,
} from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";
import {
  currentGitSha,
  latestLocalMigrationVersion,
  validateReleaseEvidence,
} from "./release-evidence.mjs";
import {
  validateDeploymentHealthEvidence,
} from "./verify-deployment-health.mjs";
import {
  validateExternalDependencies,
} from "./verify-external-dependencies.mjs";
import {
  runtimeContractSha256 as currentRuntimeContractSha256,
  validateRuntimeConfigurationEvidence,
} from "./verify-runtime-config.mjs";
import {
  findSensitiveEvidence,
  sha256File,
  validatePolicyEnforcementEvidence,
} from "./verify-policy-enforcement-evidence.mjs";

const projectRoot = resolve(process.cwd());
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export const RELEASE_GATE_ARTIFACT_IDS = Object.freeze([
  "release-evidence",
  "policy-enforcement-evidence",
  "deployment-health",
  "external-dependencies",
  "runtime-config",
]);

export const RELEASE_GATE_RETENTION_DAYS = Object.freeze({
  staging: 30,
  production: 180,
});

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

export function isSafeRelativeArtifactPath(value) {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 240
    && !isAbsolute(value)
    && !value.includes("\\")
    && !value.split("/").some(segment => ["", ".", ".."].includes(segment))
    && /^[a-zA-Z0-9][a-zA-Z0-9._/-]*\.json$/u.test(value);
}

function sha256Buffer(value) {
  return createHash("sha256").update(value).digest("hex");
}

function resolveArtifactPath(manifestPath, artifactPath) {
  if (!isSafeRelativeArtifactPath(artifactPath)) {
    throw new Error(`不安全的证据相对路径：${artifactPath || "<empty>"}`);
  }
  const baseDirectory = realpathSync(dirname(resolve(manifestPath)));
  const candidate = resolve(baseDirectory, artifactPath);
  const artifactStats = lstatSync(candidate);
  if (artifactStats.isSymbolicLink() || !artifactStats.isFile()) {
    throw new Error(`证据必须是普通 JSON 文件：${artifactPath}`);
  }
  const realCandidate = realpathSync(candidate);
  const relativeCandidate = relative(baseDirectory, realCandidate);
  if (relativeCandidate.startsWith("..") || isAbsolute(relativeCandidate)) {
    throw new Error(`证据路径越出索引目录：${artifactPath}`);
  }
  return realCandidate;
}

export function loadReleaseGateBundle(manifestPath) {
  const resolvedManifestPath = resolve(manifestPath);
  const manifest = JSON.parse(readFileSync(resolvedManifestPath, "utf8"));
  const artifactContents = {};

  for (const artifact of Array.isArray(manifest?.artifacts) ? manifest.artifacts : []) {
    const resolvedArtifactPath = resolveArtifactPath(
      resolvedManifestPath,
      artifact?.path,
    );
    const raw = readFileSync(resolvedArtifactPath);
    artifactContents[artifact.id] = {
      evidence: JSON.parse(raw.toString("utf8")),
      sha256: sha256Buffer(raw),
    };
  }

  return { manifest, artifactContents };
}

export function validateReleaseGate(manifest, artifactContents, {
  now = Date.now(),
  releaseSha,
  migrationVersion,
  preflightSqlSha256,
  runtimeConfigContractSha256,
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };

  const environment = manifest?.environment;
  const minimumRetentionDays = RELEASE_GATE_RETENTION_DAYS[environment];
  const createdAt = validDate(manifest?.createdAt);
  const retainUntil = validDate(manifest?.retainUntil);

  add(
    manifest?.formatVersion === 1,
    "UNSUPPORTED_GATE_FORMAT",
    "发布门禁索引 formatVersion 必须为 1",
  );
  add(
    ["staging", "production"].includes(environment),
    "INVALID_GATE_ENVIRONMENT",
    "发布门禁环境必须为 staging 或 production",
  );
  add(
    /^[a-z0-9]{20}$/u.test(manifest?.projectRef || ""),
    "INVALID_GATE_PROJECT",
    "发布门禁 projectRef 无效",
  );
  add(
    /^[a-z0-9]{20}$/u.test(manifest?.productionProjectRef || "")
      && (
        (environment === "staging"
          && manifest.productionProjectRef !== manifest.projectRef)
        || (environment === "production"
          && manifest.productionProjectRef === manifest.projectRef)
      ),
    "GATE_ENVIRONMENT_NOT_ISOLATED",
    "预发布必须与生产项目隔离，生产索引必须指向声明的生产项目",
  );
  add(
    manifest?.releaseSha === releaseSha,
    "GATE_RELEASE_MISMATCH",
    "发布门禁必须绑定当前 Git 提交",
  );
  add(
    manifest?.schemaVersion === migrationVersion,
    "GATE_SCHEMA_MISMATCH",
    "发布门禁必须绑定本地最新迁移版本",
  );
  add(
    createdAt !== null
      && createdAt <= now + FUTURE_TOLERANCE_MS
      && now - createdAt <= DAY_MS,
    "GATE_INDEX_EXPIRED",
    "发布门禁索引必须在 24 小时内生成",
  );
  add(
    Number.isInteger(manifest?.retentionDays)
      && Number.isInteger(minimumRetentionDays)
      && manifest.retentionDays >= minimumRetentionDays,
    "GATE_RETENTION_TOO_SHORT",
    "预发布证据至少保留 30 天，生产证据至少保留 180 天",
  );
  add(
    createdAt !== null
      && retainUntil !== null
      && retainUntil > now
      && retainUntil - createdAt >= (minimumRetentionDays || 0) * DAY_MS,
    "GATE_RETAIN_UNTIL_INVALID",
    "索引 retainUntil 未覆盖最低保留期",
  );

  const definitions = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];
  add(
    hasExactIds(definitions, RELEASE_GATE_ARTIFACT_IDS),
    "GATE_ARTIFACT_SET_INVALID",
    "发布门禁必须且只能包含五类唯一证据",
  );
  add(
    new Set(definitions.map(item => item?.path)).size === definitions.length,
    "GATE_ARTIFACT_PATH_REUSED",
    "不同证据不得复用同一个文件路径",
  );

  for (const definition of definitions) {
    const artifactCreatedAt = validDate(definition?.createdAt);
    const artifactRetainUntil = validDate(definition?.retainUntil);
    const loadedArtifact = artifactContents?.[definition?.id];
    add(
      RELEASE_GATE_ARTIFACT_IDS.includes(definition?.id),
      "GATE_ARTIFACT_UNKNOWN",
      `未知证据类型：${definition?.id || "<empty>"}`,
    );
    add(
      isSafeRelativeArtifactPath(definition?.path),
      "GATE_ARTIFACT_PATH_UNSAFE",
      `证据路径不安全：${definition?.path || "<empty>"}`,
    );
    add(
      /^[a-f0-9]{64}$/u.test(definition?.sha256 || "")
        && loadedArtifact?.sha256 === definition.sha256,
      "GATE_ARTIFACT_HASH_MISMATCH",
      `证据 ${definition?.id || "unknown"} 的 SHA-256 不匹配`,
    );
    add(
      artifactCreatedAt !== null
        && artifactCreatedAt <= now + FUTURE_TOLERANCE_MS
        && now - artifactCreatedAt <= DAY_MS
        && createdAt !== null
        && artifactCreatedAt <= createdAt + FUTURE_TOLERANCE_MS,
      "GATE_ARTIFACT_EXPIRED",
      `证据 ${definition?.id || "unknown"} 已过期或晚于索引`,
    );
    add(
      artifactRetainUntil !== null
        && retainUntil !== null
        && artifactRetainUntil >= retainUntil,
      "GATE_ARTIFACT_RETENTION_TOO_SHORT",
      `证据 ${definition?.id || "unknown"} 保留期短于索引`,
    );
    add(
      loadedArtifact?.evidence && typeof loadedArtifact.evidence === "object",
      "GATE_ARTIFACT_NOT_LOADED",
      `证据 ${definition?.id || "unknown"} 未加载`,
    );
  }

  const releaseEvidence = artifactContents?.["release-evidence"]?.evidence;
  const policyEvidence = artifactContents?.["policy-enforcement-evidence"]?.evidence;
  const healthEvidence = artifactContents?.["deployment-health"]?.evidence;
  const externalDependencies = artifactContents?.["external-dependencies"]?.evidence;
  const runtimeConfiguration = artifactContents?.["runtime-config"]?.evidence;

  const releaseResult = validateReleaseEvidence(releaseEvidence, {
    now,
    releaseSha,
    migrationVersion,
  });
  for (const error of releaseResult.errors) {
    errors.push({
      code: `RELEASE_${error.code}`,
      message: error.message,
    });
  }
  add(
    releaseEvidence?.environment === environment
      && releaseEvidence?.projectRef === manifest?.projectRef,
    "RELEASE_TARGET_MISMATCH",
    "通用发布证据与门禁目标环境或项目不一致",
  );

  const policyResult = validatePolicyEnforcementEvidence(policyEvidence, {
    now,
    releaseSha,
    migrationVersion,
    preflightSqlSha256,
  });
  for (const error of policyResult.errors) {
    errors.push({
      code: `POLICY_${error.code}`,
      message: error.message,
    });
  }
  add(
    policyEvidence?.productionProjectRef === manifest?.productionProjectRef
      && (
        (environment === "staging"
          && policyEvidence?.projectRef === manifest?.projectRef)
        || (environment === "production"
          && policyEvidence?.projectRef !== manifest?.projectRef)
      ),
    "POLICY_TARGET_MISMATCH",
    "策略证据未绑定正确的独立预发布与生产项目关系",
  );

  const healthResult = validateDeploymentHealthEvidence(healthEvidence, {
    now,
    expectedEnvironment: environment,
    expectedProjectRef: manifest?.projectRef,
    expectedReleaseSha: releaseSha,
    expectedSchemaVersion: migrationVersion,
  });
  for (const code of healthResult.errors) {
    errors.push({
      code: code.startsWith("HEALTH_") ? code : `HEALTH_${code}`,
      message: `部署健康证据失败：${code}`,
    });
  }

  const externalResult = validateExternalDependencies(externalDependencies, {
    now,
    expectedEnvironment: environment,
    expectedProjectRef: manifest?.projectRef,
    expectedReleaseSha: releaseSha,
    expectedSchemaVersion: migrationVersion,
  });
  for (const error of externalResult.errors) {
    errors.push({
      code: error.code.startsWith("EXTERNAL_")
        ? error.code
        : `EXTERNAL_${error.code}`,
      message: error.message,
    });
  }

  const resolvedRuntimeContractSha256 = runtimeConfigContractSha256
    || currentRuntimeContractSha256();
  const runtimeResult = validateRuntimeConfigurationEvidence(
    runtimeConfiguration,
    externalDependencies,
    {
      now,
      expectedEnvironment: environment,
      expectedProjectRef: manifest?.projectRef,
      expectedReleaseSha: releaseSha,
      expectedSchemaVersion: migrationVersion,
      expectedContractSha256: resolvedRuntimeContractSha256,
    },
  );
  for (const error of runtimeResult.errors) {
    errors.push({
      code: error.code.startsWith("RUNTIME_")
        ? error.code
        : `RUNTIME_${error.code}`,
      message: error.message,
    });
  }

  const definitionById = Object.fromEntries(
    definitions.map(definition => [definition?.id, definition]),
  );
  const policyCreatedAt = validDate(policyEvidence?.recordedAt);
  const healthCreatedAt = validDate(healthEvidence?.recordedAt);
  const externalCreatedAt = validDate(externalDependencies?.recordedAt);
  const runtimeCreatedAt = validDate(runtimeConfiguration?.recordedAt);
  add(
    policyCreatedAt !== null
      && validDate(definitionById["policy-enforcement-evidence"]?.createdAt)
        === policyCreatedAt,
    "POLICY_INDEX_TIME_MISMATCH",
    "策略证据时间必须与索引完全一致",
  );
  add(
    healthCreatedAt !== null
      && validDate(definitionById["deployment-health"]?.createdAt)
        === healthCreatedAt,
    "HEALTH_INDEX_TIME_MISMATCH",
    "部署健康证据时间必须与索引完全一致",
  );
  add(
    externalCreatedAt !== null
      && validDate(definitionById["external-dependencies"]?.createdAt)
        === externalCreatedAt,
    "EXTERNAL_INDEX_TIME_MISMATCH",
    "外部依赖矩阵时间必须与索引完全一致",
  );
  add(
    runtimeCreatedAt !== null
      && validDate(definitionById["runtime-config"]?.createdAt)
        === runtimeCreatedAt,
    "RUNTIME_INDEX_TIME_MISMATCH",
    "运行时配置证据时间必须与索引完全一致",
  );

  const requiredDependencies = Array.isArray(externalDependencies?.dependencies)
    ? externalDependencies.dependencies.filter(item => item?.required === true)
    : [];
  const runtimeArtifactHash = definitionById["runtime-config"]?.sha256;
  for (const dependency of requiredDependencies) {
    const runtimeCheck = Array.isArray(dependency?.checks)
      ? dependency.checks.find(check => check?.id === "runtime-config")
      : null;
    add(
      runtimeCheck?.status === "passed"
        && runtimeCheck?.evidenceHash === runtimeArtifactHash
        && validDate(runtimeCheck?.completedAt) === runtimeCreatedAt,
      "RUNTIME_EXTERNAL_BINDING_MISMATCH",
      `外部依赖 ${dependency?.id || "unknown"} 未绑定同一份运行时配置证据`,
    );
  }

  const sensitivePath = findSensitiveEvidence({
    manifest,
    releaseEvidence,
    policyEvidence,
    healthEvidence,
    externalDependencies,
    runtimeConfiguration,
  }, "releaseGate");
  add(
    sensitivePath === null,
    "GATE_SENSITIVE_MATERIAL_REJECTED",
    sensitivePath
      ? `发布证据包包含禁止保存的敏感材料：${sensitivePath}`
      : "发布证据包不得包含密钥、连接串或原始业务文本",
  );

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      environment: environment || null,
      projectRef: manifest?.projectRef || null,
      releaseSha: manifest?.releaseSha || null,
      schemaVersion: manifest?.schemaVersion || null,
      retentionDays: manifest?.retentionDays || null,
      artifactCount: definitions.length,
    },
  };
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(
      projectRoot,
      "scripts",
      "verify-release-gate.mjs",
    );
}

if (isMainModule()) {
  const [manifestPath] = positionalArgs();
  if (!manifestPath) {
    console.error("用法：pnpm run verify:release-gate -- <发布门禁索引 JSON 路径>");
    process.exitCode = 1;
  } else {
    try {
      const bundle = loadReleaseGateBundle(manifestPath);
      const result = validateReleaseGate(bundle.manifest, bundle.artifactContents, {
        releaseSha: currentGitSha(),
        migrationVersion: latestLocalMigrationVersion(),
        preflightSqlSha256: sha256File(),
        runtimeConfigContractSha256: currentRuntimeContractSha256(),
      });
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
    } catch (error) {
      console.error(JSON.stringify({
        ok: false,
        errors: [{
          code: "RELEASE_GATE_READ_FAILED",
          message: error instanceof Error ? error.message : String(error),
        }],
      }, null, 2));
      process.exitCode = 1;
    }
  }
}
