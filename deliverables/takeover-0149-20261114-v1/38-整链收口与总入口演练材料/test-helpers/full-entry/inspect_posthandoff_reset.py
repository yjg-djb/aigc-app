import pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,json,sys,subprocess,stat
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
b=json.loads((f/'binding.json').read_bytes());sys.path.insert(0,'/srv/ido-launch0149-execution-'+b['manifestSha256'])
import production_release_context as X,maintenance_journal as M
j=X.L.PRIVATE/M.DIRECTORY;op='e74e5b1a-8375-4202-b0bc-c823620db1cf';w=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
def js(p):return json.loads(p.read_bytes())
out={'files':sorted(p.name for p in j.iterdir()),'plan':js(j/'plan.json'),'events':js(j/'events.json'),'intent':js(j/'handoff-intent.json'),'selection':js(j/'owner-start/selection.json'),'state':js(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json')),'scope':js(w/'maintenance-scope.json'),'prefix':js(w/'prefix-result.json'),'stop':js(w/'stop-result.json')}
out['subdirs']={p.name:sorted(x.name for x in p.iterdir()) for p in j.iterdir() if p.is_dir()}
out['provisionMetadata']={}
for top in ('/etc/ido-account-deletion','/var/lib/ido-account-deletion'):
 p=pathlib.Path(top)/X.K.ID
 out['provisionMetadata'][str(p)]=[dict(path=str(x),bytes=x.lstat().st_size,uid=x.lstat().st_uid,mode=oct(stat.S_IMODE(x.lstat().st_mode))) for x in [p,*p.rglob('*')]]
out['units']=subprocess.check_output(['systemctl','show','ido-mobile-candidate-v1.service','ido-mobile-candidate-v1-recovery.service','ido-launch0149-guardian-'+op.replace('-','')+'.service','--property=Id,MainPID,ControlPID,ActiveState,Job,InvocationID']).decode()
out['containers']=subprocess.check_output(['docker','ps','-a','--format','{{.Names}}']).decode().splitlines()
old=X.O.RuntimeInputs(X.K.ROOT,out['plan']['fromManifestSha256'],out['plan']['fromTemplateSha256'])
out['stateModule']=str(old.modules['linux-state'].__file__)
out['stateFunctions']=[n for n in dir(old.modules['linux-state']) if not n.startswith('_')]
print(json.dumps(out))
'''
r=replica_exec.run(code,timeout=120);(P/'posthandoff-reset-inspection.json').write_bytes(r.stdout)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1600:]
import json
d=json.loads(r.stdout);print(json.dumps({k:d[k] for k in ('files','subdirs','provisionMetadata','units','containers','stateModule','stateFunctions')}))
