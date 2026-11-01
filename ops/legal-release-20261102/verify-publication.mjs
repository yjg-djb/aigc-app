/** Read-only public-page checks. This tool never updates server configuration or sends feedback. */
import { readFile,writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve,dirname } from "node:path";
import { fileURLToPath } from "node:url";
const origin="https://www.fcztcx.com";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const date=value=>{const n=Date.parse(value);if(!Number.isFinite(n))throw Error("LEGAL_OBSERVATION_TIME_INVALID");return n;};
const publicName=name=>/^(?:terms|app-privacy|third-parties)(?:-2026-\d{2}-\d{2}-v\d+)?\.(?:html|md)$/u.test(name)||name==="versions.html";
export async function readPublicPage(name,signal){
 if(!publicName(name))throw Error("LEGAL_PUBLIC_PATH_INVALID");
 const response=await fetch(origin+"/"+name,{redirect:"error",credentials:"omit",cache:"no-store",signal,headers:{accept:"text/html,text/plain,text/markdown"}});
 if(response.status!==200||response.url!==origin+"/"+name)throw Error("LEGAL_PUBLIC_PAGE_UNAVAILABLE:"+name);
 const type=response.headers.get("content-type")??"";
 if(!/^text\/(?:html|plain|markdown)(?:;|$)/iu.test(type))throw Error("LEGAL_PUBLIC_CONTENT_TYPE_INVALID:"+name);
 const declared=Number(response.headers.get("content-length")??0);if(!Number.isSafeInteger(declared)||declared<0||declared>1048576)throw Error("LEGAL_PUBLIC_BODY_LIMIT");
 const reader=response.body?.getReader();if(!reader)throw Error("LEGAL_PUBLIC_BODY_MISSING");const chunks=[];let total=0;
 try{while(true){const r=await reader.read();if(r.done)break;total+=r.value.length;if(total>1048576)throw Error("LEGAL_PUBLIC_BODY_LIMIT");chunks.push(Buffer.from(r.value));}}
 finally{await reader.cancel();reader.releaseLock();}
 return {sha256:hash(Buffer.concat(chunks)),serverDate:response.headers.get("date")};
}
export function validateObservedPeriod(manifest,receipt,consultation,now=Date.now()){
 if(receipt?.format!=="ido-legal-publication-observation-v1"||receipt.version!==manifest.version||receipt.sourceManifestSha256!==manifest.sourceManifestSha256
  ||receipt.pageSetSha256!==hash(JSON.stringify(manifest.files))||receipt.verification!=="public-https")throw Error("LEGAL_PUBLICATION_RECEIPT_INVALID");
 const first=date(receipt.observedAt),effective=date(manifest.effectiveDate+"T00:00:00+08:00");
 if(first>now||now-first<15*86400000||now<effective)throw Error("LEGAL_PUBLICITY_NOT_COMPLETE");
 if(consultation?.format!=="ido-legal-consultation-summary-v1"||consultation.status!=="resolved"||consultation.version!==manifest.version
  ||consultation.pageSetSha256!==receipt.pageSetSha256||!Number.isInteger(consultation.receivedCount)||consultation.receivedCount<0
  ||!Number.isInteger(consultation.resolvedCount)||consultation.resolvedCount!==consultation.receivedCount
  ||date(consultation.closedAt)<first+15*86400000||date(consultation.closedAt)>now
  ||typeof consultation.recordEvidenceSha256!=="string"||!/^[a-f0-9]{64}$/u.test(consultation.recordEvidenceSha256))throw Error("LEGAL_CONSULTATION_UNRESOLVED");
 const minimum=new Date(date(consultation.closedAt));minimum.setUTCFullYear(minimum.getUTCFullYear()+3);
 if(date(consultation.retainUntil)<minimum.getTime())throw Error("LEGAL_CONSULTATION_RETENTION_REQUIRED");
 return true;
}
export async function verifyPublication({manifest,mode,receipt,consultation,readPage=readPublicPage,now=Date.now()}){
 if(!["observe","activation-check"].includes(mode)||manifest?.status!=="announcement-prepared"||manifest.uploaded!==false||manifest.effective!==false
  ||manifest.registrationSwitchAllowed!==false||manifest.unverifiedFacts?.length!==0||manifest.trainingAuthorization!=="not-granted-reserved-by-user")throw Error("LEGAL_ANNOUNCEMENT_MANIFEST_REQUIRED");
 const pages=manifest.files.filter(f=>publicName(f.name));if(pages.length!==10||new Set(pages.map(f=>f.name)).size!==10)throw Error("LEGAL_PUBLIC_PAGE_SET_INVALID");
 const signal=AbortSignal.timeout(60000);
 for(const file of pages){if(!/^[a-f0-9]{64}$/u.test(file.sha256))throw Error("LEGAL_PUBLIC_PAGE_HASH_INVALID");const observed=await readPage(file.name,signal);if(observed.sha256!==file.sha256)throw Error("LEGAL_PUBLIC_PAGE_CHANGED:"+file.name);if(Math.abs(date(observed.serverDate)-now)>300000)throw Error("LEGAL_SERVER_CLOCK_UNCONFIRMED");}
 const real=readPage===readPublicPage;
 if(mode==="observe")return {format:"ido-legal-publication-observation-v1",version:manifest.version,sourceManifestSha256:manifest.sourceManifestSha256,
  pageSetSha256:hash(JSON.stringify(manifest.files)),observedAt:new Date(now).toISOString(),verification:real?"public-https":"synthetic",registrationSwitchAllowed:false};
 validateObservedPeriod(manifest,receipt,consultation,now);
 return {format:"ido-legal-activation-check-v1",version:manifest.version,checkedAt:new Date(now).toISOString(),verification:real?"public-https":"synthetic",
  policyVersion:manifest.version+"."+receipt.pageSetSha256.slice(0,32),registrationPolicySwitchEligible:real,serverConfigurationChanged:false,wholeAppReleaseApproved:false,
  termsUrl:origin+"/terms.html",privacyUrl:origin+"/app-privacy.html",thirdPartiesUrl:origin+"/third-parties.html",
  sourceManifestSha256:manifest.sourceManifestSha256,pageSetSha256:receipt.pageSetSha256};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,manifestPath,output,receiptPath,consultationPath]=process.argv.slice(2);
 if(!manifestPath||!output)throw Error("LEGAL_EXPLICIT_PATHS_REQUIRED");
 const manifest=JSON.parse(await readFile(resolve(manifestPath),"utf8"));
 const receipt=receiptPath?JSON.parse(await readFile(resolve(receiptPath),"utf8")):undefined;
 const consultation=consultationPath?JSON.parse(await readFile(resolve(consultationPath),"utf8")):undefined;
 const result=await verifyPublication({manifest,mode,receipt,consultation});
 // A first observation cannot be backdated by overwriting an earlier file.
 await writeFile(resolve(output),JSON.stringify(result,null,2)+"\n",{encoding:"utf8",flag:"wx"});
 console.log(JSON.stringify({status:mode==="observe"?"public-pages-observed":"activation-checked",version:result.version,serverConfigurationChanged:false,wholeAppReleaseApproved:false,output:resolve(output)}));
}
