import hashlib
import json
import os
import pathlib
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
name = sys.argv[1]
kind = sys.argv[2] if len(sys.argv) > 2 else 'tests'
commands = {
    'tests': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', str(stage / 'staged.config.ts'), '--reporter=verbose'],
    'strict': ['node', str(stage / 'check-staged-types.cjs')],
    'mobile': ['node', str(stage / 'check-staged-types.cjs'), 'mobile'],
    'lint': ['node', str(stage / 'check-staged-lint.cjs')],
    'contracts-target': ['node', '--test', '--test-name-pattern=separates anonymous public-content presentation|switches configured Discover|refreshes overtaken content interactions', 'apps/mobile/scripts/mobile-contracts.test.mjs'],
}
command = commands[kind]
log = stage / (name + '.log')
if log.exists():
    raise RuntimeError('Refusing to overwrite original output: ' + str(log))
started = time.time()
result = subprocess.run(command, cwd=root, env=os.environ.copy(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
log.write_bytes(result.stdout)
record = {'kind': 'execution_metadata', 'command': command, 'cwd': str(root), 'exitCode': result.returncode,
          'elapsedSeconds': round(time.time() - started, 2), 'rawLog': log.name,
          'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
(stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(result.stdout.decode('utf-8', errors='replace')[-9000:])
print(json.dumps(record))
sys.exit(result.returncode)
