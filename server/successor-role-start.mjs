import { readFileSync, lstatSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { checkPrivateSocket } from "./candidates/private-local-channel.ts";

const job = "34bcd68236c945dcaa6c181b1d505867";
const modules = Object.freeze({
  "native-auth": "./native-identity-service.mjs",
  "deletion-worker": "./account-deletion-worker.mjs",
  accounting: "./alipay-accounting-worker.mjs",
  "management-book": "./management-book.mjs",
  "crowdfunding-settler": "./crowdfunding-settlement-worker.mjs",
  "commerce-maintenance": "./commerce-maintenance-worker.mjs",
  "agent-scheduler": "./agent-app-scheduler-worker.mjs"
});

export function checkFrame(buffer, role, revision) {
  if (!Object.hasOwn(modules,role) || !/^[0-9a-f]{40}$/u.test(revision ?? "")) throw Error("START_JOB_INPUT_INVALID");
  if(!Buffer.isBuffer(buffer)||buffer.length>4096)throw Error("START_JOB_INPUT_INVALID");
  const fields={executionId:job,format:"ido-0149-role-start-v1",release:revision,role};
  if(role==="agent-scheduler"){
    const d=JSON.parse(buffer.toString("ascii"));
    for(const [name,pattern] of Object.entries({accessKeyId:/^LTAI[A-Za-z0-9]{4,124}$/u,secretAccessKey:/^[A-Za-z0-9]{16,256}$/u,
      arkApiKey:/^[A-Za-z0-9_-]{16,256}$/u,serviceToken:/^[a-f0-9]{64}$/u})){
      if(typeof d[name]!=="string" || !pattern.test(d[name]))throw Error("START_JOB_INPUT_INVALID");fields[name]=d[name];
    }
    if(new Set([fields.accessKeyId,fields.secretAccessKey,fields.arkApiKey,fields.serviceToken]).size!==4)throw Error("START_JOB_INPUT_INVALID");
  }
  const expected=JSON.stringify(Object.fromEntries(Object.entries(fields).sort(([a],[b])=>a<b?-1:a>b?1:0)))+"\n";
  if (!Buffer.isBuffer(buffer) || !buffer.equals(Buffer.from(expected))) throw Error("START_JOB_INPUT_INVALID");
  return fields;
}

function attachAgentInputs(fields){
  const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
  const scopeHash=hash({provider:'aliyun-green',version:'2022-03-02',accessKeyId:fields.accessKeyId,region:'cn-shenzhen',
    service:'baselineCheck',policyVersion:'ali-green-baseline-none-v1',approvalRef:'user-20260910-green-server-18',input:'green-temporary-upload-v1'});
  const acceptance=hash({scopeHash,probeId:'1ed0bab1-2ae0-4c04-9310-947f697ad008'});
  const values={AGENT_APP_DESIGNER_API_KEY:fields.arkApiKey,AGENT_APP_CREATIVE_SERVICE_TOKEN:fields.serviceToken,
    AGENT_APP_DISPLAY_SERVICE_TOKEN:fields.serviceToken,AGENT_APP_OSS_ACCESS_KEY_ID:fields.accessKeyId,AGENT_APP_OSS_SECRET_ACCESS_KEY:fields.secretAccessKey,
    AGENT_APP_REVIEW_SECRET_ID:fields.accessKeyId,AGENT_APP_REVIEW_SECRET_KEY:fields.secretAccessKey,AGENT_APP_REVIEW_ACCEPTANCE_ID:acceptance};
  if(Object.keys(values).some(key=>Object.hasOwn(process.env,key)))throw Error('START_JOB_INPUT_CONFLICT');
  Object.assign(process.env,values);
}

async function receive(role) {
  let length=0;
  const chunks=[];
  const timer=setTimeout(()=>process.stdin.destroy(Error("START_FRAME_TIMEOUT")),8000);
  try {
    for await(const chunk of process.stdin) {
      length += chunk.length;
      if(length>(role==='agent-scheduler'?4096:512)) throw Error("START_FRAME_LIMIT");
      chunks.push(chunk);
    }
    const raw=Buffer.concat(chunks);
    try{return checkFrame(raw,role,process.env.APP_RELEASE_SHA);}finally{raw.fill(0);for(const chunk of chunks)chunk.fill(0);}
  } finally {clearTimeout(timer);process.stdin.destroy();}
}

async function managementProbe(socketPath) {
  checkPrivateSocket(socketPath);
  const status=await new Promise((resolve,reject)=>{
    const req=request({socketPath,path:"/api/merchant/orders",timeout:1250},res=>{res.resume();resolve(res.statusCode);});
    req.on("timeout",()=>req.destroy(Error("CHECK_TIMEOUT")));req.on("error",reject);req.end();
  });
  if(status!==401) throw Error("MANAGEMENT_AUTH_GUARD_UNAVAILABLE");
}

async function health(role) {
  const marker="/tmp/ido-successor-started";
  const stat=lstatSync(marker);
  if(!stat.isFile() || stat.mode%512!==0o400 || stat.uid!==process.getuid())throw Error("START_JOB_MARKER_INVALID");
  const {pid,release,processRole}=JSON.parse(readFileSync(marker,"utf8"));
  if(release!==process.env.APP_RELEASE_SHA || processRole!==role || !Number.isSafeInteger(pid) || pid<1)throw Error("START_JOB_MARKER_INVALID");
  process.kill(pid,0);
  if(role==="native-auth"){
    const {identityChannel,identityReady}=await import("./candidates/native-identity-channel.ts");
    const {identityDeletionBinding}=await import("./candidates/account-deletion-process-binding.ts");
    const expected=identityDeletionBinding(process.env);
    await Promise.all([identityReady(identityChannel(process.env,"WEB"),expected),identityReady(identityChannel(process.env,"WORKER"),expected)]);
  } else if(role==="accounting"){
    const {accountingMode,paymentIpc}=await import("./candidates/alipay-accounting-channel.ts");
    const binding=accountingMode(process.env,"accounting");
    const reply=await paymentIpc(binding,"/ready","GET",{});
    const data=JSON.parse(reply.body.toString());
    if(reply.status!==200 || !data.workerReady || data.database!==binding.database || data.role!==binding.role || data.release!==binding.release)throw Error("PAYMENT_RUNTIME_NOT_READY");
  } else if(role==="management-book"){
    await managementProbe(process.env.MANAGEMENT_READ_SOCKET);
  }
  // External acceptance queries the worker's fresh DB heartbeat through the
  // consumer Web role. The general HTTP readiness route does not certify it.
}

export async function run(argv) {
  const [role, action]=argv;
  if(!Object.hasOwn(modules,role) || argv.length!==(action==="--check"?2:1))throw Error("START_ROLE_INVALID");
  if(action==="--check")return health(role);
  const fields=await receive(role);
  if(role==='agent-scheduler')attachAgentInputs(fields);
  await import(modules[role]);
  if(process.exitCode)throw Error("START_ROLE_FAILED");
  writeFileSync("/tmp/ido-successor-started",JSON.stringify({pid:process.pid,release:process.env.APP_RELEASE_SHA,processRole:role}),{flag:"wx",mode:0o400});
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try{await run(process.argv.slice(2));}catch{process.stderr.write("SUCCESSOR_ROLE_UNAVAILABLE\n");process.exitCode=1;}
}

