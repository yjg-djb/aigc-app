/** Executed inside a network-disabled, read-only candidate container. No DB/OSS/Keycloak configuration. */
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,lstatSync,readdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {verifyCheckoutBootstrap} from './verify-account-erasure-bootstrap.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const need=(ok,code)=>{if(!ok)throw Error('ERASURE_IMAGE_'+code);};
try {
 const root=fileURLToPath(new URL('.',import.meta.url));
 const raw=readFileSync(join(root,'account-erasure-release-source.json'));
 need(process.argv.length===3&&sha(raw)===process.argv[2],'MANIFEST');
 const manifest=JSON.parse(raw);
 need(manifest.format==='ido-account-erasure-image-source-v1'&&manifest.admissionDefault==='closed'&&manifest.databaseInstallationRequired===true,'SCOPE');
 const found=new Set();
 function walk(name){const file=join(root,name),st=lstatSync(file);need(!st.isSymbolicLink(),'LINK');if(st.isDirectory()){for(const child of readdirSync(file))walk(name+'/'+child);}else{need(st.isFile(),'FILE_TYPE');found.add(name);}}
 walk('server');
 for(const [name,expected] of Object.entries({...manifest.files,...manifest.supportFiles})){
  need(!name.includes('..')&&!name.includes('\\')&&!name.includes(':')&&!name.startsWith('/'),'PATH');
  const path=join(root,name),st=lstatSync(path);need(st.isFile()&&!st.isSymbolicLink(),'FILE_TYPE');
  const bytes=readFileSync(path);need(bytes.length===expected.bytes&&sha(bytes)===expected.sha256,'FILE_CHANGED');found.delete(name);
 }
 need(found.size===0&&Object.keys(manifest.files).length===manifest.serverFiles,'SERVER_TREE');
 let imported=0;
 for(const name of manifest.changed){if(/\.(?:ts|mjs)$/u.test(name)){await import(pathToFileURL(join(root,name)));imported++;}}
 const load=name=>import(pathToFileURL(join(root,name)));
 const modules=await load('server/candidates/account-erasure-modules.ts');
 const resources=await load('server/candidates/account-erasure-resources.ts');
 need(typeof modules.installAccountErasureWorkerModules==='function'&&typeof resources.createAccountErasureResources==='function','ENTRYPOINTS');
 const {accountErasureWorkerCapabilities}=await load('server/storage/postgres/account-erasure-worker-login.ts');
 need(accountErasureWorkerCapabilities.length===14&&new Set(accountErasureWorkerCapabilities).size===14,'CAPABILITIES');
 // A synthetic capability check only. Real request/erasure behavior is covered by
 // integration tests and still requires the separate controlled live acceptance.
 const {createAccountService}=await load('server/orchestration/account-service.ts');
 const service=createAccountService({ensureIdentity:async()=>{},getCenter:async()=>({})});
 const principal={accountId:randomUUID(),authenticatedAt:new Date().toISOString()};
 const center=await service.getCenter(principal);
 need(center.capabilities.deletion_request_available===false,'DEFAULT_CLOSED');
 const bootstrap=verifyCheckoutBootstrap(new URL('.',import.meta.url));
 console.log(JSON.stringify({status:'account-erasure-image-verified',sourceCommit:manifest.sourceCommit,
  sourceManifestSha256:sha(raw),serverFiles:manifest.serverFiles,importedModules:imported,
  workerCapabilities:accountErasureWorkerCapabilities.length,admissionDefault:'closed',bootstrap,
  databaseInstalled:false,workerStarted:false,externalProviderCalls:0,mobileBuilds:0}));
} catch(error) {
 const code=/^(ERASURE_IMAGE|CHECKOUT_BOOTSTRAP)_[A-Z0-9_]+$/u.test(error?.message??'')?error.message:'ERASURE_IMAGE_VERIFY_FAILED';
 console.error(JSON.stringify({status:'account-erasure-image-refused',code}));process.exitCode=1;
}
