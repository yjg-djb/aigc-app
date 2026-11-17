import pathlib,subprocess,replica_exec
P=pathlib.Path(__file__).resolve().parent
names=['test_run_request_scope.RunScopeTests.test_each_run_has_two_fresh_bottom_level_scans_and_both_guards','test_run_request_scope.StartupFailureTests.test_observed_peer_with_failed_reply_cannot_confirm_startup_step']
code='names='+repr(names)+'\n'+r'''
import sys,socket,unittest,os,pathlib,tempfile,shutil,hashlib,json
assert socket.gethostname()!='ido-staging-app-01' and os.geteuid()==0
source=pathlib.Path('/mnt/c/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
P=pathlib.Path('/mnt/c/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/0149-step4-completion-20261117-v1')
os.environ['PATH']='/var/lib/ido-0149-replica-20261117-v1/root/usr/local/bin:'+os.environ['PATH']
os.environ['IDO_STAGED_TEST_REPOSITORY']=str(source.parents[1])
os.environ['IDO_TEST_ORIGINAL_COMMON']=str(P/'original-deployment-common.py')
os.environ['IDO_TEST_DERIVED_RUNTIME']=str(P/'scope-derived-runtime.json')
root=pathlib.Path(tempfile.mkdtemp(prefix='ido-owner-scope-',dir='/run'));root.chmod(0o755)
pins={}
try:
 files=[p for p in source.iterdir() if p.is_file() and p.suffix in ('.py','.mjs','.json','.in','.sql')]
 for folder in ('control-source-inputs','release-prepare-inputs'):
  if (source/folder).is_dir():files.extend(p for p in (source/folder).rglob('*') if p.is_file())
 for f in files:
  relative=f.relative_to(source);raw=f.read_bytes();pins[relative.as_posix()]=hashlib.sha256(raw).hexdigest()
  target=root/relative;target.parent.mkdir(parents=True,exist_ok=True,mode=0o755);target.write_bytes(raw);target.chmod(0o444)
 for name in ('maintenance_owner_channel.py','production_owner_start.py'):(root/name).write_bytes((P/'candidate-startup-context-v1/bundle'/name).read_bytes())
 sys.path.insert(0,str(root))
 suite=unittest.defaultTestLoader.loadTestsFromNames(names)
 result=unittest.TextTestRunner(verbosity=2).run(suite)
 assert all(hashlib.sha256((source/name).read_bytes()).hexdigest()==digest for name,digest in pins.items())
finally:
 assert root.resolve()==root and root.parent==pathlib.Path('/run') and root.name.startswith('ido-owner-scope-')
 assert all((p.is_file() or p.is_dir()) and not p.is_symlink() and p.stat().st_uid==0 for p in root.rglob('*'))
 shutil.rmtree(root)
print(json.dumps(dict(tests=result.testsRun,success=result.wasSuccessful(),rootOwnedSourceFiles=True,sourcePins=pins,fixtureFilesRemoved=not root.exists())))
raise SystemExit(not result.wasSuccessful())
'''
r=subprocess.run([*replica_exec.WSL,'/usr/bin/python3','-I','-B','-'],input=code.encode(),capture_output=True,timeout=240)
(P/'run-request-old-reproduction.stdout').write_bytes(r.stdout);(P/'run-request-old-reproduction.stderr').write_bytes(r.stderr)
print(r.stderr.decode(errors='replace')[-6500:]);raise SystemExit(r.returncode)
