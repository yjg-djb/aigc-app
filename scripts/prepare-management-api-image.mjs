import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{maxBuffer:16777216});
if(git('status','--porcelain').toString().trim())throw Error('CLEAN_SOURCE_REQUIRED');
const commit=git('rev-parse','HEAD').toString().trim();
const base='sha256:94971749994c8ef944491364cd951c048e3134943fb3c7de8f47c51cb347d187';
const baseTag='ido-flow-api-repair:f45d';
if(execFileSync('docker',['image','inspect',baseTag,'--format','{{.Id}}'],{encoding:'utf8'}).trim()!==base)throw Error('BASE_IMAGE_CHANGED');
const directory=resolve('.tmp/management-check/api-image-'+commit.slice(0,12));
await mkdir(directory);
const names=git('ls-tree','-r','--name-only',commit,'server').toString().trim().split('\n');
names.push('scripts/management-app-upgrade.mjs');
const files=[];
for(const path of names){
  if(!/^(?:server\/|scripts\/management-app-upgrade\.mjs$)/u.test(path)||path.includes('..')||path.includes('\\'))throw Error('SOURCE_PATH_INVALID');
  const bytes=git('show',`${commit}:${path}`);
  await mkdir(dirname(join(directory,path)),{recursive:true});await writeFile(join(directory,path),bytes,{flag:'wx'});
  files.push({path,bytes:bytes.length,sha256:sha(bytes)});
}
const manifest={format:'ido-management-api-image-v1',sourceCommit:commit,baseImage:base,files};
const manifestBytes=JSON.stringify(manifest,null,2)+'\n';
await writeFile(join(directory,'management-source-manifest.json'),manifestBytes,{flag:'wx'});
const verifier=`import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const m=JSON.parse(await readFile('/app/management-source-manifest.json','utf8'));
for(const f of m.files){const b=await readFile('/app/'+f.path);if(b.length!==f.bytes||sha(b)!==f.sha256)throw Error('SOURCE_MISMATCH');}
const found=[];async function walk(p){for(const n of await readdir('/app/'+p)){const q=p+'/'+n,s=await lstat('/app/'+q);if(s.isSymbolicLink())throw Error('SOURCE_LINK');if(s.isDirectory())await walk(q);else found.push(q);}}
await walk('server');if(JSON.stringify(found.sort())!==JSON.stringify(m.files.map(f=>f.path).filter(p=>p.startsWith('server/')).sort()))throw Error('SOURCE_SET_MISMATCH');
await import('./server/bootstrap.mjs');await import('./server/api/app-api.mjs');
const {managementAppUpgradePlan}=await import('./server/candidates/management-app-upgrade.ts');const p=managementAppUpgradePlan();
console.log(JSON.stringify({sourceCommit:m.sourceCommit,sourceFilesVerified:m.files.length,sourceSchema:p.sourceSchema,targetSchema:p.targetSchema,planSha256:p.planSha256,networkRequests:0}));
`;
await writeFile(join(directory,'verify-management-image.mjs'),verifier,{flag:'wx'});
const dockerfile=`FROM ${baseTag}
USER root
RUN rm -rf /app/server
COPY --chown=1000:1000 server /app/server
COPY --chown=1000:1000 scripts/management-app-upgrade.mjs /app/scripts/management-app-upgrade.mjs
COPY --chown=1000:1000 management-source-manifest.json verify-management-image.mjs /app/
LABEL org.opencontainers.image.revision="${commit}" io.ido.management.base="${base}" io.ido.management.source-manifest="${sha(manifestBytes)}" io.ido.management.scope="prepared-not-deployed"
USER 1000:1000
ENV APP_RELEASE_SHA=${commit} APP_SCHEMA_VERSION=0123_management_account_domains
RUN NODE_ENV=test APP_RUNTIME_MODE=development SKIP_LOCAL_ENV_FILE=true node /app/verify-management-image.mjs
CMD ["node","server/api/app-api.mjs"]
`;
await writeFile(join(directory,'Dockerfile'),dockerfile,{flag:'wx'});
console.log(JSON.stringify({directory,tag:'ido-management-api:'+commit.slice(0,12),manifestSha256:sha(manifestBytes),files:files.length,sourceCommit:commit}));
