import hashlib
import json
import os
import pathlib
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
node = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
kind = sys.argv[1]
label = sys.argv[2]
entries = ['commerce-read-session.test.mjs', 'commerce-mutation-session.test.mjs', 'checkout-session.test.mjs']
commands = {
    'before': [node, '--import', (stage / 'register-commerce-overlay.mjs').as_uri(), '--test', '--test-reporter=tap', *['apps/mobile/scripts/' + name for name in entries]],
    'after': [node, '--import', (stage / 'register-commerce-overlay.mjs').as_uri(), '--test', '--test-reporter=tap', *['apps/mobile/scripts/' + name for name in entries]],
    'strict': [node, str(stage / 'check-staged-types.cjs')],
    'lint': [node, str(stage / 'check-staged-lint.cjs')],
}
env = os.environ.copy()
env['PHASE35_ALIGNMENT'] = kind
raw = stage / (label + '.log')
assert not raw.exists(), 'Never overwrite evidence'
started = time.monotonic()
result = subprocess.run(commands[kind], cwd=actual, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
raw.write_bytes(result.stdout)
record = {'command': commands[kind], 'cwd': str(actual), 'environmentOverride': {'PHASE35_ALIGNMENT': kind},
          'exitCode': result.returncode, 'elapsedSeconds': round(time.monotonic() - started, 3), 'rawLog': raw.name,
          'sha256': hashlib.sha256(result.stdout).hexdigest(), 'actualSourceModified': False}
(stage / (label + '.json')).write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
print(result.stdout.decode('utf-8', errors='replace')[-10000:])
print(json.dumps(record))
sys.exit(result.returncode)
