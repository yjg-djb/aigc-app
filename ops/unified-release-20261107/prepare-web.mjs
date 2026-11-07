/** Export committed management sources, including the shared policy contract, without environment files. */
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const [requested,destination]=process.argv.slice(2);
if(!requested||!destination||existsSync(destination))throw Error('WEB_EXPORT_ARGUMENTS');
const git=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:40_000_000,windowsHide:true});
const commit=git('rev-parse','--verify',requested+'^{commit}').toString().trim();
const prefixes=['src','clients','server','shared','management.html','vite.config.ts','package.json','pnpm-lock.yaml','tsconfig.app.json','tsconfig.server.json','scripts/verify-bundle-budget.mjs','scripts/management-css-sources.mjs'];
const rows=git('ls-tree','-r','--format=%(objectmode) %(objecttype) %(objectname) %(path)',commit,'--',...prefixes).toString().trim().split('\n').map(s=>s.split(' '));
for(const [mode,type,,name] of rows)if(!['100644','100755'].includes(mode)||type!=='blob'||name.split('/').some(part=>!part||part==='..'||part.startsWith('.env')))throw Error('WEB_EXPORT_SCOPE');
const packed=execFileSync('git',['cat-file','--batch'],{cwd:root,input:rows.map(r=>r[2]).join('\n')+'\n',maxBuffer:40_000_000,windowsHide:true});
const files={};let offset=0;
for(const [,,oid,name]of rows){
 const end=packed.indexOf(10,offset),header=packed.subarray(offset,end).toString().split(' '),size=Number(header[2]);
 if(header[0]!==oid||header[1]!=='blob')throw Error('WEB_EXPORT_BLOB');
 const bytes=packed.subarray(end+1,end+1+size);offset=end+2+size;
 const path=join(destination,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,bytes,{flag:'wx'});
 files[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
}
if(offset!==packed.length||!files['shared/ai-experience-policy.ts'])throw Error('WEB_POLICY_SOURCE_REQUIRED');
const manifest=Buffer.from(JSON.stringify({format:'ido-purchase-source-delivery-v1',baselineSourceCommit:commit,pricingSourceCommit:commit,mainlineSourceCommit:commit,files,deploymentReady:false,imagesBuilt:0,mobileBuilds:0}));
writeFileSync(join(destination,'purchase-source-manifest.json'),manifest,{flag:'wx'});
console.log(JSON.stringify({sourceCommit:commit,files:rows.length,sourceManifestSha256:createHash('sha256').update(manifest).digest('hex')}));
