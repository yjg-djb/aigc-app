import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const KIB = 1024;

export const DEFAULT_BUNDLE_BUDGET = {
  entryJsRaw: 180 * KIB,
  entryJsGzip: 55 * KIB,
  initialJsRaw: 500 * KIB,
  initialJsGzip: 150 * KIB,
  initialCssRaw: 121 * KIB,
  initialCssGzip: 20 * KIB,
  dynamicEntryRaw: 100 * KIB,
  dynamicEntryGzip: 30 * KIB,
};

function totalSize(items) {
  return items.reduce((total, item) => ({
    raw: total.raw + item.raw,
    gzip: total.gzip + item.gzip,
  }), { raw: 0, gzip: 0 });
}

function measureAsset(distDir, file) {
  const content = readFileSync(resolve(distDir, file));
  return {
    file,
    raw: content.byteLength,
    gzip: gzipSync(content).byteLength,
  };
}

export function collectInitialAssets(manifest) {
  const js = new Set();
  const css = new Set();
  const visited = new Set();

  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    if (chunk.file?.endsWith(".js")) js.add(chunk.file);
    for (const file of chunk.css ?? []) css.add(file);
    for (const importedKey of chunk.imports ?? []) visit(importedKey);
  }

  for (const [key, chunk] of Object.entries(manifest)) {
    if (chunk.isEntry) visit(key);
  }
  return { js: [...js], css: [...css] };
}

export function collectDynamicManifestEntries(manifest) {
  return Object.values(manifest).filter(chunk => (
    chunk.isDynamicEntry
    && !chunk.isEntry
    && chunk.file?.endsWith(".js")
  ));
}

export function evaluateBundleBudget(report, budget = DEFAULT_BUNDLE_BUDGET) {
  const violations = [];
  const checks = [
    ["入口 JS 原始体积", report.entryJs.raw, budget.entryJsRaw],
    ["入口 JS gzip 体积", report.entryJs.gzip, budget.entryJsGzip],
    ["首屏 JS 静态依赖原始体积", report.initialJs.raw, budget.initialJsRaw],
    ["首屏 JS 静态依赖 gzip 体积", report.initialJs.gzip, budget.initialJsGzip],
    ["首屏 CSS 原始体积", report.initialCss.raw, budget.initialCssRaw],
    ["首屏 CSS gzip 体积", report.initialCss.gzip, budget.initialCssGzip],
  ];
  for (const [label, actual, limit] of checks) {
    if (actual > limit) violations.push(`${label} ${formatKib(actual)} 超过预算 ${formatKib(limit)}`);
  }
  for (const entry of report.dynamicEntries) {
    if (entry.raw > budget.dynamicEntryRaw) {
      violations.push(`按需包 ${entry.file} 原始体积 ${formatKib(entry.raw)} 超过预算 ${formatKib(budget.dynamicEntryRaw)}`);
    }
    if (entry.gzip > budget.dynamicEntryGzip) {
      violations.push(`按需包 ${entry.file} gzip 体积 ${formatKib(entry.gzip)} 超过预算 ${formatKib(budget.dynamicEntryGzip)}`);
    }
  }
  return violations;
}

export function inspectBundleBudget(distDir = resolve(process.cwd(), "dist")) {
  const manifestPath = resolve(distDir, ".vite", "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const initialAssets = collectInitialAssets(manifest);
  const entryJsAssets = Object.values(manifest)
    .filter(chunk => chunk.isEntry && chunk.file?.endsWith(".js"))
    .map(chunk => measureAsset(distDir, chunk.file));
  if (!entryJsAssets.length) throw new Error("Vite manifest 中没有找到 JavaScript 入口");
  const initialJsAssets = initialAssets.js.map(file => measureAsset(distDir, file));
  const initialCssAssets = initialAssets.css.map(file => measureAsset(distDir, file));
  // Vite can mark the application entry as both an entry and a dynamic
  // import target when a lazy route shares modules with the shell. The
  // entry already has its own budget and is never an on-demand page.
  const dynamicEntries = collectDynamicManifestEntries(manifest)
    .map(chunk => measureAsset(distDir, chunk.file));

  return {
    entryJs: totalSize(entryJsAssets),
    initialJs: totalSize(initialJsAssets),
    initialCss: totalSize(initialCssAssets),
    dynamicEntries,
  };
}

export function formatKib(bytes) {
  return `${(bytes / KIB).toFixed(2)} KiB`;
}

function run() {
  const report = inspectBundleBudget();
  const violations = evaluateBundleBudget(report);
  const largestDynamic = [...report.dynamicEntries].sort((a, b) => b.raw - a.raw)[0];
  const summary = [
    `入口 JS ${formatKib(report.entryJs.raw)} / gzip ${formatKib(report.entryJs.gzip)}`,
    `首屏 JS ${formatKib(report.initialJs.raw)} / gzip ${formatKib(report.initialJs.gzip)}`,
    `首屏 CSS ${formatKib(report.initialCss.raw)} / gzip ${formatKib(report.initialCss.gzip)}`,
    largestDynamic
      ? `最大按需包 ${largestDynamic.file} ${formatKib(largestDynamic.raw)} / gzip ${formatKib(largestDynamic.gzip)}`
      : "没有按需包",
  ].join("；");

  if (violations.length) {
    console.error(`Bundle budget failed: ${summary}`);
    for (const violation of violations) console.error(`- ${violation}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Bundle budget passed: ${summary}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
