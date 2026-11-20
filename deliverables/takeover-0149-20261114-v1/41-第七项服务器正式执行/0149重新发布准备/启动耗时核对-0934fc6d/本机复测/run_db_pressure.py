from pathlib import Path
import os, sys, shutil, json
here=Path(__file__).resolve().parent
repo=Path(os.environ['IDO_STAGED_TEST_REPOSITORY']).resolve(strict=True)
assert '.tmp' in here.parts, 'Copy this test driver under .tmp before running'
ops=repo/'ops/launch-release-20261112'
modules=here/'modules'
for name in ('staged-owner.py','staged-protocol.py','staged-runner.py','staged-runtime-derive.py','staged-test-fixture.py'):
    (modules/name).write_bytes((ops/name).read_bytes().replace(b'\r\n',b'\n'))
runner=(ops/'test_staged_owner_linux.py').read_text(encoding='utf-8')
def change(old,new):
    global runner
    assert runner.count(old)==1,old
    runner=runner.replace(old,new)
change("run = Path(__file__).resolve().parents[2]/'.tmp'/('staged-owner-linux-' + uuid.uuid4().hex)",
       "run = Path(__file__).resolve().parent.parent/('run-' + uuid.uuid4().hex)")
change("config['databaseObservationFixture']=database_observation","config['pressureCases']="+repr(sys.argv[1:])+"\n        config['databaseObservationFixture']=database_observation")
change("    if c.get('backupFixture'):", "    if c.get('pressureCases'):\n        try:load('/ops/db_pressure_case.py').run(O,inputs,journal,c)\n        finally:journal.close()\n        return\n    if c.get('backupFixture'):")
change("timeout=900 if real_services else 600","timeout=1200")
(modules/'test_staged_owner_linux.py').write_text(runner,encoding='utf-8',newline='\n')
os.environ['IDO_STAGED_TEST_REPOSITORY']=str(repo)
os.environ['PYTHONDONTWRITEBYTECODE']='1'
assert sys.argv[1:] and set(sys.argv[1:])<=set(('baseline','one-site-sample','sustained-site-sample','four-seconds-per-grant'))
import importlib.util
spec=importlib.util.spec_from_file_location('pressure_linux',modules/'test_staged_owner_linux.py')
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.local_runner()
