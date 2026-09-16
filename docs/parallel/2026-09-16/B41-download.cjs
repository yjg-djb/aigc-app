'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{createHash}=require('node:crypto');
const req=createRequire(path.join(JSON.parse(fs.readFileSync('scripts/eas-ios-existing-credentials.pins.json')).cliRoot,'package.json'));
const session=new(req('./build/user/SessionManager').default)({setActor(){}});
const client=req('./build/commandUtils/context/contextUtils/createGraphqlClient').createGraphqlClient({accessToken:session.getAccessToken(),sessionSecret:session.getSessionSecret()});
const id=JSON.parse(fs.readFileSync(path.join(__dirname,'build-receipt.json'))).id,projectId='e7b675bc-a14b-4ff1-9f91-4cfaf08562d3';
const target=path.join(__dirname,'ido-main-0.1.0-10.ipa');
function check(v,c){if(!v)throw Error(c);}
async function main(){
  const b=await req('./build/graphql/queries/BuildQuery').BuildQuery.byIdAsync(client,id,{useCache:false});
  check(b.id===id&&b.project.id===projectId&&b.status==='FINISHED'&&b.platform==='IOS'&&b.distribution==='INTERNAL'&&b.buildProfile==='internal-release'&&b.appVersion==='0.1.0'&&b.appBuildVersion==='10','BUILD_NOT_FINISHED_OR_IDENTITY_MISMATCH');
  check(!fs.existsSync(target)&&!fs.existsSync(target+'.part'),'ARTIFACT_ALREADY_EXISTS');
  let url=new URL(b.artifacts.applicationArchiveUrl||b.artifacts.buildUrl),r;
  const signal=AbortSignal.timeout(180000);
  for(let i=0;i<5;i++){
    check(url.protocol==='https:'&&!url.username&&!url.password,'ARTIFACT_URL_INVALID');
    r=await fetch(url,{signal,redirect:'manual'});
    if(![301,302,303,307,308].includes(r.status))break;
    const next=r.headers.get('location');check(next,'MISSING_REDIRECT');await r.body?.cancel();url=new URL(next,url);
  }
  check(r.ok&&r.body,'ARTIFACT_DOWNLOAD_FAILED');
  const length=r.headers.get('content-length');check(length===null||Number(length)<=1024**3,'ARTIFACT_TOO_LARGE');
  const fd=fs.openSync(target+'.part','wx'),hash=createHash('sha256');let bytes=0;
  try{for await(const p of r.body){bytes+=p.length;check(bytes<=1024**3,'ARTIFACT_TOO_LARGE');hash.update(p);let at=0;while(at<p.length)at+=fs.writeSync(fd,p,at,p.length-at);}}finally{fs.closeSync(fd);}
  check(bytes>0&&(length===null||bytes===Number(length)),'DOWNLOAD_LENGTH_MISMATCH');fs.renameSync(target+'.part',target);
  const receipt={downloadedAt:new Date().toISOString(),buildId:id,projectId,platform:'IOS',profile:'internal-release',version:'0.1.0',buildNumber:'10',sourceCommit:'7949f7bf271d8be5ae58c0474616ba3c439e3fa2',bytes,sha256:hash.digest('hex'),path:target,artifactUrl:b.artifacts.applicationArchiveUrl||b.artifacts.buildUrl};
  fs.writeFileSync(target+'.download.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(receipt));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
