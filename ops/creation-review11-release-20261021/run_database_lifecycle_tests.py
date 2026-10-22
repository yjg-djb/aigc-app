"""Print bounded test evidence. No production dispatch or server entry."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
stream = io.StringIO()
suite = unittest.TestSuite()
for module in ('test_database_lifecycle', 'test_durable_action_log'):
    suite.addTests(unittest.defaultTestLoader.loadTestsFromName(module))
result = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
paths = ['durable_action_log.py', 'review11_database_lifecycle.py',
         'test_database_lifecycle.py', 'test_durable_action_log.py', 'run_database_lifecycle_tests.py']
files = {name: {'bytes': len((HERE / name).read_bytes()),
                'sha256': hashlib.sha256((HERE / name).read_bytes()).hexdigest()} for name in paths}
print(json.dumps({'format': 'review11-database-lifecycle-validation-v1', 'passed': result.wasSuccessful(),
    'platform': sys.platform, 'testsRun': result.testsRun, 'failures': len(result.failures),
    'errors': len(result.errors), 'skipped': len(result.skipped), 'files': files,
    'realPosixPersistenceTested': sys.platform == 'linux', 'dockerLifecycleResponsesSimulated': True,
    'realBoundaryValidation': True, 'serverConnected': False, 'rolloutReady': False,
    'output': stream.getvalue()}, indent=2))
raise SystemExit(0 if result.wasSuccessful() else 1)
