import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policyPath = path.join(root, "config", "mobile-architecture-policy.json");

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function filesUnder(directory) {
  if (!await exists(directory)) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(target));
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) files.push(target);
  }
  return files;
}

function relativeName(file) {
  return path.relative(root, file).replaceAll("\\", "/");
}

function dependencyMap(packageJson) {
  return {
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
    ...packageJson.peerDependencies,
    ...packageJson.optionalDependencies,
  };
}

function importedPackages(source) {
  const results = new Set();
  const pattern = /(?:from\s+|import\s*\(|require\s*\()\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) results.add(match[1]);
  return results;
}

function packageName(specifier) {
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0];
}

function underAnyRoot(relativeFile, roots) {
  return roots.some(allowed => relativeFile === allowed || relativeFile.startsWith(`${allowed}/`));
}

const policy = await readJson(policyPath);
const registryPath = path.join(root, policy.sdkRegistry);
const registry = await readJson(registryPath);
const violations = [];
const warnings = [];

if (policy.schemaVersion !== 1) violations.push("mobile architecture policy schemaVersion 必须为 1");
if (registry.schemaVersion !== 1) violations.push("mobile SDK registry schemaVersion 必须为 1");
if (policy.decision !== "react-native-expo-development-build") {
  violations.push("移动端技术决策被意外修改，必须通过新 ADR 变更");
}

const allowedStatuses = new Set(policy.allowedRegistryStatuses);
const packageEntries = new Map();
for (const entry of registry.packages || []) {
  if (!entry.name || packageEntries.has(entry.name)) {
    violations.push(`SDK registry package 名称缺失或重复: ${entry.name || "<empty>"}`);
    continue;
  }
  if (!allowedStatuses.has(entry.status)) {
    violations.push(`SDK registry package ${entry.name} 状态无效: ${entry.status}`);
  }
  packageEntries.set(entry.name, entry);
}

const capabilityEntries = new Map();
for (const entry of registry.capabilities || []) {
  if (!entry.id || capabilityEntries.has(entry.id)) {
    violations.push(`SDK capability id 缺失或重复: ${entry.id || "<empty>"}`);
    continue;
  }
  if (!allowedStatuses.has(entry.status)) {
    violations.push(`SDK capability ${entry.id} 状态无效: ${entry.status}`);
  }
  if (!Array.isArray(entry.requiredEvidence) || entry.requiredEvidence.length === 0) {
    violations.push(`SDK capability ${entry.id} 缺少真机验证证据要求`);
  }
  if (!Array.isArray(entry.officialDocs) || entry.officialDocs.length === 0) {
    violations.push(`SDK capability ${entry.id} 缺少官方文档来源`);
  }
  if (!entry.fallback) violations.push(`SDK capability ${entry.id} 缺少失败降级策略`);
  if (!Array.isArray(entry.reviewTriggers) || entry.reviewTriggers.length === 0) {
    violations.push(`SDK capability ${entry.id} 缺少复审触发条件`);
  }
  capabilityEntries.set(entry.id, entry);
}

for (const requiredId of policy.requiredCapabilityCards || []) {
  if (!capabilityEntries.has(requiredId)) violations.push(`SDK registry 缺少能力卡片: ${requiredId}`);
}

const mobileRoot = path.join(root, policy.mobileRoot);
if (await exists(mobileRoot)) {
  const mobilePackagePath = path.join(mobileRoot, "package.json");
  if (!await exists(mobilePackagePath)) {
    violations.push(`${policy.mobileRoot} 已存在但缺少 package.json`);
  } else {
    const mobilePackage = await readJson(mobilePackagePath);
    const dependencies = dependencyMap(mobilePackage);

    for (const required of policy.requiredDependencies) {
      if (!dependencies[required]) violations.push(`移动端缺少固定技术基线依赖: ${required}`);
    }
    for (const forbidden of policy.forbiddenDependencies) {
      if (dependencies[forbidden]) violations.push(`移动端禁止依赖: ${forbidden}`);
    }
    const approvedGlobalState = new Set(policy.approvedGlobalStateDependencies || []);
    for (const candidate of policy.stateDependencyCandidates || []) {
      if (dependencies[candidate] && !approvedGlobalState.has(candidate)) {
        violations.push(`全局状态库尚未经过 ADR/policy 批准: ${candidate}`);
      }
    }

    const nativePatterns = policy.nativeDependencyPatterns.map(item => new RegExp(item));
    for (const [name, version] of Object.entries(dependencies)) {
      if (!nativePatterns.some(pattern => pattern.test(name))) continue;
      const entry = packageEntries.get(name);
      if (!entry) {
        violations.push(`native-like 依赖未登记: ${name}@${version}`);
        continue;
      }
      if (entry.status !== "approved") {
        violations.push(`native-like 依赖未批准: ${name} (${entry.status})`);
      }
      if (entry.versionPolicy === "exact" && /[~^*xX><|]/.test(version)) {
        violations.push(`原生依赖必须固定精确版本: ${name}@${version}`);
      }
      if (entry.allowedSpec && entry.allowedSpec !== version) {
        violations.push(`原生依赖版本与 registry 不一致: ${name}@${version}，允许 ${entry.allowedSpec}`);
      }
    }

    const allSourceFiles = [];
    for (const sourceRoot of policy.sourceRoots) {
      allSourceFiles.push(...await filesUnder(path.join(mobileRoot, sourceRoot)));
    }

    for (const file of allSourceFiles) {
      const source = await readFile(file, "utf8");
      const mobileRelative = path.relative(mobileRoot, file).replaceAll("\\", "/");
      const lineCount = source.split(/\r?\n/).length;

      if (lineCount > policy.mobileSourceHardLimit) {
        violations.push(`${relativeName(file)} 有 ${lineCount} 行，超过硬上限 ${policy.mobileSourceHardLimit}；必须先完成职责审查和拆分`);
      } else if (lineCount > policy.mobileSourceReviewLines) {
        warnings.push(`${relativeName(file)} 有 ${lineCount} 行，已超过职责审查阈值 ${policy.mobileSourceReviewLines}`);
      }
      if (/\bfetch\s*\(/.test(source) && !underAnyRoot(mobileRelative, policy.networkClientRoots)) {
        violations.push(`${relativeName(file)} 直接调用 fetch；所有网络请求必须经过统一 API client`);
      }
      if (/(?:sk-[A-Za-z0-9_-]{16,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:appSecret|merchantPrivateKey|apiV3Key|pushSecret)\s*[:=]\s*["'][^"']{8,})/i.test(source)) {
        violations.push(`${relativeName(file)} 疑似包含客户端密钥或私钥`);
      }

      for (const specifier of importedPackages(source)) {
        const name = packageName(specifier);
        const entry = packageEntries.get(name);
        if (!entry || entry.directImportAllowed !== false) continue;
        const allowedRoots = entry.allowedImportRoots || [policy.nativeAdapterRoot, policy.ownedModuleRoot];
        if (!underAnyRoot(mobileRelative, allowedRoots)) {
          violations.push(`${relativeName(file)} 不得直接导入 ${name}；只能通过 ${allowedRoots.join(" 或 ")}`);
        }
      }
    }
  }

  for (const capability of capabilityEntries.values()) {
    if (!capability.ownedModulePath) continue;
    const modulePath = path.join(mobileRoot, capability.ownedModulePath);
    if (await exists(modulePath) && capability.status !== "approved") {
      violations.push(`${relativeName(modulePath)} 已进入生产移动端，但能力 ${capability.id} 尚未 approved`);
    }
  }
}

if (violations.length) {
  console.error(["移动端架构门禁失败：", ...violations.map(item => `- ${item}`)].join("\n"));
  process.exit(1);
}

if (warnings.length) {
  console.warn(["移动端架构门禁警告：", ...warnings.map(item => `- ${item}`)].join("\n"));
}

const mobileState = await exists(mobileRoot)
  ? `已检查 ${policy.mobileRoot} 依赖、网络入口、文件规模、导入边界和 SDK 状态`
  : "移动端目录尚未建立，已验证技术决策、policy 和 SDK 准入卡片";
console.log(`移动端架构门禁通过：${mobileState}。`);
