import { spawnSync } from 'node:child_process';
import { readFile, writeFile, readdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
assert.equal(process.platform,'linux');
assert.equal(await realpath(process.cwd()),'/work');
const req=createRequire('/work/package.json'), preq=createRequire(req.resolve('expo/config-plugins'));
const plist=preq('@expo/plist');
const env={...process.env,...JSON.parse(await readFile('/work/candidate-env.json','utf8'))};
const cli=req.resolve('expo/bin/cli');
async function infoFile(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory()){const found=await infoFile(p);if(found)return found;}else if(entry.name==='Info.plist')return p;}}
let previous;const results=[];
for(let i=1;i<=2;i++){
  const r=spawnSync(process.execPath,[cli,'prebuild','--clean','--no-install','--platform','ios'],{cwd:'/work',env,encoding:'utf8',timeout:240000,maxBuffer:8*1024*1024});
  await writeFile(`/work/prebuild-${i}.log`,(r.stdout||'')+'\n'+(r.stderr||''));
  console.log(JSON.stringify({run:i,status:r.status,stdout:r.stdout,stderr:r.stderr,error:r.error?.message}));
  assert.equal(r.status,0,r.error?.message||r.stderr);
  const file=await infoFile('/work/ios');assert.ok(file);
  const info=JSON.parse(JSON.stringify(plist.default.parse(await readFile(file,'utf8'))));
  const schemes=info.CFBundleURLTypes.flatMap(t=>t.CFBundleURLSchemes);
  assert.equal(schemes.filter(s=>s==='fcztcx-alipay-pay').length,1);
  assert.ok(schemes.includes('fcztcx'));assert.ok(schemes.includes('com.fcztcx.mobile'));
  assert.equal(info.IdoAlipayCandidateId,'alipay-ios-internal-20260912-v1');
  assert.equal(info.IdoAlipayCandidateProductionEligible,false);
  assert.equal(info.IdoAlipayCallbackScheme,'fcztcx-alipay-pay');
  assert.equal(info.NSAppTransportSecurity.NSAllowsArbitraryLoads,false);
  assert.deepEqual(info.CFBundleURLTypes.find(t=>t.CFBundleURLSchemes.includes('fcztcx-alipay-pay')),
    {CFBundleURLName:'ido.alipay.payment',CFBundleURLSchemes:['fcztcx-alipay-pay']});
  if(previous)assert.deepEqual(info,previous);previous=info;
  results.push({run:i,exitCode:r.status,urlTypes:info.CFBundleURLTypes,infoPlist:file,candidate:info.IdoAlipayCandidateId,productionEligible:false});
}
await writeFile('/work/receipt.json',JSON.stringify({scope:'linux-local-clean-prebuild-only',node:process.version,expo:req('expo/package.json').version,configPlugins:preq('@expo/config-plugins/package.json').version,compiled:false,cloudBuildCreated:false,results},null,2)+'\n');
