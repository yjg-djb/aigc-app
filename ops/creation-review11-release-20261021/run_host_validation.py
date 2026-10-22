"""Run independent host/loader/readonly binding tests and bind exact source bytes."""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('host_runtime_independent_tests', HERE/'test_host_runtime_control.py')
tests = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = tests
spec.loader.exec_module(tests)
result = unittest.TextTestRunner(verbosity=1).run(unittest.defaultTestLoader.loadTestsFromModule(tests))
names = ('host-runtime-control.py','run-controller-template.py','strict-live-database-binding.py',
         'test_host_runtime_control.py','run_host_validation.py')
report = {'format':'ido-review11-host-independent-validation-v1','passed':result.wasSuccessful(),
    'testsRun':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skipped':len(result.skipped),
    'platform':sys.platform,'businessContainersAccessed':False,'privateCredentialsAccessed':False,
    'serverConnected':False,'liveReleaseEvidence':False,
    'scope':['actual-public-state-unit-health-source-composition','actual-credential-parser-with-synthetic-secrets',
             'full-public-Docker-verifier-with-synthetic-metadata','fixed-TLS-origin-and-bound-response',
             'guard-window-and-cleanup','stop-only-emergency','entry-success-daily-and-exception-closure'],
    'sources':{n:{'bytes':len((HERE/n).read_bytes()),'sha256':hashlib.sha256((HERE/n).read_bytes()).hexdigest()} for n in names}}
print(json.dumps(report,sort_keys=True,indent=2))
raise SystemExit(0 if result.wasSuccessful() else 1)
