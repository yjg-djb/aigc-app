import base64,hashlib,json,pathlib
import replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import base64,hashlib,json,pathlib
jobs=['ido-launch0149-prepare-a6c6c7e7c9ef4907a8ec633a54c6d95a','ido-launch0149-prepare-744365ff460e4336963c60817654914b','ido-launch0149-prepare-3f48e3e3294449328da036d7a486fe9d','ido-launch0149-prepare-7672554e4d7d4f87808dfb5036ea64f9']
images=['ido-launch0149-api-build-40b50338f45148759d0e7c114480a030','ido-launch0149-api-build-bfef2a9da8514d9591794d6f91f82064','ido-launch0149-api-build-421556774b6f475da4a35178633643b7','ido-launch0149-agent-build-9637fa910ca94468906df21150cb6481','ido-launch0149-agent-build-d81ac172271543009f571e33917cb07d']
files={}
def add(p,name):
 assert p.is_file() and not p.is_symlink()
 raw=p.read_bytes();assert len(raw)<262144
 files[name]=base64.b64encode(raw).decode()
for name in jobs:
 root=pathlib.Path('/var/lib')/name
 for leaf in ['candidate/failure.json','candidate/prepared.json','candidate/build-api-complete.json','candidate/build-agent-complete.json','candidate/inputs.json','candidate/ledger.json','api-child.json','agent-child.json','api-child.log','agent-child.log']:
  p=root/leaf
  if p.is_file():add(p,name+'/'+leaf)
for name in images:
 root=pathlib.Path('/var/lib')/name
 for leaf in ['failure.json','result.json','source-binding.json','build-complete.json','runtime-comparison.json','ledger.json','save-complete.json','load-complete.json']:
  p=root/leaf
  if p.is_file():add(p,name+'/'+leaf)
 for p in sorted(root.glob('probe-*-complete.json')):add(p,name+'/'+p.name)
for leaf in ['prepare-scope.json','prepare-fixed-scope.json','prepare-api152-scope.json','prepare-cwd-scope.json','extra-api-layer.json','build-fixture-scope.json']:
 p=pathlib.Path('/opt/replica-fixture')/leaf
 if p.is_file():add(p,'fixture/'+leaf)
print(json.dumps(files))
'''
r=replica_exec.run(code)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1000:]
files=json.loads(r.stdout);target=P/'replica-evidence';target.mkdir()
pins={}
for name,encoded in files.items():
 rel=pathlib.PurePosixPath(name);assert not rel.is_absolute() and '..' not in rel.parts
 data=base64.b64decode(encoded,validate=True);f=target/rel;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(data)
 pins[name]={'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
scope={'format':'ido-0149-local-replica-evidence-v1','status':'image-preparation-passed','localTestHost':True,'serverActions':0,'productionHostVerified':False,'productionDatabaseWrites':0,'productionCredentialsImported':False,'syntheticSignerCredentialUsed':True,'apiAgentLivenessOnlyFixtures':True,'hostEntryExecuted':False,'wholePackageRehearsal':False,'deploymentReady':False,'sourceCommit':'476b2b90729176f1f02f459a7e2592a0a2b1f31a','manifestSha256':'f7561ad76208a7a50ff0c0ada1ee29e6e52ae31d985e4bd4e5734b8dd39fa3f2','rawResultWarning':'Original programs see the replicated host identity and emit productionHostVerified=true; these raw fields are not actual-server evidence. This outer scope is authoritative for the test setting.','prepareAttempts':4,'prepareSuccesses':1,'evidence':pins}
(target/'scope.json').write_text(json.dumps(scope,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n',encoding='utf8')
print(json.dumps({'status':'local-replica-evidence-saved','files':len(pins),'bytes':sum(p['bytes'] for p in pins.values()),'wholePackageRehearsal':False}))
