"""Fresh local-only bundle; preserve the failed pre-maintenance operation."""
import pathlib,json,hashlib,sys,subprocess,replica_exec
P=pathlib.Path(__file__).resolve().parent;F=P/'full-entry-public-bound-v11';source=F/'bundle'
sys.path.insert(0,str(source));import execution_bundle as E
digest=hashlib.sha256((source/'manifest.json').read_bytes()).hexdigest();E.verify_bundle(source,digest)
outer='digest='+repr(digest)+'\n'+r'''
import pathlib,hashlib,json,os,stat
B=pathlib.Path('/var/lib/ido-0149-replica-20261117-v1');assert (B/'.owner').read_text()=='0149-host-replica-20261117-v1';root=B/'root'
P=pathlib.Path('/mnt/c/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/0149-step4-completion-20261117-v1');F=P/'full-entry-public-bound-v11'
proof=json.loads((F/'public-rebinding.json').read_bytes());previous=json.loads((P/'full-entry-public-bound-v10/public-rebinding.json').read_bytes())
for n,pin in proof['files'].items():
 if not n.startswith('host/'):continue
 assert pin==previous['files'][n],n
 if pin['changed']:assert hashlib.sha256((root/n[5:]).read_bytes()).hexdigest()==pin['derived'],n
dest=root/('srv/ido-launch0149-execution-'+digest);assert not dest.exists();dest.mkdir(mode=0o755)
for p in (F/'bundle').rglob('*'):
 if not p.is_file():continue
 out=dest/p.relative_to(F/'bundle');out.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
 with out.open('xb') as f:f.write(p.read_bytes())
 out.chmod(0o444)
print(json.dumps(dict(status='new-local-bundle-installed',manifestSha256=digest,hostBindingsUnchanged=True)))
'''
r=subprocess.run([*replica_exec.WSL,'/usr/bin/python3','-I','-B','-'],input=outer.encode(),capture_output=True,timeout=90)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1400:];print(r.stdout.decode())
inner='digest='+repr(digest)+'\n'+r'''
import pathlib,json,subprocess,sys,os,stat
fixture=pathlib.Path('/opt/full-entry-fixture');assert (fixture/'.owner').read_text()=='0149-full-entry-local-only'
op='eb3e709e-daf9-475f-b9bc-ba016b1a4024';old=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''));unit='ido-launch0149-guardian-'+op.replace('-','')+'.service'
def state(u):return dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',u,'--property=ActiveState,MainPID,ControlPID,InvocationID']).decode().splitlines())
s=state(unit);owner=state('ido-mobile-candidate-v1.service')
assert s['ActiveState']=='failed' and s['MainPID']==s['ControlPID']=='0'
assert owner['ActiveState']=='active' and owner['InvocationID']=='f7764d6d1bd44f81a69ed0698ee0f8c1' and owner['MainPID']=='30115'
assert not (old/'maintenance-scope.json').exists() and not (old/'owner-started.json').exists()
assert {p.name for p in old.iterdir()}=={'capsule.json','install-intent.json','start-dispatch.json','start-attempt.json'}
claim=pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json');raw=claim.read_bytes();value=json.loads(raw)
assert value['operationId']==op and value['stateDirectory']==str(old)
target=claim.with_name('launch0149-execution-claim.'+op+'.retired-local-only.json');assert not target.exists()
claim.rename(target)
record=dict(status='failed-local-premaintenance-claim-retired',operationId=op,oldOwnerUnchanged=True,maintenanceEntered=False,failedRecordsPreserved=True,serverActions=0)
with (old/'local-retirement.json').open('x') as f:json.dump(record,f,sort_keys=True)
(old/'local-retirement.json').chmod(0o400)
b=fixture/'binding.json';value=json.loads(b.read_bytes());value['manifestSha256']=digest;b.write_text(json.dumps(value))
sys.path.insert(0,'/srv/ido-launch0149-execution-'+digest)
import host_execution_entry as Entry,host_execution_controller
assert Entry.runtime_dependencies()
r=subprocess.run(['/usr/bin/python3','-I','-B','/srv/ido-launch0149-execution-'+digest+'/host-baseline.py','authenticate'],capture_output=True,timeout=120)
assert r.returncode==0
record['baseline']=json.loads(r.stdout);print(json.dumps(record))
'''
r=replica_exec.run(inner,timeout=150);(P/'entry-fix-install.json').write_bytes(r.stdout);assert r.returncode==0,r.stderr.decode(errors='replace')[-1800:]
(P/'full-entry-selected-fixture.json').write_text(json.dumps(dict(variant=F.name,scope='isolated-local',baselineAuthenticated=True)))
print(json.dumps(dict(status='fixed-entry-ready-for-fresh-attempt',manifestSha256=digest,serverActions=0)))
