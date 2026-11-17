"""Derive the local fault runner without changing the running normal harness."""
import ast,pathlib,hashlib,json
P=pathlib.Path(__file__).resolve().parent
source=P/'run_full_host_entry.py';raw=source.read_text(encoding='utf8')
changes={
 "import base64,hashlib,json,pathlib,subprocess,sys,time,uuid,replica_exec":
 "import base64,hashlib,json,pathlib,subprocess,sys,time,uuid,replica_exec,os\nassert len(sys.argv)==2\nfault_case=sys.argv[1]\nassert fault_case in ('prepare-sigterm','recovery-root-sigkill','migration-lost-receipt','accepted-owner-sigkill')\nfault_process=None;fault_log=None",
 "install=None;passed=False":
 "status['faultCase']=fault_case\ninstall=None;passed=False",
 " install=entry('install',[digest,actor]);(run/'install.json').write_bytes(E.canonical(install))":
 """ baseline=inner("import pathlib,json,subprocess\\ns=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())\\nu=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show','ido-mobile-candidate-v1.service','--property=MainPID,InvocationID,ActiveState']).decode().splitlines())\\nassert s['status']=='ready' and len(s['resources']['container'])==6 and u['ActiveState']=='active'\\nprint(json.dumps(dict(ownerState=s,unit=u)))")
 (run/'fault-baseline.json').write_bytes(E.canonical(baseline))
 install=entry('install',[digest,actor]);(run/'install.json').write_bytes(E.canonical(install))
 (run/'fault-designation.json').write_bytes(E.canonical(dict(operationId=install['operationId'],case=fault_case,scope='isolated-local-fault-rehearsal')))
 fault_log=(run/'fault-injector.log').open('xb')
 fault_process=subprocess.Popen([sys.executable,'-X','utf8','-B',str(P/'inject_full_entry_fault.py'),run.name,fault_case],stdout=fault_log,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)""",
 "  if 'recovery-ready.json' in records and not accepted:":
 "  if 'recovery-ready.json' in records and not accepted and fault_case!='recovery-root-sigkill':",
 "  if passed and cleanup:status.update(status='passed',wholePackageRehearsal=True)":
 "  if passed and cleanup:status.update(status='unexpected-normal-success-in-fault-run',wholePackageRehearsal=False)",
 " status['serverActions']=0;status['productionEvidence']=False":
 """ if fault_process is not None:
  try:status['faultInjectorExitCode']=fault_process.wait(timeout=20)
  except subprocess.TimeoutExpired:status['faultInjectorStillRunning']=True
 if fault_log is not None:fault_log.close()
 status['faultInjected']=(run/'fault-injection.json').is_file()
 status['serverActions']=0;status['productionEvidence']=False""",
 "assert status['status']=='passed',run":
 "assert status['status']=='failed' and status.get('faultInjected') is True and status.get('faultInjectorExitCode')==0,run\nprint(json.dumps(dict(status='fault-run-ended-awaiting-independent-verification',run=str(run),case=fault_case)))",
}
for before,after in changes.items():
 assert raw.count(before)==1,before
 raw=raw.replace(before,after)
ast.parse(raw)
target=P/'run_full_host_entry_fault.py';assert not target.exists();target.write_text(raw,encoding='utf8',newline='\n')
(P/'fault-runner-derivation.json').write_text(json.dumps(dict(normalRunnerSha256=hashlib.sha256(source.read_bytes()).hexdigest(),faultRunnerSha256=hashlib.sha256(target.read_bytes()).hexdigest(),changes=len(changes),normalRunnerUnchanged=True,executed=False)))
print('fault runner prepared and syntax checked; no fault dispatched')
