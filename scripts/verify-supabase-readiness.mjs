import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const envFile = resolve(projectRoot, process.argv[2] || ".env.local");
const migrationsDirectory = join(projectRoot, "supabase", "migrations");
const distDirectory = join(projectRoot, "dist");

function parseEnv(source) {
  const values = new Map();

  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const separator = line.indexOf("=");
    if (separator < 1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }

  return values;
}

function listFiles(directory) {
  if (!existsSync(directory)) return [];

  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function containsExactSecret(path, secret) {
  if (!secret || statSync(path).size > 5 * 1024 * 1024) return false;

  try {
    return readFileSync(path, "utf8").includes(secret);
  } catch {
    return false;
  }
}

function isIgnoredByGit(path) {
  try {
    execFileSync("git", ["check-ignore", "--quiet", path], {
      cwd: projectRoot,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

const checks = [];
const add = (status, label, detail) => checks.push({ status, label, detail });

if (!existsSync(envFile)) {
  add("FAIL", "本地环境文件", `${basename(envFile)} 不存在`);
} else {
  const env = parseEnv(readFileSync(envFile, "utf8"));
  const supabaseUrl = env.get("SUPABASE_URL") || "";
  const publicUrl = env.get("VITE_SUPABASE_URL") || "";
  const secretKey = env.get("SUPABASE_SECRET_KEY") || "";
  const legacyServiceKey = env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const publishableKey = env.get("VITE_SUPABASE_PUBLISHABLE_KEY") || "";

  add(
    /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/u.test(supabaseUrl) ? "PASS" : "FAIL",
    "Supabase 服务地址",
    supabaseUrl ? "已配置 HTTPS 项目地址" : "缺少 SUPABASE_URL",
  );
  add(
    secretKey.startsWith("sb_secret_") ? "PASS" : "FAIL",
    "服务端密钥格式",
    secretKey
      ? "已使用可独立轮换的现代 Secret Key"
      : "缺少 SUPABASE_SECRET_KEY",
  );
  add(
    legacyServiceKey ? "WARN" : "PASS",
    "旧 Service Role Key",
    legacyServiceKey
      ? "仍配置旧密钥；完成迁移后应从各环境移除"
      : "未使用旧 SUPABASE_SERVICE_ROLE_KEY",
  );
  add(
    publishableKey.startsWith("sb_publishable_") ? "PASS" : "WARN",
    "浏览器发布密钥",
    publishableKey
      ? publishableKey.startsWith("sb_publishable_")
        ? "已使用现代 Publishable Key"
        : "已配置，但不是现代 sb_publishable_ 格式"
      : "缺少 VITE_SUPABASE_PUBLISHABLE_KEY",
  );
  add(
    Boolean(publicUrl) && publicUrl === supabaseUrl ? "PASS" : "FAIL",
    "前后端项目地址一致",
    publicUrl ? "VITE_SUPABASE_URL 与 SUPABASE_URL 已核对" : "缺少浏览器项目地址",
  );

  const exposedClientVariables = [...env.entries()].filter(
    ([key, value]) =>
      key.startsWith("VITE_") &&
      Boolean(value) &&
      (/SECRET|SERVICE_ROLE|PRIVATE|PASSWORD/u.test(key) || value === secretKey),
  );
  add(
    exposedClientVariables.length === 0 ? "PASS" : "FAIL",
    "前端变量密钥边界",
    exposedClientVariables.length === 0
      ? "未发现服务端密钥进入 VITE_ 变量"
      : `发现 ${exposedClientVariables.length} 个疑似敏感 VITE_ 变量`,
  );
  add(
    isIgnoredByGit(envFile) ? "PASS" : "FAIL",
    "环境文件 Git 忽略",
    isIgnoredByGit(envFile)
      ? `${basename(envFile)} 已被 Git 忽略`
      : `${basename(envFile)} 未被 Git 忽略`,
  );

  const distSecretHits = listFiles(distDirectory).filter((path) =>
    containsExactSecret(path, secretKey),
  );
  add(
    distSecretHits.length === 0 ? "PASS" : "FAIL",
    "构建产物密钥扫描",
    distSecretHits.length === 0
      ? "未发现当前服务端密钥进入 dist"
      : `发现 ${distSecretHits.length} 个构建文件包含服务端密钥`,
  );
}

const migrationFiles = existsSync(migrationsDirectory)
  ? readdirSync(migrationsDirectory)
      .filter((name) => name.endsWith(".sql"))
      .sort()
  : [];
const invalidMigrationNames = migrationFiles.filter(
  (name) => !/^\d{14}_[a-z0-9_]+\.sql$/u.test(name),
);
const migrationVersions = migrationFiles.map((name) => name.slice(0, 14));
const uniqueMigrationVersions = new Set(migrationVersions);

add(
  migrationFiles.length > 0 &&
    invalidMigrationNames.length === 0 &&
    uniqueMigrationVersions.size === migrationVersions.length
    ? "PASS"
    : "FAIL",
  "本地迁移目录",
  migrationFiles.length
    ? `${migrationFiles.length} 条迁移；最新 ${migrationFiles.at(-1)?.replace(/\.sql$/u, "")}`
    : "没有找到迁移文件",
);

for (const [label, detail] of [
  ["Supabase 泄露密码保护与负向测试", "当前 Free Plan 不支持；升级后仍需正反向测试"],
  ["管理员 MFA 与恢复流程", "本命令不连接远端因子状态；主、备用 TOTP 的最近验收结果以验证记录为准"],
  ["生产 SMTP 与邮件可达性", "当前 Custom SMTP 关闭；需要供应商凭据和真实收发测试"],
  ["全新项目迁移重放", "最近一次远端迁移清单已与本地对齐；仍需独立预发布项目从零重放"],
  ["备份/PITR 与恢复演练", "当前 Free Plan 不含项目备份；需要付费能力或等效外部方案"],
]) {
  add("MANUAL", label, detail);
}

const icons = { PASS: "✓", WARN: "!", FAIL: "✗", MANUAL: "○" };
for (const check of checks) {
  console.log(`${icons[check.status]} [${check.status}] ${check.label}：${check.detail}`);
}

const failures = checks.filter(({ status }) => status === "FAIL");
const warnings = checks.filter(({ status }) => status === "WARN");
const manual = checks.filter(({ status }) => status === "MANUAL");

console.log(
  `\n汇总：${checks.length - failures.length - warnings.length - manual.length} 通过，` +
    `${warnings.length} 警告，${failures.length} 失败，${manual.length} 项需控制台人工验收。`,
);

if (failures.length > 0) process.exitCode = 1;
