import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";

import { positionalArgs } from "./lib/cli-args.mjs";
import {
  parseEnvSource,
  projectRefFromSupabaseUrl,
  readEnvFile,
} from "./lib/env-file.mjs";
import { latestLocalMigrationVersion } from "./release-evidence.mjs";

const projectRoot = resolve(process.cwd());

function envValue(env, key) {
  if (env instanceof Map) return env.get(key) || "";
  return env?.[key] || "";
}

function validHttpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
      && !["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

function validPort(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535;
}

export function validateStagingEnvironment(env, {
  productionProjectRef,
  migrationVersion,
} = {}) {
  const errors = [];
  const add = (condition, code, message) => {
    if (!condition) errors.push({ code, message });
  };
  const projectRef = envValue(env, "SUPABASE_PROJECT_REF");
  const serverUrl = envValue(env, "SUPABASE_URL");
  const publicUrl = envValue(env, "VITE_SUPABASE_URL");
  const secretKey = envValue(env, "SUPABASE_SECRET_KEY");
  const legacyServiceKey = envValue(env, "SUPABASE_SERVICE_ROLE_KEY");
  const publishableKey = envValue(env, "VITE_SUPABASE_PUBLISHABLE_KEY");
  const serverUrlRef = projectRefFromSupabaseUrl(serverUrl);
  const publicUrlRef = projectRefFromSupabaseUrl(publicUrl);

  add(
    envValue(env, "APP_ENV") === "staging",
    "INVALID_APP_ENV",
    "APP_ENV 必须明确为 staging",
  );
  add(
    envValue(env, "AI_WORKER_DEPLOYMENT_SCOPE") === "staging",
    "INVALID_WORKER_DEPLOYMENT_SCOPE",
    "AI_WORKER_DEPLOYMENT_SCOPE 必须明确为 staging",
  );
  add(
    envValue(env, "NODE_ENV") === "production",
    "INVALID_NODE_ENV",
    "预发布必须运行 production 模式",
  );
  add(
    envValue(env, "API_HOST") === "0.0.0.0",
    "INVALID_API_HOST",
    "预发布 API_HOST 必须为 0.0.0.0，才能接收容器外部流量",
  );
  add(
    validPort(envValue(env, "API_PORT")),
    "INVALID_API_PORT",
    "预发布 API_PORT 必须是 1–65535 之间的整数",
  );
  add(
    /^[a-z0-9]{20}$/u.test(projectRef),
    "INVALID_PROJECT_REF",
    "SUPABASE_PROJECT_REF 不是有效的项目标识",
  );
  add(
    /^[a-z0-9]{20}$/u.test(productionProjectRef || ""),
    "PRODUCTION_PROJECT_UNKNOWN",
    "无法从生产环境文件确认当前项目标识",
  );
  add(
    Boolean(projectRef) && projectRef !== productionProjectRef,
    "STAGING_REUSES_PRODUCTION",
    "预发布项目不能与当前项目相同",
  );
  add(
    Boolean(serverUrlRef) && serverUrlRef === projectRef,
    "SERVER_URL_PROJECT_MISMATCH",
    "SUPABASE_URL 必须属于预发布项目",
  );
  add(
    Boolean(publicUrlRef) && publicUrlRef === projectRef && publicUrl === serverUrl,
    "PUBLIC_URL_PROJECT_MISMATCH",
    "前后端 Supabase URL 必须指向同一预发布项目",
  );
  add(
    secretKey.startsWith("sb_secret_"),
    "INVALID_SECRET_KEY",
    "预发布必须配置现代 SUPABASE_SECRET_KEY",
  );
  add(
    !legacyServiceKey,
    "LEGACY_SERVICE_ROLE_PRESENT",
    "预发布不得继续配置旧 SUPABASE_SERVICE_ROLE_KEY",
  );
  add(
    publishableKey.startsWith("sb_publishable_"),
    "INVALID_PUBLISHABLE_KEY",
    "预发布必须配置现代 Publishable Key",
  );
  add(
    Boolean(publishableKey) && publishableKey !== secretKey,
    "PUBLIC_SECRET_EXPOSURE",
    "浏览器 Publishable Key 不能等于服务端 Secret Key",
  );
  add(
    validHttpsOrigin(envValue(env, "APP_ORIGIN")),
    "INVALID_APP_ORIGIN",
    "预发布 APP_ORIGIN 必须是非本机 HTTPS Origin",
  );
  add(
    envValue(env, "ENABLE_PRESENTATION_DEMO") === "false",
    "PRESENTATION_DEMO_NOT_DISABLED",
    "预发布必须显式关闭演示模式",
  );
  add(
    envValue(env, "APP_SCHEMA_VERSION") === migrationVersion,
    "SCHEMA_VERSION_MISMATCH",
    "APP_SCHEMA_VERSION 必须等于本地最新迁移版本",
  );
  add(
    Boolean(envValue(env, "AI_ASSET_BUCKET")),
    "ASSET_BUCKET_MISSING",
    "预发布必须声明独立的 AI 私有素材桶",
  );

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      projectRef: projectRef || null,
      productionProjectRef: productionProjectRef || null,
      appOrigin: envValue(env, "APP_ORIGIN") || null,
      schemaVersion: envValue(env, "APP_SCHEMA_VERSION") || null,
    },
  };
}

function isMainModule() {
  return process.argv[1]
    && resolve(process.argv[1]) === resolve(projectRoot, "scripts", "verify-staging-environment.mjs");
}

if (isMainModule()) {
  const [stagingFileArgument, productionFileArgument] = positionalArgs();
  const stagingPath = resolve(projectRoot, stagingFileArgument || ".env.staging.local");
  const productionPath = resolve(projectRoot, productionFileArgument || ".env.local");

  if (!existsSync(stagingPath) || !existsSync(productionPath)) {
    console.error(JSON.stringify({
      ok: false,
      errors: [{
        code: "ENV_FILE_MISSING",
        message: `需要 ${basename(stagingPath)} 和 ${basename(productionPath)}`,
      }],
    }, null, 2));
    process.exitCode = 1;
  } else {
    const stagingEnv = readEnvFile(stagingPath);
    const productionEnv = readEnvFile(productionPath);
    const productionProjectRef = projectRefFromSupabaseUrl(
      productionEnv.get("SUPABASE_URL") || productionEnv.get("VITE_SUPABASE_URL") || "",
    );
    const result = validateStagingEnvironment(stagingEnv, {
      productionProjectRef,
      migrationVersion: latestLocalMigrationVersion(),
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  }
}

export { parseEnvSource };
