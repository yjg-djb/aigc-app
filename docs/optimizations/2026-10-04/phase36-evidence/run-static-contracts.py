import hashlib
import json
import pathlib
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
relative = 'apps/mobile/scripts/mobile-contracts.test.mjs'
baseline = 'cedd37a3f8db2047cb0f57545fe25c0d17cf67da'
if subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=actual, text=True).strip() != baseline:
    raise RuntimeError('Unexpected source baseline')
original = (stage / 'original' / relative).read_bytes()
if (actual / relative).read_bytes() != original:
    raise RuntimeError('Actual script changed; review copy again')
files = {'staged': stage / relative, 'original': stage / 'original' / relative,
         'runner': pathlib.Path(__file__), 'assertionHarness': stage / 'check-static-contracts.mjs'}
checks = []
suffix = '-final'
for name, command, input_bytes in [
    ('commerce-static-contracts-staged', ['node', '--test', str(stage / 'check-static-contracts.mjs')], None),
    ('commerce-static-contracts-syntax', ['node', '--check', str(stage / relative)], None),
    ('commerce-static-contracts-lint', ['node', 'node_modules/eslint/bin/eslint.js', '--stdin', '--stdin-filename', relative], (stage / relative).read_bytes()),
]:
    name += suffix
    log = stage / (name + '.log')
    if log.exists():
        raise RuntimeError('Refusing to overwrite output: ' + name)
    began = time.time()
    result = subprocess.run(command, cwd=actual, input=input_bytes, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    log.write_bytes(result.stdout)
    record = {'kind': 'recorded_execution_metadata', 'argv': command, 'cwd': str(actual),
              'exitCode': result.returncode, 'elapsedSeconds': round(time.time() - began, 3),
              'rawLog': log.name, 'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
    (stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    checks.append(record)
    print(result.stdout.decode('utf-8', errors='replace'))
    if result.returncode:
        sys.exit(result.returncode)
record = {'kind': 'staged_static_contract_verification', 'baseline': baseline,
          'actualSourceUnmodified': (actual / relative).read_bytes() == original,
          'file': relative, 'changes': ['Retain original pending command/key and synchronous ticket lock.',
          'Require acknowledgement gate, exact committed receiver, boolean acceptance and raw identity separated from authorization.',
          'Retain conflict refresh and both original write failure and classified authority-read failure.'],
          'caseCountUnchanged': True, 'targetCases': 2,
          'executionBoundary': 'Two exact existing test bodies executed over staged source reads. Full actual-tree Node suite remains root-owned after synchronization.',
          'files': {key: {'path': str(value), 'sha256': hashlib.sha256(value.read_bytes()).hexdigest(), 'bytes': value.stat().st_size} for key, value in files.items()},
          'checks': checks}
(stage / 'commerce-static-contracts-verification.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(record, ensure_ascii=False, indent=2))
