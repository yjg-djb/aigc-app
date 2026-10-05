import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8')

root = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = Path(__file__).resolve().parent
python = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe'
commands = {
    'host-unit': [python, '-B', 'ops/designer-orders/test_purchase_environment_readonly.py', '-v'],
    'postgres': ['node', '--test', 'ops/designer-orders/test-purchase-environment-postgres.mjs'],
    'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'],
    'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'],
    'architecture': ['node', 'scripts/check-architecture.mjs'],
    'lint': ['node', 'node_modules/eslint/bin/eslint.js', 'ops/designer-orders/test-purchase-environment-postgres.mjs'],
    'public-health': ['node', str(stage / 'observe-public-health.mjs')],
}
name = sys.argv[1]
env = os.environ.copy()
if name == 'postgres':
    env['DESIGNER_TEST_DATABASE_URL'] = 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app'
    env['DESIGNER_INVENTORY_PYTHON'] = python
started = time.time()
result = subprocess.run(commands[name], cwd=root, env=env, capture_output=True, timeout=180)
raw = result.stdout + result.stderr
suffix = '' if not (stage / (name + '.txt')).exists() else '-retry'
(stage / (name + suffix + '.txt')).write_bytes(raw)
record = {'command': commands[name], 'exitCode': result.returncode, 'elapsedSeconds': round(time.time()-started, 2),
          'startedAtUnix': started, 'rawBytes': len(raw), 'rawSha256': hashlib.sha256(raw).hexdigest()}
(stage / (name + suffix + '.json')).write_text(json.dumps(record, indent=2)+'\n', encoding='utf-8')
print(raw.decode('utf-8', errors='replace')[-5500:])
print(json.dumps(record))
sys.exit(result.returncode)
