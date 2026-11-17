import base64,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent
O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
files={f.name:f.read_bytes() for f in O.iterdir() if f.is_file() and f.suffix in ('.py','.mjs','.cjs')}
for folder in ('control-source-inputs','release-prepare-inputs'):
 for f in (O/folder).rglob('*'):
  if f.is_file():files[f.relative_to(O).as_posix()]=f.read_bytes()
files['original-staged-owner.py']=(P/'before/sealed/staged-owner.py').read_bytes()
for f in (P/'sources').glob('*.py'): files[f.name]=f.read_bytes()
runtime=O.parents[1]/'.tmp/staged-owner-linux-ad77e0f0a6a546bd95f0bd3c17b03bbb/runtime-input'
files['fixture-derived.json']=json.dumps({f.relative_to(runtime).as_posix():base64.b64encode(f.read_bytes()).decode() for f in runtime.rglob('*') if f.is_file()}).encode()
payload=base64.b64encode(json.dumps({n:base64.b64encode(b).decode() for n,b in files.items()}).encode()).decode()
code='FAIRNESS='+repr('--fairness' in sys.argv)+'\nPAYLOAD='+repr(payload)+'\n'+'''import base64,json,os,pathlib,shutil,sys,tempfile,unittest
p=pathlib.Path(tempfile.mkdtemp(prefix='ido-recovery-stage-tests-',dir='/run'));p.chmod(0o755)
try:
 for n,b in json.loads(base64.b64decode(PAYLOAD)).items():
  f=p/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(base64.b64decode(b))
 gate=p/'baseline/runtime/linux-admission.py';gate.parent.mkdir(parents=True)
 gate.write_bytes(base64.b64decode(json.loads((p/'fixture-derived.json').read_bytes())['runtime/linux-admission.py']))
 (p/'test-root').mkdir()
 source=p/'test_release_activation.py';raw=source.read_text();source.write_text(raw.replace('/baseline/runtime/linux-admission.py',str(gate)).replace("'/test-root'",repr(str(p/'test-root'))))
 sys.path.insert(0,str(p))
 os.environ['IDO_TEST_DERIVED_RUNTIME']=str(p/'fixture-derived.json')
 names=['test_production_release_finish','test_production_runtime_guardian','test_release_activation','test_runtime_read_pass','test_staged_database_observation','test_staged_promotion','test_staged_protocol','test_staged_runner']
 if FAIRNESS:
  import test_recovery_exchange_responsiveness_linux as fairness
  fairness.main();success=True
 else:
  result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromNames(names))
  print(json.dumps(dict(status='passed' if result.wasSuccessful() else 'failed',tests=result.testsRun,errors=len(result.errors),failures=len(result.failures))))
  success=result.wasSuccessful()
  if success:
   import test_runtime_read_pass as benchmark
   import importlib.util
   spec=importlib.util.spec_from_file_location('previous_runtime_owner',p/'original-staged-owner.py');previous=importlib.util.module_from_spec(spec);spec.loader.exec_module(previous)
   print(json.dumps(dict(benchmark=benchmark.benchmark(previous.RuntimeInputs))))
finally:shutil.rmtree(p)
sys.exit(0 if success else 1)
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=code.encode(),capture_output=True,timeout=240)
label='fairness' if '--fairness' in sys.argv else 'unit'
(P/(label+'.stdout')).write_bytes(r.stdout);(P/(label+'.stderr')).write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));print(r.stderr.decode(errors='replace')[-7000:]);sys.exit(r.returncode)
