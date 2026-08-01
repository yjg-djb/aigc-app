import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverRoot = path.join(root, "server");
const layerNames = new Set(["api", "orchestration", "context", "core", "storage", "engines"]);
const allowedImports = {
  api: new Set(["api"]),
  orchestration: new Set(["orchestration", "context", "core"]),
  context: new Set(["context", "core"]),
  core: new Set(["core"]),
  storage: new Set(["storage", "context", "core"]),
  engines: new Set(["engines", "context", "core"]),
};
const importPattern = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g;

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes:true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(target));
    else if (/\.[cm]?[jt]s$/.test(entry.name)) files.push(target);
  }
  return files;
}

function relativeName(file) {
  return path.relative(root, file).replaceAll("\\", "/");
}

function serverLayer(file) {
  const relative = path.relative(serverRoot, file);
  const first = relative.split(path.sep)[0];
  return layerNames.has(first) ? first : null;
}

function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith(".")) return null;
  const resolved = path.resolve(path.dirname(fromFile), specifier);
  return path.extname(resolved) ? resolved : `${resolved}.mjs`;
}

function findCycle(graph) {
  const visiting = new Set();
  const visited = new Set();
  const stack = [];
  const visit = node => {
    if (visiting.has(node)) return [...stack.slice(stack.indexOf(node)), node];
    if (visited.has(node)) return null;
    visiting.add(node);
    stack.push(node);
    for (const dependency of graph.get(node) || []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
    return null;
  };
  for (const node of graph.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return null;
}

const files = await sourceFiles(serverRoot);
const fileSet = new Set(files.map(file => path.normalize(file)));
const graph = new Map();
const violations = [];

for (const file of files) {
  const source = await readFile(file, "utf8");
  const fromLayer = serverLayer(file);
  const dependencies = [];
  for (const match of source.matchAll(importPattern)) {
    const dependency = resolveImport(file, match[1]);
    if (!dependency || !fileSet.has(path.normalize(dependency))) continue;
    dependencies.push(dependency);
    const toLayer = serverLayer(dependency);
    if (fromLayer && toLayer && !allowedImports[fromLayer].has(toLayer)) {
      violations.push(`${relativeName(file)} (${fromLayer}) -> ${relativeName(dependency)} (${toLayer})`);
    }
  }
  graph.set(file, dependencies);
  if (["api", "orchestration", "context"].includes(fromLayer)
    && /\b(?:supabaseRequest|readLocalDb|writeLocalDb)\b/.test(source)) {
    violations.push(`${relativeName(file)}: API/Core/Orchestration 不得直接访问数据库适配器`);
  }
}

const cycle = findCycle(graph);
if (cycle) violations.push(`循环依赖: ${cycle.map(relativeName).join(" -> ")}`);
if (violations.length) {
  console.error(["架构门禁失败：", ...violations.map(item => `- ${item}`)].join("\n"));
  process.exit(1);
}
console.log(`架构门禁通过：检查 ${files.length} 个服务端模块，无反向依赖、数据库越层或循环依赖。`);
