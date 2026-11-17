"""Read-only post-fault checks; injection/expected failure is not acceptance."""
import pathlib,json,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent;assert len(sys.argv)==2
run=P/sys.argv[1];assert run.parent==P and run.name.startswith('full-host-entry-')
v=json.loads((run/'validation.json').read_bytes());i=v['entryInstall']
injection=json.loads((run/'fault-injection.json').read_bytes());base=json.loads((run/'fault-baseline.json').read_bytes())
assert v['status']=='failed' and v['wholePackageRehearsal'] is False and v['faultInjected'] is True and v['faultInjectorExitCode']==0
assert injection['operationId']==i['operationId'] and injection['case']==v['faultCase'] and injection['bundleSha256']==v['bundleSha256']
code='install='+repr(i)+'\ncase='+repr(v['faultCase'])+'\nbaseline='+repr(base)+'\nbundle_digest='+repr(v['bundleSha256'])+'\n'+r'''
import pathlib,json,subprocess,hashlib
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
op=install['operationId'];root=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
owner=pathlib.Path('/var/lib/ido-mobile-candidate-v1')
private=pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
guardian=private/('guardian-'+op)
def js(p):return json.loads(p.read_bytes())
claim=js(pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json'))
assert claim['operationId']==op and claim['bundleSha256']==bundle_digest
state_raw=(owner/'state.json').read_bytes();state=json.loads(state_raw)
assert state['pending'] is None and state['resources']['volume']==baseline['ownerState']['resources']['volume']
stop=js(root/'stop-result.json');units={}
def unit(n):
 row=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',n,'--property=Id,MainPID,ControlPID,ActiveState,InvocationID,Job,NRestarts']).decode().splitlines());units[n]=row;return row
def stopped(n):
 row=unit(n)
 assert row['ActiveState'] in ('failed','inactive') and not row['Job']
 if n.endswith('.service'):assert row['MainPID']==row['ControlPID']=='0'
stopped(install['unit']);main=unit('ido-mobile-candidate-v1.service')
assert main['NRestarts']=='0'
checks={}
if case=='prepare-sigterm':
 assert stop['status']=='preparation-stopped-before-maintenance' and stop['serviceStopDispatched'] is False
 assert not (root/'maintenance-scope.json').exists()
 assert main['ActiveState']=='active' and main['MainPID']==baseline['unit']['MainPID'] and main['InvocationID']==baseline['unit']['InvocationID']
 assert state['status']=='ready' and state['resources']==baseline['ownerState']['resources'] and state['runtimeTemplateSha256']==baseline['ownerState']['runtimeTemplateSha256']
 checks.update(oldSixServicesUnchanged=True,maintenanceNotEntered=True)
else:
 assert stop['status'] in ('prearm-gates-closed-owner-stopped','closed-revoked-owner-unit-stopped')
 stopped('ido-mobile-candidate-v1.service');stopped('ido-mobile-candidate-v1-recovery.service')
 assert state['status']=='stopped' and state['resources']['container']==state['resources']['network']=={}
 assert subprocess.check_output(['docker','ps','-a','--format','{{.Names}}']).decode().splitlines()==['ido-alipay-signer-20260910-v1']
 prefix='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-'
 assert not any(n.startswith(prefix) for n in subprocess.check_output(['docker','network','ls','--format','{{.Name}}']).decode().splitlines())
 scope=js(root/'maintenance-scope.json');assert scope['operationId']==op
 for gate in scope['gates']:assert not (pathlib.Path(gate['path'])/'open.json').exists()
 for action in ('backup','prune','certbot'):
  for kind in ('timer','service'):
   name='ido-launch0149-'+op.replace('-','')+'-'+action+'.'+kind
   # Not-installed jobs in earlier failure stages must not be running either.
   stopped(name)
 checks.update(applicationResourcesAbsent=True,admissionClosed=True,selectedProcessesStopped=True)
 if case=='recovery-root-sigkill':
  assert (root/'recovery-ready.json').is_file()
  assert not any((root/n).exists() for n in ('recovery-imported.json','signed-recovery.json','recovery-accepted.json'))
  assert not (owner/('launch0149-migration-'+op)).exists()
  checks.update(independentSignatureNotReturned=True,migrationNotAttempted=True)
 elif case=='migration-lost-receipt':
  migration=owner/('launch0149-migration-'+op)
  assert js(migration/'dispatch.json')['operationId']==op
  assert (migration/'response.json').is_dir() and not (migration/'verified.json').exists()
  failure=js(migration/'failure.json');assert failure['outcome']=='unknown' and failure['automaticRetry'] is False
  assert not (guardian/'production-accepted.json').exists() and not (owner/('launch0149-activation-'+op)).exists()
  checks.update(migrationOutcomeRetainedUnknown=True,noMigrationVerificationOrPromotion=True,committedMigrationNotAsserted=True)
 elif case=='accepted-owner-sigkill':
  assert all((guardian/n).is_file() for n in ('production-accepted.json','runtime-accepted.json','lease-released.json'))
  checks.update(acceptedOwnerCrashStoppedRuntime=True)
 else:raise AssertionError('UNRECOGNIZED_FAULT_CASE')
volume_names=list(state['resources']['volume'].values())
assert {x['Name'] for x in json.loads(subprocess.check_output(['docker','volume','inspect',*volume_names]))}==set(volume_names)
assert (owner/'state.json').read_bytes()==state_raw
print(json.dumps(dict(status='fault-behavior-verified',case=case,operationId=op,bundleSha256=bundle_digest,
 checks=checks,units=units,originalVolumesRetained=True,ownerStateStable=True,
 evidenceScope='isolated-local-real-entry-and-external-fault',faultScenarioPassed=True,
 wholePackageRehearsal=False,deploymentReady=False,serverActions=0)))
'''
r=replica_exec.run(code,timeout=60)
(run/'fault-verification.stdout').write_bytes(r.stdout);(run/'fault-verification.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1600:]
result=json.loads(r.stdout);assert result['status']=='fault-behavior-verified' and result['operationId']==i['operationId']
(run/'fault-verification.json').write_bytes(r.stdout);print(r.stdout.decode())
