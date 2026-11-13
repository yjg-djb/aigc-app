"""Reproducible service images from committed blobs, on the verified installed base.
Local builds stay local: a server receipt is never synthesized from these IDs.
"""
import argparse,hashlib,io,json,os,re,stat,subprocess,sys
from pathlib import Path, PurePosixPath
ROOT=Path(__file__).resolve().parents[2]
BEFORE_COMMIT='3b34e5c7dfa5665bcf90ba42358bad9dc510f546'
BEFORE_MANIFEST='ff5716e814a538decc73d388fe02e57e98a56531ff4173e231b84d67e5462b25'
SCHEMA='0149_ai_experience_admission'
DOCKER='C:/Program Files/Docker/Docker/resources/bin/docker.exe'
CONTEXT='desktop-linux'
LOCAL_ENDPOINTS=('npipe:////./pipe/dockerDesktopLinuxEngine','npipe:////./pipe/docker_engine')
# This is the previously exercised LOCAL Agent mirror, not the host image ID.
AGENT_BASE_IMAGE='sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69'
AGENT_BASE_EVIDENCE='ops/creation-display-release-20261111/evidence.json'
AGENT_BASE_EVIDENCE_SHA='68366bacc0097d2b52ca35825a1db2600dfa12ff34c9e25bf6cb925f89009c18'
AGENT_BASE_DEPENDENCY_PINS={
 'pyproject.toml':'a1a6e08579cbf53a8676ac17fdc53d8aeb62237108238a92a69b6b525619f96a',
 'runtime-wheels.json':'99f0240d0b298367d8239589a2d2515b1e7fb81b70a28eb3bdfbad05364e1187',
 'requirements.runtime.txt':'8da440ead07ee068c0e12d42dceffed58be350b9cfbbc903008e4bf72fb7ce1c',
}
AGENT_DEPENDENCY_CHECK='''import hashlib,importlib.metadata,json,platform,tomllib
from pathlib import Path
from packaging.requirements import Requirement
pins=__PINS__;root=Path('/app')
for name,digest in pins.items():
 p=root/name
 if p.is_symlink() or not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:raise ValueError('AGENT_DEPENDENCY_FILE_CHANGED')
policy=json.loads((root/'runtime-wheels.json').read_bytes())
if policy['format']!='ido-python-runtime-wheels-v1' or policy['requirementsSha256']!=pins['requirements.runtime.txt'] or policy['python']!=platform.python_version() or policy['platform']!='linux/amd64' or platform.system()!='Linux' or platform.machine()!='x86_64':raise ValueError('AGENT_DEPENDENCY_RUNTIME_CHANGED')
for entry in policy['packages']:
 if importlib.metadata.version(entry['name'])!=entry['version']:raise ValueError('AGENT_INSTALLED_VERSION_CHANGED')
declared=tomllib.loads((root/'pyproject.toml').read_text())['project']['dependencies'];checked=0
for raw in declared:
 required=Requirement(raw)
 if required.marker is None or required.marker.evaluate():
  if importlib.metadata.version(required.name) not in required.specifier:raise ValueError('AGENT_DECLARED_DEPENDENCY_MISMATCH')
  checked+=1
print(json.dumps(dict(status='local-agent-dependency-versions-verified',packagesVerified=len(policy['packages']),declaredDependenciesVerified=checked,python=platform.python_version(),platform='linux/amd64',dependencyFilePins=pins)))
'''.replace('__PINS__',repr(AGENT_BASE_DEPENDENCY_PINS))

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(obj): return json.dumps(obj,sort_keys=True,separators=(',',':')).encode()+b'\n'
def run(args,**kw): return subprocess.check_output(args,cwd=ROOT,**kw)
def local_docker_env():
 env=os.environ.copy()
 for key in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','BUILDX_BUILDER','BUILDKIT_HOST'):
  env.pop(key,None)
 return env

def local_docker_command(*args):
 if sys.platform!='win32': raise ValueError('LOCAL_WINDOWS_BUILD_ONLY')
 context=json.loads(run([DOCKER,'context','inspect',CONTEXT],env=local_docker_env()))
 if len(context)!=1 or context[0].get('Endpoints',{}).get('docker',{}).get('Host') not in LOCAL_ENDPOINTS:
  raise ValueError('NONLOCAL_DOCKER_REFUSED')
 if args and args[0]=='build':
  if '--builder='+CONTEXT not in args: raise ValueError('LOCAL_CONTEXT_BUILDER_REQUIRED')
  builder=run([DOCKER,'--context',CONTEXT,'buildx','inspect',CONTEXT],env=local_docker_env()).decode('utf-8')
  if re.findall(r'^Driver:\s*(\S+)\s*$',builder,re.M)!=['docker'] or re.findall(r'^Endpoint:\s*(\S+)\s*$',builder,re.M)!=[CONTEXT]:
   raise ValueError('NONLOCAL_BUILDER_REFUSED')
 return [DOCKER,'--context',CONTEXT,*args]

def docker(*args): return run(local_docker_command(*args),env=local_docker_env())
def blobs(commit,paths):
 # Keep Git modes and raw NUL-delimited paths: --name-only would silently turn
 # a committed symlink's target string into an ordinary source file.
 entries=[];seen=set()
 tree=run(['git','ls-tree','-r','-z',commit,'--',*paths])
 if tree and not tree.endswith(b'\0'): raise ValueError('SOURCE_TREE_TRUNCATED')
 for row in tree.split(b'\0'):
  if not row: continue
  header,separator,path=row.partition(b'\t');fields=header.split()
  if not separator or len(fields)!=3: raise ValueError('SOURCE_TREE_ENTRY')
  mode,kind,oid=fields
  if mode not in (b'100644',b'100755') or kind!=b'blob': raise ValueError('SOURCE_REGULAR_FILE_REQUIRED')
  name=path.decode('utf-8');relative=PurePosixPath(name)
  if not re.fullmatch(r'[A-Za-z0-9_./-]+',name) or relative.is_absolute() or str(relative)!=name or any(p in ('.','..') for p in relative.parts) or name in seen:
   raise ValueError('SOURCE_PATH')
  if not re.fullmatch(b'[0-9a-f]{40}',oid): raise ValueError('SOURCE_OBJECT_ID')
  entries.append((name,oid));seen.add(name)
 if not entries: return {}
 raw=io.BytesIO(run(['git','cat-file','--batch'],input=b'\n'.join(oid for _,oid in entries)+b'\n'))
 result={}
 for name,oid in entries:
  h=raw.readline().split()
  if len(h)!=3 or h[0]!=oid or h[1]!=b'blob' or not h[2].isdigit(): raise ValueError('SOURCE_NOT_BLOB')
  content=raw.read(int(h[2]))
  if len(content)!=int(h[2]) or raw.read(1)!=b'\n': raise ValueError('SOURCE_TRUNCATED')
  if hashlib.sha1(b'blob '+str(len(content)).encode()+b'\0'+content).hexdigest().encode()!=oid: raise ValueError('SOURCE_OBJECT_CHANGED')
  result[name]=content
 if raw.read(): raise ValueError('SOURCE_EXTRA_DATA')
 return result

def verify_agent_baseline(image,info,commit):
 if image!=AGENT_BASE_IMAGE or info.get('Id')!=AGENT_BASE_IMAGE: raise ValueError('KNOWN_LOCAL_AGENT_BASE_REQUIRED')
 config=info.get('Config',{})
 if info.get('Os')!='linux' or info.get('Architecture')!='amd64' or config.get('User')!='1000:1000' or config.get('WorkingDir')!='/app': raise ValueError('AGENT_BASE_METADATA_CHANGED')
 raw=blobs(commit,[AGENT_BASE_EVIDENCE]).get(AGENT_BASE_EVIDENCE)
 if raw is None or sha(raw)!=AGENT_BASE_EVIDENCE_SHA: raise ValueError('AGENT_BASE_EVIDENCE_CHANGED')
 evidence=json.loads(raw)
 startup=evidence['proofs']['startup-routes-proof.json'];consistency=evidence['proofs']['release-consistency-proof.json']
 if evidence.get('status')!='local-release-validation-passed-not-deployed' or evidence.get('sourceCommit')!=BEFORE_COMMIT or startup.get('localAgentMirror')!=image or startup.get('realAgent') is not True or startup.get('serverChanged') is not False or consistency.get('localAgentMirror')!=image or consistency.get('status')!='release-consistency-passed': raise ValueError('AGENT_BASE_EVIDENCE_SCOPE')
 pyproject='ido-ai-engine/backend/pyproject.toml'
 raw=blobs(commit,[pyproject]).get(pyproject)
 if raw is None or sha(raw)!=AGENT_BASE_DEPENDENCY_PINS['pyproject.toml']: raise ValueError('AGENT_DEPENDENCIES_CHANGED_REBUILD_REQUIRED')
 versions=json.loads(docker('run','--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000','--entrypoint=python',image,'-I','-B','-c',AGENT_DEPENDENCY_CHECK))
 if versions.get('status')!='local-agent-dependency-versions-verified' or versions.get('dependencyFilePins')!=AGENT_BASE_DEPENDENCY_PINS: raise ValueError('AGENT_DEPENDENCY_CHECK_INVALID')
 return dict(image=image,localEvidence=AGENT_BASE_EVIDENCE,localEvidenceSha256=AGENT_BASE_EVIDENCE_SHA,
  currentCommitPyprojectMatches=True,dependencyVersions=versions,
  # Old OCI/source archive labels describe ancestor layers, not the final app.
  fullSourceProvenanceVerified=False,serverImageEquivalenceVerified=False)

def checked_info(path, directory=False):
 """Do not traverse Unix links or Windows junction/reparse points."""
 info=path.lstat()
 if stat.S_ISLNK(info.st_mode) or getattr(info,'st_file_attributes',0)&getattr(stat,'FILE_ATTRIBUTE_REPARSE_POINT',0x400):
  raise ValueError('BUILD_PATH_LINK')
 if directory:
  if not stat.S_ISDIR(info.st_mode): raise ValueError('BUILD_DIRECTORY_REQUIRED')
 elif not stat.S_ISREG(info.st_mode) or info.st_nlink!=1:
  raise ValueError('BUILD_REGULAR_FILE_REQUIRED')
 return info

def local_output_path(out, *, exists):
 # Resolve only after checking each existing component, so junctions cannot hide
 # a context outside .tmp (including links whose destination happens to be inside).
 out=Path(os.path.abspath(out));allowed=ROOT/'.tmp'
 if out==allowed or not out.is_relative_to(allowed): raise ValueError('LOCAL_OUTPUT_REQUIRED')
 for part in reversed((out,*out.parents)):
  try: checked_info(part,directory=True)
  except FileNotFoundError: continue
 if out.resolve()!=out: raise ValueError('BUILD_PATH_LINK')
 if exists and not out.is_dir(): raise ValueError('LOCAL_OUTPUT_MISSING')
 if not exists and out.exists(): raise ValueError('NEW_LOCAL_OUTPUT_REQUIRED')
 return out

def read_regular(path):
 before=checked_info(path)
 with path.open('rb') as stream:
  opened=os.fstat(stream.fileno())
  if (before.st_dev,before.st_ino)!=(opened.st_dev,opened.st_ino): raise ValueError('BUILD_INPUT_REPLACED')
  raw=stream.read()
  after=os.fstat(stream.fileno())
 if (opened.st_size,opened.st_mtime_ns)!=(after.st_size,after.st_mtime_ns): raise ValueError('BUILD_INPUT_CHANGED')
 return raw

def context_inventory(root, expected):
 """Validate everything Docker can COPY; unlisted files/dirs are not inert."""
 if not isinstance(expected,dict) or 'Dockerfile' not in expected: raise ValueError('BUILD_INVENTORY_REQUIRED')
 expected_dirs=set()
 for name,pin in expected.items():
  if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z0-9_./-]+',name): raise ValueError('BUILD_INPUT_PATH')
  relative=PurePosixPath(name)
  if relative.is_absolute() or str(relative)!=name or any(part in ('.','..') for part in relative.parts): raise ValueError('BUILD_INPUT_PATH')
  if name!='Dockerfile' and not name.startswith('payload/'): raise ValueError('BUILD_INPUT_PATH')
  if not isinstance(pin,dict) or set(pin)!={'bytes','sha256'} or type(pin['bytes']) is not int or pin['bytes']<0 or not isinstance(pin['sha256'],str) or not re.fullmatch('[0-9a-f]{64}',pin['sha256']): raise ValueError('BUILD_INPUT_PIN')
  expected_dirs.update(str(parent) for parent in relative.parents if str(parent)!='.')
 checked_info(root,directory=True)
 found_files={};found_dirs=set();pending=[root]
 while pending:
  directory=pending.pop()
  for path in directory.iterdir():
   info=path.lstat()
   # Inspect a link itself, never its target (is_dir/is_file follow links).
   checked_info(path,directory=stat.S_ISDIR(info.st_mode))
   name=path.relative_to(root).as_posix()
   if stat.S_ISDIR(info.st_mode): found_dirs.add(name);pending.append(path)
   else: found_files[name]=path
 if set(found_files)!=set(expected) or found_dirs!=expected_dirs: raise ValueError('BUILD_CONTEXT_MEMBERSHIP')
 for name,path in found_files.items():
  raw=read_regular(path)
  if dict(bytes=len(raw),sha256=sha(raw))!=expected[name]: raise ValueError('BUILD_INPUT_CHANGED')

def write_tree(root,files):
 root.mkdir(parents=True,exist_ok=False)
 for name,raw in files.items():
  p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(raw)

def prepare(commit,base_api,base_agent,out):
 if not re.fullmatch('[0-9a-f]{40}',commit): raise ValueError('COMMIT_REQUIRED')
 if base_agent!=AGENT_BASE_IMAGE: raise ValueError('KNOWN_LOCAL_AGENT_BASE_REQUIRED')
 base_info={}
 for image in (base_api,base_agent):
  if not re.fullmatch('sha256:[0-9a-f]{64}',image): raise ValueError('IMAGE_ID_REQUIRED')
  base_info[image]=json.loads(docker('image','inspect',image))[0]
  if base_info[image]['Id']!=image: raise ValueError('BASE_IMAGE_CHANGED')
 dependency_paths=['package.json','pnpm-lock.yaml','ido-ai-engine/backend/pyproject.toml']
 if run(['git','diff','--name-only',BEFORE_COMMIT,commit,'--',*dependency_paths]).strip():
  raise ValueError('DEPENDENCIES_CHANGED_REBUILD_REQUIRED')
 agent_baseline=verify_agent_baseline(base_agent,base_info[base_agent],commit)
 before_raw=docker('run','--rm','--pull=never','--network=none','--read-only','--entrypoint=node',base_api,'-e',"process.stdout.write(require('fs').readFileSync('/app/unified-release-source.json'))")
 if sha(before_raw)!=BEFORE_MANIFEST: raise ValueError('BASE_API_SOURCE_CHANGED')
 before=json.loads(before_raw)
 if before['sourceCommit']!=BEFORE_COMMIT: raise ValueError('BASE_API_COMMIT_CHANGED')
 files=blobs(commit,['server'])
 if set(before['files'])-set(files): raise ValueError('REMOVED_SERVER_FILES_REQUIRE_REVIEW')
 inventory={name:dict(bytes=len(raw),sha256=sha(raw)) for name,raw in files.items()}
 changed=sorted(n for n in files if inventory[n]!=before['files'].get(n))
 source=dict(before,format='ido-launch-service-source-v1',sourceCommit=commit,files=inventory,
  serverFiles=len(files),schemaChanges=1,changedServerFiles=sum(n in before['files'] for n in changed),
  addedServerFiles=sum(n not in before['files'] for n in changed))
 source.pop('selectivePatch',None)
 source['launchRelease']=dict(baseSourceManifestSha256=BEFORE_MANIFEST,schema=SCHEMA,fullServerTree=True,
  dependencyChanges=0,changedPaths=changed,publicAiEnabled=False)
 extras=blobs(commit,['shared',*[n for n in before.get('extraFiles',{}) if n.startswith('scripts/')]])
 source['extraFiles']={n:dict(bytes=len(b),sha256=sha(b)) for n,b in extras.items()}
 manifest=canonical(source)
 verify=docker('run','--rm','--pull=never','--network=none','--read-only','--entrypoint=node',base_api,'-e',"process.stdout.write(require('fs').readFileSync('/app/verify-unified-image.mjs'))")
 # Keep every historical behavior/inventory regression. Only this release's truthful schema scope changes.
 replacements=[(b"source.format === 'ido-unified-release-overlay-v1' && source.schemaChanges === 0",b"source.format === 'ido-launch-service-source-v1' && source.schemaChanges === 1"),
  (b"schemaChanges: 0, databaseWrites: 0",b"schemaChanges: 1, databaseWrites: 0")]
 for a,b in replacements:
  if verify.count(a)!=1: raise ValueError('VERIFIER_SCOPE_ANCHOR_CHANGED')
  verify=verify.replace(a,b)
 tools=blobs(commit,['ops/launch-readiness-20261111/migration0149.ts','ops/launch-readiness-20261111/migration0149-cli.ts','ops/launch-readiness-20261111/daily30.ts','ops/launch-readiness-20261111/daily30-cli.ts'])
 if len(tools)!=4: raise ValueError('RELEASE_OPERATIONS_MISSING')
 ledger_program=b'''import {aiExperienceReleaseMigrations as list} from './server/candidates/ai-experience-release-migrations.ts';
import {writeFileSync} from 'node:fs';
if(list.length!==137||list.at(-1).id!=='0149_ai_experience_admission')throw Error('LAUNCH_LEDGER');
const rows=list.map(({id,checksum})=>({id,checksum}));
if(rows.some(x=>!x.id||!/^[a-f0-9]{64}$/.test(x.checksum)))throw Error('LAUNCH_LEDGER_CHECKSUM');
process.stdout.write(JSON.stringify(rows));
'''
 extensions=docker('run','--rm','--pull=never','--network=none','--read-only','--entrypoint=node',base_api,'-e',"process.stdout.write(require('fs').readFileSync('/app/verify-unified-extensions.mjs'))")
 old=b"const valid={creation:{daily:3},display:{daily:10},"
 if extensions.count(old)!=1: raise ValueError('POLICY_VERIFIER_ANCHOR_CHANGED')
 extensions=extensions.replace(old,b"const valid={daily:{total:30},")
 old=b"assert(policy.validateExperiencePolicy({...valid,creation:{daily:-1}}).length>0);"
 new=b"assert(policy.validateExperiencePolicy({...valid,daily:{total:-1}}).length>0); const {daily,...rest}=valid; const legacy={...rest,creation:{daily:3},display:{daily:10}}; assert.equal(policy.normalizeExperiencePolicy(legacy).daily.total,13); assert.deepEqual(policy.validateExperiencePolicy(policy.normalizeExperiencePolicy(legacy)),[]);"
 if extensions.count(old)!=1: raise ValueError('POLICY_REJECTION_VERIFIER_CHANGED')
 extensions=extensions.replace(old,new)
 api={'payload/'+n:b for n,b in {**{n:files[n] for n in changed},**extras,**tools}.items()}
 api['payload/verify-unified-extensions.mjs']=extensions
 api.update({'payload/unified-release-source.json':manifest,'payload/verify-unified-image.mjs':verify,'payload/launch-ledger.mjs':ledger_program})
 api['Dockerfile']=(f'FROM ido-launch-base-api:{base_api[7:]}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\nRUN node /app/verify-unified-image.mjs {sha(manifest)}\nRUN node /app/launch-ledger.mjs > /tmp/launch-ledger.json\nLABEL io.ido.unified.source-commit="{commit}" io.ido.unified.source-manifest="{sha(manifest)}" io.ido.launch.base-image="{base_api}"\n').encode()
 # Agent admission changes have no new dependencies. The full committed app replaces its source tree.
 agent_source=blobs(commit,['ido-ai-engine/backend/app'])
 agent={ 'payload/app/'+n.removeprefix('ido-ai-engine/backend/app/'):b for n,b in agent_source.items() }
 agent_inventory={n.removeprefix('payload/'):dict(bytes=len(b),sha256=sha(b)) for n,b in agent.items()}
 agent_manifest=canonical(dict(format='ido-launch-agent-source-v1',sourceCommit=commit,files=agent_inventory))
 agent['payload/launch-agent-source.json']=agent_manifest
 agent['payload/verify-launch-agent.py']=b'''import hashlib,json,os\nfrom pathlib import Path, PurePosixPath\nr=Path('/app'); m=json.loads((r/'launch-agent-source.json').read_bytes())\nactual={str(p.relative_to(r)) for p in (r/'app').rglob('*') if p.is_file() and '__pycache__' not in p.parts}\nassert actual==set(m['files']),'AGENT_TREE_CHANGED'\nfor n,v in m['files'].items():\n assert not (r/n).is_symlink()\n b=(r/n).read_bytes(); assert len(b)==v['bytes'] and hashlib.sha256(b).hexdigest()==v['sha256'],n\nfrom app.main import app\nfrom app.config.ai_service_admission import current_ai_service_admission\na=current_ai_service_admission(require_current=False)\nassert a['mode']=='internal-test'\nprint(json.dumps(dict(status='launch-agent-source-verified',sourceCommit=m['sourceCommit'],files=len(m['files']),publicAiEnabled=False)))\n'''
 agent['Dockerfile']=(f'FROM ido-launch-base-agent:{base_agent[7:]}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\nRUN AI_SERVICE_MODE=internal-test PYTHONDONTWRITEBYTECODE=1 python /app/verify-launch-agent.py\nLABEL io.ido.launch.source-commit="{commit}" io.ido.launch.source-manifest="{sha(agent_manifest)}" io.ido.launch.base-image="{base_agent}"\n').encode()
 out=local_output_path(out,exists=False)
 out.mkdir(parents=True)
 write_tree(out/'api',api);write_tree(out/'agent',agent)
 result=dict(status='launch-image-contexts-prepared',sourceCommit=commit,baseApi=base_api,baseAgent=base_agent,
  apiManifestSha256=sha(manifest),agentManifestSha256=sha(agent_manifest),changedServerFiles=changed,baseAgentEvidence=agent_baseline,
  contextFiles={role:{n:dict(bytes=len(b),sha256=sha(b)) for n,b in data.items()} for role,data in [('api',api),('agent',agent)]},
  schemaMigrationRequired=True,mobileBuilds=0,serverChanged=False)
 (out/'context-receipt.json').write_bytes(canonical(result))
 return result

def build_local(out):
 out=local_output_path(out,exists=True)
 receipt=json.loads(read_regular(out/'context-receipt.json'))
 if receipt.get('baseAgent')!=AGENT_BASE_IMAGE: raise ValueError('KNOWN_LOCAL_AGENT_BASE_REQUIRED')
 # Validate both contexts before even tagging an image. A bad Agent input must
 # not leave an apparently usable API image from a partial build.
 for role in ('api','agent'): context_inventory(out/role,receipt['contextFiles'][role])
 for role in ('api','agent'):
  context_inventory(out/role,receipt['contextFiles'][role])
  base=receipt['baseApi' if role=='api' else 'baseAgent']
  docker('tag',base,'ido-launch-base-'+role+':'+base[7:])
  logfile=out/(role+'-build.log')
  # Keep the actual release artifact reachable when a rehearsal drops its
  # temporary base tag. Removing an image's only tag also removes its image ID.
  tag='ido-launch-local-'+role+':'+receipt['sourceCommit'][:12]+'-'+sha(str(out).encode())[:12]
  with logfile.open('wb') as log:
   result=subprocess.run(local_docker_command('build','--builder='+CONTEXT,'--pull=false','--network=none','--tag',tag,'--iidfile',str(out/(role+'-image.txt')),str(out/role)),cwd=ROOT,env=local_docker_env(),stdout=log,stderr=subprocess.STDOUT)
  if result.returncode: raise ValueError('LOCAL_'+role.upper()+'_BUILD_FAILED_SEE_LOG')
  receipt[role+'Image']=(out/(role+'-image.txt')).read_text().strip()
  receipt.setdefault('localImageTags',{})[role]=tag
 ledger=docker('run','--rm','--pull=never','--network=none','--read-only','--entrypoint=node',receipt['apiImage'],'/app/launch-ledger.mjs')
 (out/'ledger0149.json').write_bytes(ledger)
 receipt.update(status='launch-images-built-local-only',ledgerSha256=sha(ledger),hostPins=False,paidCalls=0)
 (out/'local-image-receipt.json').write_bytes(canonical(receipt))
 return {k:v for k,v in receipt.items() if k not in ('contextFiles','changedServerFiles')}

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','build-local']);p.add_argument('--source-commit');p.add_argument('--base-api');p.add_argument('--base-agent');p.add_argument('--out',type=Path,required=True);a=p.parse_args()
 result=prepare(a.source_commit,a.base_api,a.base_agent,a.out) if a.action=='prepare' else build_local(a.out)
 print(json.dumps({k:v for k,v in result.items() if k not in ('contextFiles','changedServerFiles')},sort_keys=True))
