import pathlib,json,hashlib,sys,subprocess,replica_exec
P=pathlib.Path(__file__).resolve().parent;F=P/'full-entry-public-bound-v16';source=F/'bundle'
sys.path.insert(0,str(source));import execution_bundle as E
digest=hashlib.sha256((source/'manifest.json').read_bytes()).hexdigest();E.verify_bundle(source,digest)
outer='digest='+repr(digest)+'\n'+r'''
import pathlib,hashlib,json,os
B=pathlib.Path('/var/lib/ido-0149-replica-20261117-v1');assert (B/'.owner').read_text()=='0149-host-replica-20261117-v1' and os.uname().nodename!='ido-staging-app-01';root=B/'root'
P=pathlib.Path('/mnt/c/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/0149-step4-completion-20261117-v1');F=P/'full-entry-public-bound-v16'
proof=json.loads((F/'public-rebinding.json').read_bytes());previous=json.loads((P/'full-entry-public-bound-v15/public-rebinding.json').read_bytes())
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
assert r.returncode==0,r.stderr.decode(errors='replace')[-1400:]
expected_invocation=json.loads((P/'entry-owner-dependency-retirement.json').read_bytes())['unit']['InvocationID']
inner='digest='+repr(digest)+'\nexpected_invocation='+repr(expected_invocation)+'\n'+r'''
import pathlib,json,subprocess,sys
fixture=pathlib.Path('/opt/full-entry-fixture');assert (fixture/'.owner').read_text()=='0149-full-entry-local-only'
assert not pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json').exists()
s=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())
assert s['status']=='ready' and s['pending'] is None and len(s['resources']['container'])==6
v=subprocess.check_output(['systemctl','show','ido-mobile-candidate-v1.service','--property=ActiveState,InvocationID,MainPID']).decode()
assert 'ActiveState=active' in v and 'InvocationID='+expected_invocation in v
b=fixture/'binding.json';value=json.loads(b.read_bytes());value['manifestSha256']=digest;b.write_text(json.dumps(value))
sys.path.insert(0,'/srv/ido-launch0149-execution-'+digest)
import host_execution_entry as Entry
assert Entry.runtime_dependencies()
r=subprocess.run(['/usr/bin/python3','-I','-B','/srv/ido-launch0149-execution-'+digest+'/host-baseline.py','authenticate'],capture_output=True,timeout=120)
assert r.returncode==0
print(json.dumps(dict(status='owner-start-scope-bundle-ready',manifestSha256=digest,oldOwnerReady=True,oldVolumes=s['resources']['volume'],baseline=json.loads(r.stdout),serverActions=0)))
'''
r=replica_exec.run(inner,timeout=150);(P/'owner-start-scope-bundle-install.json').write_bytes(r.stdout);assert r.returncode==0,r.stderr.decode(errors='replace')[-1800:]
(P/'full-entry-selected-fixture.json').write_text(json.dumps(dict(variant=F.name,scope='isolated-local',baselineAuthenticated=True)))
print(json.dumps(dict(status='fresh-entry-ready',manifestSha256=digest,serverActions=0)))
