import base64,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
files={f.name:f.read_bytes() for f in O.iterdir() if f.is_file() and f.suffix in ('.py','.mjs','.cjs')}
for folder in ('control-source-inputs','release-prepare-inputs'):
 for f in (O/folder).rglob('*'):
  if f.is_file():files[f.relative_to(O).as_posix()]=f.read_bytes()
for f in (P/'sources').glob('*.py'):files[f.name]=f.read_bytes()
payload=base64.b64encode(json.dumps({n:base64.b64encode(b).decode() for n,b in files.items()}).encode()).decode()
script='PAYLOAD='+repr(payload)+'\n'+'''import base64,json,os,pathlib,shutil,sys,tempfile,unittest
p=pathlib.Path(tempfile.mkdtemp(prefix='ido-validation-checks-',dir='/run'));p.chmod(0o755)
try:
 for n,b in json.loads(base64.b64decode(PAYLOAD)).items():
  f=p/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(base64.b64decode(b))
 sys.path.insert(0,str(p));os.chdir(p)
 names=['test_readonly_validation','test_guardian_poll_authority','test_production_runtime_guardian','test_release_connection_boundaries','test_owner_entry_boundaries','test_production_release_finish','test_staged_runner']
 result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromNames(names))
 print(json.dumps(dict(status='passed' if result.wasSuccessful() else 'failed',tests=result.testsRun,errors=len(result.errors),failures=len(result.failures),skipped=len(result.skipped))))
finally:shutil.rmtree(p)
sys.exit(0 if result.wasSuccessful() else 1)
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=180)
assert not (P/'unit.stdout').exists(),'SAVE_PRIOR_TEST_BEFORE_RERUN'
(P/'unit.stdout').write_bytes(r.stdout);(P/'unit.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));print(r.stderr.decode(errors='replace')[-6000:]);sys.exit(r.returncode)
