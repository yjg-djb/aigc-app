import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const KIB=1024;
export const DEFAULT_BUNDLE_BUDGET={
  entryJsRaw:360*KIB,
  entryJsGzip:105*KIB,
  initialJsRaw:720*KIB,
  initialJsGzip:215*KIB,
  initialCssRaw:180*KIB,
  initialCssGzip:30*KIB,
  dynamicEntryRaw:50*KIB,
  dynamicEntryGzip:15*KIB,
};

const total=items=>items.reduce((sum,item)=>({raw:sum.raw+item.raw,gzip:sum.gzip+item.gzip}),{raw:0,gzip:0});
const measure=(root,file)=>{const content=readFileSync(resolve(root,file));return{file,raw:content.byteLength,gzip:gzipSync(content).byteLength};};
export const formatKib=bytes=>`${(bytes/KIB).toFixed(2)} KiB`;

export function collectInitialAssets(manifest){
  const js=new Set(),css=new Set(),visited=new Set();
  const visit=key=>{if(visited.has(key))return;visited.add(key);const chunk=manifest[key];if(!chunk)return;if(chunk.file?.endsWith(".js"))js.add(chunk.file);for(const file of chunk.css??[])css.add(file);for(const imported of chunk.imports??[])visit(imported);};
  for(const [key,chunk] of Object.entries(manifest))if(chunk.isEntry)visit(key);
  return{js:[...js],css:[...css]};
}

export function collectDynamicManifestEntries(manifest){return Object.values(manifest).filter(chunk=>chunk.isDynamicEntry&&!chunk.isEntry&&chunk.file?.endsWith(".js"));}

export function evaluateBundleBudget(report,budget=DEFAULT_BUNDLE_BUDGET){
  const violations=[];
  for(const [label,actual,limit] of [
    ["入口 JS 原始体积",report.entryJs.raw,budget.entryJsRaw],
    ["入口 JS gzip 体积",report.entryJs.gzip,budget.entryJsGzip],
    ["首屏 JS 原始体积",report.initialJs.raw,budget.initialJsRaw],
    ["首屏 JS gzip 体积",report.initialJs.gzip,budget.initialJsGzip],
    ["首屏 CSS 原始体积",report.initialCss.raw,budget.initialCssRaw],
    ["首屏 CSS gzip 体积",report.initialCss.gzip,budget.initialCssGzip],
  ])if(actual>limit)violations.push(`${label} ${formatKib(actual)} 超过预算 ${formatKib(limit)}`);
  for(const entry of report.dynamicEntries){
    if(entry.raw>budget.dynamicEntryRaw)violations.push(`按需包 ${entry.file} 原始体积 ${formatKib(entry.raw)} 超过预算 ${formatKib(budget.dynamicEntryRaw)}`);
    if(entry.gzip>budget.dynamicEntryGzip)violations.push(`按需包 ${entry.file} gzip 体积 ${formatKib(entry.gzip)} 超过预算 ${formatKib(budget.dynamicEntryGzip)}`);
  }
  return violations;
}

export function inspectBundleBudget(distDir=resolve(process.cwd(),"dist")){
  const manifest=JSON.parse(readFileSync(resolve(distDir,".vite","manifest.json"),"utf8"));
  const initial=collectInitialAssets(manifest);
  const entries=Object.values(manifest).filter(chunk=>chunk.isEntry&&chunk.file?.endsWith(".js")).map(chunk=>measure(distDir,chunk.file));
  if(!entries.length)throw new Error("Vite manifest 中没有 JavaScript 入口");
  return{
    entryJs:total(entries),
    initialJs:total(initial.js.map(file=>measure(distDir,file))),
    initialCss:total(initial.css.map(file=>measure(distDir,file))),
    dynamicEntries:collectDynamicManifestEntries(manifest).map(chunk=>measure(distDir,chunk.file)),
  };
}

function run(){
  const report=inspectBundleBudget(),violations=evaluateBundleBudget(report);
  const summary=`入口 JS ${formatKib(report.entryJs.raw)} / gzip ${formatKib(report.entryJs.gzip)}；首屏 JS ${formatKib(report.initialJs.raw)} / gzip ${formatKib(report.initialJs.gzip)}；首屏 CSS ${formatKib(report.initialCss.raw)} / gzip ${formatKib(report.initialCss.gzip)}`;
  if(violations.length){console.error(`Bundle budget failed: ${summary}\n- ${violations.join("\n- ")}`);process.exitCode=1;return;}
  console.log(`Bundle budget passed: ${summary}`);
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run();
