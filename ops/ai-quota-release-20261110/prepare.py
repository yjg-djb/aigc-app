"""Select only the committed quota fix on top of the live crowdfunding API context."""
import ast,hashlib,importlib.util,json,subprocess,sys,tarfile,types
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/ai-quota-release-20261110'
WORK=ROOT/'.tmp/ai-quota-release-20261110-v1';OLD=ROOT/'.tmp/crowdfunding-release-20261110-v2'
FIX='4592d90035abd9f7f0361ad7dbf8b53b0c76caa0'
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def blob(c,n):return subprocess.check_output(['git','show',c+':'+n],cwd=ROOT)
def write(p,b):p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
def module(name,p):
 s=importlib.util.spec_from_file_location(name,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def prepare():
 receipt=json.loads((ROOT/'ops/crowdfunding-cover-20261110/host-receipt-v2.json').read_bytes())
 old={p.relative_to(OLD/'selective-context').as_posix():p.read_bytes() for p in (OLD/'selective-context').rglob('*') if p.is_file()}
 assert sha(old['payload/unified-release-source.json'])==receipt['sourceManifestSha256']
 source=json.loads(old['payload/unified-release-source.json']);new=dict(old)
 names=[n for n in subprocess.check_output(['git','diff-tree','--no-commit-id','--name-only','-r',FIX],cwd=ROOT,text=True).splitlines() if n.startswith('server/')]
 assert len(names)==16
 for n in names:
  prior=subprocess.run(['git','show',FIX+'^:'+n],cwd=ROOT,capture_output=True)
  if n in source['files']:assert sha(prior.stdout)==source['files'][n]['sha256'],n
  else:assert prior.returncode!=0 and n=='server/storage/postgres/ai-credit-account.ts'
  b=blob(FIX,n);new['payload/'+n]=b;source['files'][n]=dict(bytes=len(b),sha256=sha(b))
 with tarfile.open(ROOT/'deliverables/display-erasure-release-20261106-v2/display-erasure-api-20261106-v2.tar.gz') as archive:
  parent=json.load(archive.extractfile('context/api/payload/display-erasure-source.json'))
 source['sourceCommit']=FIX;source['serverFiles']=len(source['files'])
 source['changedServerFiles']=sum(n in parent['files'] and v['sha256']!=parent['files'][n]['sha256'] for n,v in source['files'].items())
 source['addedServerFiles']=sum(n not in parent['files'] for n in source['files'])
 source['selectivePatch']=dict(baseSourceCommit=receipt['sourceCommit'],baseSourceManifestSha256=receipt['sourceManifestSha256'],fixCommit=FIX,files=names,fullMainlineRelease=False)
 new['payload/unified-release-source.json']=canonical(source);digest=sha(new['payload/unified-release-source.json'])
 new['Dockerfile']=old['Dockerfile'].replace(receipt['sourceManifestSha256'].encode(),digest.encode()).replace(receipt['sourceCommit'].encode(),FIX.encode())
 changed=sorted(n for n in set(old)|set(new) if old.get(n)!=new.get(n));assert changed==sorted(['Dockerfile','payload/unified-release-source.json']+['payload/'+n for n in names])
 for n,b in new.items():write(WORK/'context'/n,b)
 # Reuse the exact sibling builder and full filesystem/metadata checks. The new helper
 # changes all three manifest-derived counts, each verified by the image verifier.
 builder=blob(FIX,'ops/hotfix-0148-20261107/build-api.py').decode()
 builder=builder.replace("('changedServerFiles', 'addedServerFiles')","('changedServerFiles', 'addedServerFiles', 'serverFiles')").replace('len(counts) == 2','len(counts) == 3')
 extra=blob(FIX,'ops/crowdfunding-cover-20261110/image-preflight-v2.py').decode()
 extra=extra[extra.index('METADATA_PROGRAM ='):extra.index('\ndef prior_rows')]
 builder=builder.replace('\ndef build(context, receipt):','\n'+extra+'\ndef build(context, receipt):')
 builder=builder.replace('    files = verify_context(context)','    files = verify_context(context)\n    metadata = verify_metadata(FAILED)')
 builder=builder.replace('    old_proof, new_proof = proof(',"    require(verify_metadata(built) == metadata, 'HOTFIX_ENGINE_METADATA_CHANGED')\n    old_proof, new_proof = proof(")
 pins=dict(PARENT=receipt['parentImage'],FAILED=receipt['apiImage'],FAILED_UNIFIED_LABELS=receipt['labels'],FAILED_SOURCE_MANIFEST=receipt['sourceManifestSha256'],HOTFIX_COMMIT=FIX,HOTFIX_SOURCE_MANIFEST=digest,CONTEXT={n:dict(bytes=len(b),sha256=sha(b)) for n,b in new.items()},ALIAS='ido-unified-api-parent:'+receipt['parentImage'][7:],CHANGED_PATHS=sorted('/app/'+n.removeprefix('payload/') for n in changed if n.startswith('payload/')))
 for k,v in pins.items():
  anchor='\n'+k+' = None';assert builder.count(anchor)==1;builder=builder.replace(anchor,'\n'+k+' = '+repr(v),1)
 compile(builder,'build.py','exec');write(WORK/'build.py',builder.encode())
 scope=dict(status='selective-quota-context-prepared',fixCommit=FIX,baselineImage=receipt['apiImage'],baselineManifest=receipt['sourceManifestSha256'],sourceManifestSha256=digest,files=names,changedPaths=pins['CHANGED_PATHS'],counts={k:source[k] for k in ('serverFiles','addedServerFiles','changedServerFiles')},webChanged=False,schemaChanges=0,mobileBuilds=0)
 write(HERE/'scope.json',json.dumps(scope,indent=2).encode()+b'\n');print(json.dumps(scope))
def local_build():
 B=module('quota_builder',WORK/'build.py');old=json.loads((ROOT/'ops/crowdfunding-cover-20261110/local-image-receipt-v2.json').read_bytes())
 def docker(*args,data=None,timeout=60):
  p=subprocess.run(['docker',*args],input=data,capture_output=True,timeout=timeout)
  if p.returncode:write(WORK/'docker-error.log',p.stdout+p.stderr);raise ValueError('LOCAL_DOCKER_ERROR_SEE_LOG')
  return p.stdout
 B.docker=docker;B.host_ok=lambda:True
 def receipt(p,v):
  with p.open('x',encoding='utf-8') as f:json.dump(v,f,sort_keys=True);f.write('\n')
 B.write_receipt=receipt;B.PARENT=old['parentImage'];B.FAILED=old['apiImage'];B.ALIAS='ido-quota-rehearsal-parent:20261110'
 for p in (WORK/'context').rglob('*'):
  if p.is_file():
   n=p.relative_to(WORK/'context').as_posix();b=p.read_bytes()
   if n=='Dockerfile':b=b.replace(('FROM ido-unified-api-parent:'+old['labels']['io.ido.unified.parent-image'][7:]).encode(),('FROM '+B.ALIAS).encode())
   write(WORK/'local-context'/n,b)
 B.CONTEXT={p.relative_to(WORK/'local-context').as_posix():B.pin(p.read_bytes()) for p in (WORK/'local-context').rglob('*') if p.is_file()}
 result=B.build(WORK/'local-context',WORK/'local-image-receipt.json')
 print(json.dumps(dict(status='quota-local-sibling-verified',image=result['apiImage'],layers=result['layers'],changedPaths=result['changedPaths'])))
if __name__=='__main__':
 prepare() if sys.argv[1:]==['prepare'] else local_build()
