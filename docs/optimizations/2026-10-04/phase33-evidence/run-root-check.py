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
commands = {
    'root-test-types': ['node', str(stage / 'root-test-types.cjs')],
    'mobile-lifecycle': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts', 'apps/mobile/tests/public-content-mutation-recovery.test.tsx', 'apps/mobile/tests/content-mutation-lifecycle.test.tsx', 'apps/mobile/tests/content-feed-lifecycle.test.tsx', 'apps/mobile/tests/content-subpages-presentation.test.tsx', 'apps/mobile/tests/public-entity-lifecycle.test.tsx', 'apps/mobile/tests/profile-owned-works.test.tsx', 'apps/mobile/tests/owned-publication-lifecycle.test.tsx', 'apps/mobile/tests/owned-publication-mutation-recovery.test.tsx', '--reporter=verbose'],
    'mobile-contracts': ['node', '--test', 'apps/mobile/scripts/mobile-contracts.test.mjs'],
    'content-units': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/mobile-owned-content-repository.test.ts', 'tests/unit/mobile-owned-content-page-continuity.test.ts', 'tests/unit/mobile-owned-content-mutation-authority.test.ts', 'tests/unit/mobile-content-mutation-recovery.test.ts', 'tests/unit/mobile-public-content-mutation-receipt.test.ts', 'tests/unit/mobile-public-content-authority-read.test.ts', 'tests/unit/mobile-public-content-comment-continuity.test.ts', 'tests/unit/mobile-public-content-feed-continuity.test.ts', '--reporter=verbose'],
    'root-unit': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', str(stage / 'root-unit.config.mts'), '--reporter=verbose'],
    'mobile-types': ['node', 'node_modules/typescript/bin/tsc', '--project', 'apps/mobile/tsconfig.json', '--noEmit', '--pretty', 'false'],
    'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'],
    'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'],
    'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'],
    'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'],
    'architecture': ['node', 'scripts/check-architecture.mjs'],
}
name = sys.argv[1]
command_name = sys.argv[2] if len(sys.argv) > 2 else name.removesuffix('-final')
assert command_name in commands
assert not (stage / (name + '.txt')).exists(), 'Keep earlier verification evidence'
started = time.time()
result = subprocess.run(commands[command_name], cwd=root, env=os.environ.copy(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
(stage / (name + '.txt')).write_bytes(result.stdout)
record = {'name': name, 'command': commands[command_name], 'cwd': str(root), 'exitCode': result.returncode,
          'head': subprocess.check_output(['git','rev-parse','HEAD'], cwd=root, text=True).strip(),
          'elapsedSeconds': round(time.time() - started, 2), 'rawLog': name + '.txt',
          'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
if command_name == 'full-lint' and result.returncode in {0, 1}:
    data = json.loads(result.stdout.decode('utf-8-sig'))
    compact = {'files': len(data), 'errors': sum(f['errorCount'] for f in data), 'warnings': sum(f['warningCount'] for f in data),
               'diagnostics': [{'file': pathlib.Path(f['filePath']).relative_to(root).as_posix(), 'ruleId': m.get('ruleId'),
                                'severity': m['severity'], 'line': m.get('line'), 'message': m['message']}
                               for f in data for m in f['messages']]}
    (stage / 'lint-results.json').write_text(json.dumps(compact, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    record.update({k: compact[k] for k in ['files', 'errors', 'warnings']})
else:
    print(result.stdout.decode('utf-8', errors='replace')[-2400:])
(stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(record, ensure_ascii=False))
sys.exit(result.returncode)
