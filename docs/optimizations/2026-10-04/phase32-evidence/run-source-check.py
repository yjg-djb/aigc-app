import hashlib
import json
import pathlib
import subprocess
import sys
import time

stage = pathlib.Path(__file__).resolve().parent
actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
commands = {
    'context-unit': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', str(stage / 'context-unit.config.ts'), '--reporter=verbose'],
    'staged-types': ['node', str(stage / 'check-staged-types.cjs')],
    'staged-lint': ['node', str(stage / 'check-staged-lint.cjs')],
}
name = sys.argv[1]
command_name = sys.argv[2] if len(sys.argv) > 2 else name.removesuffix('-final')
raw = stage / (name + '.log')
assert not raw.exists(), 'Keep prior evidence; choose another runner/output name before repeating.'
started = time.monotonic()
with raw.open('wb') as output:
    result = subprocess.run(commands[command_name], cwd=actual, stdout=output, stderr=subprocess.STDOUT, check=False)
metadata = {'kind': 'execution_metadata', 'command': commands[command_name], 'cwd': str(actual), 'exitCode': result.returncode,
    'elapsedSeconds': round(time.monotonic() - started, 2), 'rawLog': raw.name,
    'rawBytes': raw.stat().st_size, 'sha256': hashlib.sha256(raw.read_bytes()).hexdigest(),
    'scope': 'Staged files only; no actual source synchronization, no DB/provider/build or emit.'}
checked_relative_paths = ['server/context/content-community.ts', 'server/orchestration/content-community-service.ts',
    'server/storage/postgres/content-community-repository.ts', 'server/storage/postgres/content-mutation-receipt-schema.ts',
    'tests/unit/content-publication-request.test.ts']
metadata['stagedSourceHashes'] = {name: hashlib.sha256((stage / name).read_bytes()).hexdigest() for name in checked_relative_paths}
(stage / (name + '.json')).write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(metadata))
sys.exit(result.returncode)
