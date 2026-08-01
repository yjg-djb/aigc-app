import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KIB = 1024;
const MIB = 1024 * KIB;

export const DEFAULT_MEDIA_BUDGET = {
  homePosterBytes: 200 * KIB,
  homePosterTotalBytes: 600 * KIB,
  publicRasterBytes: 2 * MIB,
  publicTotalBytes: 35 * MIB,
  shareVideoBytes: 5 * MIB,
};

async function walkFiles(root, directory = root) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async entry => {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return walkFiles(root, absolutePath);
    const metadata = await stat(absolutePath);
    return [{
      bytes: metadata.size,
      relativePath: path.relative(root, absolutePath).replaceAll("\\", "/"),
    }];
  }));
  return files.flat();
}

export function evaluateMediaBudget(files, budget = DEFAULT_MEDIA_BUDGET) {
  const violations = [];
  const posters = files.filter(file => file.relativePath.startsWith("share-videos/posters/"));
  const optimizedPosters = posters.filter(file => file.relativePath.endsWith(".webp"));
  const legacyPosters = posters.filter(file => file.relativePath.endsWith(".png"));
  const legacyOptimizedCatalogRasters = files.filter(file => (
    /^(?:try-on\/|product-assets\/fashion-collection\/).*\.png$/i
      .test(file.relativePath)
  ));
  const videos = files.filter(file => /^share-videos\/[^/]+\.mp4$/i.test(file.relativePath));
  const rasters = files.filter(file => /\.(?:avif|jpe?g|png|webp)$/i.test(file.relativePath));
  const posterTotalBytes = optimizedPosters.reduce((sum, file) => sum + file.bytes, 0);
  const publicTotalBytes = files.reduce((sum, file) => sum + file.bytes, 0);

  for (const file of legacyPosters) {
    violations.push(`首页视频海报仍使用 PNG：${file.relativePath}`);
  }
  for (const file of legacyOptimizedCatalogRasters) {
    violations.push(`已优化商品目录重新引入 PNG：${file.relativePath}`);
  }
  for (const file of optimizedPosters) {
    if (file.bytes > budget.homePosterBytes) {
      violations.push(`首页视频海报超过预算：${file.relativePath} ${formatMib(file.bytes)}`);
    }
  }
  if (posterTotalBytes > budget.homePosterTotalBytes) {
    violations.push(`首页视频海报总量超过预算：${formatMib(posterTotalBytes)}`);
  }
  for (const file of videos) {
    if (file.bytes > budget.shareVideoBytes) {
      violations.push(`分享视频超过预算：${file.relativePath} ${formatMib(file.bytes)}`);
    }
  }
  for (const file of rasters) {
    if (file.bytes > budget.publicRasterBytes) {
      violations.push(`单张公共图片超过预算：${file.relativePath} ${formatMib(file.bytes)}`);
    }
  }
  if (publicTotalBytes > budget.publicTotalBytes) {
    violations.push(`公共媒体总量超过预算：${formatMib(publicTotalBytes)}`);
  }

  return {
    posterTotalBytes,
    publicTotalBytes,
    violations,
  };
}

export function formatMib(bytes) {
  return `${(bytes / MIB).toFixed(2)} MiB`;
}

export async function inspectMediaBudget(publicRoot = path.resolve("public")) {
  const files = await walkFiles(publicRoot);
  return evaluateMediaBudget(files);
}

async function main() {
  const report = await inspectMediaBudget();
  if (report.violations.length > 0) {
    console.error(`Media budget failed:\n- ${report.violations.join("\n- ")}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Media budget passed: 首页视频海报 ${formatMib(report.posterTotalBytes)}；公共媒体 ${formatMib(report.publicTotalBytes)}`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await main();
}
