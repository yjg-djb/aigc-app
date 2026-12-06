/** Print the fixed database operations and input-file digests; the original host controls all connections. */
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {consumerDatabasePlan} from "../../../scripts/consumer-release-database-plan.mjs";

const record=JSON.parse(readFileSync(0,"utf8"));
const expectedJob="34bcd68236c945dcaa6c181b1d505867";
if(!["verified-original","local-neighbor"].includes(record.source)||record.executionId!==expectedJob||
   record.bindings?.expected_db!=="ido_mobile_candidate_"+expectedJob)throw Error("Unexpected deployment binding");
const expectedPins=record.source==="verified-original"?
 ["99b1d308b102c4f1a5b4e34b93308a9f9377c164ed5387ae5aacf4b54b168edd","d369db13cdade7cc024e15688a29484c455e871d3e774004e6129a2815bf8d22"]:
 ["04396a88229933e443eabada8497fd5f08a92062f0ab319e1592fe2ec3f7e480","eca3e6df8d0e210beac5eb95bf56fa1f48d63da3c101ec419535c5b3dbbbe4cc"];
if(record.originalManifest!==expectedPins[0]||record.originalTemplate!==expectedPins[1])throw Error("Original service source mismatch");
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../..");
const output={};
for(const mode of ["install","verify","rollback"]){
 output[mode]=consumerDatabasePlan(mode,record.bindings.expected_db,record.bindings).map(step=>{
   if(!/^[a-z0-9-]+\.(sql|mjs)$/.test(step.file)||!["sql","cli"].includes(step.type))throw Error("Unexpected release member");
   const dir=step.type==="cli"?"scripts":"ops/consumer-web-runtime-20261206";
   const bytes=readFileSync(path.join(project,dir,step.file));
   const result={...step,sha256:createHash("sha256").update(bytes).digest("hex")};
   if(step.file==="order-maintenance-schema.mjs"){
     const file="ops/consumer-web-runtime-20261206/order-maintenance-functions.sql";
     result.inputs=[{file,sha256:createHash("sha256").update(readFileSync(path.join(project,file))).digest("hex")}];
   }
   return result;
 });
}
process.stdout.write(JSON.stringify({source:record.source,executionId:expectedJob,originalManifest:record.originalManifest,originalTemplate:record.originalTemplate,plans:output})+"\n");
