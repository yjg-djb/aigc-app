"""Bounded fixed Agent overlay; installed dependencies stay in the flat parent."""
import base64,copy,gzip,hashlib,io,json,re
import agent_image_pins as P
def require(ok,code):
 if ok is not True:raise ValueError('AGENTIMAGE_'+code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()+b'\n'
def candidate(raw):
 require(type(raw) is bytes and len(raw)==P.BUNDLE_BYTES and sha(raw)==P.BUNDLE_SHA,'BUNDLE_PIN')
 with gzip.GzipFile(fileobj=io.BytesIO(raw)) as f:decoded=f.read(16*1024*1024+1)
 require(len(decoded)<=16*1024*1024,'BUNDLE_SIZE');value=json.loads(decoded)
 require(canonical(value)==decoded and set(value)=={'format','sourceCommit','files'} and value['format']=='ido-launch0149-agent-inputs-v1' and value['sourceCommit']==P.SOURCE_COMMIT,'BUNDLE_FORMAT')
 require(type(value['files']) is dict and 1<len(value['files'])<=1024,'FILES')
 files={}
 for n,v in value['files'].items():
  require(type(n) is str and re.fullmatch('[A-Za-z0-9_./-]+',n) is not None and all(p not in ('','..','.') for p in n.split('/')) and (n.startswith('app/') or n=='verify-launch-agent.py') and type(v) is str,'PATH')
  files[n]=base64.b85decode(v)
 require(sum(map(len,files.values()))<=16*1024*1024,'SOURCE_TOTAL')
 return files
def compile_context(raw,parent,tag):
 require(re.fullmatch('sha256:[a-f0-9]{64}',parent) is not None and re.fullmatch('ido-launch0149-agent-flat:[a-f0-9]{32}',tag) is not None,'PARENT')
 source=candidate(raw);manifest=canonical(dict(format='ido-launch-agent-source-v1',sourceCommit=P.SOURCE_COMMIT,files={n:dict(bytes=len(b),sha256=sha(b)) for n,b in source.items() if n.startswith('app/')}))
 source['launch-agent-source.json']=manifest;files={'payload/'+n:b for n,b in source.items()}
 files['Dockerfile']=(f'FROM {tag}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\nRUN AI_SERVICE_MODE=internal-test PYTHONDONTWRITEBYTECODE=1 python /app/verify-launch-agent.py\nLABEL io.ido.launch.source-commit="{P.SOURCE_COMMIT}" io.ido.launch.source-manifest="{sha(manifest)}" io.ido.launch.base-image="{parent}"\n').encode()
 return dict(files=files,sourceCommit=P.SOURCE_COMMIT,manifestSha256=sha(manifest),parentImage=parent,sourceFiles=len(source)-2)
def verify_flat(old,flat,output):
 require(flat['Id']==output['imageId'] and flat.get('Os')=='linux' and flat.get('Architecture')=='amd64','FLAT_ID_PLATFORM')
 require(flat['RootFS']['Layers']==output['diffIds'] and len(flat['RootFS']['Layers'])==1,'FLAT_LAYER')
 require(flat['Config']==old['Config'],'FLAT_CONFIG')
def verify_candidate(flat,new,compiled):
 require(new['Id']!=flat['Id'] and new.get('Os')=='linux' and new.get('Architecture')=='amd64','CANDIDATE_ID_PLATFORM')
 require(2<=len(new['RootFS']['Layers'])<=3 and new['RootFS']['Layers'][:1]==flat['RootFS']['Layers'],'CANDIDATE_LAYERS')
 expected=copy.deepcopy(flat['Config']);expected['Labels'].update({'io.ido.launch.source-commit':P.SOURCE_COMMIT,'io.ido.launch.source-manifest':compiled['manifestSha256'],'io.ido.launch.base-image':flat['Id']})
 require(new['Config']==expected,'CANDIDATE_CONFIG')
