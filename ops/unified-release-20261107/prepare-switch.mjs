/** Export only committed controller sources and cryptographically pinned public artifacts. */
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const [requested,runtime,web,archive,destination]=process.argv.slice(2);
if(!requested||!runtime||!web||!archive||!destination||existsSync(destination))throw Error('SWITCH_EXPORT_ARGUMENTS');
const sha=b=>createHash('sha256').update(b).digest('hex');
const git=(...a)=>execFileSync('git',a,{cwd:root,maxBuffer:3_000_000,windowsHide:true});
const commit=git('rev-parse','--verify',requested+'^{commit}').toString().trim();
const blob=(c,n)=>git('show',c+':'+n);
const put=(n,b)=>{const p=join(destination,n);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,b,{flag:'wx'});};
const library='3352139575385f649475a9d8ebe494bf39fb04c1',previous='8c83f07d33884b9ded6152c6afdc6b6c0e18a819';
const libraries=['management/switch-management-login-runtime.py','designer-workspace/rollout-switch.py','designer-orders/maintenance-state-transition.py','management/backup-rehearsal.py',...['unit-switch','runtime-binding','transition-worker','transition-channel','host','health','proof-window','database'].map(n=>'mobile-candidate/session-review-'+n+'.py'),'feed-recommendations/schema-catalog.json','feed-recommendations/catalog.sql'];
for(const n of libraries)put('files/'+n,blob(library,'ops/'+n));
for(const n of ['derive-unified.py','receipt.py','schema.py','retry.py','run-unified.py','switch.py','retention.py','database.py','install.sql','verify.sql','migration-inputs.json'])put('files/'+n,blob(commit,'ops/unified-release-20261107/'+n));
const old='ops/creation-review32-release-20261106/';
for(const [to,from]of [['core-derive.py','derive-runtime.py'],['previous-derive.py','derive-runtime.py'],['previous-switch.py','switch.py'],['entry-review32.py','run-template.py'],...['native.py','identity.py','nginx-real-ip.py','viewing-history-install.sql','viewing-history-catalog.sql','viewing-history-catalog.json','crowdfunding-install.sql','crowdfunding-catalog.sql','crowdfunding-catalog.json','mobile-auth-catalog.sql','mobile-auth-catalog.json'].map(n=>[n,n])])put('files/'+to,blob(previous,old+from));
const manifest=readFileSync(join(runtime,'ai-deployment-manifest.json'));
if(sha(manifest)!=='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501')throw Error('SWITCH_PARENT_MANIFEST');
put('runtime32/ai-deployment-manifest.json',manifest);
for(const [n,pin]of Object.entries(JSON.parse(manifest).files)){
 const b=readFileSync(join(runtime,n));if(b.length!==pin.bytes||sha(b)!==pin.sha256)throw Error('SWITCH_PARENT_FILE');put('runtime32/'+n,b);
}
put('files/deployment-common.py',readFileSync(join(runtime,'operations/deployment-common.py')));
const bytes=readFileSync(archive);
if(sha(bytes)!=='0f98c3155e01d5fd307d6ebebe3793f515435900eaf0e03f91ceb36df04bc03f')throw Error('SWITCH_IMAGE_ARCHIVE');
const tar=gunzipSync(bytes),members={};
for(let p=0;p<tar.length;){const h=tar.subarray(p,p+512);if(h.every(b=>b===0))break;const n=h.subarray(0,100).toString().split('\0')[0],size=parseInt(h.subarray(124,136).toString().split('\0')[0],8);if(members[n]||n.includes('..'))throw Error('SWITCH_ARCHIVE_PATH');members[n]=tar.subarray(p+512,p+512+size);p+=512+Math.ceil(size/512)*512;}
const inputs=members['context/inputs.json'];if(sha(inputs)!=='7da8cf7c0241dc2bd7110a9c0541711674693c52b72921830194eb29dee53dcd')throw Error('SWITCH_IMAGE_INPUTS');put('image-inputs.json',inputs);
const oldBuilder=members['build-images.py'];if(sha(oldBuilder)!=='aad7ff33ecd0e6b6f39ad6725b96a0c0bb669ca46f4762a21bf08f85c790e94a')throw Error('SWITCH_ORIGINAL_BUILDER');
const repaired=Buffer.from(oldBuilder.toString().replace('"status":"unified-agent-source-verified"','"status":"creation-review12-agent-source-verified"'));
if(sha(repaired)!=='74b2ec13150e500ef203e37b953668b16db232600b85e478063755ec7b5829de')throw Error('SWITCH_BUILDER_REPAIR');put('files/build-images.py',repaired);
const wm=readFileSync(join(web,'management-web-manifest.json'));if(sha(wm)!=='9afafed482d8a2ca4ea05d6749bf1f0cc4ae25026f508b82e1c372e9694eec59')throw Error('SWITCH_WEB_MANIFEST');put('files/web/management-web-manifest.json',wm);
for(const f of JSON.parse(wm).files){const b=readFileSync(join(web,f.path));if(b.length!==f.bytes||sha(b)!==f.sha256)throw Error('SWITCH_WEB_FILE');put('files/web/'+f.path,b);}
for(const n of ['assemble-switch.py','test_unified_release.py','verify-start-frame.mjs'])put(n,blob(commit,'ops/unified-release-20261107/'+n));
console.log(JSON.stringify({status:'unified-switch-inputs-exported',controllerCommit:commit,serverReceiptReconstructed:false,mobileBuilds:0}));
