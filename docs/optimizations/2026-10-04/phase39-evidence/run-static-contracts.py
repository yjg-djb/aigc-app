import hashlib
import json
import pathlib
import re
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
relative = 'apps/mobile/scripts/mobile-contracts.test.mjs'
original = stage / 'baseline' / relative
source = stage / relative
if (actual / relative).read_bytes() != original.read_bytes():
    raise RuntimeError('Actual script changed; review copy again')
baseline = '--baseline' in sys.argv
checks = []
commands = [('notification-static-contracts-baseline', ['node', '--test', str(stage / 'check-static-contracts.mjs'), '--baseline'], None)] if baseline else [
    ('notification-static-contracts-final', ['node', '--test', str(stage / 'check-static-contracts.mjs')], None),
    ('notification-static-contracts-syntax', ['node', '--check', str(source)], None),
    ('notification-static-contracts-lint', ['node', 'node_modules/eslint/bin/eslint.js', '--stdin', '--stdin-filename', relative], source.read_bytes()),
]
for name, command, input_bytes in commands:
    log = stage / (name + '.log')
    if log.exists():
        raise RuntimeError('Refusing to overwrite output: ' + name)
    began = time.time()
    result = subprocess.run(command, cwd=actual, input=input_bytes, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    log.write_bytes(result.stdout)
    record = {'kind': 'recorded_execution_metadata', 'argv': command, 'cwd': str(actual),
              'exitCode': result.returncode, 'elapsedSeconds': round(time.time() - began, 3),
              'rawLog': log.name, 'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest(),
              'scriptSha256': hashlib.sha256((original if baseline else source).read_bytes()).hexdigest(),
              'notificationSourceSha256': hashlib.sha256((stage / 'apps/mobile/src/features/profile/useNotificationCenter.ts').read_bytes()).hexdigest()}
    (stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    checks.append(record)
    print(result.stdout.decode('utf-8', errors='replace'))
    if result.returncode != (1 if baseline else 0):
        sys.exit(result.returncode or 1)
if baseline:
    sys.exit(0)
before = original.read_text(encoding='utf-8')
after = source.read_text(encoding='utf-8')
target_names = [
    'renders real notification pagination, session fencing, authority rereads, and accessible failures',
    'binds notification mutation receipts to bounded authority and visible recovery evidence',
    'isolates notification list and preference reads while rejecting unstable continuation',
]
def without_targets(text):
    for name in target_names:
        prefix = 'test(' + json.dumps(name) + ',async()=>{\n'
        start = text.index(prefix)
        end = text.index('\n});', start + len(prefix)) + len('\n});')
        text = text[:start] + '<notification-static-case>' + text[end:]
    return text
if without_targets(before) != without_targets(after):
    raise RuntimeError('Unexpected edit outside the three existing notification cases')
before_count = len(re.findall(r'^test\(', before, flags=re.M))
after_count = len(re.findall(r'^test\(', after, flags=re.M))
if before_count != after_count:
    raise RuntimeError('Changed case count')
files = {'staged': source, 'original': original, 'runner': pathlib.Path(__file__), 'assertionHarness': stage / 'check-static-contracts.mjs'}
record = {'kind': 'staged_static_contract_verification', 'actualSourceUnmodified': (actual / relative).read_bytes() == original.read_bytes(),
          'file': relative, 'caseCountBefore': before_count, 'caseCountAfter': after_count, 'targetCases': target_names,
          'onlyThreeExistingCaseBodiesChanged': True,
          'baselineFailure': json.loads((stage / 'notification-static-contracts-baseline.json').read_text(encoding='utf-8')),
          'changes': ['Replace old scopeRef with committed owner, independent authorization, gate and both expectedSessionBinding transports.',
                      'Retain exact receipt validation, bounded authority GET, same command/key and GET-only retries after receipt; sticky unknown does not become definite refusal.',
                      'Retain separate read tickets, stale-result guards, current preference monotonicity and strict page continuity; no UI, repository or real-network assertion removed.'],
          'executionBoundary': 'Three exact existing test bodies executed over staged source reads. Baseline failures reflect obsolete source-shape assertions, not three new behavioral defects. Full actual-tree Node suite remains root-owned after synchronization.',
          'files': {key: {'path': str(value), 'sha256': hashlib.sha256(value.read_bytes()).hexdigest(), 'bytes': value.stat().st_size} for key, value in files.items()},
          'checks': checks}
(stage / 'notification-static-contracts-verification.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(record, ensure_ascii=False, indent=2))
