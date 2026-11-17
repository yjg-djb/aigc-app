"""One bounded external fault on an explicitly selected LOCAL rehearsal run.

Never changes the frozen bundle, mocks a verifier, acknowledges a stage, or
replays deployment. Must be launched only for a deliberately designated fault
run, not the normal acceptance run. Injection alone is not fault acceptance.
"""
import json,pathlib,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent
assert len(sys.argv)==3
name,case=sys.argv[1:]
assert case in ('prepare-sigterm','recovery-root-sigkill','migration-lost-receipt','accepted-owner-sigkill')
run=P/name
assert run.parent==P and name.startswith('full-host-entry-') and run.is_dir()
marker=json.loads((run/'fault-designation.json').read_bytes())
i=json.loads((run/'install.json').read_bytes())
assert marker==dict(operationId=i['operationId'],case=case,scope='isolated-local-fault-rehearsal')
assert not (run/'fault-injection.json').exists()
code='install='+repr(i)+'\ncase='+repr(case)+'\n'+r'''
import pathlib,json,subprocess,os,time,signal,stat
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
op=install['operationId'];root=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
assert install['capsule']==str(root/'capsule.json')
capsule=json.loads((root/'capsule.json').read_bytes());assert capsule['operationId']==op
assert json.loads(pathlib.Path('/etc/ido-account-deletion/launch0149-execution-claim.json').read_bytes())['operationId']==op
assert capsule['bundleSha256']==json.loads((f/'binding.json').read_bytes())['manifestSha256']
owner=pathlib.Path('/var/lib/ido-mobile-candidate-v1')
guardian=pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')/('guardian-'+op)
unit=install['unit'];main='ido-mobile-candidate-v1.service'
def unit_state(n):
 return dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',n,'--property=Id,MainPID,ControlPID,ActiveState,InvocationID,NRestarts']).decode().splitlines())
def exact_signal(n,sig):
 before=unit_state(n);pid=int(before['MainPID']);assert pid>1 and before['NRestarts']=='0'
 handle=os.pidfd_open(pid)
 try:
  assert unit_state(n)==before
  signal.pidfd_send_signal(handle,sig)
 finally:os.close(handle)
 return before
deadline=time.monotonic()+3600
while time.monotonic()<deadline:
 assert not (root/'failure.json').exists() and not (root/'stop-result.json').exists(),'ENTRY_ALREADY_TERMINAL'
 ready=False
 if case=='prepare-sigterm':
  ready=(root/'start-attempt.json').is_file() and not (root/'maintenance-scope.json').exists()
  if ready:
   before=exact_signal(unit,signal.SIGTERM);break
 elif case=='recovery-root-sigkill':
  ready=(root/'recovery-ready.json').is_file()
  if ready:
   assert not any((root/n).exists() for n in ('signed-recovery.json','recovery-imported.json','recovery-accepted.json'))
   assert not (owner/('launch0149-migration-'+op)).exists()
   before=exact_signal(unit,signal.SIGKILL);break
 elif case=='migration-lost-receipt':
  folder=owner/('launch0149-migration-'+op)
  ready=(folder/'dispatch.json').is_file()
  if ready:
   assert (root/'recovery-accepted.json').is_file()
   assert json.loads((folder/'dispatch.json').read_bytes())['operationId']==op
   assert not any((folder/n).exists() for n in ('response.json','verified.json','failure.json'))
   st=folder.lstat();assert stat.S_ISDIR(st.st_mode) and st.st_uid==st.st_gid==1000 and stat.S_IMODE(st.st_mode)==0o700
   fd=os.open(folder,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
   try:
    assert os.path.samestat(os.fstat(fd),st)
    os.mkdir('response.json',0o700,dir_fd=fd)
    os.chown('response.json',1000,1000,dir_fd=fd,follow_symlinks=False);os.fsync(fd)
   finally:os.close(fd)
   before=dict(operationId=op,dispatchObserved=True,committedMigrationNotAsserted=True,exclusiveReceiptWriteWillFail=True);break
 elif case=='accepted-owner-sigkill':
  ready=all((guardian/n).is_file() for n in ('production-accepted.json','runtime-accepted.json','lease-released.json'))
  if ready:
   assert (root/'recovery-accepted.json').is_file()
   before=exact_signal(main,signal.SIGKILL);break
 time.sleep(.05)
else:raise TimeoutError('LOCAL_FAULT_STAGE_NOT_REACHED')
print(json.dumps(dict(status='fault-injected-not-yet-verified',operationId=op,case=case,before=before,
 scope='isolated-local-fault-rehearsal',bundleSha256=capsule['bundleSha256'],serverActions=0,
 injectedAt=time.time(),automaticRetry=False,wholePackageRehearsal=False)),flush=True)
'''
r=replica_exec.run(code,timeout=3660)
(run/'fault-injection.stdout').write_bytes(r.stdout);(run/'fault-injection.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1200:]
value=json.loads(r.stdout);assert value['operationId']==i['operationId'] and value['case']==case
(run/'fault-injection.json').write_text(json.dumps(value,sort_keys=True)+'\n',encoding='utf8')
print(json.dumps(value))
