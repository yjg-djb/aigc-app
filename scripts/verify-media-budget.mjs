import { readdir,stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KIB=1024,MIB=1024*KIB;
export const DEFAULT_MEDIA_BUDGET={homePosterBytes:200*KIB,homePosterTotalBytes:600*KIB,publicRasterBytes:2*MIB,publicTotalBytes:35*MIB,shareVideoBytes:5*MIB};

async function walk(root,directory=root){const entries=await readdir(directory,{withFileTypes:true});return(await Promise.all(entries.map(async entry=>{const absolute=path.join(directory,entry.name);if(entry.isDirectory())return walk(root,absolute);return[{bytes:(await stat(absolute)).size,relativePath:path.relative(root,absolute).replaceAll("\\","/")}];}))).flat();}
export const formatMib=bytes=>`${(bytes/MIB).toFixed(2)} MiB`;

export function evaluateMediaBudget(files,budget=DEFAULT_MEDIA_BUDGET){
  const violations=[],posters=files.filter(file=>file.relativePath.startsWith("share-videos/posters/")),optimizedPosters=posters.filter(file=>file.relativePath.endsWith(".webp")),legacyPosters=posters.filter(file=>file.relativePath.endsWith(".png")),legacyCatalog=files.filter(file=>/^(?:try-on\/|product-assets\/fashion-collection\/).*\.png$/i.test(file.relativePath)),videos=files.filter(file=>/^share-videos\/[^/]+\.mp4$/i.test(file.relativePath)),rasters=files.filter(file=>/\.(?:avif|jpe?g|png|webp)$/i.test(file.relativePath));
  const posterTotalBytes=optimizedPosters.reduce((sum,file)=>sum+file.bytes,0),publicTotalBytes=files.reduce((sum,file)=>sum+file.bytes,0);
  for(const file of legacyPosters)violations.push(`首页视频海报仍使用 PNG：${file.relativePath}`);
  for(const file of legacyCatalog)violations.push(`已优化素材目录重新引入 PNG：${file.relativePath}`);
  for(const file of optimizedPosters)if(file.bytes>budget.homePosterBytes)violations.push(`首页视频海报超过预算：${file.relativePath} ${formatMib(file.bytes)}`);
  if(posterTotalBytes>budget.homePosterTotalBytes)violations.push(`首页视频海报总量超过预算：${formatMib(posterTotalBytes)}`);
  for(const file of videos)if(file.bytes>budget.shareVideoBytes)violations.push(`分享视频超过预算：${file.relativePath} ${formatMib(file.bytes)}`);
  for(const file of rasters)if(file.bytes>budget.publicRasterBytes)violations.push(`单张公共图片超过预算：${file.relativePath} ${formatMib(file.bytes)}`);
  if(publicTotalBytes>budget.publicTotalBytes)violations.push(`公共媒体总量超过预算：${formatMib(publicTotalBytes)}`);
  return{posterTotalBytes,publicTotalBytes,violations};
}

export async function inspectMediaBudget(publicRoot=path.resolve("public")){return evaluateMediaBudget(await walk(publicRoot));}
async function main(){const report=await inspectMediaBudget();if(report.violations.length){console.error(`Media budget failed:\n- ${report.violations.join("\n- ")}`);process.exitCode=1;return;}console.log(`Media budget passed: 首页海报 ${formatMib(report.posterTotalBytes)}；公共媒体 ${formatMib(report.publicTotalBytes)}`);}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1]))await main();
