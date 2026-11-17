"""Compile the fixed 0149 API as a sibling of the authenticated old image.

Pure assembly: callers must authenticate the actual host parent and old image.
The original COPY payload is retained; no dependency installation is permitted.
"""
import base64,copy,gzip,hashlib,io,json,re
from pathlib import PurePosixPath
import api_image_pins as P

SCHEMA='0149_ai_experience_admission'
LEDGER=b'''import {aiExperienceReleaseMigrations as list} from './server/candidates/ai-experience-release-migrations.ts';
if(list.length!==137||list.at(-1).id!=='0149_ai_experience_admission')throw Error('LAUNCH_LEDGER');
const rows=list.map(({id,checksum})=>({id,checksum}));
if(rows.some(x=>!x.id||!/^[a-f0-9]{64}$/.test(x.checksum)))throw Error('LAUNCH_LEDGER_CHECKSUM');
process.stdout.write(JSON.stringify(rows));
'''
def require(ok,code):
 if ok is not True:raise ValueError('APIIMAGE_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()+b'\n'
def inventory(files):return {n:dict(bytes=len(b),sha256=sha(b)) for n,b in files.items()}
def name_ok(n):
 return type(n) is str and re.fullmatch('[A-Za-z0-9_./-]+',n) is not None and str(PurePosixPath(n))==n and not n.startswith('/') and not any(v in ('','..','.') for v in n.split('/'))
def candidate(raw):
 require(type(raw) is bytes and len(raw)==P.CANDIDATE_BUNDLE_BYTES and sha(raw)==P.CANDIDATE_BUNDLE_SHA,'CANDIDATE_PIN')
 with gzip.GzipFile(fileobj=io.BytesIO(raw)) as f:decoded=f.read(32*1024*1024+1)
 require(len(decoded)<=32*1024*1024,'CANDIDATE_SIZE')
 value=json.loads(decoded)
 require(canonical(value)==decoded and set(value)=={'format','sourceCommit','files'} and value['format']=='ido-launch0149-api-inputs-v1' and value['sourceCommit']==P.SOURCE_COMMIT,'CANDIDATE_SCHEMA')
 require(type(value['files']) is dict and 0<len(value['files'])<=2048,'CANDIDATE_FILES')
 files={}
 for n,encoded in value['files'].items():
  require(name_ok(n) and type(encoded) is str and len(encoded)<=16*1024*1024,'CANDIDATE_ENTRY')
  files[n]=base64.b85decode(encoded)
 require(sum(map(len,files.values()))<=32*1024*1024,'CANDIDATE_TOTAL')
 for n,digest in P.DEPENDENCY_PINS.items():require(n in files and sha(files[n])==digest,'DEPENDENCY_CHANGED')
 return files
def replace_once(raw,before,after):
 require(raw.count(before)==1,'VERIFIER_ANCHOR');return raw.replace(before,after)
def compile_context(original,bundle,parent,parent_tag):
 require(type(original) is dict and all(name_ok(n) and type(v) is bytes for n,v in original.items()),'ORIGINAL_CONTEXT')
 require(sha(canonical(inventory(original)))==P.ORIGINAL_CONTEXT_SHA,'ORIGINAL_CONTEXT_PIN')
 require(type(parent) is str and re.fullmatch('sha256:[a-f0-9]{64}',parent) is not None,'PARENT_ID')
 require(type(parent_tag) is str and re.fullmatch('ido-launch0149-api-parent:[a-f0-9]{32}',parent_tag) is not None,'PARENT_TAG')
 files=candidate(bundle);before=json.loads(original['payload/unified-release-source.json'])
 require(sha(original['payload/unified-release-source.json'])==P.BEFORE_MANIFEST and before['sourceCommit']==P.BEFORE_COMMIT,'ORIGINAL_SOURCE')
 server={n:b for n,b in files.items() if n.startswith('server/')}
 require(not set(before['files'])-set(server),'REMOVED_SERVER_FILES')
 pins=inventory(server);changed=sorted(n for n in server if pins[n]!=before['files'].get(n))
 extras={n:b for n,b in files.items() if n.startswith('shared/') or n in before['extraFiles'] and n.startswith('scripts/')}
 require(not set(before['extraFiles'])-set(extras),'REMOVED_EXTRA_FILES')
 source=dict(before,format='ido-launch-service-source-v1',sourceCommit=P.SOURCE_COMMIT,files=pins,
  serverFiles=len(server),schemaChanges=1,changedServerFiles=sum(n in before['files'] for n in changed),addedServerFiles=sum(n not in before['files'] for n in changed))
 source.pop('selectivePatch',None);source['extraFiles']=inventory(extras)
 source['launchRelease']=dict(baseSourceManifestSha256=P.BEFORE_MANIFEST,schema=SCHEMA,fullServerTree=True,dependencyChanges=0,changedPaths=changed,publicAiEnabled=False)
 manifest=canonical(source);verify=original['payload/verify-unified-image.mjs']
 verify=replace_once(verify,b"source.format === 'ido-unified-release-overlay-v1' && source.schemaChanges === 0",b"source.format === 'ido-launch-service-source-v1' && source.schemaChanges === 1")
 verify=replace_once(verify,b'schemaChanges: 0, databaseWrites: 0',b'schemaChanges: 1, databaseWrites: 0')
 extensions=replace_once(original['payload/verify-unified-extensions.mjs'],b'const valid={creation:{daily:3},display:{daily:10},',b'const valid={daily:{total:30},')
 extensions=replace_once(extensions,b'assert(policy.validateExperiencePolicy({...valid,creation:{daily:-1}}).length>0);',b'assert(policy.validateExperiencePolicy({...valid,daily:{total:-1}}).length>0); const {daily,...rest}=valid; const legacy={...rest,creation:{daily:3},display:{daily:10}}; assert.equal(policy.normalizeExperiencePolicy(legacy).daily.total,13); assert.deepEqual(policy.validateExperiencePolicy(policy.normalizeExperiencePolicy(legacy)),[]);')
 require(all(n in files for n in P.OPERATION_PATHS),'OPERATIONS_MISSING')
 # Retain the entire historical COPY, including earlier source fixes/verifiers.
 result=dict(original)
 result.update({'payload/'+n:b for n,b in {**{n:server[n] for n in changed},**extras,**{n:files[n] for n in P.OPERATION_PATHS}}.items()})
 result.update({'payload/unified-release-source.json':manifest,'payload/verify-unified-image.mjs':verify,
  'payload/verify-unified-extensions.mjs':extensions,'payload/launch-ledger.mjs':LEDGER})
 # Keep the immutable image delta to one COPY layer. The builder runs the
 # same source/bootstrap verifier in a read-only, network-isolated container
 # before recording success; RUN may add mount-point directory layers.
 result['Dockerfile']=(f'FROM {parent_tag}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\n'
  f'LABEL io.ido.unified.source-commit="{P.SOURCE_COMMIT}" io.ido.unified.source-manifest="{sha(manifest)}" io.ido.unified.parent-image="{parent}"\n').encode()
 require(set(original)<=set(result),'ORIGINAL_COPY_DROPPED')
 return dict(files=result,manifestSha256=sha(manifest),sourceManifest=source,contextPins=inventory(result),
  changedServerFiles=changed,sourceCommit=P.SOURCE_COMMIT,parentImage=parent,parentTag=parent_tag)
def verify_image(original,parent,built,compiled):
 require(all(type(v) is dict and v.get('Os')=='linux' and v.get('Architecture')=='amd64' for v in (original,parent,built)),'IMAGE_PLATFORM')
 prefix=parent['RootFS']['Layers'];old=original['RootFS']['Layers'];new=built['RootFS']['Layers']
 require(prefix and len(prefix)<len(old) and old[:len(prefix)]==prefix,'ORIGINAL_PARENT')
 require(len(new)==len(old) and new[:len(prefix)]==prefix,'SIBLING_LAYERS')
 require(built['Id'] not in (original['Id'],parent['Id']) and parent['Id']==compiled['parentImage'],'IMAGE_ID')
 expected=copy.deepcopy(original['Config']);labels=expected['Labels']
 require(labels.get('io.ido.unified.source-commit')==P.BEFORE_COMMIT and labels.get('io.ido.unified.source-manifest')==P.BEFORE_MANIFEST and labels.get('io.ido.unified.parent-image')==parent['Id'],'ORIGINAL_LABELS')
 labels.update({'io.ido.unified.source-commit':P.SOURCE_COMMIT,'io.ido.unified.source-manifest':compiled['manifestSha256']})
 require(built['Config']==expected,'CONFIG_CHANGED')
 return dict(parentLayers=len(prefix),sourceLayers=len(old),candidateLayers=len(new),sameParent=True,sameLayerCount=True,configurationOnlySourceLabelsChanged=True)
