import {readFileSync} from 'node:fs';import https from 'node:https';import {createHash} from 'node:crypto';
const manifest=JSON.parse(readFileSync('/fixture/web-manifest.json','utf8')),ca=readFileSync('/fixture/ca.pem');
const get=path=>new Promise((resolve,reject)=>{https.get({hostname:'staging.fcztcx.com',servername:'staging.fcztcx.com',ca,path,headers:{Host:'staging.fcztcx.com',Connection:'close','Accept-Encoding':'identity'}},r=>{const parts=[];r.on('data',b=>parts.push(b));r.on('end',()=>resolve({status:r.statusCode,body:Buffer.concat(parts)}));}).on('error',reject);});
let count=0;
for(const path of ['/manage/store','/manage/platform',...manifest.files.map(f=>manifest.basePath+f.path)]){
 const r=await get(path),name=['/manage/store','/manage/platform'].includes(path)?'index.html':path.slice(manifest.basePath.length);
 if(name==='.vite/manifest.json'){if(r.status!==404||r.body.length)throw Error('internal manifest served');}
 else {const expected=manifest.files.find(f=>f.path===name);if(r.status!==200||r.body.length!==expected.bytes||createHash('sha256').update(r.body).digest('hex')!==expected.sha256)throw Error('web mismatch '+name);}
 count++;
}
console.log(JSON.stringify({status:'real-edge-all-web-files-passed',requests:count,serverChanged:false}));
