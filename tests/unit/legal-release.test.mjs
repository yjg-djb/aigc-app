import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile,writeFile,mkdtemp,mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve,join } from "node:path";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { build,validateFacts } from "../../ops/legal-release-20261102/build.mjs";
const root=resolve(import.meta.dirname,"../.."),source=join(root,"docs/legal/2026-11-02"),version="2026-11-02-v1";
const rendererPath=process.env.IDO_MARKED_PATH;
// The renderer is the desktop runtime's marked (deliberately not a project dependency; docs/legal/2026-11-01/README.md).
// Fail with the instruction instead of an opaque ERR_MODULE_NOT_FOUND. Run: pnpm test:legal-release with IDO_MARKED_PATH set.
if(!rendererPath)throw Error("IDO_MARKED_PATH_REQUIRED: set it to the desktop runtime marked entry (…/node_modules/marked/lib/marked.esm.js)");
const kinds=["provider-contracts","provider-retention","backup-retention","sdk-inventory","erasure-acceptance","phone-display-audit"];
const example=()=>({format:"ido-legal-deployment-facts-v1",version,publishedDate:"2026-11-02",effectiveDate:"2026-11-17",securityLogMonths:6,complaintDays:180,backupDays:30,aiContractSubject:"Synthetic provider - test only",reviewContractSubject:"Synthetic provider - test only",storageContractSubject:"Synthetic provider - test only",aiProviderRetention:"Synthetic test only, not a production disclosure",reviewCopyRetention:"Synthetic test only",sdkDisclosure:"Synthetic no-real-device test fixture only",privateTrainingAuthorization:"not-granted",supplierAdditionalDataAuthorization:"disabled-verified",evidence:kinds.map(kind=>({kind,path:"evidence/"+kind+".json",sha256:"a".repeat(64)}))});
async function context(){const base=await mkdtemp(join(tmpdir(),"ido-legal-source-test-"));await mkdir(join(base,"evidence"));const facts=example();for(const e of facts.evidence){const bytes=JSON.stringify({synthetic:true,kind:e.kind});await writeFile(join(base,e.path),bytes);e.sha256=createHash("sha256").update(bytes).digest("hex");}facts.__sourcePath=join(base,"facts.json");return {base,facts};}
test("never turns missing facts or the reserved training choice into permission",async()=>{
 assert(validateFacts(undefined,version).includes("facts-version"));assert(validateFacts({...example(),privateTrainingAuthorization:"granted"},version).includes("training-authorization-reserved"));assert(validateFacts({...example(),supplierAdditionalDataAuthorization:"not-verified"},version).includes("supplier-extra-authorization-evidence"));
 const out=await mkdtemp(join(tmpdir(),"ido-legal-blocked-test-"));await assert.rejects(build({source,out,mode:"prepare-announcement",rendererPath}),/LEGAL_FACTS_UNVERIFIED/);
});
test("checks real calendar dates and at least fifteen days of publicity without backdating",()=>{
 assert(validateFacts({...example(),publishedDate:"2026-02-30"},version).includes("publication-dates"));assert(validateFacts({...example(),effectiveDate:"2026-11-16"},version).includes("minimum-15-day-publicity"));assert(validateFacts({...example(),publishedDate:"2026-10-30"},version).includes("publication-predates-source"));assert.deepEqual(validateFacts(example(),version),[]);
});
test("previews clear texts with working search/download/history links and no active third-party resources",async()=>{
 const out=await mkdtemp(join(tmpdir(),"ido-legal-preview-test-")),r=await build({source,out,rendererPath});assert.equal(r.uploaded,false);assert.equal(r.effective,false);assert.equal(r.registrationSwitchAllowed,false);assert(r.unverifiedFacts.length>0);
 for(const name of ["terms","app-privacy","third-parties"]){const html=await readFile(join(out,name+".html"),"utf8"),dom=new JSDOM(html,{runScripts:"dangerously"}),d=dom.window.document;assert.equal(d.querySelectorAll("h1").length,1);const search=d.querySelector("#legal-search"),sections=[...d.querySelectorAll("[data-legal-section]")];search.value="密码";search.dispatchEvent(new dom.window.Event("input"));assert(sections.some(x=>x.hidden));search.value="";search.dispatchEvent(new dom.window.Event("input"));assert(sections.every(x=>!x.hidden));assert(d.querySelector('a[download]'));assert.equal(d.querySelectorAll('iframe,form,img,script[src]').length,0);assert(html.includes("本地预览，尚未上传或生效"));assert.equal(await readFile(join(out,name+"-"+version+".html"),"utf8"),html);dom.window.close();}
 const terms=await readFile(join(out,"terms.md"),"utf8");assert(terms.includes("均不构成通用模型训练授权"));assert(!terms.includes("【发布前待确认"));assert(!terms.includes("{{"));assert((await readFile(join(out,"versions.html"),"utf8")).includes("不是已生效历史版本"));
});
test("prepares locally only after evidence hashes match, preserves exact archived bytes and refuses replacement",async()=>{
 const {base,facts}=await context(),out=join(base,"output"),r=await build({source,out,facts,mode:"prepare-announcement",rendererPath});assert.equal(r.status,"announcement-prepared");assert.equal(r.uploaded,false);assert.equal(r.effective,false);assert.equal(r.registrationSwitchAllowed,false);assert.deepEqual(r.unverifiedFacts,[]);const text=await readFile(join(out,"app-privacy.md"),"utf8");assert(text.includes("2026-11-17"));assert(!text.includes("{{"));await assert.rejects(build({source,out,facts:{...facts,backupDays:31},mode:"prepare-announcement",rendererPath}),/LEGAL_OUTPUT_ALREADY_EXISTS/);
 await writeFile(join(base,facts.evidence[0].path),"changed");await assert.rejects(build({source,out:join(base,"changed"),facts,mode:"prepare-announcement",rendererPath}),/LEGAL_EVIDENCE_CHANGED/);
});
test("rejects active content injected through deployment facts",()=>{assert(validateFacts({...example(),sdkDisclosure:'<a onclick="alert(1)">x</a>'},version).includes("sdkDisclosure-unsafe-content"));});

import { verifyPublication,validateObservedPeriod } from "../../ops/legal-release-20261102/verify-publication.mjs";
test("checks every current/download/archive page and never accepts a changed page or grants production eligibility from a fixture",async()=>{
 const {base,facts}=await context(),manifest=await build({source,out:join(base,"public"),facts,mode:"prepare-announcement",rendererPath});
 const now=Date.parse("2026-11-02T03:00:00Z"),pages=manifest.files.filter(x=>x.name!=="preparation-manifest.json");let count=0;
 const readPage=async name=>{count++;return {sha256:pages.find(x=>x.name===name).sha256,serverDate:new Date(now).toUTCString()};};
 const receipt=await verifyPublication({manifest,mode:"observe",readPage,now});assert.equal(count,10);assert.equal(receipt.verification,"synthetic");assert.equal(receipt.registrationSwitchAllowed,false);
 await assert.rejects(verifyPublication({manifest,mode:"observe",readPage:async()=>({sha256:"0".repeat(64),serverDate:new Date(now).toUTCString()}),now}),/LEGAL_PUBLIC_PAGE_CHANGED/);
 await assert.rejects(verifyPublication({manifest,mode:"activation-check",receipt,readPage,now}),/LEGAL_PUBLICATION_RECEIPT_INVALID/);
});
test("cannot activate before actual observed publicity and resolved consultation; preserves a document-bound consent version",async()=>{
 const {base,facts}=await context(),manifest=await build({source,out:join(base,"public"),facts,mode:"prepare-announcement",rendererPath});const start=Date.parse("2026-11-02T03:00:00Z"),end=start+15*86400000;
 const readPage=async name=>({sha256:manifest.files.find(x=>x.name===name).sha256,serverDate:new Date(start).toUTCString()});const observation=await verifyPublication({manifest,mode:"observe",readPage,now:start});
 // This models a prior real observation solely for deterministic period validation, never production approval.
 const receipt={...observation,verification:"public-https"};const consultation={format:"ido-legal-consultation-summary-v1",status:"resolved",version,pageSetSha256:receipt.pageSetSha256,receivedCount:0,resolvedCount:0,closedAt:new Date(end).toISOString(),retainUntil:"2029-11-18T03:00:00Z",recordEvidenceSha256:"f".repeat(64)};
 assert.throws(()=>validateObservedPeriod(manifest,receipt,consultation,end-1),/LEGAL_PUBLICITY_NOT_COMPLETE/);assert.throws(()=>validateObservedPeriod(manifest,receipt,{...consultation,receivedCount:1},end),/LEGAL_CONSULTATION_UNRESOLVED/);assert.throws(()=>validateObservedPeriod(manifest,receipt,{...consultation,retainUntil:"2027-11-18T03:00:00Z"},end),/LEGAL_CONSULTATION_RETENTION_REQUIRED/);assert.equal(validateObservedPeriod(manifest,receipt,consultation,end),true);
 const result=await verifyPublication({manifest,mode:"activation-check",receipt,consultation,now:end,readPage:async name=>({sha256:manifest.files.find(x=>x.name===name).sha256,serverDate:new Date(end).toUTCString()})});assert.equal(result.registrationPolicySwitchEligible,false);assert.equal(result.wholeAppReleaseApproved,false);assert.equal(result.serverConfigurationChanged,false);assert.equal(result.policyVersion,version+"."+receipt.pageSetSha256.slice(0,32));
});
