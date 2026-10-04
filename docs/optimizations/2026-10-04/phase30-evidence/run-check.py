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
commands = {'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'], 'mobile-types': ['node', 'node_modules/typescript/bin/tsc', '--noEmit', '-p', 'apps/mobile/tsconfig.json', '--pretty', 'false'], 'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'], 'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'], 'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'], 'architecture': ['node', 'scripts/check-architecture.mjs'], 'mobile-lifecycle': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts', 'apps/mobile/tests/owned-publication-lifecycle.test.tsx', 'apps/mobile/tests/owned-publication-mutation-recovery.test.tsx', 'apps/mobile/tests/profile-owned-works.test.tsx', 'apps/mobile/tests/content-mutation-lifecycle.test.tsx', 'apps/mobile/tests/content-feed-lifecycle.test.tsx', 'apps/mobile/tests/screen-focus.test.tsx', 'apps/mobile/tests/navigation-session.test.tsx', '--reporter=dot'], 'content-units': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/mobile-owned-content-repository.test.ts', 'tests/unit/mobile-owned-content-page-continuity.test.ts', 'tests/unit/mobile-owned-content-mutation-authority.test.ts', 'tests/unit/mobile-content-mutation-recovery.test.ts', '--reporter=dot'], 'mobile-contracts': ['node', '--test', 'apps/mobile/scripts/mobile-contracts.test.mjs']}
name = sys.argv[1]
command_name = name.removesuffix('-final')
started = time.time()
result = subprocess.run(commands[command_name], cwd=root, env=os.environ.copy(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
(stage / (name + '.txt')).write_bytes(result.stdout)
record = {'kind': 'execution_metadata', 'name': name, 'command': commands[command_name], 'cwd': str(root),
          'exitCode': result.returncode, 'elapsedSeconds': round(time.time() - started, 2), 'rawLog': name + '.txt',
          'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
(stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
if command_name == 'full-lint' and result.returncode in {0, 1}:
    data = json.loads(result.stdout.decode('utf-8-sig'))
    compact = {'files': len(data), 'errors': sum(f['errorCount'] for f in data), 'warnings': sum(f['warningCount'] for f in data),
               'diagnostics': [{'file': pathlib.Path(f['filePath']).relative_to(root).as_posix(), 'ruleId': m.get('ruleId'),
                                'severity': m['severity'], 'line': m.get('line'), 'message': m['message']} for f in data for m in f['messages']]}
    (stage / ('lint-results-final.json' if name.endswith('-final') else 'lint-results.json')).write_text(json.dumps(compact, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    record.update({k: compact[k] for k in ['files', 'errors', 'warnings']})
else:
    print(result.stdout.decode('utf-8', errors='replace')[-1800:])
print(json.dumps(record, ensure_ascii=False))
sys.exit(result.returncode)
