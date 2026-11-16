import hashlib,importlib.util,json,subprocess,uuid
from pathlib import Path
S=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
spec=importlib.util.spec_from_file_location('old_signer',S/'signer_boundary_observation.before.py');old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old)
spec=importlib.util.spec_from_file_location('new_signer',S/'signer_boundary_observation.py');new=importlib.util.module_from_spec(spec);spec.loader.exec_module(new)
normalized=[]
name='ido0149-inspect-order-'+uuid.uuid4().hex;image='python:3.12-slim';cid=None;rows=[];volumes=[]
def docker(args):return subprocess.check_output(['docker',*args],stderr=subprocess.PIPE,timeout=30)
try:
 imageid=json.loads(docker(['image','inspect',image]))[0]['Id']
 args=['create','--name',name,'--network','none','--read-only','--cap-drop','ALL']
 for n in ('a','b','c','d'):
  volume=name+'-'+n;assert docker(['volume','create','--label','ido0149-test-owner='+name,volume]).decode().strip()==volume;volumes.append(volume)
  args+=['--mount','type=volume,source='+volume+',target=/fixture-'+n+',readonly']
 args += ['--entrypoint','/usr/local/bin/python',imageid,'-c','raise SystemExit(0)']
 cid=docker(args).decode().strip()
 for i in range(20):
  obj=json.loads(docker(['inspect','--type','container',cid]));assert obj[0]['Id']==cid and obj[0]['State']['Running'] is False
  p=old.container_projection(obj,name);rows.append(p);normalized.append(new.container_projection(obj,name))
 variants={tuple(m['Destination'] for m in p['mounts']) for p in rows}
 changed=sorted({k for p in rows for k in p if p[k]!=rows[0][k]})
 report=dict(format='ido-launch0149-inspect-order-reproduction-v1',dockerServer=docker(['version','--format','{{.Server.Version}}']).decode().strip(),localImage=imageid,containerId=cid,observations=len(rows),mountOrderVariants=[list(x) for x in sorted(variants)],changedProjectionFields=changed,oldProjectionRejectedStableContainer=len({old.canonical(p) for p in rows})>1,productionCauseConfirmed=False,productionChanges=False,containerEverStarted=False,projections=rows)
 (S/'docker-order-fixed-verification.json').write_bytes((json.dumps(report,indent=2)+'\n').encode())
 assert len({new.canonical(p) for p in normalized})==1
 report['newProjectionStable']=True;report['sourceSha256']=hashlib.sha256((S/'signer_boundary_observation.py').read_bytes()).hexdigest()
 (S/'docker-order-fixed-verification.json').write_bytes((json.dumps(report,indent=2)+'\n').encode())
 print(json.dumps({k:v for k,v in report.items() if k!='projections'}))
finally:
 if cid:
  obj=json.loads(docker(['inspect','--type','container',cid]))[0];assert obj['Name']=='/'+name and not obj['State']['Running']
  docker(['rm',cid])
 for volume in volumes:
  obj=json.loads(docker(['volume','inspect',volume]))[0];assert obj['Name']==volume and obj['Labels']=={'ido0149-test-owner':name};docker(['volume','rm',volume])
 (S/'local-fixed-cleanup.json').write_bytes((json.dumps(dict(container=cid,removed=True,ownedEmptyVolumesRemoved=len(volumes),productionChanges=False))+'\n').encode())
