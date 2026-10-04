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
commands = {'root-types': ['node', 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'], 'full-lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--format', 'json'], 'mobile-guardrails': ['node', 'scripts/check-mobile-guardrails.mjs'], 'staging-binding': ['node', 'scripts/check-mobile-staging-build-binding.mjs'], 'architecture': ['node', 'scripts/check-architecture.mjs'], 'photo-tests': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/person-photo-review-recovery.test.ts', 'tests/unit/try-on-person-media-adapters.test.ts', 'tests/unit/try-on-media-routes.test.ts', 'tests/unit/try-on-mobile-client.test.ts', 'tests/unit/try-on-runtime-configuration.test.ts', 'tests/unit/try-on-source-grant.test.ts', 'tests/unit/aliyun-image-safety.test.ts', '--reporter=dot'], 'new-test-types': ['node', 'node_modules/typescript/bin/tsc', '--ignoreConfig', '--noEmit', '--strict', '--noUncheckedIndexedAccess', '--skipLibCheck', '--allowImportingTsExtensions', '--resolveJsonModule', '--esModuleInterop', '--moduleResolution', 'bundler', '--module', 'esnext', '--target', 'es2023', '--jsx', 'react-jsx', '--lib', 'es2023,dom,dom.iterable', '--types', 'vite/client,vitest/globals,node', 'tests/unit/person-photo-review-recovery.test.ts', 'tests/integration/person-photo-review-recovery-postgres.test.ts']}
name = sys.argv[1]
started = time.time()
result = subprocess.run(commands[name], cwd=root, env=os.environ.copy(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
(stage / (name + '.txt')).write_bytes(result.stdout)
record = {'kind': 'execution_metadata', 'name': name, 'command': commands[name], 'cwd': str(root),
          'exitCode': result.returncode, 'elapsedSeconds': round(time.time() - started, 2), 'rawLog': name + '.txt',
          'rawBytes': len(result.stdout), 'sha256': hashlib.sha256(result.stdout).hexdigest()}
(stage / (name + '.json')).write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
if name == 'full-lint' and result.returncode in {0, 1}:
    data = json.loads(result.stdout.decode('utf-8-sig'))
    compact = {'files': len(data), 'errors': sum(f['errorCount'] for f in data), 'warnings': sum(f['warningCount'] for f in data),
               'diagnostics': [{'file': pathlib.Path(f['filePath']).relative_to(root).as_posix(), 'ruleId': m.get('ruleId'),
                                'severity': m['severity'], 'line': m.get('line'), 'message': m['message']} for f in data for m in f['messages']]}
    (stage / 'lint-results.json').write_text(json.dumps(compact, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    record.update({k: compact[k] for k in ['files', 'errors', 'warnings']})
else:
    print(result.stdout.decode('utf-8', errors='replace')[-1800:])
print(json.dumps(record, ensure_ascii=False))
sys.exit(result.returncode)
