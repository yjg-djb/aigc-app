"""Focused source/binding tests; real Linux files, synthetic systemd projection.

Reuses only the old baseline test's fixture SETUP, not its historical deployments
or full test suite. New image/receipt bindings remain explicitly synthetic.
"""
import ast,base64,copy,gzip,hashlib,importlib.util,io,json,os,subprocess,sys,types,uuid
from pathlib import Path

HERE=Path(__file__).absolute().parent
REPO=Path(os.environ.get('IDO_RELEASE_REPO',str(HERE.parents[1]) if len(HERE.parents)>1 else '/'))
def load(path,name):
 spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);sys.modules[name]=value;spec.loader.exec_module(value);return value
def setup_original(inputs):
 old=load(Path('/input/test_host_baseline.py'),'baseline_fixture_source')
 tree=ast.parse(Path('/input/test_host_baseline.py').read_bytes());function=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='linux_fixture')
 stop=next(i for i,n in enumerate(function.body) if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='active' for t in n.targets))
 function.body=function.body[:stop]+[ast.Return(ast.Call(func=ast.Name(id='locals',ctx=ast.Load()),args=[],keywords=[]))]
 ast.fix_missing_locations(function);scope=dict(old.__dict__);exec(compile(ast.Module(body=[function],type_ignores=[]),'/fixture-setup-only.py','exec'),scope)
 previous=sys.stdin;sys.stdin=io.StringIO(json.dumps(inputs))
 try:return scope['linux_fixture']()
 finally:sys.stdin=previous
def linux_tests(inputs):
 sys.path.insert(0,'/input')
 import core_control_sources as S
 import host_unit_control as H
 fixture=setup_original(inputs);B=fixture['B'];write=fixture['write'];payload=fixture['files'];controller=fixture['sealed']
 # Recover the payload directly through the same authenticated fixed chain.
 _,_,_,U,_=B.nested_chain(controller);_,payload=U.payload()
 expected={k:base64.b64decode(v) for k,v in inputs['originalUnits'].items()}
 units=S.module(payload['mobile-candidate/session-review-unit-switch.py'],'fixture_units');units.BEFORE=S.ROOT;units.AUTHORITY=S.AUTHORITY
 for n,b in units.dropins(S.ROOT).items():expected[S.SYSTEMD+n+'.d/90-ido-ai-experience.conf']=b
 source=Path('/input/control-source-inputs/backup-source.py').read_bytes()
 values=dict(BACKUP_MODULE=base64.b85encode(gzip.compress(payload['management/backup-rehearsal.py'],mtime=0)).decode(),BACKUP_MODULE_SHA=S.sha(payload['management/backup-rehearsal.py']),SOURCE_COMMIT=S.BACKUP_COMMIT)
 backup=source.decode()
 for k,v in values.items():backup=backup.replace('\n'+k+' = None','\n'+k+' = '+repr(v),1)
 expected[S.BACKUP_RUNNER]=backup.encode();generator=S.module(source,'fixture_backup_generator');expected.update({str(p):v for p,v in generator.units(Path(S.BACKUP_RUNNER)).items()})
 retention=S.module(payload['retention.py'],'fixture_retention_generator')
 for suffix,raw in zip(('.service','.timer'),retention.units(S.RETENTION,'IDO recommendation session and viewing history retention (creation-review-33 runtime)',S.CONTROLLER,'prune-creation-review33',S.PRIVATE)):expected[S.SYSTEMD+S.RETENTION+suffix]=raw
 for p,b in expected.items():write(Path(p),b,0o644 if p.startswith('/etc/systemd') else 0o400)
 configs={}
 for name in (S.MAIN,S.RECOVERY,S.BACKUP+'.service',S.BACKUP+'.timer',S.RETENTION+'.service',S.RETENTION+'.timer'):
  fragment=S.SYSTEMD+name;cfg=dict(Id=name,LoadState='loaded',FragmentPath=fragment,DropInPaths=[fragment+'.d/80-ido-login-theme.conf',fragment+'.d/90-ido-ai-experience.conf'] if name in (S.MAIN,S.RECOVERY) else [],NeedDaemonReload=False,Transient=False,RefuseManualStart=False,RefuseManualStop=False,Conditions=[],Asserts=[])
  if name.endswith('.timer'):cfg['timer']=dict(Unit=name[:-6]+'.service')
  else:
   owner=name in (S.MAIN,S.RECOVERY);main=name==S.MAIN;runner=S.ROOT+'/runtime/linux-runner.py'
   argv=['/usr/bin/python3','-I','-B',runner,'--run' if main else '--recover',S.ID,S.AUTHORITY] if owner else ['/usr/bin/python3','-I','-B',S.BACKUP_RUNNER if name.startswith(S.BACKUP) else S.CONTROLLER,'backup' if name.startswith(S.BACKUP) else 'prune-creation-review33']
   post=['/usr/bin/python3','-I','-B',runner,'--recover',S.ID,S.AUTHORITY]
   cfg['service']=dict(Type='notify' if main else 'oneshot',User='ecs-user' if owner else 'root',Restart='no',KillMode='mixed' if main else 'control-group',ExecStart=[['/usr/bin/python3',argv,False]],ExecStartPre=[],ExecStartPost=[],ExecStop=[],ExecReload=[],ExecStopPost=[['/usr/bin/python3',post,False]] if main else [])
  configs[name]=cfg
 reads=[]
 def read(path):
  # This also verifies the observer never opens credentials during this test.
  assert not str(path).endswith(('.cred','.key','.pem')) and '/run/credentials/' not in str(path)
  reads.append(str(path));return H.read(path)
 configuration=lambda n:copy.deepcopy(configs[n])
 baseline,proof=S.capture_authenticated(B,backup_template=source,read=read,configuration=configuration)
 assert proof.summary()['units']==6 and proof.summary()['sourceFiles']==122 and proof.summary()['completeHostWriterClosure'] is False
 checks=['full-publisher-to-core-source-authentication']
 def observe():return S.observe(baseline=baseline,controller=controller,payload=payload,backup_template=source,read=read,configuration=configuration)
 def reject(name,fn):
  try:fn()
  except (ValueError,OSError,SyntaxError):checks.append(name);return
  raise AssertionError('UNEXPECTED_ACCEPT:'+name)
 def bad_file(name,path,change,mode=None,check=None):
  p=Path(path);old=p.read_bytes();before=p.stat().st_mode&0o777
  try:
   p.chmod(0o600);p.write_bytes(change(old));p.chmod(before if mode is None else mode);reject(name,check or observe)
  finally:p.chmod(0o600);p.write_bytes(old);p.chmod(before)
 bad_file('backup-action-body-tamper',S.BACKUP_RUNNER,lambda b:b+b'\nraise RuntimeError("NEVER_EXECUTE_INSTALLED_SCRIPT")\n')
 bad_file('backup-source-commit-tamper',S.BACKUP_RUNNER,lambda b:b.replace(S.BACKUP_COMMIT.encode(),b'0'*40))
 bad_file('backup-embedded-source-tamper',S.BACKUP_RUNNER,lambda b:b.replace(values['BACKUP_MODULE_SHA'].encode(),b'0'*64))
 bad_file('owner-base-unit-tamper',S.SYSTEMD+S.MAIN,lambda b:b+b'#changed\n')
 bad_file('owner-theme-tamper',S.SYSTEMD+S.MAIN+'.d/80-ido-login-theme.conf',lambda b:b+b'#changed\n')
 bad_file('owner-current-dropin-tamper',S.SYSTEMD+S.MAIN+'.d/90-ido-ai-experience.conf',lambda b:b.replace(b'Restart=no',b'Restart=always'))
 bad_file('retention-controller-tamper',S.CONTROLLER,lambda b:b+b'#changed\n')
 bad_file('runtime-recovery-tamper',S.ROOT+'/runtime/linux-recovery.py',lambda b:b+b'#changed\n')
 bad_file('backup-unit-tamper',S.SYSTEMD+S.BACKUP+'.service',lambda b:b+b'ExecStop=/bin/true\n')
 bad_file('group-writable-source',S.BACKUP_RUNNER,lambda b:b,mode=0o620)
 p=Path(S.BACKUP_RUNNER);original=p.read_bytes();before=p.stat().st_mode&0o777;other=p.with_name('fixture-other.py');write(other,original,before)
 try:p.unlink();p.symlink_to(other);reject('symlink-source',observe)
 finally:p.unlink();write(p,original,before);other.unlink()
 def bad_config(label,name,edit):
  old=copy.deepcopy(configs[name])
  try:edit(configs[name]);reject(label,observe)
  finally:configs[name]=old
 bad_config('extra-dropin',S.MAIN,lambda c:c['DropInPaths'].append('/etc/systemd/system/extra.conf'))
 bad_config('extra-stop-command',S.BACKUP+'.service',lambda c:c['service']['ExecStop'].append(['/bin/true',['/bin/true'],False]))
 bad_config('wrong-owner-action',S.RECOVERY,lambda c:c['service']['ExecStart'][0][1].__setitem__(4,'--run'))
 bad_config('ignored-command-failure',S.MAIN,lambda c:c['service']['ExecStart'][0].__setitem__(2,True))
 bad_config('unexpected-restart',S.MAIN,lambda c:c['service'].__setitem__('Restart','always'))
 bad_config('wrong-timer-target',S.BACKUP+'.timer',lambda c:c['timer'].__setitem__('Unit',S.MAIN))
 bad_config('pending-daemon-reload',S.MAIN,lambda c:c.__setitem__('NeedDaemonReload',True))
 bad_config('wrong-kill-mode',S.BACKUP+'.service',lambda c:c['service'].__setitem__('KillMode','process'))
 count=0
 def changing(name):
  nonlocal count
  count+=1;v=copy.deepcopy(configs[name])
  if count>6:v['RefuseManualStart']=True
  return v
 reject('manager-changes-during-capture',lambda:S.observe(baseline=baseline,controller=controller,payload=payload,backup_template=source,read=read,configuration=changing))
 item=proof.contribution();full=dict(format='ido-maintenance-trigger-inventory-v1',domains=[dict(role='old-owner',control='stop-old-owner',main=S.MAIN,recovery=S.RECOVERY),*item['cooperativeSelection']['domains'],dict(role='signer',authentication='pending'),dict(role='certbot',authentication='pending')]);full_raw=S.canonical(full)
 plan=dict(operationId=str(uuid.uuid4()),authoritySha256=S.AUTHORITY,fromManifestSha256=baseline['report']['manifestSha256'],fromTemplateSha256=baseline['report']['templateSha256'],triggerInventorySha256=S.sha(full_raw))
 contract=dict(format='ido-launch0149-host-units-v1',operationId=plan['operationId'],triggerInventorySha256=plan['triggerInventorySha256'],units=item['units'],sources=item['sources'])
 bound=proof.verify_binding(S.canonical(contract),full_raw,plan);assert bound==dict(coreBindingVerified=True,completeContractAuthenticated=False,unverifiedDomains=['certbot','signer']);assert bound is not True;checks.append('core-proof-cannot-grant-full-contract')
 bad=copy.deepcopy(contract);bad['units']=bad['units'][1:];reject('omitted-core-unit',lambda:proof.verify_binding(S.canonical(bad),full_raw,plan))
 bad=copy.deepcopy(contract);bad['sources'].pop(next(iter(bad['sources'])));reject('omitted-core-source',lambda:proof.verify_binding(S.canonical(bad),full_raw,plan))
 bad=copy.deepcopy(plan);bad['authoritySha256']='0'*64;reject('wrong-plan-authority',lambda:proof.verify_binding(S.canonical(contract),full_raw,bad))
 only=copy.deepcopy(full);only['domains']=only['domains'][:3];raw=S.canonical(only);p=dict(plan,triggerInventorySha256=S.sha(raw));c=dict(contract,triggerInventorySha256=S.sha(raw));reject('other-domains-omitted',lambda:proof.verify_binding(S.canonical(c),raw,p))
 reject('noncanonical-binding',lambda:proof.verify_binding(S.canonical(contract)+b' ',full_raw,plan))
 bad=copy.deepcopy(contract);bad['format']='unknown';reject('wrong-contract-format',lambda:proof.verify_binding(S.canonical(bad),full_raw,plan))
 bad_file('source-drift-after-capture',S.BACKUP_RUNNER,lambda b:b+b'#late\n',check=proof.verify_sources)
 # Different valid gzip representation of identical embedded source is allowed;
 # the installed template surrounding it must remain byte-for-byte original.
 alternate=backup.encode().replace(repr(values['BACKUP_MODULE']).encode(),repr(base64.b85encode(gzip.compress(payload['management/backup-rehearsal.py'],mtime=123)).decode()).encode())
 assert S.backup_source(alternate,source,payload['management/backup-rehearsal.py'])==alternate;checks.append('same-embedded-bytes-different-gzip-accepted')
 proof.verify_sources();observe()
 result=dict(format='ido-launch0149-core-control-linux-tests-v1',status='passed',passed=len(checks),checks=checks,summary=proof.summary(),realLinuxRootFileChecks=True,originalBaseAndThemePinsUnchanged=True,historicalPublisherAuthenticated=True,newImageReceiptsSynthetic=True,managerProjectionSynthetic=True,managerCommands=0,dockerCommandsInFixture=0,servicesChanged=False,databaseWrites=0,credentialFilesRead=False,completeHostWriterClosure=False,wholePackageRehearsal=False,deploymentReady=False)
 print(json.dumps(result,sort_keys=True))

def local_runner(out):
 assert sys.platform=='win32';out=out.resolve();assert out.is_relative_to((REPO/'.tmp').resolve()) and not out.exists();out.mkdir()
 ops=REPO/'ops/launch-release-20261112';B=load(ops/'host-baseline.py','baseline_local')
 # Same pinned historical setup inputs as the original baseline fixture.
 review_root=REPO/'.tmp/live-runtime/live-review32';raw=(review_root/'ai-deployment-manifest.json').read_bytes();assert B.sha(raw)=='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501';m=json.loads(raw)
 review={n:(review_root/n).read_bytes() for n in m['files']}
 for n,b in review.items():assert dict(bytes=len(b),sha256=B.sha(b))==m['files'][n]
 review['ai-deployment-manifest.json']=raw
 original_tree=ast.parse((REPO/'ops/hotfix-0148-20261107/prepare-recovery.py').read_bytes());node=next(n.value for n in original_tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ORIGINAL' for t in n.targets));original={k.arg:ast.literal_eval(k.value) for k in node.keywords}
 inputs=dict(fixture='synthetic-authentication-regression-not-server-evidence',originalBindings=original,entryGzip=base64.b64encode((REPO/'deliverables/creation-display-release-20261111-v2/sealed-entry-v2.py.gz').read_bytes()).decode(),priorGzip=base64.b64encode((REPO/'deliverables/ai-quota-release-20261110-v1/ai-quota-release-20261110-v1.py.gz').read_bytes()).decode(),review32={n:base64.b64encode(b).decode() for n,b in review.items()},originalUnits=json.loads((HERE/'control-source-inputs/original-units.fixture.json').read_bytes()))
 env=os.environ.copy()
 for key in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','BUILDX_BUILDER','BUILDKIT_HOST'):env.pop(key,None)
 docker=['C:/Program Files/Docker/Docker/resources/bin/docker.exe','--context','desktop-linux']
 context=json.loads(subprocess.check_output(docker+['context','inspect','desktop-linux'],env=env));assert context[0]['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine'
 image=subprocess.check_output(docker+['image','inspect','python:3.12-slim','--format','{{.Id}}'],env=env,text=True).strip();assert image.startswith('sha256:')
 name='ido-core-controls-test-'+uuid.uuid4().hex
 command=docker+['run','-i','--name',name,'--label','io.ido.launch0149.core-controls-test='+name,'--pull=never','--network=none','--read-only','--user=0:0','--cap-drop=ALL','--cap-add=CHOWN','--security-opt=no-new-privileges','--hostname=ido-staging-app-01','--tmpfs','/var/tmp:rw,mode=1777','--tmpfs','/srv:rw,mode=755','--tmpfs',str(B.PRIVATE).replace('\\','/')+':rw,mode=700','--tmpfs','/var/lib/ido-db-backups-'+B.ID+':rw,mode=700','--tmpfs','/etc/systemd/system:rw,mode=755','--mount','type=bind,source='+str(ops)+',target=/input,readonly','--entrypoint','python',image,'-I','-B','/input/test_core_control_sources.py','--linux-fixture']
 (out/'inputs.json').write_text(json.dumps(dict(sourceFiles={n:hashlib.sha256((ops/n).read_bytes()).hexdigest() for n in ['core_control_sources.py','test_core_control_sources.py','host-baseline.py','test_host_baseline.py','host_unit_control.py','maintenance_journal.py','cooperative_unit_control.py','control-source-inputs/backup-source.py','control-source-inputs/original-units.fixture.json']},image=image,container=name,hostOperations=False),indent=2)+'\n')
 run=subprocess.run(command,input=json.dumps(inputs).encode(),env=env,capture_output=True,timeout=240);(out/'stdout.json').write_bytes(run.stdout);(out/'stderr.log').write_bytes(run.stderr);(out/'exit.json').write_text(json.dumps(dict(exitCode=run.returncode))+'\n')
 observed=json.loads(subprocess.check_output(docker+['container','inspect',name],env=env))[0];assert observed['Config']['Labels']['io.ido.launch0149.core-controls-test']==name and observed['Image']==image and observed['State']['Running'] is False
 assert run.returncode==0,run.stderr.decode(errors='replace')[-7000:]
 result=json.loads(run.stdout);assert result['status']=='passed'
 subprocess.check_call(docker+['container','rm',observed['Id']],env=env,stdout=subprocess.DEVNULL)
 (out/'cleanup.json').write_text(json.dumps(dict(containerRemoved=True,containerId=observed['Id'],tmpfsRemovedWithContainer=True))+'\n');print(json.dumps(result,sort_keys=True))
if __name__=='__main__':
 if sys.argv[1:]==['--linux-fixture']:linux_tests(json.load(sys.stdin))
 else:
  import argparse
  p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);a=p.parse_args();local_runner(a.out)
