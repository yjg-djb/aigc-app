import hashlib
import json
import pathlib
import os
import subprocess
import sys
import time
sys.stdout.reconfigure(encoding='utf-8', errors='replace')
stage = pathlib.Path(__file__).parent
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
node = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
kind, label = sys.argv[1:3]
assert kind in ['types', 'lint', 'unit', 'mobile-types', 'baseline']
command = [node, str(stage / ('check-staged-' + kind + '.cjs'))] if kind not in ['unit', 'baseline'] else [node, 'node_modules/vitest/vitest.mjs', 'run', '--config', str(stage / ('baseline.config.mts' if kind == 'baseline' else 'staged.config.mts')), '--reporter=verbose']
raw = stage / (label + '.log'); assert not raw.exists()
env = os.environ.copy(); env['PHASE44_IMPL'] = 'staged'
started = time.monotonic(); result = subprocess.run(command, cwd=actual, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
raw.write_bytes(result.stdout)
record = {'command': command, 'cwd': str(actual), 'exitCode': result.returncode, 'elapsedSeconds': round(time.monotonic()-started, 3),
          'rawLog': raw.name, 'sha256': hashlib.sha256(result.stdout).hexdigest()}
(stage / (label + '.json')).write_text(json.dumps(record, indent=2)+'\n', encoding='utf-8')
print(result.stdout.decode('utf-8', errors='replace')); print(json.dumps(record)); sys.exit(result.returncode)
