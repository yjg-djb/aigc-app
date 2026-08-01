import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";

const projectRoot = resolve(process.cwd());
const migrationDirectory = resolve(projectRoot, "supabase", "migrations");
const DAY_MS = 24 * 60 * 60 * 1000;

export function latestLocalMigrationVersion(directory = migrationDirectory) {
  const migrations = readdirSync(directory)
    .filter(name => /^\d{14}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
  return migrations.at(-1)?.slice(0, 14) || "";
}

export function currentGitSha(root = projectRoot) {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function validDate(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function validateReleaseEvidence(evidence, {
  now = Date.now(),
  releaseSha,
  migrationVersion,
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };

  add(
    ["staging", "production"].includes(evidence?.environment),
    "INVALID_ENVIRONMENT",
    "environment 必须是 staging 或 production",
  );
  add(
    /^[a-z0-9]{20}$/u.test(evidence?.projectRef || ""),
    "INVALID_PROJECT_REF",
    "projectRef 不是有效的 Supabase 项目标识",
  );
  add(
    evidence?.releaseSha === releaseSha,
    "RELEASE_SHA_MISMATCH",
    "releaseSha 必须等于当前 Git 提交",
  );
  add(
    evidence?.schemaVersion === migrationVersion,
    "LOCAL_SCHEMA_MISMATCH",
    "schemaVersion 必须等于本地最新迁移版本",
  );
  add(
    evidence?.remoteMigrationVersion === migrationVersion,
    "REMOTE_SCHEMA_MISMATCH",
    "remoteMigrationVersion 必须等于本地最新迁移版本",
  );

  if (evidence?.environment === "production") {
    const backupAt = validDate(evidence?.backup?.createdAt);
    add(
      ["supabase_daily", "pitr", "external"].includes(evidence?.backup?.mode),
      "BACKUP_MODE_MISSING",
      "生产发布必须声明可恢复的备份方式",
    );
    add(
      typeof evidence?.backup?.reference === "string"
        && evidence.backup.reference.trim().length >= 6,
      "BACKUP_REFERENCE_MISSING",
      "生产发布必须记录备份引用",
    );
    add(
      backupAt !== null
        && backupAt <= now + 5 * 60 * 1000
        && now - backupAt <= DAY_MS,
      "BACKUP_TOO_OLD",
      "生产备份必须有效且在发布前 24 小时内生成",
    );
    add(
      evidence?.backup?.includesDatabase === true,
      "DATABASE_BACKUP_MISSING",
      "备份必须包含数据库",
    );
    add(
      evidence?.backup?.includesStorageObjects === true,
      "STORAGE_BACKUP_MISSING",
      "备份必须单独包含 Supabase Storage 实际文件",
    );

    const drillAt = validDate(evidence?.restoreDrill?.completedAt);
    add(
      evidence?.restoreDrill?.status === "passed",
      "RESTORE_DRILL_NOT_PASSED",
      "生产发布前必须有通过的恢复演练",
    );
    add(
      drillAt !== null
        && drillAt <= now + 5 * 60 * 1000
        && now - drillAt <= 90 * DAY_MS,
      "RESTORE_DRILL_EXPIRED",
      "恢复演练必须有效且在 90 天内完成",
    );
    add(
      /^[a-z0-9]{20}$/u.test(evidence?.restoreDrill?.targetProjectRef || "")
        && evidence.restoreDrill.targetProjectRef !== evidence.projectRef,
      "UNSAFE_RESTORE_TARGET",
      "恢复演练必须使用独立的非生产项目",
    );
  }

  return { ok: errors.length === 0, errors };
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(projectRoot, "scripts", "release-evidence.mjs");
}

if (isMainModule()) {
  const [evidencePath] = positionalArgs();
  if (!evidencePath) {
    console.error("用法：pnpm run verify:release-evidence -- <证据 JSON 路径>");
    process.exitCode = 1;
  } else {
    try {
      const evidence = JSON.parse(readFileSync(resolve(evidencePath), "utf8"));
      const result = validateReleaseEvidence(evidence, {
        releaseSha: currentGitSha(),
        migrationVersion: latestLocalMigrationVersion(),
      });
      console.log(JSON.stringify({
        ...result,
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
