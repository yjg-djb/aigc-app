"""One reviewed local fixture reset, never a production rollback or replay."""
import pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,json,subprocess,sys,os,time,hashlib,stat,fcntl
fixture=pathlib.Path('/opt/full-entry-fixture');assert (fixture/'.owner').read_text()=='0149-full-entry-local-only'
b=json.loads((fixture/'binding.json').read_bytes());root=pathlib.Path('/srv/ido-launch0149-execution-'+b['manifestSha256']);sys.path.insert(0,str(root))
import production_release_context as X,maintenance_journal as M,host_execution_controller as C
op='ee3acc3d-8d20-45b5-9aac-40adb55070cc';work=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
def js(p):return json.loads(p.read_bytes())
def sha(raw):return hashlib.sha256(raw).hexdigest()
def state(u):return dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',u,'--property=MainPID,ControlPID,ActiveState,InvocationID,Job']).decode().splitlines())
units=('ido-launch0149-guardian-'+op.replace('-','')+'.service',X.K.MAIN,X.K.RECOVERY)
def stopped():
 for u in units:
  v=state(u);assert v['MainPID']==v['ControlPID']=='0' and v['ActiveState'] in ('inactive','failed') and not v['Job']
stopped()
assert js(work/'stop-result.json')['status']=='prearm-gates-closed-owner-stopped'
prefix=js(work/'prefix-result.json');assert prefix['status']=='old-runtime-stopped-and-template-handed-off' and prefix['databaseWrites']==0
assert js(work/'owner-started.json')['status']=='maintenance-databases-confirmed' and not (work/'recovery-ready.json').exists()
assert js(work/'failure.json')['code']=='PRODUCTION_GUARDIAN_OWNER'
assert not (pathlib.Path('/var/lib/ido-mobile-candidate-v1')/('launch0149-migration-'+op)).exists()
jroot=X.L.PRIVATE/M.DIRECTORY;plan=js(jroot/'plan.json');events=js(jroot/'events.json')
assert plan['operationId']==op and events['revision']==14
assert [(e['action'],e['phase']) for e in events['events']]==[(a,p) for a in ('close-admission','suppress-writers','stop-old-owner','verify-writer-quiescence','handoff-template') for p in ('attempted','confirmed')]+[('start-maintenance-db','attempted'),('start-maintenance-db','confirmed'),('verify-maintenance-db','attempted'),('verify-maintenance-db','confirmed')]
assert set(p.name for p in jroot.iterdir())=={'plan.json','events.json','cooperating-unit-actions','handoff-intent.json','owner-start','backup-custody','journal-recovery','database-ready.json'}
assert js(jroot/'database-ready.json')==js(work/'owner-started.json')['database']
assert not list((jroot/'backup-custody').iterdir()) and not list((jroot/'journal-recovery').iterdir())
new=X.O.RuntimeInputs(X.D.AFTER,plan['toManifestSha256'],plan['toTemplateSha256']);old=X.O.RuntimeInputs(X.K.ROOT,plan['fromManifestSha256'],plan['fromTemplateSha256'])
assert new.modules['linux-admission'].verify() is False and old.modules['linux-admission'].verify() is False
sp=pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json');before=sp.read_bytes();s=json.loads(before);intent=js(jroot/'handoff-intent.json')
expected=dict(intent['fromState'],runtimeTemplateSha256=plan['toTemplateSha256'],revision=660)
assert intent['fromState']['revision']==645
assert s==expected and s['revision']==660 and s['status']=='stopped' and s['pending'] is None
phase_path=sp.parent/('launch0149-phase-'+op+'.json')
assert list(sp.parent.glob('launch0149-phase-*.json'))==[phase_path]
phase=js(phase_path)
assert phase['phase']=='stopped' and phase['revision']==9 and phase['containers']=={'app-db': {'configSha256': '43cd1e2fde734709fae60c448a3a189303b200d91181f297ee28c099104d4b8c', 'id': '2799eea489f9b9324f5b9b51e2f4d1ac69901faec885760beed23abb542a2cea', 'startDispatched': True}, 'identity-db': {'configSha256': 'c09932dba28f7b23a97aa0de6b5edacbf32c246f1fe239acc9d0615ad08244a9', 'id': '589aaaf923e7add84d8025b0e17e92c64aa02bf640177f5af8dde762eb2ec3e9', 'startDispatched': True}} and phase['promotion'] is None
assert phase['stateRevision']==s['revision'] and phase['stateSha256']==sha(M.canonical(s))
assert phase['planSha256']==sha(M.canonical(js(new.root/'runtime/staged-plan.json')))
assert phase['startClaim']['stateRevision']==646
assert phase['startClaim']['stateSha256']==sha(M.canonical(dict(expected,revision=646)))
assert s['resources']['container']==s['resources']['network']=={} and set(s['resources']['volume'])=={'app-db','identity-db'}
volumes=s['resources']['volume']
volume_before=json.loads(subprocess.check_output(['docker','volume','inspect',*volumes.values()]))
assert subprocess.check_output(['docker','ps','-a','--format','{{.Names}}']).decode().splitlines()==['ido-alipay-signer-20260910-v1']
scope=js(work/'maintenance-scope.json');selection=js(jroot/'owner-start/selection.json')
dropins={pathlib.Path(p):pin for p,pin in selection['filePins'].items()}
assert set(dropins)=={pathlib.Path('/etc/systemd/system')/(n+'.d')/'zz-0149-owner.conf' for n in (X.K.MAIN,X.K.RECOVERY)}
for p,pin in dropins.items():assert p.resolve()==p and stat.S_ISREG(p.lstat().st_mode) and p.lstat().st_uid==0 and sha(p.read_bytes())==pin
claim=pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json');assert js(claim)['operationId']==op
froot=pathlib.Path('/var/lib/ido-launch0149-fences-'+op);records={p.name:js(p) for p in froot.iterdir()};assert records['active']['operationId']==op
overlays=records['fences-attempt.json']['fences'];assert len(overlays)==87
raw=('[Unit]\nRefuseManualStart=yes\nConditionPathExists=!'+str(froot/'active')+'\n').encode()
remaining=[]
for r in overlays:
 p=pathlib.Path(r['path']);assert p==pathlib.Path('/etc/systemd/system')/(r['unit']+'.d')/('zz-ido-maintenance-'+op+'.conf')
 if r['unit']==X.K.MAIN:assert not p.exists();continue
 st=p.lstat();assert p.resolve()==p and stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==0o644 and st.st_nlink==1
 assert p.read_bytes()==raw and sha(raw)==r['sha256'];remaining.append(p)
assert len(remaining)==86 and set(pathlib.Path('/etc/systemd/system').glob('*.d/zz-ido-maintenance-'+op+'.conf'))==set(remaining)
stops=[v for kind in ('timers','services') for v in records[kind+'-stop-attempt.json']['before'].values()];assert len(stops)==82
assert all(v['activeState']=='inactive' and v['mainPid']==v['controlPid']==v['jobId']==0 for v in stops)
kp=pathlib.Path('/etc/ido-account-deletion')/X.K.ID;jp=pathlib.Path('/var/lib/ido-account-deletion')/X.K.ID
assert set(p.name for p in kp.iterdir())=={'key'} and (kp/'key').lstat().st_uid==1000 and (kp/'key').stat().st_size==44
assert set(p.name for p in jp.iterdir())=={'journal'} and set(p.name for p in (jp/'journal').iterdir())=={'baseline.coverage'}
archives=[(p,p.with_name(p.name+'.retired-local-'+op)) for p in (new.root,jroot,claim,froot,kp,jp,phase_path)]
assert all(p.is_absolute() and not p.is_symlink() and not q.exists() for p,q in archives)
lock=os.open(scope['lockPath'],os.O_RDWR|os.O_NOFOLLOW);fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
ownerlock=os.open(sp.parent/'owner.lock',os.O_RDWR|os.O_NOFOLLOW);fcntl.flock(ownerlock,fcntl.LOCK_EX|fcntl.LOCK_NB)
try:
 stopped();assert sp.read_bytes()==before
 result=dict(status='local-reset-intent',operationId=op,scope='marked-local-replica-only',beforeState=s,overlaysRemoved=86,newDropinsRemoved=2,volumes=volumes,serverActions=0,databaseMigrationDispatched=False,databaseStartDispatched=True,credentialContentsReturned=False)
 with (work/'local-retirement-intent.json').open('x') as f:json.dump(result,f,sort_keys=True);f.flush();os.fsync(f.fileno())
 for p,pin in dropins.items():assert sha(p.read_bytes())==pin;p.unlink()
 for p in remaining:assert p.read_bytes()==raw;p.unlink()
 after=dict(s,runtimeTemplateSha256=plan['fromTemplateSha256'],revision=s['revision']+1)
 old.modules['linux-state'].validate(after,X.K.ID,s['authoritySha256'])
 temp=sp.parent/('.local-fixture-restore-'+op+'.tmp');assert not temp.exists()
 with temp.open('xb') as f:f.write(M.canonical(after)+b'\n');os.fchmod(f.fileno(),0o600);os.fchown(f.fileno(),1000,1000);f.flush();os.fsync(f.fileno())
 assert sp.read_bytes()==before;os.replace(temp,sp)
 fd=os.open(sp.parent,os.O_RDONLY|os.O_DIRECTORY);os.fsync(fd);os.close(fd)
 assert js(sp)==after
 for p,q in archives:p.rename(q)
 subprocess.run(['systemctl','daemon-reload'],check=True,capture_output=True,timeout=30)
 assert C.projection(C.H.configuration(X.K.MAIN))==scope['allowedServices'][0]
 assert not list(pathlib.Path('/etc/systemd/system').glob('*.d/zz-ido-maintenance-'+op+'.conf'))
 gate=old.root/'admission/open.json';assert not gate.exists()
 with gate.open('xb') as f:f.write(old.modules['linux-admission'].RECORD);f.flush();os.fsync(f.fileno())
 gate.chmod(0o444)
 result.update(status='local-attempt-retired',afterState=after,recordsPreserved=True,syntheticJournalArchivedPrivately=True)
 with (work/'local-retirement.json').open('x') as f:json.dump(result,f,sort_keys=True)
finally:
 fcntl.flock(ownerlock,fcntl.LOCK_UN);os.close(ownerlock);fcntl.flock(lock,fcntl.LOCK_UN);os.close(lock)
unit='fixture-0149-storage-provider.service'
assert state(unit)['ActiveState']=='active'
assert sha((fixture/'provider.mjs').read_bytes())=='dd75526c2cc51a9f596ab786187ddac5cef3fb77af174079fab478fa2a834612'
assert json.loads(subprocess.check_output(['docker','volume','inspect',*volumes.values()]))==volume_before
r=subprocess.run(['systemctl','start',X.K.MAIN],capture_output=True,timeout=220);assert r.returncode==0,'OLD_LOCAL_RESTART_FAILED'
v=state(X.K.MAIN);s=js(sp);assert v['ActiveState']=='active' and int(v['MainPID'])>1 and s['status']=='ready' and len(s['resources']['container'])==6 and s['resources']['volume']==volumes
result.update(status='old-local-six-services-ready',unit=v,volumesUnchanged=True)
print(json.dumps(result),flush=True)
'''
r=replica_exec.run(code,timeout=320);(P/'entry-owner-identity-retirement.json').write_bytes(r.stdout);(P/'entry-owner-identity-retirement.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));assert r.returncode==0,r.stderr.decode(errors='replace')[-1800:]

