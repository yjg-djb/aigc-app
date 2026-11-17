"""No server actions: restore only a proven revision-zero local test attempt."""
import base64,hashlib,json,pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
hook=(R/'ops/production-entry-20261111/api-renewal-deploy-hook.sh.in').read_bytes().replace(b'@@EXPECTED_HOST@@',b'ido-staging-app-01')
assert hashlib.sha256(hook).hexdigest()=='d527f80d19006a454ad9401d5c2e20a609057b7393d77e38f0ab7857f425a542'
code='hook64='+repr(base64.b64encode(hook).decode())+'\n'+r'''
import pathlib,json,subprocess,sys,os,stat,base64,hashlib,time
fixture=pathlib.Path('/opt/full-entry-fixture');assert (fixture/'.owner').read_text()=='0149-full-entry-local-only'
b=json.loads((fixture/'binding.json').read_bytes());root=pathlib.Path('/srv/ido-launch0149-execution-'+b['manifestSha256']);sys.path.insert(0,str(root))
import production_release_context as X,maintenance_journal as M,host_execution_controller as C,production_background_tasks as T
op='46dc124a-9b41-40cb-b2d2-f7754a552cf9';work=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
def state(u):return dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',u,'--property=MainPID,ControlPID,ActiveState']).decode().splitlines())
for u in ('ido-launch0149-guardian-'+op.replace('-','')+'.service','ido-mobile-candidate-v1.service'):
 v=state(u);assert v['MainPID']==v['ControlPID']=='0' and v['ActiveState'] in ('inactive','failed')
assert json.loads((work/'stop-result.json').read_bytes())['status']=='prearm-gates-closed-owner-stopped'
assert not (work/'owner-started.json').exists() and not (work/'prefix-result.json').exists()
jroot=X.L.PRIVATE/M.DIRECTORY;plan=json.loads((jroot/'plan.json').read_bytes());events=json.loads((jroot/'events.json').read_bytes())
assert plan['operationId']==op and events['revision']==0 and events['events']==[]
new=X.O.RuntimeInputs(X.D.AFTER,plan['toManifestSha256'],plan['toTemplateSha256']);assert new.modules['linux-admission'].verify() is False
old=X.O.RuntimeInputs(X.K.ROOT,plan['fromManifestSha256'],plan['fromTemplateSha256']);assert old.modules['linux-admission'].verify() is False
s=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes());assert s['status']=='stopped' and s['pending'] is None and s['runtimeTemplateSha256']==plan['fromTemplateSha256']
assert s['resources']['container']==s['resources']['network']=={} and set(s['resources']['volume'])=={'app-db','identity-db'}
original_volumes=dict(s['resources']['volume'])
scope=json.loads((work/'maintenance-scope.json').read_bytes());assert C.projection(C.H.configuration('ido-mobile-candidate-v1.service'))==scope['allowedServices'][0]
hook=base64.b64decode(hook64);assert hashlib.sha256(hook).hexdigest()==T.HOOK_SHA
hp=pathlib.Path(T.HOOK);assert not hp.exists();hp.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
with hp.open('xb') as f:f.write(hook)
hp.chmod(0o700)
for p in T.SOURCES.values():T.H.read(root/p)
assert T.B.sha(T.H.read(T.HOOK))==T.HOOK_SHA
claim=pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json');assert json.loads(claim.read_bytes())['operationId']==op
archived=[]
for path in (new.root,jroot,claim):
 assert path.is_absolute() and '..' not in path.parts and not path.is_symlink()
 target=path.with_name(path.name+'.retired-local-'+op);assert not target.exists();path.rename(target);archived.append(str(target))
gate=old.root/'admission/open.json';assert not gate.exists()
with gate.open('xb') as f:f.write(old.modules['linux-admission'].RECORD)
gate.chmod(0o444)
result=dict(status='local-revision-zero-attempt-retired',operationId=op,maintenanceEvents=0,databaseMigrationDispatched=False,failedRecordsPreserved=True,retainedPaths=archived,hookSha256=T.HOOK_SHA,hookSource='committed-reviewed-template',serverActions=0)
with (work/'local-retirement.json').open('x') as f:json.dump(result,f,sort_keys=True)
subprocess.run(['systemctl','start','--no-block','ido-mobile-candidate-v1.service'],check=True,capture_output=True)
print(json.dumps(result),flush=True)
for _ in range(180):
 v=state('ido-mobile-candidate-v1.service')
 if v['ActiveState']=='active':break
 if v['ActiveState']=='failed':raise ValueError('OLD_LOCAL_RESTART_FAILED')
 time.sleep(1)
assert v['ActiveState']=='active'
s=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes());assert s['status']=='ready' and len(s['resources']['container'])==6 and s['resources']['volume']==original_volumes
print(json.dumps(dict(status='old-local-six-services-ready',unit=v,volumes=s['resources']['volume'],volumesUnchanged=True)),flush=True)
'''
r=replica_exec.run(code,timeout=230);(P/'entry-hook-and-local-reset.stdout').write_bytes(r.stdout);(P/'entry-hook-and-local-reset.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));assert r.returncode==0,r.stderr.decode(errors='replace')[-1800:]
