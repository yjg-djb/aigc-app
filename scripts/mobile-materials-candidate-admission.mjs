import {readFile,realpath} from "node:fs/promises";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import path from "node:path";
export const materialsCandidateFiles=["app.config.mjs","package.json","pnpm-lock.yaml","pnpm-workspace.yaml",
  "config/materials-main-candidate.json","config/materials-main-candidate.cjs",
  "src/platform/media/materials/albumPicker.ts","src/platform/network/materialFileUpload.ts"].sort();
export async function admittedMaterialsInternalSource(root,mobileRoot,entry,now=Date.now()){
  const e=entry.internalCandidateException,versions={"expo-image-picker":"57.0.7","expo-file-system":"57.0.1","expo-image-loader":"57.0.1"};
  if(entry.status!=="spike-required"||!(entry.id==="camera-gallery-upload"||Object.hasOwn(versions,entry.name)&&versions[entry.name]===entry.candidateSpec)
    ||e?.id!=="creation-materials-internal-20261007-v1"||e.productionEligible!==false
    ||e.acceptedAt!=="2026-10-07T12:51:54.000Z"||e.expiresAt!=="2026-10-14T12:51:54.000Z"
    ||e.manifest!=="config/materials-main-candidate.json"||e.sourceAudit!=="config/materials-main-source-audit.json"
    ||e.adr!=="docs/adr/ADR-0008-发布与创作素材内部候选接入提案.md")return false;
  try{
    const adr=await readFile(path.join(root,e.adr),"utf8");
    if(!adr.includes("状态：Accepted，仅 iOS / Android 发布与创作素材内部候选接入")||!adr.includes("同意内测候选接入，暂不构建"))return false;
    const manifest=JSON.parse(await readFile(path.join(mobileRoot,e.manifest),"utf8"));
    createRequire(import.meta.url)(path.join(mobileRoot,"config/materials-main-candidate.cjs")).assertMaterialsCandidate(manifest,now);
    const pkg=JSON.parse(await readFile(path.join(mobileRoot,"package.json"),"utf8"));
    if(Object.entries(versions).some(([name,version])=>pkg.dependencies?.[name]!==version))return false;
    const audit=JSON.parse(await readFile(path.join(mobileRoot,e.sourceAudit),"utf8"));
    if(audit.candidateId!==e.id||audit.hashFormat!=="sha256-utf8-lf"||JSON.stringify(Object.keys(audit.files).sort())!==JSON.stringify(materialsCandidateFiles))return false;
    for(const name of materialsCandidateFiles){const file=path.join(mobileRoot,name);if(path.relative(file,await realpath(file))!=="")return false;
      if(createHash("sha256").update((await readFile(file,"utf8")).replaceAll("\r\n","\n")).digest("hex")!==audit.files[name])return false;}
    return true;
  }catch{return false;}
}
