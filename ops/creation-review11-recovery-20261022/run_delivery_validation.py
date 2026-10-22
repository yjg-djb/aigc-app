"""Run isolated Linux delivery tests and bind the report to exact source bytes."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from contextlib import redirect_stdout

HERE = Path(__file__).resolve().parent
IMAGE = 'sha256:6ab976fc578362a3ef82eb2001dfc734687986f9ba58c180b35860b01cfa2b7c'
NAMES = ('recover-entry-template.py', 'recovery-launcher-template.py', 'prepare-previous-recovery.py',
         'recover-previous.py', 'test_recovery_delivery.py', 'run_delivery_validation.py')


def report():
    spec = importlib.util.spec_from_file_location('delivery_tests', HERE / 'test_recovery_delivery.py')
    tests = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tests)
    with redirect_stdout(io.StringIO()):
        result = unittest.TextTestRunner(stream=sys.stderr, verbosity=1).run(unittest.defaultTestLoader.loadTestsFromModule(tests))
    value = {'format': 'ido-review11-previous-recovery-delivery-validation-v1',
             'passed': result.wasSuccessful(), 'testsRun': result.testsRun, 'failures': len(result.failures),
             'errors': len(result.errors), 'skipped': len(result.skipped), 'platform': sys.platform,
             'realPosixFilesystem': True, 'systemdOperations': 'simulated', 'serverConnected': False,
             'image': IMAGE, 'businessDatabaseAccessed': False, 'liveRecoveryEvidence': False,
             'sources': {n: {'bytes': len((HERE / n).read_bytes()), 'sha256': hashlib.sha256((HERE / n).read_bytes()).hexdigest()} for n in NAMES}}
    print(json.dumps(value, sort_keys=True))
    return 0 if result.wasSuccessful() and not result.skipped else 1


if __name__ == '__main__':
    if sys.platform == 'linux':
        raise SystemExit(report())
    p = subprocess.run(['docker', 'run', '--rm', '--pull=never', '--network=none', '--read-only', '--entrypoint', 'python',
        '--mount', 'type=bind,source=' + str(HERE) + ',target=/code,readonly',
        '--tmpfs', '/test-work:rw,nosuid,nodev,mode=0700', IMAGE, '-I', '-B', '/code/run_delivery_validation.py'],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    sys.stderr.buffer.write(p.stderr)
    if p.returncode:
        raise SystemExit(p.returncode)
    value = json.loads(p.stdout)
    assert value['passed'] is True and value['testsRun'] == 13 and value['skipped'] == 0
    (HERE / 'recovery-delivery-validation.json').write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({k: value[k] for k in ('passed', 'testsRun', 'failures', 'errors', 'skipped', 'serverConnected')}))
