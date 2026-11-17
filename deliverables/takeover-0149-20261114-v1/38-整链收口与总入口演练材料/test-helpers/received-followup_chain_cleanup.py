import base64,json,pathlib,subprocess
P=pathlib.Path(__file__).resolve().parent
R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
source=(R/'ops/launch-release-20261112/formal_activation_fixture.py').read_bytes()
script='PATCH_SOURCE='+repr(base64.b64encode(source).decode())+'\n'+r'''
import ast,base64,hashlib,json,os,pathlib,pwd,shutil,socket,stat,subprocess,sys,time
root=pathlib.Path('/run/ido-owner-start-9b0d9ef0-23c0-48b4-8aac-ab849580aa74');base=root/'release-success'
assert root.resolve()==root and root.stat().st_uid==0
sys.path.insert(0,str(root))
import owner_release_fixture as E,host_unit_control as H,cooperative_unit_control as C,formal_activation_fixture as FA
import resource_fixture as RF,owner_start_fixture as S,owner_pipeline_fixture as P
raw=(base/'release-config.json').read_bytes();package=E.Package(base/'release-config.json',hashlib.sha256(raw).hexdigest())
assert package.root==root
a=package.payload['arguments'];plan=E.decode(a['plan'],root);fixture=E.decode(a['fixture'],root);names=E.decode(a['names'],root)
op='1f367d24-e965-4411-ac83-e8f175d55e08';execution='f53c8fc129bb4cb1b69354f89865b79c'
assert plan['operationId']==op and fixture['executionId']==execution and fixture['base']==base
assert fixture['release']['user']=='ido-release-ca1a872baf06'
assert all(n.startswith('ido-host-99d64af9e8464694a906990d7b9b6c2d-') for n in names.values())
out=pathlib.Path('/mnt/c/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/0149-step4-completion-20261117-v1/followup-chain-cleanup.json')
record={'status':'running','originalRunStillFailed':True,'operationId':op,'stages':[],'serverActions':0,'wholePackageRehearsal':False,'deploymentReady':False}
def save(stage):
 record['stages'].append(stage);out.write_text(json.dumps(record))
def remove_tree(path):
 assert path.resolve()==path and path in (root,pathlib.Path('/var/lib/ido-launch0149-fences-'+op))
 for node in (path,*path.rglob('*')):
  st=node.lstat();assert st.st_uid in (0,1000,65534) and (stat.S_ISDIR(st.st_mode) or (stat.S_ISREG(st.st_mode) and st.st_nlink==1))
 shutil.rmtree(path)
try:
 inv=json.loads((base/'formal-task-inventory.json').read_bytes());assert inv['guardian']==fixture['release']['guardianUnit']
 assert len(inv['files'])==6
 for name,digest in inv['files'].items():
  assert name.startswith('ido-launch0149-'+op.replace('-','')+'-')
  p=H.SYSTEMD/name;assert p.is_file() and not p.is_symlink() and p.stat().st_uid==0
  assert hashlib.sha256(H.read(p)).hexdigest()==digest and C.drained(C.observe(name))
 # Exercise the corrected function itself against the real six stopped units.
 tree=ast.parse(base64.b64decode(PATCH_SOURCE));fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='cleanup_tasks')
 scope=dict(FA.__dict__);exec(compile(ast.Module(body=[fn],type_ignores=[]),'reviewed-task-cleanup-path-fix','exec'),scope)
 FA.cleanup_tasks=scope['cleanup_tasks']
 E.cleanup_control(fixture)
 assert fixture['formalTaskCleanup']=={'removed':6,'unitsAbsent':True};save('corrected-task-and-control-cleanup-passed')
 for name in names.values():
  E.command(['systemctl','stop',name])
  end=time.monotonic()+30
  while not C.drained(C.observe(name)):
   assert time.monotonic()<end;time.sleep(.1)
 for name in names.values():
  p=H.SYSTEMD/name;assert p.is_file() and not p.is_symlink() and p.stat().st_uid==0
  drop=pathlib.Path(str(p)+'.d')
  if drop.exists():
   for item in drop.iterdir():
    assert item.name in ('zz-ido-maintenance-'+op+'.conf','zz-0149-owner.conf')
    assert item.is_file() and not item.is_symlink() and item.stat().st_uid==0;item.unlink()
   drop.rmdir()
  p.unlink()
 fence=pathlib.Path('/var/lib/ido-launch0149-fences-'+op)
 if fence.exists():remove_tree(fence)
 E.command(['systemctl','daemon-reload'])
 for name in names.values():
  subprocess.run(['systemctl','reset-failed',name],capture_output=True)
  assert C.observe(name)['loadState']=='not-found'
 save('fixture-units-fences-and-signer-removed')
 RF.cleanup_resources(fixture);save('exact-labelled-docker-resources-removed')
 sock=fixture['codeRuntime']['bridgeRoot']/'docker.sock'
 if sock.exists():
  assert sock.parent.parent==pathlib.Path('/run') and sock.parent.name.startswith('ido-maintenance-local-')
  st=sock.lstat();assert stat.S_ISSOCK(st.st_mode) and st.st_uid==1000
  with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as c:
   c.settimeout(1)
   try:c.connect(str(sock))
   except ConnectionRefusedError:pass
   else:raise AssertionError('BRIDGE_LISTENER_STILL_PRESENT')
  sock.unlink()
 S.cleanup_code(fixture);save('runtime-code-and-shared-admission-removed')
 P.cleanup(root,fixture);save('synthetic-database-and-journal-material-removed')
 assert not fixture.get('extraRestoreCleanup',[]),'RESTORE_CONTAINER_WAS_LEFT'
 package.recheck()
 E.account_remove(fixture['release']['user']);save('fixture-account-removed')
 remove_tree(root);assert not root.exists()
 record.update(status='followup-cleanup-passed',originalRunStillFailed=True,fullChainRetestedAfterFix=False,fixtureRootRemoved=True)
 save('fixture-root-removed')
 print(json.dumps(record))
except BaseException as error:
 record.update(status='followup-cleanup-refused',errorType=type(error).__name__,error=str(error)[:400]);out.write_text(json.dumps(record));raise
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=420)
(P/'followup-chain-cleanup.stdout').write_bytes(r.stdout);(P/'followup-chain-cleanup.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace')[-3000:])
if r.returncode:print(r.stderr.decode(errors='replace')[-2000:])
raise SystemExit(r.returncode)
