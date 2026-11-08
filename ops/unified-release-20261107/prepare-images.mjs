/** Seal source from Git, derive the reviewed image-only runner, and create a deterministic upload. */
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync,symlinkSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
const HERE=dirname(fileURLToPath(import.meta.url)),ROOT=resolve(HERE,'../..');
const required=(v,c)=>{if(!v)throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex'),pin=b=>({bytes:b.length,sha256:sha(b)});
const canonical=x=>Buffer.from(JSON.stringify(sort(x)));
function sort(x){return Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;}
const read=n=>readFileSync(join(ROOT,n)),text=n=>read(n).toString().replaceAll('\r\n','\n');
const git=(...args)=>execFileSync('git',args,{cwd:ROOT,maxBuffer:40_000_000,windowsHide:true});
const API='sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7';
const AGENT='sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23';
const AGENT_COMMIT='4059b1bb8345e76f06e3f48da76cbe2968fc1dac';
const FILENAME='unified-release-images-20261107-v1.tar.gz';
function tree(commit,prefix){
 const names=git('ls-tree','-r','--format=%(objectname) %(path)',commit,'--',prefix).toString().trim().split('\n').filter(Boolean).map(s=>s.split(' '));
 const packed=execFileSync('git',['cat-file','--batch'],{cwd:ROOT,input:names.map(([id])=>id).join('\n')+'\n',maxBuffer:40_000_000,windowsHide:true});
 let offset=0;const result={};
 for(const [id,name]of names){const end=packed.indexOf(10,offset),head=packed.subarray(offset,end).toString().split(' ');required(head[0]===id&&head[1]==='blob','EXPORT_BLOB');const size=Number(head[2]);result[name]=Buffer.from(packed.subarray(end+1,end+1+size));offset=end+2+size;}
 required(offset===packed.length,'EXPORT_BLOB_END');return result;
}
function untar(raw){const out={};for(let offset=0;offset<raw.length;){const h=raw.subarray(offset,offset+512);if(h.every(b=>b===0))break;const name=h.subarray(0,100).toString().split('\0')[0],size=parseInt(h.subarray(124,136).toString().split('\0')[0],8);required(!out[name]&&!name.includes('..'),'EXPORT_OLD_TAR_PATH');out[name]=Buffer.from(raw.subarray(offset+512,offset+512+size));offset+=512+Math.ceil(size/512)*512;}return out;}
function pack(files){const parts=[];for(const [name,input]of Object.entries(files).sort(([a],[b])=>a<b?-1:1)){const b=Buffer.from(input),h=Buffer.alloc(512);required(Buffer.byteLength(name)<=100,'EXPORT_TAR_NAME');h.write(name);for(const [off,len,n]of[[100,8,420],[108,8,0],[116,8,0],[124,12,b.length],[136,12,0]])h.write(n.toString(8).padStart(len-1,'0')+'\0',off);h.fill(32,148,156);h.write('0',156);h.write('ustar\0',257);h.write('00',263);h.write([...h].reduce((a,v)=>a+v,0).toString(8).padStart(6,'0')+'\0 ',148);parts.push(h,b,Buffer.alloc((512-b.length%512)%512));}return gzipSync(Buffer.concat([...parts,Buffer.alloc(1024)]),{level:9});}
function replace(raw,from,to){required(raw.split(from).length===2,'EXPORT_ANCHOR:'+from.slice(0,60));return raw.replace(from,to);}
function py(x){return JSON.stringify(x).replace(/\btrue\b/g,'True').replace(/\bfalse\b/g,'False').replace(/\bnull\b/g,'None');}
function assign(raw,key,value){const re=new RegExp('^'+key+' = .+$','m');required(re.test(raw),'EXPORT_PY_PIN:'+key);return raw.replace(re,()=>key+' = '+py(value));}
function write(folder,name,raw){const path=join(folder,name);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,raw);}

const [commitArg,destination,rehearsal]=process.argv.slice(2);required(commitArg&&destination&&rehearsal,'EXPORT_ARGUMENTS');
const commit=git('rev-parse','--verify',commitArg+'^{commit}').toString().trim();required(/^[a-f0-9]{40}$/.test(commit),'EXPORT_COMMIT');
required(git('diff','--name-only','d01921cbe34776ab22710714dea3a5c6a25d6183',commit,'--','package.json','pnpm-lock.yaml').length===0,'EXPORT_DEPENDENCY_DRIFT');
required(git('diff','--name-only',AGENT_COMMIT,commit,'--','ido-ai-engine/backend/pyproject.toml','ido-ai-engine/backend/uv.lock').length===0,'EXPORT_ENGINE_DEPENDENCY_DRIFT');
const previous=untar(gunzipSync(read('deliverables/display-erasure-release-20261106-v2/display-erasure-api-20261106-v2.tar.gz')));
const oldManifest=previous['context/api/payload/display-erasure-source.json'];required(oldManifest,'EXPORT_PARENT_MANIFEST');
const parent=JSON.parse(oldManifest),parentSha=sha(oldManifest),observed=JSON.parse(read('ops/creation-review32-release-20261106/observed-image-receipt.json'));
required(observed.apiImage===API&&observed.agentImage===AGENT&&parent.serverFiles===607,'EXPORT_PARENT_IDENTITY');
const server=tree(commit,'server/');required(Object.keys(parent.files).every(n=>server[n]),'EXPORT_DROPPED_SERVER_FILES');
const changed=Object.keys(server).filter(n=>parent.files[n]&&sha(server[n])!==parent.files[n].sha256).sort(),added=Object.keys(server).filter(n=>!parent.files[n]).sort();
const extras={};for(const n of ['shared/ai-experience-policy.ts','scripts/manage-ai-experience-policy.ts','scripts/message-center-schema.mjs']){Object.assign(extras,tree(commit,n));required(extras[n],'EXPORT_EXTRA_MISSING');}
const extensions={displayErasureCompatibility:true,displayReleaseSchema:'0148_display_payload_erasure_candidate',displayHostAssembly:true,messageCenter:true,experiencePolicy:true,experienceRuntime:true};
const source=canonical({format:'ido-unified-release-overlay-v1',sourceCommit:commit,parentImage:API,parentSourceManifestSha256:parentSha,
 serverFiles:Object.keys(server).length,changedServerFiles:changed.length,addedServerFiles:added.length,
 files:Object.fromEntries(Object.entries(server).map(([n,b])=>[n,pin(b)])),extraFiles:Object.fromEntries(Object.entries(extras).map(([n,b])=>[n,pin(b)])),schemaChanges:0,nativeChanges:0,paymentProviderChanges:0});
let verifier=previous['context/api/payload/verify-display-erasure-image.mjs'].toString();
verifier=verifier.replaceAll('display-erasure-source.json','unified-release-source.json').replaceAll('ido-display-erasure-release-overlay-v1','ido-unified-release-overlay-v1').replaceAll('display-erasure-api-source-verified','unified-api-source-verified');
verifier=verifier.replace(/^const PARENT_SOURCE = .+;$/m,()=>`const PARENT_SOURCE = '${parentSha}';`);
verifier="import {verifyExtensions} from './verify-unified-extensions.mjs';\n"+verifier;
verifier=replace(verifier,'  const bootstrap = verifyCheckoutBootstrap','  const extensions = await verifyExtensions(root,source);\n  const bootstrap = verifyCheckoutBootstrap');
verifier=replace(verifier,'    bootstrap, serverFiles:', '    ...extensions, bootstrap, serverFiles:');
const apiPayload={...Object.fromEntries([...changed,...added].map(n=>[n,server[n]])),...extras,
 'unified-release-source.json':source,'verify-unified-image.mjs':Buffer.from(verifier),
 'verify-unified-extensions.mjs':readFileSync(join(HERE,'verify-extensions.mjs')),
 'verify-display-erasure-auth-hardening.mjs':previous['context/api/payload/verify-display-erasure-auth-hardening.mjs'],
 'verify-checkout-bootstrap.mjs':read('ops/checkout-direct/verify-bootstrap.mjs')};
const apiLabels={'io.ido.unified.source-commit':commit,'io.ido.unified.source-manifest':sha(source),'io.ido.unified.parent-image':API},apiAlias='ido-unified-api-parent:'+API.slice(7);
const files=Object.fromEntries(Object.entries(apiPayload).map(([n,b])=>['api/payload/'+n,b]));
files['api/Dockerfile']=Buffer.from(`FROM ${apiAlias}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\nRUN node /app/verify-unified-image.mjs ${sha(source)}\nLABEL ${Object.entries(apiLabels).map(([k,v])=>`${k}="${v}"`).join(' ')}\n`);
const enginePrefix='ido-ai-engine/backend/',before=tree(AGENT_COMMIT,enginePrefix+'app/'),after=tree(commit,enginePrefix+'app/');
required(Object.keys(before).every(n=>after[n]),'EXPORT_DROPPED_ENGINE_FILES');
const engineChanged=Object.keys(after).filter(n=>!before[n]||sha(before[n])!==sha(after[n])).sort(),pins={};required(engineChanged.length===19,'EXPORT_ENGINE_SCOPE');
for(const n of engineChanged){pins[n.slice(enginePrefix.length)]={parent:before[n]?[sha(before[n]),sha(Buffer.from(before[n].toString().replaceAll('\n','\r\n')))]:null,successor:sha(after[n])};files['agent/payload/'+n.slice(enginePrefix.length)]=after[n];}
let engineVerifier=readFileSync(join(HERE,'verify-agent.py')).toString().replaceAll('\r\n','\n');
engineVerifier=replace(engineVerifier,'FILES = None','FILES = '+py(pins));engineVerifier=replace(engineVerifier,'SOURCE_COMMIT = None','SOURCE_COMMIT = '+py(commit));
files['agent/verify-unified-agent.py']=Buffer.from(engineVerifier);
const agentAlias='ido-unified-agent-parent:'+AGENT.slice(7),agentLabels={'io.ido.unified.source-commit':commit,'io.ido.unified.parent-image':AGENT,'io.ido.unified.engine-files':'19'};
files['agent/Dockerfile']=Buffer.from(`FROM ${agentAlias}\nUSER root\nCOPY --chown=1000:1000 verify-unified-agent.py /app/verify-unified-agent.py\nUSER 1000:1000\nRUN python -I -B /app/verify-unified-agent.py parent\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\nRUN python -I -B /app/verify-unified-agent.py successor\nLABEL ${Object.entries(agentLabels).map(([k,v])=>`${k}="${v}"`).join(' ')}\n`);
const apiProof={...observed.apiProof,status:'unified-api-source-verified',sourceCommit:commit,serverFiles:Object.keys(server).length,changedServerFiles:changed.length,addedServerFiles:added.length,...extensions};
const agentProof={status:'unified-agent-source-verified',sourceCommit:commit,files:19,modulesLoaded:true,previousCreationRegression:true,wearableDisplay:true,vehicleCatalogFilm:true,conflictsRejected:true,capabilityRoutes:true,paidCalls:0,databaseWrites:0};
const input={format:'ido-unified-release-image-inputs-v1',sourceCommit:commit,
 api:{parentImage:API,parentAlias:apiAlias,parentSourceManifestSha256:parentSha,sourceSha256:sha(source),labels:apiLabels,expectedProof:apiProof},
 agent:{parentImage:AGENT,parentAlias:agentAlias,labels:agentLabels,files:pins,expectedProof:agentProof},files:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,pin(b)]))};
const inputs=canonical(input);files['inputs.json']=inputs;
let builder=text('ops/creation-review12-release-20261026/build-images.py');
for(const [k,v]of Object.entries({API_PARENT:API,API_PARENT_SOURCE:parentSha,AGENT_PARENT:AGENT,RUNTIME_MANIFEST:'b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501',RUNTIME_TEMPLATE:'21024cc9e49d519e8a63724464c5e6138424eb224a0eb7b49b84308b885ddc66',API_PARENT_PROOF:observed.apiProof,AGENT_PARENT_PROOF:observed.agentProof}))builder=assign(builder,k,v);
builder=replace(builder,"BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1')","BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1')");
builder=builder.replaceAll('ido-review12-release-image-inputs-v1','ido-unified-release-image-inputs-v1').replaceAll('creation-review12-','unified-').replaceAll('ido-review12-image-','ido-unified-image-');
builder=builder.replaceAll("'/app/verify-review10-release-image.mjs'","'/app/verify-display-erasure-image.mjs'").replaceAll("'/app/verify-creation-review9-agent.py'","'/app/verify-creation-review12-agent.py'").replaceAll("'/app/verify-review12-release-image.mjs'","'/app/verify-unified-image.mjs'");
builder=replace(builder,"dict(sourceCommit=inputs['sourceCommit'], **AGENT_PROOF_KEYS)","inputs['agent']['expectedProof']");
const start=builder.indexOf("    require(api_proof == dict(status='review12-api-source-verified'");const end=builder.indexOf("    require(public_runtime()",start);required(start>0&&end>start,'EXPORT_API_PROOF_ANCHOR');
builder=builder.slice(0,start)+"    require(api_proof == inputs['api']['expectedProof'], 'MAINLINE_AI_API_PROOF')\n"+builder.slice(end);
builder=builder.replace('(?:CREATION_REVIEW12|REVIEW|MAINLINE_AI|COMPOSITION|PHOTOS)','(?:UNIFIED|CREATION_REVIEW12|REVIEW|MAINLINE_AI|COMPOSITION|PHOTOS|CHECKOUT)');
// Historical receipts are immutable data, never subject to release-name rewriting.
builder=assign(builder,'API_PARENT_PROOF',observed.apiProof);
builder=assign(builder,'AGENT_PARENT_PROOF',observed.agentProof);
const archiveFiles={...Object.fromEntries(Object.entries(files).map(([n,b])=>['context/'+n,b])),'build-images.py':Buffer.from(builder)};
const count=Object.keys(archiveFiles).length,total=Object.values(archiveFiles).reduce((s,b)=>s+b.length,0);required(count<=300&&total<=20_000_000,'EXPORT_LIMIT');
const packed=pack(archiveFiles),unit='ido-unified-images-'+commit.slice(0,12),folder='/var/tmp/'+unit;
let launcher=text('ops/creation-review12-release-20261026/launch-template.py').replace('<=100,','<=300,').replace('total<=8000000','total<=20000000').replaceAll('creation-review12-images-launched','unified-images-launched');
for(const [key,value]of Object.entries({ARCHIVE:'/home/ecs-user/'+FILENAME,ARCHIVE_SHA:sha(packed),ARCHIVE_BYTES:packed.length,UNIT:unit,INPUTS_SHA:sha(inputs)}))launcher=replace(launcher,key+' = None',key+' = '+py(value));
const launch="# 上传压缩包至 /home/ecs-user/ 后，整段执行一次。构建两个镜像并自检，保持现有服务运行。\nsudo -n python3 -I -B - <<'IDO_UNIFIED_IMAGES'\n"+launcher+"\nIDO_UNIFIED_IMAGES\n";
const progress=`sudo -n systemctl show ${unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 8 ${folder}/progress.log\nsudo -n test ! -f ${folder}/receipt.json || sudo -n cat ${folder}/receipt.json\n`;
const report={sourceCommit:commit,archive:FILENAME,archiveSha256:sha(packed),archiveBytes:packed.length,inputsSha256:sha(inputs),sourceManifestSha256:sha(source),parentManifestSha256:parentSha,unit,receipt:folder+'/receipt.json',changedServerFiles:changed,addedServerFiles:added,engineFiles:engineChanged,members:count,unpackedBytes:total,serverExecuted:false,servicesChanged:false,databaseWrites:0,mobileBuilds:0};
for(const [n,b]of Object.entries({[FILENAME]:packed,'01启动镜像构建.txt':Buffer.from(launch),'02查看构建结果.txt':Buffer.from(progress),'image-handoff.json':Buffer.from(JSON.stringify(report,null,2)+'\n')}))write(destination,n,b);
required(!existsSync(rehearsal),'EXPORT_REHEARSAL_EXISTS');mkdirSync(rehearsal,{recursive:true});
for(const [n,b]of Object.entries({...server,...apiPayload,'package.json':Buffer.from('{"type":"module"}')}))write(join(rehearsal,'api'),n,b);
symlinkSync(join(ROOT,'node_modules'),join(rehearsal,'api/node_modules'),'junction');
for(const [n,b]of Object.entries(archiveFiles))write(join(rehearsal,'bundle'),n,b);
for(const [n,b]of Object.entries(after))write(join(rehearsal,'engine'),n.slice(enginePrefix.length),b);
write(join(rehearsal,'engine'),'verify-unified-agent.py',Buffer.from(engineVerifier));
write(join(rehearsal,'engine'),'verify-creation-review12-agent.py',read('ops/creation-review12-release-20261026/verify-agent-overlay.py'));
write(rehearsal,'launcher.py',Buffer.from(launcher));
console.log(JSON.stringify({sourceCommit:commit,archiveSha256:sha(packed),archiveBytes:packed.length,serverFiles:Object.keys(server).length,changed:changed.length,added:added.length,engineFiles:19,members:count,unpackedBytes:total,sourceSha256:sha(source)}));
